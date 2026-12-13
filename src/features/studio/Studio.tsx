import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { ChartNoAxesColumn, X } from 'lucide-react';
import './studio.css';

type Row = {id:string; title:string; topic:string; lesson:string; reasons:string[]; updated:boolean; evidence:string; revision:number};
type Page = {asOf:number; total:number; samples:number; skipped:number; topics:Record<string,string>; lessons:Record<string,string>; rows:Row[]};
const kinds=[['weak','Chuyên đề yếu'],['slow','Đúng nhưng chậm'],['repeat','Hay sai']];
export function Studio({resume}:{resume:(id:string)=>void}) {
 const ref=useRef<HTMLDialogElement>(null);
 const [open,setOpen]=useState(false);
 return <>
  <button className="secondary-btn studio-trigger" onClick={()=>{setOpen(true);ref.current?.showModal()}}><ChartNoAxesColumn size={16}/>Điểm yếu</button>
  <dialog ref={ref} className="studio-dialog" aria-label="Điểm yếu" onClose={()=>setOpen(false)}>
   {open && <Report close={()=>ref.current?.close()} resume={resume}/>}
  </dialog>
 </>;
}
function Report({close}:{close:()=>void;resume:(id:string)=>void}){
 const [page,setPage]=useState<Page>();
 const [module,setModule]=useState(''),[lesson,setLesson]=useState('');
 const [groups,setGroups]=useState<string[]>([]);
 const [offset,setOffset]=useState(0),[error,setError]=useState('');
 const [selected,setSelected]=useState<Map<string,Row>>(new Map());
 const anchor=useRef<number|null>(null);
 const [pending,setPending]=useState(true);
 const [cards,setCards]=useState(false);
 useEffect(()=>{
  let stale=false; setPending(true);setError('');
  void invoke<Page>('studio_report',{filter:{asOf:anchor.current,module,lesson,offset,groups,cards}})
  .then(p=>{if(!stale){anchor.current=p.asOf;setPage(p)}})
  .catch(e=>{if(!stale){setPage(undefined);setError(String(e))}})
  .finally(()=>{if(!stale)setPending(false)});
  return ()=>{stale=true}
 },[module,lesson,offset,groups,cards]);
 const reset=()=>{setOffset(0);setSelected(new Map())};
 return <div className="studio-pane">
 <header><h2>Điểm yếu</h2><button className="ghost-btn" aria-label="Đóng phân tích" onClick={close}><X size={18}/></button></header>
 <div className="studio-filters">
 {[false,true].map(v=><button key={String(v)} className="secondary-btn" aria-pressed={cards===v} onClick={()=>{reset();setGroups([]);setModule('');setLesson('');setCards(v)}}>{v?'Thẻ':'Câu hỏi'}</button>)}
 </div>
 <div className="studio-filters">
 <select aria-label={cards?"Bộ thẻ":"Chuyên đề"} value={module} onChange={e=>{reset();setLesson('');setModule(e.target.value)}}>
 <option value="">{cards?'Mọi bộ thẻ':'Mọi chuyên đề'}</option>{Object.entries(page?.topics??{}).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
 {!cards&&<select aria-label="Bài" value={lesson} onChange={e=>{reset();setLesson(e.target.value)}}><option value="">Mọi bài</option>{Object.entries(page?.lessons??{}).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>}
 {(cards?[['lapses','Khó nhớ'],['recent','Thẻ mới 7 ngày']]:kinds).map(([id,name])=><button className="secondary-btn" key={id} aria-pressed={groups.includes(id)} onClick={()=>{reset();setGroups(old=>old.includes(id)?old.filter(g=>g!==id):[...old,id])}}>{name}</button>)}
 </div>
 {error&&<p role="alert">{error}</p>}
 {page&&<p role="status">{page.total} mục · {cards?page.samples+' thẻ đang hoạt động':page.samples+' câu có đáp án · '+page.skipped+' lượt bỏ trống trong 30 ngày'}</p>}
 <div className="studio-list" key={offset} aria-busy={pending}>
 {pending?'Đang tổng hợp…':page&&(!page.total?<p>{!cards&&page.samples<5?'Chưa đủ dữ liệu. Mỗi chuyên đề cần ít nhất 5 câu đã trả lời.':'Không có mục phù hợp. Thử bỏ bớt bộ lọc.'}</p>:page.rows.map(r=><article key={r.id}>
 <label><input type="checkbox" checked={selected.has(r.id)} onChange={()=>setSelected(old=>{const next=new Map(old);if(next.has(r.id))next.delete(r.id);else next.set(r.id,r);return next})}/>
 <span><small>{r.topic}{r.lesson&&' · '+r.lesson}{r.updated&&' · Câu đã cập nhật'}</small><strong>{r.title}</strong>{r.reasons.join(' · ')}</span></label>
 <details><summary>Xem lại</summary>{r.evidence}</details></article>))}
 </div>
 <footer><span>Đã chọn {selected.size}</span>
 {!!page&&page.total>50&&<><button className="secondary-btn" disabled={!offset||pending} onClick={()=>setOffset(offset-50)}>Trước</button><span>{offset/50+1}/{Math.ceil(page.total/50)}</span><button className="secondary-btn" disabled={offset+50>=page.total||pending} onClick={()=>setOffset(offset+50)}>Sau</button></>}
 </footer></div>
}
