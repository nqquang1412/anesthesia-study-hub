import {run,root} from './browser.mjs';
import {readFile} from 'node:fs/promises';
const names=(await readFile(new URL('evidence/baseline.csv',root),'utf8')).trim().split(/\r?\n/).slice(1).map(l=>l.split(',')[0]);
await run(async({js,load,size,shot})=>{
 await load('evidence/gallery.mjs');
 for(let [k,start,end,cols,h] of [['mobile',0,16,8,434],['wide',16,46,5,204],['flows',46,76,5,204],['sizes',76,101,5,223],['small',101,120,5,223]]){
  await size(1500,Math.ceil((end-start)/cols)*h);
  const html=names.slice(start,end).map((n,i)=>'<div><img src="../../../../review/ui-ux-audit/'+n+'"><br>'+(start+i+1)+' '+n.replace(/^(and-emu-|win-1280x820-light-|win-)/,'').slice(0,-4)+'</div>').join('');
  await js('document.body.innerHTML='+JSON.stringify('<style>body{margin:0;font:11px Arial;display:grid;grid-template-columns:repeat('+cols+',1fr);text-align:center;background:#ddd} div{height:'+h+'px} img{width:'+(1500/cols-4)+'px;height:'+(h-22)+'px;object-fit:contain}</style>'+html));
  await js('Promise.all([...document.images].map(i=>i.decode())).then(()=>1)');
  await shot('evidence/'+k+'.png');
 }
})
