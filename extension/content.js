'use strict';

const AUTH_KEY = /^sb-[a-z0-9-]+-auth-token(?:\\.\\d+)?$/i;
let lastFingerprint = "";

function scanStorage(storage, label) {
  const entries = [], keys = [];
  try {
    for (let i=0;i<storage.length;i++) {
      const name=storage.key(i);
      if(!name) continue;
      if(/auth|supabase|session|token|^sb-/i.test(name)) keys.push(name);
      if(AUTH_KEY.test(name)) {
        const value=storage.getItem(name);
        if(value) entries.push({name,value,source:label});
      }
    }
    return {entries,keys,readable:true};
  } catch(error) {
    return {entries,keys,readable:false,error:String(error?.name||"StorageAccessError")};
  }
}

function readDocumentCookies() {
  try {
    return document.cookie.split(";").map(part=>{
      const index=part.indexOf("=");
      if(index<1) return null;
      return {name:part.slice(0,index).trim(),value:part.slice(index+1).trim()};
    }).filter(item=>item&&AUTH_KEY.test(item.name)&&item.value);
  } catch { return []; }
}

function collectDiagnostics() {
  const local=scanStorage(localStorage,"localStorage");
  const session=scanStorage(sessionStorage,"sessionStorage");
  const documentCookies=readDocumentCookies();
  let cookieNames=[];
  try { cookieNames=document.cookie.split(";").map(x=>x.trim().split("=")[0]).filter(Boolean); } catch {}
  return {
    entries:[...local.entries,...session.entries],
    documentCookies,
    diagnostics:{
      page:location.origin,readyState:document.readyState,
      localStorageReadable:local.readable,localStorageCandidateKeys:local.keys,
      sessionStorageReadable:session.readable,sessionStorageCandidateKeys:session.keys,
      documentCookieNames:cookieNames,
      matchingDocumentCookieNames:documentCookies.map(item=>item.name),
      indexedDbApiAvailable:typeof indexedDB!=="undefined",
      indexedDbNamesAvailable:typeof indexedDB!=="undefined"&&typeof indexedDB.databases==="function"
    }
  };
}

function fingerprint(snapshot) {
  return [...snapshot.entries,...snapshot.documentCookies]
    .map(e=>e.name+":"+e.value).join("|");
}

chrome.runtime.onMessage.addListener((message,_sender,sendResponse)=>{
  if(message?.type==="READ_AUTH_STORAGE"||message?.type==="DIAGNOSTICS"){
    try {sendResponse({...collectDiagnostics(),ok:true});}
    catch(error){sendResponse({ok:false,entries:[],documentCookies:[],diagnostics:{fatal:String(error?.name||"ContentScriptError")}});}
  }
});

function checkForAuthChange(){
  const snapshot=collectDiagnostics(),next=fingerprint(snapshot);
  if(lastFingerprint&&next!==lastFingerprint)
    chrome.runtime.sendMessage({type:"SITE_AUTH_CHANGED"}).catch(()=>{});
  lastFingerprint=next;
}
checkForAuthChange();
setInterval(checkForAuthChange,3000);
window.addEventListener("storage",checkForAuthChange);
