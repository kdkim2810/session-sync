('use strict');

const AUTH_KEY = /^sb-[a-z0-9-]+-auth-token(?:\.\d+)?$/i;
let lastFingerprint = "";

function scanStorage(storage, label) {
  const entries = [];
  const keys = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      if (!name) continue;
      if (/auth|supabase|session|token|^sb-/i.test(name)) keys.push(name);
      if (AUTH_KEY.test(name)) {
        const value = storage.getItem(name);
        if (value) entries.push({ name, value, source: label });
      }
    }
    return { entries, keys, readable: true };
  } catch (error) {
    return { entries, keys, readable: false, error: String(error?.name || "StorageAccessError") };
  }
}

function readDocumentCookies() {
  try {
    return document.cookie.split(";").map(part => part.trim().split("=")[0]).filter(Boolean);
  } catch { return []; }
}

function collectDiagnostics() {
  const local = scanStorage(localStorage, "localStorage");
  const session = scanStorage(sessionStorage, "sessionStorage");
  let indexedDbNames = [];
  try {
    if (indexedDB.databases) indexedDbNames = [];
  } catch {}
  return {
    entries: [...local.entries, ...session.entries],
    diagnostics: {
      page: location.origin,
      readyState: document.readyState,
      localStorageReadable: local.readable,
      localStorageCandidateKeys: local.keys,
      sessionStorageReadable: session.readable,
      sessionStorageCandidateKeys: session.keys,
      documentCookieNames: readDocumentCookies(),
      indexedDbApiAvailable: typeof indexedDB !== "undefined",
      indexedDbNamesAvailable: typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function",
      indexedDbNames
    }
  };
}

function fingerprint(entries) {
  return entries.map(entry => entry.name + ":" + entry.value).join("|");
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "READ_AUTH_STORAGE" || message?.type === "DIAGNOSTICS") {
    try {
      const result = collectDiagnostics();
      sendResponse({ ...result, ok: true });
    } catch (error) {
      sendResponse({ ok: false, entries: [], diagnostics: { fatal: String(error?.name || "ContentScriptError") } });
    }
  }
});

function checkForAuthChange() {
  const { entries } = collectDiagnostics();
  const next = fingerprint(entries);
  if (lastFingerprint && next !== lastFingerprint) {
    chrome.runtime.sendMessage({ type: "SITE_AUTH_CHANGED" }).catch(() => {});
  }
  lastFingerprint = next;
}

checkForAuthChange();
setInterval(checkForAuthChange, 3000);
window.addEventListener("storage", checkForAuthChange);
)