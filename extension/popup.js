'use strict';

const $ = id => document.getElementById(id);

async function refresh() {
  const result = await chrome.runtime.sendMessage({ type: "STATUS" });
  $("status").textContent = result?.message || "상태를 불러오지 못했습니다.";
  if (result?.connected) $("token").placeholder = "GitHub 연결됨 (토큰은 표시되지 않음)";
}

$("connect").addEventListener("click", async () => {
  const token = $("token").value.trim();
  if (!token) {
    $("status").textContent = "PAT를 입력하세요.";
    return;
  }
  $("status").textContent = "GitHub 권한 확인 중…";
  const result = await chrome.runtime.sendMessage({ type: "CONNECT", token });
  $("status").textContent = result.message || "처리 완료";
  if (result.ok) $("token").value = "";
});

$("sync").addEventListener("click", async () => {
  $("status").textContent = "현재 로그인 세션 확인 및 동기화 중…";
  const result = await chrome.runtime.sendMessage({ type: "SYNC" });
  $("status").textContent = result.message || "처리 완료";
});

refresh();
