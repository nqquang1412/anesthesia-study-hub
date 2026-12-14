import {api,ev,call,port,mode,assert,sleep,socket} from './common.mjs'
import fs from 'node:fs'
const n=Number(process.argv[4]??1),out='target/ui21-w5p/evidence/'+mode+'-'+port+'.json'
const book=(await api('library_list_books')).find(b=>b.pageCount===530)
assert.equal(book.fileSha256,'cc6f84badad8d2ecf3cfe977db2a555c08e33419cd763c2214b830977be4feeb')
const bookId=book.id
const stage=async (page,open,zoom)=>ev('('+ (async (page,open,zoom,bookId)=>{
 const el=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s))
 const frame=()=>new Promise(r=>requestAnimationFrame(r))
 const now=()=>performance.now()
 const start=now()
 if(open)el('[data-library-book-card="'+bookId+'"] .book-cover-trigger').click()
 else {
  const input=el('.pdf-navigation input')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,String(page))
  input.dispatchEvent(new Event('input',{bubbles:true}))
  input.form.requestSubmit()
 }
 const images=()=>all('[data-page-canvas="'+(page-1)+'"] img')
 while(!images().length||!images()[0].src.includes('scale='+zoom)){
  if(now()-start>7000)throw Error('timeout '+page+' '+all('[data-page-canvas]').map(x=>x.dataset.pageCanvas)+' '+el('.pdf-navigation input')?.value)
  await frame()
 }
 const mounted=now()-start
 const a=images()[0]
 let retries=0
 const decode=async img=>{
  for(let i=0;;i++){
   try{await img.decode();return}
   catch(e){
    if(i>=40||!img.isConnected)throw Error('decode failed '+page+' '+img.isConnected+' '+img.naturalWidth+' '+img.src.split('/').pop())
    retries++; if(i>=2)await new Promise(r=>setTimeout(r,60))
    await frame()
   }
  }
 }
 await decode(a)
 const targetRetries=retries
 const decoded=now()-start
 await frame();await frame()
 let waitVisibility=0
 while(true){
  const view=el('.pdf-reader .ash-paper-surface').getBoundingClientRect(),bounds=a.getBoundingClientRect()
  if(a.isConnected&&bounds.top<view.bottom&&bounds.bottom>view.top&&bounds.left<view.right&&bounds.right>view.left&&el('.pdf-navigation input').value===String(page))break
  if(now()-start>9000)throw Error('offscreen '+[page,a.isConnected,bounds.top,bounds.bottom,view.top,view.bottom,el('.pdf-navigation input').value])
  await frame()
  waitVisibility++
 }
 const shown=now()-start
 const v=el('.pdf-reader .ash-paper-surface').getBoundingClientRect(),b=a.getBoundingClientRect()
 const onScreen=b.top<v.bottom&&b.bottom>v.top&&b.left<v.right&&b.right>v.left
 const current=el('.pdf-navigation input').value
 const want=page===1?2:3
 while(all('[data-page-canvas] img').length<want){
  if(now()-start>8000)throw Error('missing neighbours')
  await frame()
 }
 // Check the neighbours without pinning three 31 MB bitmaps at once in WebView.
 while(!all('[data-page-canvas] img').every(b=>b.complete&&b.naturalWidth===2448&&b.naturalHeight===3168)){
  if(now()-start>9000)throw Error('missing neighbours')
  await frame()
 }
 return {page,waitVisibility,retries,targetRetries,mounted,decoded,shown,all:now()-start,current,onScreen,w:a.naturalWidth,h:a.naturalHeight}
}).toString()+')('+JSON.stringify([page,open,zoom,bookId]).slice(1,-1)+')')
try{
 await call('Page.reload',{ignoreCache:true});await sleep(1500)
 if(await ev('!!document.querySelector("[data-testid=library-back-to-shelf-btn]")')){await ev('document.querySelector("[data-testid=library-back-to-shelf-btn]").click()');await sleep(600)}
 await ev('document.querySelectorAll(".sb-nav button")[2].click()');await sleep(900)
 const times=[]
 for(let i=0;i<n;i++){
  const zoom=1500
  await api('library_save_reading_position',{bookId,pageIndex:0,scrollOffsetPermille:0,zoomPermille:zoom})
  await call('Network.clearBrowserCache')
  const row=[]
  for(const page of [1,450,451,450]){
   const t=await stage(page,!row.length,zoom)
   console.log(i,page,t.shown,t.retries,t.waitVisibility)
   assert(t.onScreen && t.current===String(page)&&t.w===2448&&t.h===3168)
   row.push(t)
   await sleep(110)
  }
  times.push(row)
  await ev('document.querySelector("[data-testid=library-back-to-shelf-btn]").click()');await sleep(550)
  const metrics=await api('spike_get_pdf_metrics')
  if(i===0)console.log(metrics)
  fs.writeFileSync(out,JSON.stringify({metrics,times},null,1)+'\n')
 }
}finally{socket.close()}
