import sodium from "libsodium-wrappers-sumo";

'use strict';

const ORIGIN = "https://www.xn--b20bo9bgx6cnga.com";
const COOKIE = "sb-ddgqoypogfcrkgceykzx-auth-token";
const OWNER = "kdkim2810";
const REPO = "inven-auto";
const SECRET = "HAPPY_STORAGE_STATE_RAW";
const ALARM = "session-sync-debounce";
let running = false;
let sodiumPromise = null;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function stage(name, status, detail) { return { name, status, detail }; }

function decodeBase64(value) {
  let encoded = value.slice(7).replace(/-/g, "+").replace(/_/g, "/");
  encoded += "=".repeat((4 - encoded.length % 4) % 4);
  return new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
}

function parseSessionValue(value) {
  let raw = value;
  if (raw.startsWith("base64-")) raw = decodeBase64(raw);
  const parsed = JSON.parse(raw);
  const candidates = [parsed, parsed?.currentSession, parsed?.session, parsed?.data?.session];
  const session = candidates.find(item => item?.access_token && item?.refresh_token && item?.user?.id);
  if (!session) throw new Error("세션 값은 발견했지만 access_token / refresh_token / user.id 구조가 아닙니다.");
  return session;
}

function groupAuthEntries(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const match = entry.name.match(/^(sb-[a-z0-9-]+-auth-token)(?:\.(\d+))?$/i);
    if (!match) continue;
    const base = match[1];
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push({ ...entry, index: match[2] === undefined ? null : Number(match[2]) });
  }
  return [...groups.values()];
}

function storageStateFrom(entries) {
  const groups = groupAuthEntries(entries);
  if (!groups.length) throw new Error("Local/Session Storage에 Supabase 인증 키가 없습니다.");
  const parsed = [];
  for (const group of groups) {
    const whole = group.find(item => item.index === null);
    const chunks = group.filter(item => item.index !== null).sort((a,b) => a.index-b.index);
    if (whole && chunks.length) continue;
    if (!whole && chunks.length && chunks.some((item,index) => item.index !== index)) continue;
    const raw = whole ? whole.value : chunks.map(item => item.value).join("");
    try {
      parseSessionValue(raw);
      parsed.push({ name: group[0].name.replace(/\.\d+$/, ""), value: raw });
    } catch {}
  }
  if (!parsed.length) throw new Error("인증 키는 발견했지만 세션 형식 검증에 실패했습니다(조각 누락/JSON/base64/필수 필드 확인 필요).");
  return {
    cookies: [],
    origins: [{ origin: ORIGIN, localStorage: parsed }]
  };
}

function cookieStateFromDocument(entries) {
  const groups = groupAuthEntries(entries || []);
  for (const group of groups) {
    const whole = group.find(item => item.index === null);
    const chunks = group.filter(item => item.index !== null).sort((a,b)=>a.index-b.index);
    if (whole && chunks.length) continue;
    if (!whole && (!chunks.length || chunks.some((item,index) => item.index !== index))) continue;
    const selected = whole ? [whole] : chunks;
    const joined = selected.map(item=>item.value).join("");
    let decoded = joined;
    try { decoded = decodeURIComponent(joined); } catch {}
    try { parseSessionValue(decoded); } catch { continue; }
    return {
      cookies: selected.map(item=>({
        name:item.name,value:item.value,domain:".xn--b20bo9bgx6cnga.com",
        path:"/",expires:-1,httpOnly:false,secure:true,sameSite:"Lax"
      })),
      origins:[]
    };
  }
  return null;
}

function cookieStateFrom(cookies) {
  const groups = groupAuthEntries(cookies.map(cookie => ({ name: cookie.name, value: cookie.value, cookie })));
  for (const group of groups) {
    const whole = group.find(item => item.index === null);
    const chunks = group.filter(item => item.index !== null).sort((a,b) => a.index-b.index);
    if (whole && chunks.length) continue;
    if (!whole && (!chunks.length || chunks.some((item,index) => item.index !== index))) continue;
    const raw = decodeURIComponent(whole ? whole.value : chunks.map(item => item.value).join(""));
    try { parseSessionValue(raw); } catch { continue; }
    const selected = whole ? [whole] : chunks;
    return {
      cookies: selected.map(item => {
        const c = item.cookie;
        return { name:c.name,value:c.value,domain:c.domain,path:c.path,expires:c.session?-1:c.expirationDate,
          httpOnly:c.httpOnly,secure:c.secure,
          sameSite:({strict:"Strict",lax:"Lax",no_restriction:"None"})[c.sameSite]||"Lax" };
      }),
      origins: []
    };
  }
  return null;
}

async function readSession() {
  const trace = [];
  trace.push(stage("01_ACTIVE_TAB", "RUNNING", "활성 탭과 사이트 주소 확인"));
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs[0];
  if (!tab?.id || !tab.url?.startsWith(ORIGIN)) {
    trace[0] = stage("01_ACTIVE_TAB", "FAILED", "해피대낙 www 도메인 탭을 활성화해야 합니다.");
    throw Object.assign(new Error(trace[0].detail), { trace });
  }
  trace[0] = stage("01_ACTIVE_TAB", "SUCCESS", "해피대낙 탭 확인");

  trace.push(stage("02_PAGE_STORAGE", "RUNNING", "Local Storage / Session Storage 읽기"));
  let page = null;
  try {
    page = await chrome.tabs.sendMessage(tab.id, { type: "READ_AUTH_STORAGE" });
    trace[1] = stage("02_PAGE_STORAGE", "SUCCESS", "콘텐츠 스크립트 응답 수신");
  } catch (error) {
    trace[1] = stage("02_PAGE_STORAGE", "FAILED", "콘텐츠 스크립트 미응답: 탭 새로고침 또는 확장 프로그램 사이트 접근 권한 확인");
  }

  const entries = page?.entries || [];
  if (entries.length) {
    trace.push(stage("03_SESSION_PARSE", "RUNNING", "저장소 인증 키 조각 병합 및 세션 구조 검증"));
    try {
      const state = storageStateFrom(entries);
      trace[2] = stage("03_SESSION_PARSE", "SUCCESS", "저장소 세션 구조 검증 통과");
      return { state, trace, diagnostics: page?.diagnostics || {} };
    } catch (error) {
      trace[2] = stage("03_SESSION_PARSE", "FAILED", error.message);
    }
  } else {
    trace.push(stage("03_SESSION_PARSE", "SKIPPED", "Local/Session Storage에서 인증 키를 찾지 못함"));
  }

  trace.push(stage("04_COOKIE_SCAN", "RUNNING", "페이지 document.cookie와 브라우저 쿠키 저장소 조회"));
  const pageCookieState = cookieStateFromDocument(page?.documentCookies || []);
  if (pageCookieState) {
    trace[3] = stage("04_COOKIE_SCAN", "SUCCESS", "페이지에서 Supabase 인증 쿠키 " + pageCookieState.cookies.length + "개 확인 (document.cookie)");
    trace.push(stage("05_SESSION_PARSE", "SUCCESS", "인증 쿠키 조각 병합 및 Supabase 세션 구조 검증 통과"));
    return { state: pageCookieState, trace, diagnostics: {
      storage: page?.diagnostics || {},
      cookieNames: (page?.documentCookies || []).map(c=>c.name),
      cookieSource: "document.cookie"
    }};
  }
  let cookies = [];
  try {
    const byUrl = await chrome.cookies.getAll({ url: ORIGIN });
    const byDomain = await chrome.cookies.getAll({ domain: "xn--b20bo9bgx6cnga.com" });
    const map = new Map([...byUrl, ...byDomain].map(cookie => [cookie.name + "|" + cookie.domain + "|" + cookie.path, cookie]));
    cookies = [...map.values()];
    trace[3] = stage("04_COOKIE_SCAN", "SUCCESS", "브라우저 쿠키 API에서 " + cookies.length + "개 조회 (페이지 쿠키에서 세션 미확인)");
  } catch (error) {
    trace[3] = stage("04_COOKIE_SCAN", "FAILED", "쿠키 API 오류: " + (error?.message || "unknown"));
  }
  const cookieState = cookieStateFrom(cookies);
  if (cookieState) {
    trace.push(stage("05_SESSION_PARSE", "SUCCESS", "인증 쿠키 조각 병합 및 세션 구조 검증 통과"));
    return { state: cookieState, trace, diagnostics: {
      storage: page?.diagnostics || {},
      cookieNames: cookies.filter(c => /auth|supabase|^sb-/i.test(c.name)).map(c => c.name)
    }};
  }
  trace.push(stage("05_SESSION_PARSE", "FAILED", "저장소와 쿠키에서 유효한 Supabase 세션을 찾지 못함"));
  const diag = {
    storage: page?.diagnostics || {},
    cookieNames: cookies.filter(c => /auth|supabase|^sb-/i.test(c.name)).map(c => c.name)
  };
  throw Object.assign(new Error("유효한 로그인 세션을 찾지 못했습니다. 아래 단계별 진단을 확인하세요."), { trace, diagnostics: diag });
}

async function githubApi(path, token, options = {}) {
  const response = await fetch("https://api.github.com" + path, {
    ...options,
    headers: { Accept:"application/vnd.github+json", Authorization:"Bearer "+token,
      "X-GitHub-Api-Version":"2022-11-28", "Content-Type":"application/json", ...(options.headers||{}) }
  });
  if (!response.ok) {
    let message = "GitHub API HTTP " + response.status;
    try { const body=await response.json(); if(body.message) message += ": "+body.message; } catch {}
    throw new Error(message);
  }
  return response.status===204 ? null : response.json();
}
async function getToken() {
  const stored=await chrome.storage.local.get(["githubToken"]);
  return stored.githubToken||"";
}
async function connect(token) {
  const key=await githubApi("/repos/"+OWNER+"/"+REPO+"/actions/secrets/public-key",token);
  if(!key.key||!key.key_id) throw new Error("GitHub Secret 공개키 조회 실패");
  await chrome.storage.local.set({githubToken:token,connectedAt:Date.now()});
  return "GitHub 연결 및 Secret 권한 확인 완료. PAT는 확장 프로그램 저장소에 유지됩니다.";
}
async function loadSodium() {
  if(!sodiumPromise) sodiumPromise=(async()=>{await sodium.ready;return sodium;})();
  return sodiumPromise;
}

async function sync() {
  if(running) return {ok:false,message:"이미 동기화 중입니다."};
  running=true;
  const trace=[];
  let diagnostics={};
  try {
    trace.push(stage("00_PAT", "RUNNING", "저장된 GitHub PAT 확인"));
    const token=await getToken();
    if(!token) throw Object.assign(new Error("저장된 PAT가 없습니다. 확장 프로그램 저장소가 초기화됐을 수 있습니다."),{trace:[stage("00_PAT","FAILED","PAT 미저장")]});
    trace[0]=stage("00_PAT","SUCCESS","PAT 저장 확인(값은 표시하지 않음)");
    const result=await readSession();
    diagnostics=result.diagnostics||{};
    trace.push(...result.trace);
    trace.push(stage("06_SERIALIZE", "SUCCESS", "Playwright storageState 직렬화 완료"));
    const serialized=JSON.stringify(result.state);
    const digestBytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(serialized)));
    const digest=Array.from(digestBytes,v=>v.toString(16).padStart(2,"0")).join("");
    const saved=await chrome.storage.local.get(["lastDigest"]);
    if(saved.lastDigest===digest) {
      trace.push(stage("07_GITHUB_KEY","SKIPPED","동일한 세션 해시: Secret 변경 생략"));
      await chrome.storage.local.set({lastSyncAt:Date.now(),lastSyncStatus:"unchanged",lastTrace:trace});
      return {ok:true,message:"이미 최신 세션입니다. Secret 변경은 생략했습니다.",trace};
    }
    trace.push(stage("07_GITHUB_KEY","RUNNING","inven-auto Secret 공개키 조회"));
    const key=await githubApi("/repos/"+OWNER+"/"+REPO+"/actions/secrets/public-key",token);
    trace[trace.length-1]=stage("07_GITHUB_KEY","SUCCESS","공개키 조회 성공");
    trace.push(stage("08_ENCRYPT","RUNNING","libsodium sealed-box 암호화"));
    const sodiumApi=await loadSodium();
    const sealed=sodiumApi.crypto_box_seal(new TextEncoder().encode(serialized),sodiumApi.from_base64(key.key,sodiumApi.base64_variants.ORIGINAL));
    const encryptedValue=sodiumApi.to_base64(sealed,sodiumApi.base64_variants.ORIGINAL);
    if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/.test(encryptedValue))
      throw new Error("암호문 Base64 형식 검증 실패(표준 Base64로 변환되지 않음)");
    trace[trace.length-1]=stage("08_ENCRYPT","SUCCESS","GitHub 호환 표준 Base64 암호화 완료(평문 미전송)");
    trace.push(stage("09_SECRET_PUT","RUNNING","HAPPY_STORAGE_STATE_RAW 갱신 요청"));
    await githubApi("/repos/"+OWNER+"/"+REPO+"/actions/secrets/"+SECRET,token,{method:"PUT",body:JSON.stringify({encrypted_value:encryptedValue,key_id:key.key_id})});
    trace[trace.length-1]=stage("09_SECRET_PUT","SUCCESS","GitHub가 Secret 갱신 요청을 수락(HTTP 204)");
    await chrome.storage.local.set({lastDigest:digest,lastSyncAt:Date.now(),lastSyncStatus:"success",lastTrace:trace,lastDiagnostics:result.diagnostics||{}});
    trace.push(stage("10_COMPLETE","SUCCESS","Secret 갱신 완료"));
    await chrome.storage.local.set({lastTrace:trace});
    return {ok:true,message:"동기화 성공: inven-auto Secret 갱신 완료",trace};
  } catch(error) {
    const finalTrace=error?.trace ? [...trace,...error.trace] : [...trace];
    const active=[...finalTrace].reverse().find(item=>item.status==="RUNNING");
    if(active){active.status="FAILED";active.detail=error?.message||"처리 중 오류";}
    if(!finalTrace.some(item=>item.status==="FAILED")) finalTrace.push(stage("ERROR","FAILED",error?.message||"알 수 없는 오류"));
    const safeDiagnostics=error?.diagnostics||diagnostics;
    await chrome.storage.local.set({lastSyncAt:Date.now(),lastSyncStatus:"error",lastSyncError:error?.message||"알 수 없는 오류",lastTrace:finalTrace,lastDiagnostics:safeDiagnostics});
    return {ok:false,message:error?.message||"알 수 없는 오류",trace:finalTrace,diagnostics:safeDiagnostics};
  } finally {running=false;}
}

chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name===ALARM) void sync();});
chrome.runtime.onMessage.addListener((message,_sender,sendResponse)=>{
  (async()=>{
    if(message?.type==="CONNECT"){
      try{sendResponse({ok:true,message:await connect(message.token)});}
      catch(error){sendResponse({ok:false,message:"GitHub 연결 실패: "+error.message});}
      return;
    }
    if(message?.type==="SYNC"){sendResponse(await sync());return;}
    if(message?.type==="SITE_AUTH_CHANGED"){await chrome.alarms.create(ALARM,{delayInMinutes:0.5});sendResponse({ok:true});return;}
    if(message?.type==="STATUS"){
      const token=await getToken();
      const saved=await chrome.storage.local.get(["lastSyncAt","lastSyncStatus","lastSyncError","lastTrace"]);
      sendResponse({ok:true,connected:Boolean(token),message:token?"GitHub PAT 저장됨":"GitHub PAT 미연결",trace:saved.lastTrace||[]});
    }
  })();
  return true;
});