// Pure session parsing, kept free of browser APIs so it can be tested in Node.
export const ORIGIN = "https://www.xn--b20bo9bgx6cnga.com";

function decodeBase64(value) {
  let encoded = value.slice(7).replace(/-/g, "+").replace(/_/g, "/");
  encoded += "=".repeat((4 - encoded.length % 4) % 4);
  return new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
}

export function parseSessionValue(value) {
  let raw = value;
  if (raw.startsWith("base64-")) raw = decodeBase64(raw);
  const parsed = JSON.parse(raw);
  const candidates = [parsed, parsed?.currentSession, parsed?.session, parsed?.data?.session];
  const session = candidates.find(item => item?.access_token && item?.refresh_token && item?.user?.id);
  if (!session) throw new Error("세션 값은 발견했지만 access_token / refresh_token / user.id 구조가 아닙니다.");
  return session;
}

export function groupAuthEntries(entries) {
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

export function storageStateFrom(entries) {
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

export function cookieStateFromDocument(entries) {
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

export function cookieStateFrom(cookies) {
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
