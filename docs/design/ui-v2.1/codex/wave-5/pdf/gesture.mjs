import {api,ev,call,port,assert,sleep,socket} from './common.mjs'
import fs from 'node:fs'
try{
 if(await ev('!!document.querySelector("[data-testid=library-back-to-shelf-btn]")')){await ev('document.querySelector("[data-testid=library-back-to-shelf-btn]").click()');await sleep(750)}
 const book=(await api('library_list_books')).find(b=>b.pageCount===7)
 await api('library_save_reading_position',{bookId:book.id,pageIndex:3,scrollOffsetPermille:0,zoomPermille:1000})
 await ev('document.querySelectorAll(".sb-nav button")[2].click()');await sleep(700)
 if(await ev('!!document.querySelector("[data-testid=library-back-to-shelf-btn]")')){
  await ev('document.querySelector("[data-testid=library-back-to-shelf-btn]").click()')
  await sleep(600)
 }
 await ev('document.querySelector(\'[data-library-book-card="'+book.id+'"] .book-cover-trigger\').click()');await sleep(1200)
 const state=()=>ev('('+ (async ()=>{
  const el=document.querySelector('.pdf-reader'), page=el.querySelector('.pdf-navigation input').value
  const all=[...el.querySelectorAll('[data-page-canvas] img')]
  for(const b of all){if(!b.complete||!b.naturalWidth)throw Error('missing pixels');let ok=false
   for(let i=0;i<6;i++) {
    try{await b.decode();ok=true;break}catch{await new Promise(r=>setTimeout(r,120))}
   }
   if(!ok)throw Error('decode failed: '+b.src.split('/').pop())}
  const rect=el.querySelector('.ash-paper-surface').getBoundingClientRect()
  return {x:rect.x+rect.width/2,y:rect.y+rect.height*.35,page,scale:+el.dataset.scalePermille,urls:all.map(b=>b.src.split('/').pop())}
 }).toString()+')()')
 const before=await state()
 assert.equal(before.page,'4');assert.equal(before.scale,1000)
 if(port==='9593'){
  for(const distance of [40,49,65,80,84]){
   await call('Input.dispatchTouchEvent',{type:distance===40?'touchStart':'touchMove',touchPoints:[{x:before.x-distance,y:before.y,id:1},{x:before.x+distance,y:before.y,id:2}]})
   await sleep(40)
  }
  await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
 }else{
  for(let i=0;i<10;i++)await call('Input.dispatchMouseEvent',{type:'mouseWheel',x:before.x,y:before.y,modifiers:2,deltaX:0,deltaY:-120})
 }
 await sleep(4400)
 const after=await state()
 console.log(before,after)
 assert.equal(after.page,'4');assert(after.scale>=1750)
 assert.equal(after.urls.length,12)
 assert(after.urls.every(url=>url.includes('scale='+after.scale+'&tile=')))
 await ev('document.querySelector("[data-testid=library-back-to-shelf-btn]").click()');await sleep(650)
 const {zoomPermille,pageIndex}=await api('library_get_reading_position',{bookId:book.id})
 assert.equal(zoomPermille,after.scale);assert.equal(pageIndex,3)
 fs.writeFileSync('target/ui21-w5p/evidence/gesture-'+port+'.json',JSON.stringify({before,after,pageIndex,zoomPermille},null,1)+'\n')
}finally{socket.close()}
