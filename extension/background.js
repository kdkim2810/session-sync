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

function decodeSession(value) {
  let raw = value;
  if (raw.startsWith("base64-")) {
    let encoded = raw.slice(7).replace(/-/g, "+").replace(/_/g, "/");
    encoded += "=".repeat((4 - encoded.length % 4) % 4);
    raw = new TextDecoder().decode(Uint8Array.from(atob(encoded), char => char.charCodeAt(0)));
  }
  const session = JSON.parse(raw);
  if (!session.access_token || !session.refresh_token || !session.user?.id) {
    throw new Error("로그인 세션 검증에 실패했습니다.");
  }
  return session;
}

function storageStateFrom(entries) {
  const auth = entries.find(entry => /^sb-[a-z0-9-]+-auth-token$/i.test(entry.name));
  if (!auth) throw new Error("사이트 Local Storage에서 Supabase 인증 세션을 찾지 못했습니다.");
  decodeSession(auth.value);
  return {
    cookies: [],
    origins: [{
      origin: ORIGIN,
      localStorage: entries.map(entry => ({ name: entry.name, value: entry.value }))
    }]
  };
}

function cookieStateFrom(cookies) {
  const found = cookies.filter(cookie =>
    cookie.name === COOKIE || new RegExp("^" + COOKIE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\.\\d+$").test(cookie.name)
  );
  if (!found.length) return null;
  const whole = found.find(cookie => cookie.name === COOKIE);
  const chunks = found.filter(cookie => cookie.name !== COOKIE)
    .sort((a, b) => Number(a.name.split(".").pop()) - Number(b.name.split(".").pop()));
  if (whole && chunks.length) throw new Error("인증 쿠키 구성이 변경 중입니다.");
  if (!whole && chunks.some((cookie, index) => cookie.name !== COOKIE + "." + index)) {
    throw new Error("인증 쿠키 조각이 아직 완성되지 않았습니다.");
  }
  const raw = decodeURIComponent(whole ? whole.value : chunks.map(cookie => cookie.value).join(""));
  decodeSession(raw);
  return {
    cookies: found.map(cookie => ({
      name: cookie.name, value: cookie.value, domain: cookie.domain, path: cookie.path,
      expires: cookie.session ? -1 : cookie.expirationDate, httpOnly: cookie.httpOnly,
      secure: cookie.secure,
      sameSite: ({ strict: "Strict", lax: "Lax", no_restriction: "None" })[cookie.sameSite] || "Lax"
    })),
    origins: []
  };
}

async function readSession() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs[0];
  if (!tab?.id || !tab.url?.startsWith(ORIGIN)) {
    throw new Error("해피대낙 로그인 탭을 활성화한 뒤 다시 동기화하세요.");
  }
  let contentError;
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "READ_AUTH_STORAGE" });
    if (response?.entries?.length) return storageStateFrom(response.entries);
    contentError = response?.error;
  } catch {
    contentError = "페이지에 확장 프로그램이 아직 적용되지 않았습니다. 해피대낙 탭을 새로고침하세요.";
  }

  const cookies = await chrome.cookies.getAll({ domain: "xn--b20bo9bgx6cnga.com" });
  const cookieState = cookieStateFrom(cookies);
  if (cookieState) return cookieState;
  if (contentError) throw new Error(contentError);
  const candidates = cookies.filter(cookie => /auth|supabase|^sb-/i.test(cookie.name)).map(cookie => cookie.name);
  if (candidates.length) {
    throw new Error("인증 쿠키 이름이 예상과 다릅니다. 감지된 이름: " + candidates.slice(0, 8).join(", "));
  }
  throw new Error("Local Storage와 쿠키에서 인증 세션을 찾지 못했습니다. 로그인 상태와 사이트 탭 새로고침을 확인하세요.");
}

async function githubApi(path, token, options = {}) {
  const response = await fetch("https://api.github.com" + path, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + token,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    let message = "GitHub API 오류 (" + response.status + ")";
    try { const body = await response.json(); if (body.message) message += ": " + body.message; } catch {}
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

async function getToken() {
  const stored = await chrome.storage.local.get(["githubToken"]);
  return stored.githubToken || "";
}

async function connect(token) {
  const key = await githubApi("/repos/" + OWNER + "/" + REPO + "/actions/secrets/public-key", token);
  if (!key.key || !key.key_id) throw new Error("GitHub 공개키를 가져오지 못했습니다.");
  await chrome.storage.local.set({ githubToken: token, connectedAt: Date.now() });
  return "GitHub 연결 확인 완료. 로그인 세션 변경을 자동 감지합니다.";
}

async function loadSodium() {
  if (!sodiumPromise) sodiumPromise = (async () => { await sodium.ready; return sodium; })();
  return sodiumPromise;
}

async function sync() {
  if (running) return { ok: false, message: "이미 동기화 중입니다." };
  running = true;
  try {
    const token = await getToken();
    if (!token) throw new Error("먼저 GitHub PAT를 연결하세요.");
    const state = await readSession();
    const serialized = JSON.stringify(state);
    const digestBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized)));
    const digest = Array.from(digestBytes, value => value.toString(16).padStart(2, "0")).join("");
    const saved = await chrome.storage.local.get(["lastDigest"]);
    if (saved.lastDigest === digest) {
      await chrome.storage.local.set({ lastSyncAt: Date.now(), lastSyncStatus: "unchanged" });
      return { ok: true, message: "이미 최신 세션입니다. Secret 변경은 생략했습니다." };
    }
    const key = await githubApi("/repos/" + OWNER + "/" + REPO + "/actions/secrets/public-key", token);
    const sodiumApi = await loadSodium();
    const sealed = sodiumApi.crypto_box_seal(new TextEncoder().encode(serialized),
      sodiumApi.from_base64(key.key, sodiumApi.base64_variants.ORIGINAL));
    await githubApi("/repos/" + OWNER + "/" + REPO + "/actions/secrets/" + SECRET, token, {
      method: "PUT",
      body: JSON.stringify({ encrypted_value: sodiumApi.to_base64(sealed), key_id: key.key_id })
    });
    await chrome.storage.local.set({ lastDigest: digest, lastSyncAt: Date.now(), lastSyncStatus: "success" });
    return { ok: true, message: "동기화 성공! 운영 저장소 Secret이 갱신됐습니다.\n" + new Date().toLocaleString() };
  } catch (error) {
    await chrome.storage.local.set({ lastSyncAt: Date.now(), lastSyncStatus: "error", lastSyncError: error?.message || "알 수 없는 오류" });
    return { ok: false, message: "동기화 실패: " + (error?.message || "알 수 없는 오류") };
  } finally { running = false; }
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM) void sync();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === "CONNECT") {
      try { sendResponse({ ok: true, message: await connect(message.token) }); }
      catch (error) { sendResponse({ ok: false, message: "연결 실패: " + error.message }); }
      return;
    }
    if (message?.type === "SYNC") { sendResponse(await sync()); return; }
    if (message?.type === "SITE_AUTH_CHANGED") {
      await chrome.alarms.create(ALARM, { delayInMinutes: 0.5 });
      sendResponse({ ok: true });
      return;
    }
    if (message?.type === "STATUS") {
      const token = await getToken();
      const stored = await chrome.storage.local.get(["lastSyncAt", "lastSyncStatus", "lastSyncError"]);
      sendResponse({
        ok: true, connected: Boolean(token),
        message: token
          ? "GitHub 연결됨. 로그인 세션 변경을 자동 감지합니다.\n마지막 동기화: " +
            (stored.lastSyncAt ? new Date(stored.lastSyncAt).toLocaleString() : "아직 없음") +
            (stored.lastSyncStatus === "error" ? "\n최근 오류: " + stored.lastSyncError : "")
          : "GitHub PAT를 연결하세요."
      });
    }
  })();
  return true;
});
