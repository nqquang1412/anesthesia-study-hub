import {spawn} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
export const root=new URL('../',import.meta.url);
export async function run(task){
 const chrome=[process.env.CHROME_BIN,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>p&&existsSync(p));
 if(!chrome)throw Error('Cần CHROME_BIN');
 const profile=await mkdtemp(join(tmpdir(),'ash-ui-audit-'));
 const app=spawn(chrome,['--headless=new','--disable-background-networking','--no-first-run','--no-default-browser-check','--no-proxy-server','--disable-sync','--disable-extensions','--disable-gpu','--remote-debugging-pipe','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe'],windowsHide:true});
 let seq=0,part='',sessionId;
 const pending=new Map(),errors=[];
 app.stdio[4].setEncoding('utf8');
 app.stdio[4].on('data',chunk=>{
   const lines=(part+chunk).split('\0');part=lines.pop();
   for(const l of lines){
    const {id,method,result,error,params}=JSON.parse(l);
    if(method==='Runtime.exceptionThrown')errors.push(params.exceptionDetails.exception?.description);
    const p=pending.get(id); if(p){pending.delete(id);if(error)p.reject(Error(error.message));else p.resolve(result)}
   }
 });
 const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;pending.set(id,{resolve,reject});
    app.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
 });
 const js=async expression=>{
    const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
    if(r.exceptionDetails)throw Error(expression+': '+r.exceptionDetails.exception?.description);
    return r.result.value
 };
 const size=(width,height,deviceScaleFactor=1)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:false});
 const paint=()=>js('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))');
 const shot=async(file)=>{await paint();const {data}=await send('Page.captureScreenshot',{format:'png'});await writeFile(new URL(file,root),Buffer.from(data,'base64'))};
 const load=async file=>{
    const url=new URL(file,root).href;
    const r=await send('Page.navigate',{url});if(r.errorText)throw Error(r.errorText);
    for(let i=0;i<100;i++){if(await js('location.href==='+JSON.stringify(url)+' && document.readyState==="complete"'))return paint();await new Promise(r=>setTimeout(r,25))}
    throw Error(url)
 };
 const exit=new Promise(resolve=>app.once('exit',resolve));
 try{
   console.log((await send('Browser.getVersion')).product);
   const {targetId}=await send('Target.createTarget',{url:'about:blank'});
   sessionId=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
   await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
   await send('Network.setBlockedURLs',{urls:['http://*','https://*']});
   await task({js,send,paint,size,shot,load,errors});
   if(errors.length)throw Error(errors.join('\n'));
 }finally{sessionId=undefined;void send('Browser.close');await exit;await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:300})}
}
