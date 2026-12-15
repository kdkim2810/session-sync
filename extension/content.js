'use strict';

const AUTH_KEY = /^sb-[a-z0-9-]+-auth-token$/i;
let lastFingerprint = "";

function readAuthEntries() {
  const entries = [];
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i);
    if (name && AUTH_KEY.test(name)) {
      const value = localStorage.getItem(name);
      if (value) entries.push({ name, value });
    }
  }
  return entries;
}

function fingerprint(entries) {
  return entries.map(entry => entry.name + ":" + entry.value).join("|");
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "READ_AUTH_STORAGE") {
    try {
      const entries = readAuthEntries();
      sendResponse({ entries });
    } catch {
      sendResponse({ entries: [], error: "해피대낙 Local Storage를 읽지 못했습니다." });
    }
  }
});

function checkForAuthChange() {
  const entries = readAuthEntries();
  const next = fingerprint(entries);
  if (lastFingerprint && next !== lastFingerprint) {
    chrome.runtime.sendMessage({ type: "SITE_AUTH_CHANGED" }).catch(() => {});
  }
  lastFingerprint = next;
}

checkForAuthChange();
setInterval(checkForAuthChange, 3000);
window.addEventListener("storage", checkForAuthChange);
