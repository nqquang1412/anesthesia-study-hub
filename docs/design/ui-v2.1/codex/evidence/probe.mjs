import {run,root} from './browser.mjs';
import {writeFile} from 'node:fs/promises';
const rows=[],mobile=[];
await run(async({load,size,js,paint,send,shot})=>{
 for(const w of [700,800,960,1024,1032,1120,1280]){
   await size(w,w<=800?600:w===960?640:w===1280?820:700);
   await load('prototypes/index.html?case=A1&theme=light');
   for(const scale of [1,1.5]){
    await js('document.documentElement.style.fontSize="'+scale*16+'px";canSplit=()=>true;resizeSplit=()=>{document.querySelector(".paired").style.cssText="--q:1fr;--p:1fr"};ratio=50;render();');
    await paint();
    rows.push([w,scale,...await js('('+test.toString()+')()')]);
    if(w===960&&scale===1)await shot('screenshots/probe-960.png');
   }
 }
 for(const id of ['B1','B2'])for(const [w,h,s] of [[320,568,1],[360,640,1],[390,844,1],[412,914,1],[360,640,1.5],[390,844,2]]){
   await size(w,h);await load('prototypes/index.html?case='+id+'&theme=dark');
   for(const action of ['image','show','tutor','choose-1','check']){
    await js('document.documentElement.style.fontSize="'+s*16+'px";doAction("'+action+'")');await paint();
    if(action==='choose-1')continue;
    mobile.push([id,w,h,s,action,...await js('('+testDock.toString()+')()')]);
    if(id==='B1'&&action==='show'&&s===2)await shot('screenshots/B1-200.png');
   }
 }
 await size(1280,820);await load('prototypes/index.html?case=A1');
 await js("doAction('exam');doAction('submit')");
 const ax=(await send('Accessibility.getFullAXTree')).nodes.filter(n=>!n.ignored).map(n=>[n.role?.value,n.name?.value]).filter(([r])=>['dialog','button','heading'].includes(r));
 await writeFile(new URL('evidence/ax.json',root),JSON.stringify(ax,null,2));
});
function test(){
 const width=s=>Math.round($(s).getBoundingClientRect().width);
 return [width('.question'),width('.ref'),width('.answers'),width('.plot'),Math.round(17*width('.plot')/560*10)/10,$('.tools').offsetHeight,Math.max(0,Math.round($('.answers').getBoundingClientRect().bottom-$('.dock').getBoundingClientRect().top))];
}
function testDock(){
 const actions=$$('.dock button');
 const visible=actions.every(b=>{const r=b.getBoundingClientRect();return r.y>=0&&r.bottom<=innerHeight&&r.x>=0&&r.right<=innerWidth&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))});
 return [$('.top').offsetHeight,$('.dock').offsetHeight,$('.bottom')?.offsetHeight||0,$('main').clientHeight,actions.length,Math.min(...actions.map(b=>Math.min(b.offsetWidth,b.offsetHeight))),Number(visible)]
}
for(const [file,head,list] of [['forced','width,textScale,q,pdf,qText,plot,tickFont,tools,dBelowFold',rows],['dock','case,w,h,scale,state,top,dock,nav,main,buttons,smallest,allVisible',mobile]]){
 await writeFile(new URL('evidence/'+file+'.csv',root),head+'\n'+list.map(r=>r.join(',')).join('\n')+'\n')
}
