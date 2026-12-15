'use strict';
const $=id=>document.getElementById(id);
function renderTrace(trace) {
  const box=$("trace");
  box.replaceChildren();
  for(const item of trace||[]) {
    const line=document.createElement("div");
    line.className="step "+(item.status||"");
    line.textContent=(item.status==="SUCCESS"?"✓":item.status==="FAILED"?"✕":item.status==="RUNNING"?"…":"–")+" "+item.name+" · "+item.detail;
    box.appendChild(line);
  }
}
async function refresh(){
  try{
    const result=await chrome.runtime.sendMessage({type:"STATUS"});
    $("status").textContent=result?.message||"상태 조회 실패";
    renderTrace(result?.trace);
  }catch(error){$("status").textContent="확장 프로그램 백그라운드 응답 오류: "+error.message;}
}
$("connect").addEventListener("click",async()=>{
  const token=$("token").value.trim();
  if(!token){$("status").textContent="PAT를 입력하세요.";return;}
  $("status").textContent="GitHub PAT 및 Secret 권한 확인 중…";
  try{
    const result=await chrome.runtime.sendMessage({type:"CONNECT",token});
    $("status").textContent=result.message||"처리 완료";
    if(result.ok)$("token").value="";
    refresh();
  }catch(error){$("status").textContent="연결 요청 실패: "+error.message;}
});
$("sync").addEventListener("click",async()=>{
  $("status").textContent="단계별 진단 및 동기화 실행 중…";
  $("trace").replaceChildren();
  try{
    const result=await chrome.runtime.sendMessage({type:"SYNC"});
    $("status").textContent=(result.ok?"성공: ":"실패: ")+result.message;
    renderTrace(result.trace);
    if(result.diagnostics)$("diagnostics").textContent=JSON.stringify(result.diagnostics,null,2);
  }catch(error){$("status").textContent="확장 프로그램 응답 오류: "+error.message;}
});
$("copy").addEventListener("click",async()=>{
  const report={status:$("status").textContent,steps:[...$("trace").children].map(x=>x.textContent),diagnostics:$("diagnostics").textContent};
  try{await navigator.clipboard.writeText(JSON.stringify(report,null,2));$("copy").textContent="진단 복사 완료";}catch{$("copy").textContent="복사 실패: 화면 내용을 선택해 복사하세요";}
});
refresh();