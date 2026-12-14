import fs from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const port=process.argv[2], mode=process.argv[3]||'trial';
assert(['9592','9596','9573','9593','9574','9594'].includes(port));
assert(/^[a-z0-9-]+$/i.test(mode));
const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()
const tab=tabs.find(t=>t.type==='page'&&t.url.includes('tauri.localhost'))
assert(tab,'QA webview missing')
const socket=new WebSocket(tab.webSocketDebuggerUrl.replace('localhost:', '127.0.0.1:'));
await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j})
let seq=0;const pending=new Map();
socket.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){const [r,j]=pending.get(m.id);pending.delete(m.id);if(m.error)j(Error(m.error.message));else r(m.result)}}
const call=(method,params={})=>new Promise((r,j)=>{pending.set(++seq,[r,j]);socket.send(JSON.stringify({id:seq,method,params}))})
const ev=async(expression)=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.exception?.value||"IPC");return result.result.value}
const click=async(sel)=>{await ev('document.querySelector('+JSON.stringify(sel)+').click()');await sleep(340)}
const api=(cmd,args={})=>ev('window.__TAURI_INTERNALS__.invoke('+JSON.stringify(cmd)+','+JSON.stringify(args)+')')
const {dataRoot} = await api('spike_get_runtime_info');
const expected={
  '9592':/ui21-w5p-app[/\\]data$/, '9596':/ui21-w5p-r1[/\\]data$/,
  '9593':/wfpdf\/files\/ash_data$/, '9573':/wfivefix\/files\/ash_data$/,
  '9594':/wfpdf\/files\/ash_data$/, '9574':/wfivefix\/files\/ash_data$/
};
assert(expected[port].test(dataRoot),'Wrong QA root');
export {call,ev,api,click,socket,port,sleep,mode,assert,dataRoot};
