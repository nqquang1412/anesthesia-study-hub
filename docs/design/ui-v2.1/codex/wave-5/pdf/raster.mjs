import {api,ev,call,port,mode,assert,sleep,socket} from './common.mjs'
import fs from 'node:fs'
const {booksDir}=await api('spike_get_runtime_info')
const n=Number(process.argv[4]??1),out='target/ui21-w5p/evidence/'+mode+'-'+port+'.json'
const path=booksDir+'/bench.pdf'
const times=[]
const render=async (bookId,index,scale,repeat=0)=>{
 const url='https://ashpdf.localhost/render/'+bookId+'/'+index+'?scale='+scale+'&sample='+repeat
 const r=await ev('('+(async url=>{
   const start=performance.now(),img=new Image()
   img.src=url
   let retries=0
   for(;;){
    try{await img.decode();break}
    catch(e){
     if(++retries>40||img.complete&&!img.naturalWidth)throw Error('decode failed '+img.naturalWidth)
     if(retries>2)await new Promise(r=>setTimeout(r,60)); await new Promise(r=>requestAnimationFrame(r))
    }
   }
   return {retries,ms:performance.now()-start,w:img.naturalWidth,h:img.naturalHeight}
 }).toString()+')('+JSON.stringify(url)+')')
 assert.equal(r.w,1632*scale/1000)
 assert.equal(r.h,2112*scale/1000)
 if(r.retries)console.log("raster retries",index,scale,r.retries);return +r.ms.toFixed(3)
}
try{
 await ev('document.querySelectorAll(".sb-nav button")[0].click()');await sleep(600)
 for(const b of await api('library_list_books'))await api('library_close_book',{bookId:b.id})
 await call('Network.enable')
 await call('Network.setCacheDisabled',{cacheDisabled:true})
 const hashes={}
 for(let i=0;i<n;i++){
  const {openMs,bookId,pageCount}=await api('spike_open_pdf_path',{path})
  assert.equal(pageCount,530)
  try{
   const row={open:openMs}
   for(const [name,page,scale,rep] of [['first',0,1500],['hit',0,1500,1],['jump',449,1000],['large',449,1500],['equiv1',0,750],['equiv450',449,750],['equiv451',450,500]]){
    row[name]=await render(bookId,page,scale,rep)
   }
   const m=await api('spike_get_pdf_metrics')
   assert.equal(m.tile_cache_entries,6)
   assert(m.tile_cache_bytes<96*1024*1024)
   row.bytes=m.tile_cache_bytes
   if(i===n-1){
    const t=await api('spike_get_page_text_layout',{bookId,pageIndex:449})
    assert(t.spans.map(s=>s.text).join('').includes('450'))
    for(const [page,scale] of [[0,1500],[449,1000],[449,1500],[450,500]]){
     const url='https://ashpdf.localhost/render/'+bookId+'/'+page+'?scale='+scale
     hashes[page+'-'+scale]=await ev('('+(async url=>{
      const buf=await (await fetch(url)).arrayBuffer()
      const bitmap=await createImageBitmap(new Blob([buf],{type:'image/png'}))
      const canvas=new OffscreenCanvas(bitmap.width,bitmap.height)
      const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close()
      const data=ctx.getImageData(0,0,canvas.width,canvas.height).data
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).map(x=>x.toString(16).padStart(2,'0')).join('')
     }).toString()+')('+JSON.stringify(url)+')')
    }
   }
   times.push(row)
  }finally{await api('spike_close_book',{bookId})}
  assert.deepEqual(await api('spike_get_pdf_metrics'),{open_doc_count:0,tile_cache_entries:0,tile_cache_bytes:0})
 }
 console.log(times[0],hashes)
 fs.writeFileSync(out,JSON.stringify({hashes,times},null,1)+'\n')
}finally{
 await call('Network.setCacheDisabled',{cacheDisabled:false})
 socket.close()
}
