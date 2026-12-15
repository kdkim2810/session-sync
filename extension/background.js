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
const isAuthName = name =>
  name === COOKIE || /^sb-ddgqoypogfcrkgceykzx-auth-token\.\d+$/.test(name);

function sessionFrom(cookies) {
  const found = cookies.filter(cookie => isAuthName(cookie.name));
  if (!found.length) {
    const names = cookies.filter(cookie => /auth|supabase|^sb-/i.test(cookie.name)).map(cookie => cookie.name);
    throw new Error(names.length
      ? "인증 쿠키 이름이 예상과 다릅니다. 감지된 이름: " + names.slice(0, 8).join(", ")
      : "사이트 쿠키를 찾지 못했습니다. 사이트 권한 또는 쿠키 접근을 확인해야 합니다.");
  }

  const whole = found.find(cookie => cookie.name === COOKIE);
  const chunks = found
    .filter(cookie => cookie.name !== COOKIE)
    .sort((a, b) => Number(a.name.split(".").pop()) - Number(b.name.split(".").pop()));

  if (whole && chunks.length) throw new Error("인증 쿠키 구성이 변경 중입니다.");
  if (!whole && chunks.some((cookie, index) => cookie.name !== COOKIE + "." + index)) {
    throw new Error("인증 쿠키 조각이 아직 완성되지 않았습니다.");
  }

  let raw = decodeURIComponent(whole ? whole.value : chunks.map(cookie => cookie.value).join(""));
  if (raw.startsWith("base64-")) {
    let encoded = raw.slice(7).replace(/-/g, "+").replace(/_/g, "/");
    encoded += "=".repeat((4 - encoded.length % 4) % 4);
    raw = new TextDecoder().decode(Uint8Array.from(atob(encoded), char => char.charCodeAt(0)));
  }

  const session = JSON.parse(raw);
  if (!session.access_token || !session.refresh_token || !session.user?.id) {
    throw new Error("로그인 세션 검증에 실패했습니다.");
  }

  return {
    cookies: found.map(cookie => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      expires: cookie.session ? -1 : cookie.expirationDate,
      httpOnly: cookie.httpOnly,
      secure: cookie.secure,
      sameSite: ({ strict: "Strict", lax: "Lax", no_restriction: "None" })[cookie.sameSite] || "Lax"
    })),
    origins: []
  };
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
    try {
      const body = await response.json();
      if (body.message) message += ": " + body.message;
    } catch {}
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

async function getToken() {
  const stored = await chrome.storage.local.get(["githubToken"]);
  return stored.githubToken || "";
}

async function connect(token) {
  const key = await githubApi(
    "/repos/" + OWNER + "/" + REPO + "/actions/secrets/public-key",
    token
  );
  if (!key.key || !key.key_id) throw new Error("GitHub 공개키를 가져오지 못했습니다.");
  await chrome.storage.local.set({ githubToken: token, connectedAt: Date.now() });
  return "GitHub 연결 확인 완료. 로그인 세션 변경을 자동 감지합니다.";
}

async function loadSodium() {
  if (!sodiumPromise) {
    sodiumPromise = (async () => {
      await sodium.ready;
      return sodium;
    })();
  }
  return sodiumPromise;
}

async function readStableSession() {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const cookies = await chrome.cookies.getAll({ domain: "xn--b20bo9bgx6cnga.com" });
      return sessionFrom(cookies);
    } catch (error) {
      lastError = error;
      await sleep(1200);
    }
  }
  throw lastError || new Error("세션을 읽지 못했습니다.");
}

async function sync() {
  if (running) return { ok: false, message: "이미 동기화 중입니다." };
  running = true;

  try {
    const token = await getToken();
    if (!token) throw new Error("먼저 GitHub PAT를 연결하세요.");

    const state = await readStableSession();
    const serialized = JSON.stringify(state);
    const digestBytes = new Uint8Array(await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(serialized)
    ));
    const digest = Array.from(digestBytes, value => value.toString(16).padStart(2, "0")).join("");

    const saved = await chrome.storage.local.get(["lastDigest"]);
    if (saved.lastDigest === digest) {
      await chrome.storage.local.set({ lastSyncAt: Date.now(), lastSyncStatus: "unchanged" });
      return { ok: true, message: "이미 최신 세션입니다. Secret 변경은 생략했습니다." };
    }

    const key = await githubApi(
      "/repos/" + OWNER + "/" + REPO + "/actions/secrets/public-key",
      token
    );
    const sodium = await loadSodium();
    const sealed = sodium.crypto_box_seal(
      new TextEncoder().encode(serialized),
      sodium.from_base64(key.key, sodium.base64_variants.ORIGINAL)
    );

    await githubApi(
      "/repos/" + OWNER + "/" + REPO + "/actions/secrets/" + SECRET,
      token,
      {
        method: "PUT",
        body: JSON.stringify({
          encrypted_value: sodium.to_base64(sealed),
          key_id: key.key_id
        })
      }
    );

    await chrome.storage.local.set({
      lastDigest: digest,
      lastSyncAt: Date.now(),
      lastSyncStatus: "success"
    });
    return {
      ok: true,
      message: "동기화 성공! 운영 저장소 Secret이 갱신됐습니다.\n" + new Date().toLocaleString()
    };
  } catch (error) {
    await chrome.storage.local.set({
      lastSyncAt: Date.now(),
      lastSyncStatus: "error",
      lastSyncError: error?.message || "알 수 없는 오류"
    });
    return { ok: false, message: "동기화 실패: " + (error?.message || "알 수 없는 오류") };
  } finally {
    running = false;
  }
}

chrome.cookies.onChanged.addListener(info => {
  if (info.cookie?.domain?.endsWith("xn--b20bo9bgx6cnga.com") && isAuthName(info.cookie.name)) {
    chrome.alarms.create(ALARM, { delayInMinutes: 0.5 });
  }
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM) void sync();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === "CONNECT") {
      try {
        sendResponse({ ok: true, message: await connect(message.token) });
      } catch (error) {
        sendResponse({ ok: false, message: "연결 실패: " + error.message });
      }
      return;
    }

    if (message?.type === "SYNC") {
      sendResponse(await sync());
      return;
    }

    if (message?.type === "STATUS") {
      const token = await getToken();
      const stored = await chrome.storage.local.get(["lastSyncAt", "lastSyncStatus", "lastSyncError"]);
      sendResponse({
        ok: true,
        connected: Boolean(token),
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
