import {run,root} from './browser.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
await mkdir(new URL('screenshots/',root),{recursive:true});
const pc=[[700,600],[800,600],[960,640],[1024,700],[1280,720],[1280,820],[1366,768],[1440,900],[1920,1080],[2048,1104]];
const phone=[[320,568],[360,640],[390,844],[412,914],[480,960],[360,640,1.5],[390,844,2],[360,340,1,'ime']];
const tests=[], results=[];
const keys='A1 A2 B1 B2 C1 C2 D1 D2 E1 E2'.split(' ');
await run(async({size,load,js,paint,send,shot,errors})=>{
 const start=async(id,w,h,t='hybrid')=>{await size(w,h);await load('prototypes/index.html?case='+id+'&theme='+t)};
 const act=async(...keys)=>{for(const a of keys)await js('document.querySelector((dialog.open?"dialog ":"#app ")+'+JSON.stringify('[data-a="'+a+'"]')+').click()')};
 const snap=async name=>shot('screenshots/'+name+'.png');
 const expect=async(label,condition)=>{assert.ok(await js(condition),label);tests.push(label)};
 const key=async(key,code)=>{for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key,windowsVirtualKeyCode:code})};
 const drag=async(sel,dx,dy)=>{
    const [x,y]=await js('((r)=>[r.x+r.width/2,r.y+r.height/2])($("'+sel+'").getBoundingClientRect())');
    for(const [type,d] of [['mousePressed',0],['mouseMoved',1],['mouseReleased',1]])await send('Input.dispatchMouseEvent',{type,x:x+dx*d,y:y+dy*d,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1})
 };
 for(const id of keys){
  const m=id[0]==='B';
  await start(id,m?390:1280,m?844:820,m?'dark':id[0]==='C'?'light':'hybrid');
  await snap(id);
 }
 await start('A1',1280,820);
 await expect('Inter và Mono cục bộ',"[...document.fonts].filter(f=>f.status==='loaded').some(f=>f.family==='Inter')&&[...document.fonts].some(f=>f.family==='JetBrains Mono'&&f.status==='loaded')");
 await drag('#grip',50,0);await expect('Kéo divider','ratio>52');
 await js("$('#grip').focus()");await key('ArrowLeft',37);await expect('Chia bằng phím','ratio<56');
 await act('choose-1','check','rate-2');await expect('Tutor → giải thích → chấm thử',"shown&&rate===3");
 await new Promise(resolve=>setTimeout(resolve,2700));await snap('A1-answer');
 await act('inline');await js("dialog.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'5',altKey:true,bubbles:true,isComposing:true,keyCode:229}))");
 await expect('IME trong Cloze',"layer==='inline'&&group==='A'");await act('draft');await expect('Nháp còn trong RAM','draft.includes("42")');
 await act('exam');await key('1',49);await act('flag','submit');
 await expect('Lần nhấn đầu không nộp',"exam()&&dialog.open&&document.activeElement.hasAttribute('autofocus')&&examAnswers[0]===0");
 await snap('confirm');await key('Escape',27);await expect('Esc giữ phiên và cờ',"exam()&&!dialog.open&&flag&&choice===0");
 await act('submit','finish');await expect('Nộp thủ công có xác nhận',"sessionDone&&score.startsWith('Đã nộp')");
 await act('tutor','exam','submit');await js('deadline=Date.now()-1');await new Promise(r=>setTimeout(r,520));
 await expect('Hết giờ trong modal',"sessionDone&&!dialog.open&&score.startsWith('Hết giờ')");
 await start('A1',960,640,'light');await act('cite');await expect('960 mở trang trong sheet',"layer==='evidence'&&!!$('.sheet .book')");await snap('A1-960');
 await start('A2',1280,820);await act('cite');await snap('A2-open');
 await start('B1',390,844,'dark');await act('show');
 await expect('Ảnh → hiện bốn mức',"$$('.ranks button').length===4");await snap('B1-answer');
 await act('cloze');await js("document.activeElement.blur()");await key(' ',32);await expect('Space lật Cloze ngoài nút','shown');await act('menu','tutor');await snap('B1-tutor');
 await act('cite');await snap('B1-sheet');await act('close','palette');await size(360,340);
 await js("const inp=dialog.querySelector('input');inp.value='so tay';inp.dispatchEvent(new Event('input'))");
 await expect('Palette lọc không dấu',"$$('.choices button').length===1");await snap('B1-ime');
 await act('close');await js("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'5',altKey:true,bubbles:true,keyCode:229}))");
 await expect('Mã 229 ngoài input',"group==='B'");
 await start('C1',1280,720,'light');await act('next','mark','bookmark','prev','next');await expect('Nhớ dấu theo trang','marked&&bookmarked&&page===19');
 await act('toc');await expect('Ẩn mục lục',"!$('.index')");
 await start('D1',1024,700);await act('pause','hold','resume','verify','advance');await expect('Giữ bước, ẩn đối chiếu kế tiếp','step===1&&!checked&&!paused');
 await act('hand');await expect('Sổ tay vẫn có non-CDS',"hand&&!!$('.noncds')");await snap('D1-handbook');
 await start('E1',1280,820);await act('draw');await drag('#canvas',120,64);
 await expect('Vẽ vùng thứ hai','boxes.length===2');await drag('.box.selected',20,30);await expect('Di chuyển vùng','boxes[1][0]>50');
 await drag('.handle',24,28);await expect('Kéo góc','boxes[1][2]>14');
 await act('undo','redo');await expect('Hoàn tác, làm lại','boxes.length===2&&boxes[1][2]>14');
 await js("$$('[data-coord]').forEach((f,i)=>{f.value=[78,16,14,12][i];f.dispatchEvent(new Event('change'))});$('#answer').value='42 mmHg';$('#answer').dispatchEvent(new Event('input'))");await act('save','review');await paint();
 await expect('Ảnh đã che được vẽ',"$('#review').getContext('2d').getImageData(40,40,1,1).data[3]===255&&!shown&&$('#review').getContext('2d').getImageData(960,140,1,1).data.join(',')==='184,71,48,255'");
 await snap('E1-review');await act('show');await expect('Lật thẻ đã lưu thử',"shown&&!!$('.ranks')");
 await start('E2',800,600);await js("const field=$('[data-coord]');field.value=110;field.dispatchEvent(new Event('change'))");
 await expect('Chặn tọa độ quá biên','boxes[0][0]+boxes[0][2]===100');
 console.log(tests.length,'tình huống');
 await writeFile(new URL('evidence/interactions.json',root),JSON.stringify(tests,null,2));
 if(process.argv.includes('--fast'))return;
 for(const id of keys)for(const theme of ['light','dark','hybrid']){
   const variants=id[0]==='B'?phone:id[0]==='A'?pc.concat([[1067,700],[1068,700]]):pc.concat(phone.slice(0,5));
   await start(id,...variants[0],theme);
   for(const [w,h,scale=1,state='base'] of variants){
    await size(w,h);
    await js("document.documentElement.style.fontSize='"+(scale*16)+"px'; render()");
    if(state==='ime')await act('palette');
    await paint();
    const m=await js('('+measure.toString()+')()');
    results.push([id,theme,w,h,scale,state,...m]);
    if(state==='ime')await act('close');
   }
 }
 console.log('rows',results.length,'over',results.filter(r=>r[6]>1).length,'touch',results.filter(r=>r[7]).length,'errors',errors.length);
 await writeFile(new URL('evidence/viewport.csv',root),['case,theme,width,height,textScale,state,rootOverflow,smallTouchButtons,top,dock,nav,main,question,reference,grip,toolHeight,actionVisible'].concat(results.map(r=>r.join(','))).join('\n')+'\n');
});
function measure(){
 const dim=(s,d='height')=>Math.round($(s)?.getBoundingClientRect()[d]||0);
 const rect=$('[data-a=show], [data-a=check]')?.getBoundingClientRect();
 const small=mobile()?$$((dialog.open?'dialog':'#app')+' button').filter(e=>e.clientWidth&&(e.offsetWidth<48||e.offsetHeight<48)).length:0;
 return [document.documentElement.scrollWidth-innerWidth,small,dim('.top'),dim('.dock'),dim('.bottom'),dim('main'),dim('.question','width'),dim('.ref','width'),dim('#grip','width'),dim('.tools'),rect&&!dialog.open?Number(rect.y>=0&&rect.bottom<=innerHeight):''];
}
