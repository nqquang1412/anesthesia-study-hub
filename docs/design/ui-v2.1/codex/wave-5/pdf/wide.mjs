import {api,ev,call,port,mode,assert,sleep,socket} from './common.mjs'
import fs from 'node:fs'
const d='target/ui21-w5p/evidence/'
const android=port==='9593'||port==='9573'
async function sample(){
 const css=e=>getComputedStyle(e)
 const rgba=s=>s.match(/[\d.]+/g).map(Number)
 const mix=([r,g,b,a=1],bg)=>[r,g,b].map((x,i)=>x*a+(1-a)*bg[i])
 function bg(e){
  if(!e)return [255,255,255]
  return mix(rgba(css(e).backgroundColor),bg(e.parentElement))
 }
 function l(c){return c.map(x=>x/255).reduce((s,x,i)=>s+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4),.05)}
 const ratio=(a,b)=>+(Math.max(l(a)/l(b),l(b)/l(a))).toFixed(3)
 const rows=[]
 for(const e of document.querySelectorAll('.pdf-toolbar :is(button,input,select),dialog.pdf-more[open] :is(button,input,select)')){
  const r=e.getBoundingClientRect()
  if(!r.width||e.disabled||!e.checkVisibility()||e.closest('dialog:not([open])')||!!e.closest('dialog')!==!!document.querySelector('dialog.pdf-more[open]'))continue
  e.focus({preventScroll:false})
  await new Promise(requestAnimationFrame)
  const p=e.getBoundingClientRect(),s=css(e),base=bg(e),outside=bg(e.parentElement)
  const border=mix(rgba(s.borderTopColor),base)
  rows.push({name:e.ariaLabel||e.title||e.innerText,pressed:e.getAttribute('aria-pressed'),field:e.matches('select,input'),w:p.width,h:p.height,hit:e.contains(document.elementFromPoint(p.x+p.width/2,p.y+p.height/2)),fg:ratio(mix(rgba(s.color),base),base),ring:ratio(mix(rgba(s.outlineColor),outside),outside),outline:s.outlineWidth,border:Math.min(ratio(border,base),ratio(border,outside)),surface:base,adjacent:outside,indicator:border})
 }
 return rows
}
try{
 await call('Emulation.setDeviceMetricsOverride',{width:1680,height:960,deviceScaleFactor:1,mobile:false}); await call('Page.reload');await sleep(1450)
 const b=(await api('library_list_books')).find(b=>b.pageCount===7)
 assert(b)
 await api('library_save_reading_position',{bookId:b.id,pageIndex:3,scrollOffsetPermille:0,zoomPermille:1000})
 await ev('document.querySelectorAll(".sb-nav button")[2].click()');await sleep(550)
 await ev('document.querySelector(\'[data-library-book-card="'+b.id+'"] .book-cover-trigger\').click()');await sleep(800)
 const attrs=await ev('[document.documentElement.dataset.theme,document.documentElement.dataset.surfaceMode]')
 console.log(attrs)
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',windowsVirtualKeyCode:9})
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',windowsVirtualKeyCode:9})
 const data=[]
 for(const [theme,surface] of [['dark','hybrid'],['light','hybrid'],['dark','uniform']]){
  for(const scale of [100,150,200]){
   await ev('for(const el of [document.documentElement,...document.querySelectorAll("[data-theme]")]) Object.assign(el.dataset,{theme:"'+theme+'",surfaceMode:"'+surface+'"});document.documentElement.style.fontSize="'+scale+'%"')
   await sleep(150)
   const read=()=>ev('('+sample+')()')
   const controls=await read();assert(controls.some(x=>x.pressed==="true"))
   if(android){
    await ev('document.querySelector(".pdf-actions [aria-haspopup]").click()');await sleep(260)
    controls.push(...await read())
    await ev('document.querySelector(".pdf-more[open] button[aria-label^=Đóng]").click()');await sleep(180)
   }
   const effective=await ev('[document.querySelector(".pdf-toolbar").closest("[data-theme]").dataset.theme,getComputedStyle(document.querySelector(".pdf-toolbar")).backgroundColor,getComputedStyle(document.querySelector(".pdf-reader .ash-paper-surface")).backgroundColor]')
   assert.equal(effective[0],theme)
   data.push({theme,surface,scale,controls,effective})
  }
 }
 fs.writeFileSync(d+mode+'-'+port+'.json',JSON.stringify(data,null,1)+'\n')
 const r=data.flatMap(x=>x.controls)
 console.log(r.length,Math.min(...r.map(x=>x.fg)),Math.min(...r.map(x=>x.ring)),Math.min(...r.filter(x=>x.field||x.pressed==='true').map(x=>x.border)),[...new Set(r.filter(x=>!x.hit||x.w<48||x.h<48||x.outline==='0px').map(x=>x.name))])
 console.log(data[0].controls.map(x=>[x.name,x.pressed,x.border,x.outline,x.w,x.h]))
}finally{await call('Emulation.clearDeviceMetricsOverride');await call('Page.reload');socket.close()}
