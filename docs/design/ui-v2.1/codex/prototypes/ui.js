'use strict';
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const opt=new URLSearchParams(location.search), cases=['Bàn học','Ôn trên điện thoại','Thư viện PDF','OSCE & Sổ tay','Studio ảnh'];
const demos=['Chia đôi','Dẫn chứng theo yêu cầu','Tập trung','Có điều hướng','Mục lục bên cạnh','Đọc toàn trang','Danh mục & bước','Luyện từng bước','Sửa trên hình','Sửa theo tọa độ'];
const initial=/^[A-E][12]$/.test(opt.get('case'))?opt.get('case'):'A1';
let group=initial[0], v=+initial[1], theme=['light','dark','hybrid'].includes(opt.get('theme'))?opt.get('theme'):'hybrid';
const dialog=$('dialog'), app=$('#app'), mobile=()=>group==='B'||innerWidth<650;
let mode=group==='B'?'image':'tutor',choice=-1,shown=false,flag=false,rate=0,split=true,swapped=false,navWide=false,ratio=52,
 page=18,toc=true,marked=false,bookmarked=false,step=0,checked=false,paused=false,hand=false,zoom=1,draft='',elapsed=0,deadline=0,
 memory={},notice,composing=false,last,layer='',item=0,examAnswers=[-1,-1,-1],flags=[false,false,false],score='',sessionDone=false;
const clinical='Phục vụ học tập, không thay thế phác đồ lâm sàng';
const esc=t=>String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const btn=(action,text,ico='',cls='',extra='')=>`<button type="button" data-a="${action}" class="${cls}" ${extra}>${icon[ico]||''}${text}</button>`;
const ib=(action,label,ico,on=false)=>btn(action,'',ico,'square'+(on?' on':''),`title="${label}" aria-label="${label}"`);
const n=(x)=>String(x).padStart(2,'0');
const exam=()=>mode==='exam'&&!sessionDone;
const nav=[['home','Tổng quan','PanelsTopLeft'],['tutor','Luyện câu hỏi','ChartNoAxesCombined'],['library','Thư viện PDF','BookOpen'],['image','Thẻ ghi nhớ','Layers'],['osce','OSCE & Sổ tay','Workflow'],['settings','Cài đặt','Settings']];
function flash(t){clearTimeout(notice);$('#notice').textContent=t;notice=setTimeout(()=>$('#notice').textContent='',2600)}
function close(){dialog.close();layer='';if(last?.isConnected)last.focus()}
function modal(kind,title,body,cls=''){
 if(!dialog.open)last=document.activeElement;
 layer=kind;dialog.className=cls;
 dialog.innerHTML=`<header><h2 id="title">${title}</h2>${ib('close','Đóng','X')}</header><div class="modalbody">${body}</div>`;
 if(!dialog.open)dialog.showModal();
 (dialog.querySelector('[autofocus]')||dialog.querySelector('button')).focus()
}
function launch(id){location.search='?case='+id+'&theme='+theme}
function lab(){
 modal('lab','Phòng thử UI v2.1',`<p>Dữ liệu giả lập · Mọi thay đổi chỉ tồn tại trong tab. Chọn một bố cục để bắt đầu lại.</p>
 <div class="line">${['light','dark','hybrid'].map((t,i)=>btn('theme-'+t,['Sáng','Tối','Hybrid'][i],'',t===theme?'on':'outline')).join('')}</div>
 ${cases.map((label,i)=>`<h3>${'ABCDE'[i]} · ${label}</h3><div class="line">${[1,2].map(j=>btn('jump-'+'ABCDE'[i]+j,demos[2*i+j-1],'',group==='ABCDE'[i]&&v===j?'primary':'outline')).join('')}</div>`).join('')}
 <h3>Luồng học</h3><div class="line">${btn('exam','Thi thử','Clock3','outline')}${btn('cloze','Cloze','Layers','outline')}${btn('palette','Tìm nhanh','Search','outline')}</div>
 <p>Phím 1–4 chọn đáp án hoặc chấm sau khi lật. Space lật thẻ. Ctrl+K tìm nhanh. Esc đóng lớp trên cùng.</p>`)
}
function clock(){const t=Math.max(0,Math.ceil((deadline-Date.now())/1000));return n(Math.floor(t/60))+':'+n(t%60)}
function header(){
 const light=mobile(), study=group==='A'||group==='B', strict=exam();
 const badge=btn('lab',`<b>ASH</b> <span>${group+v}</span>`,'','brand','aria-label="Mở phòng thử và đổi giao diện" title="Mở phòng thử"');
 const right=strict?`<span class="mono time">${clock()}</span>${btn('submit','Nộp bài','','outline')}`:
 `${study&&!light?btn('exam','Thi thử','Clock3','outline'):''}${!light?btn('palette','Tìm nhanh <kbd>Ctrl K</kbd>','Search','search'):ib('palette','Tìm nhanh','Search')}${ib('menu','Tác vụ và điều hướng','Menu')}`;
 const title={tutor:'Tutor',exam:strict?'Exam':'Kết quả thi',image:'Thẻ ảnh',cloze:'Cloze'}[mode];
 return `<header class="top">${strict?'':badge}${!light&&!strict?'<span class="crumb">Anesthesia Study Hub</span><span class="sep">/</span>':''}
 <strong>${study?title+' · '+(strict?(item+1)+'/3':sessionDone?'3 câu':'1/1'):cases[group.charCodeAt(0)-65]}</strong><span class="grow"></span>${right}</header>`
}
function rail(){
 if(mobile()||exam())return '';
 const current=group==='C'?2:group==='D'?4:group==='E'?3:1;
 return `<nav class="rail ${navWide?'wide':''}" aria-label="Điều hướng chính">${ib('nav','Đổi độ rộng thanh bên','PanelLeft')}${nav.map(([a,t,i],k)=>btn(a,navWide?t:'',i,k===current?'on':'',`aria-label="${t}" title="${t} · Alt+${k+1}"`)).join('')}<div class="grow"></div>${ib('theme','Đổi bề mặt',theme==='light'?'Moon':'Sun')}</nav>`
}
const fold=s=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/ig,'d').toLowerCase();
function menu(query=false){
 const commands=[...nav,['cloze','Ôn Cloze','Layers'],['studio','Tạo thẻ ảnh','SquareDashed'],['exam','Thi thử','Clock3'],['lab','Phòng thử · Đổi bố cục','SlidersHorizontal']];
 modal('menu',query?'Tìm nhanh':'Điều hướng',`${query?'<div class="line"><input autofocus aria-label="Từ khóa" placeholder="Tìm phân hệ hoặc thao tác"><button data-a="clear">Xóa</button></div>':''}<div class="choices"></div>`);
 const list=(key='')=>{$('.choices').innerHTML=commands.filter(([,t])=>fold(t).includes(fold(key))).map(([a,t,i])=>btn(a,t,i)).join('')||'<p role="status">Không có kết quả</p>'};
 list();if(query)dialog.querySelector('input').oninput=e=>{if(!e.isComposing)list(e.target.value)}
}
const labels=['Thời gian','EtCO₂','SpO₂'];
function chart(hide=false){
 return `<svg class="plot" role="img" aria-label="Biểu đồ mẫu theo ba mốc thời gian${hide?', đã che một nhãn':''}" viewBox="0 0 560 312">
 <rect width="560" height="312" fill="#fffdf9"/>
 <g fill="#28231d" font-family="Inter" font-size="17">
 <text x="18" y="30" font-weight="600">${hide?'Vùng 1':'EtCO₂'} (mmHg)</text><text x="542" y="30" text-anchor="end" fill="#715f4c" font-size="14">MÔ PHỎNG</text>
 ${[30,35,40,45].map((t,i)=>`<path stroke="#d8d2c7" d="M54 ${242-i*60}H530"/><text x="17" y="${248-i*60}">${t}</text>`).join('')}
 <path d="M95 182L290 158 480 98" fill="none" stroke="#9d432d" stroke-width="3" stroke-dasharray="7 4"/>
 ${[35,37,42].map((t,i)=>`<circle cx="${[95,290,480][i]}" cy="${[182,158,98][i]}" r="7" stroke="white" stroke-width="2" fill="#a8402a"/><text x="${[95,290,480][i]}" y="${[164,140,80][i]}" text-anchor="middle" font-size="20" font-weight="600">${t}</text><text x="${[95,290,480][i]}" y="278" text-anchor="middle">08:${n(i*5+5)}</text>`).join('')}
 </g><path d="M1 14V1H14M546 1H559V14M1 298V311H14M546 311H559V298" fill="none" stroke="#574f44" stroke-width="2"/>
 ${hide?'<rect x="8" y="7" width="65" height="32" fill="#b84730"/><text x="40" y="29" font-size="18" text-anchor="middle" fill="white">1</text>':''}</svg>`
}
const topics=['Đọc bảng theo dõi','So sánh hai mốc','Đơn vị đo'];
function paper(){
 return `<section class="book" style="width:${zoom*100}%"><div class="folio">CHƯƠNG 02 <span>THEO DÕI TRONG GÂY MÊ</span> ${page}</div>
 <h1>${topics[page-17]}</h1>
 <p>${['Bảng theo dõi ghi lại từng giá trị cùng thời điểm và đơn vị. Đọc lần lượt theo cột thời gian để đối chiếu cùng một thông số.','Đối chiếu cùng một hàng tại hai thời điểm. Để tính mức thay đổi, lấy giá trị ở mốc sau trừ giá trị ở mốc trước.','Đối chiếu đơn vị ở tiêu đề cột trước khi đọc số. Phân biệt mmHg, phần trăm và số lần mỗi phút.'][page-17]}</p>
 ${chart()}<p class="caption"><b>Hình 2.${page-16}</b> · Ba giá trị rời rạc trong bài tập. Đường đứt nối các mốc để dễ đối chiếu.</p>
 <h3>Đọc lại dữ liệu</h3><p class="${marked?'highlight':''}">Tại 08:10 và 08:15, bảng ghi lần lượt 37 và 42 mmHg. Mỗi điểm trên hình tương ứng với một lần ghi.</p>
 <p class="caption">Tài liệu mô phỏng · ${clinical}</p></section>`
}
function evidence(){modal('evidence','Giáo trình mẫu · tr. '+page,`<div class="line">${ib('prev','Trang trước','ChevronLeft')}${ib('next','Trang sau','ChevronRight')}${ib('minus','Thu nhỏ','Minus')}${ib('plus','Phóng to','Plus')}${btn('close','Về câu hỏi','ArrowLeft')}</div><div class="pan">${paper()}</div>`,'sheet')}
const qs=[
 ['Từ 08:10 đến 08:15, EtCO₂ thay đổi thế nào?', ['Giảm 5 mmHg','Tăng 5 mmHg','Tăng 7 mmHg','Không thay đổi'],1],
 ['Mốc nào ghi nhận EtCO₂ là 37 mmHg?', ['08:05','08:10','08:15','Không có mốc nào'],1],
 ['Thông số nào được ghi theo phần trăm?', ['EtCO₂','Thời gian','SpO₂','Tần số tim'],2]
];
function table(){
 return `<table><caption>Ca mô phỏng · Theo dõi trong gây mê</caption><thead><tr><th>Thông số</th><th>08:05</th><th>08:10</th><th>08:15</th></tr></thead><tbody><tr><th>EtCO₂ <small>mmHg</small></th><td>35</td><td>37</td><td>42</td></tr><tr><th>SpO₂ <small>%</small></th><td>99</td><td>98</td><td>98</td></tr></tbody></table>`
}
function ranks(){return `<div class="ranks" aria-label="Tự chấm thử">${['Lại','Khó','Tốt','Dễ'].map((t,i)=>btn('rate-'+i,`<kbd>${i+1}</kbd> ${t}`,'',rate===i+1?'on':'outline')).join('')}</div>`}
function study(){
 if(sessionDone)return `<main class="scroll"><article class="text"><h1>${score}</h1>${qs.map(([q,answers,a],i)=>`<p>${q}</p><b>${answers[a]}</b> · ${examAnswers[i]===a?'Đúng':examAnswers[i]<0?'Bỏ trống':'Sai'}`).join('')}<p>${btn('tutor','Về Tutor','ArrowLeft','primary')}</p></article></main>`;
 const strict=exam(), [q,answers,a]=qs[item], pair=group==='A'&&v===1&&!strict&&split&&canSplit();
 const question=`<div class="scroll question paper" id="question"><article class="text">
 <div class="line">${strict?[0,1,2].map(i=>btn('question-'+i,i+1+(flags[i]?' ⚑':''),'',i===item?'on':'outline')).join(''):'<span class="eyebrow">Gây mê cơ sở</span>'}<span class="grow"></span>${btn('flag',flag?'Đã gắn cờ':'Gắn cờ','Flag',flag?'on':'',shown?'disabled':'')}</div>
 <p>Trong buổi thực hành, bạn nhận được ba lần ghi từ monitor của một ca giả định.</p>${table()}
 <h1>${q}</h1>
 <div class="answers">${answers.map((t,i)=>btn('choose-'+i,`<span class="key">${'ABCD'[i]}</span>${t}${shown&&(i===a||i===choice)?'<b>'+(i===a?'Đúng':'Sai')+'</b>':''}`,'',shown&&i===a?'good':choice===i?'on':'',`aria-pressed="${choice===i}" ${shown?'disabled':''}`)).join('')}</div>
 ${shown?`<section class="why"><h3>Giải thích</h3>42 − 37 = 5 mmHg. Mốc 08:05 nằm ngoài khoảng được hỏi. ${btn('cite','Tr. 18','BookOpen','link')}</section>`:''}
 </article></div>`;
 let dock=strict?`${btn('backq','Trước','ChevronLeft','outline',item?'':'disabled')}<span class="grow"></span>${btn('nextq',item===2?'Kiểm tra bài':'Câu tiếp','ChevronRight','primary')}`:
 `${shown?ranks():''}<div class="line grow">${btn('cite',pair?'Đóng PDF':'Dẫn chứng','BookOpen',pair?'on':'outline')}${shown?btn('inline','Cloze','NotebookPen'):''}<span class="grow"></span>${shown?btn('again','Làm lại','RotateCcw'):btn('check','Nộp đáp án','','primary',choice<0?'disabled':'')}${!mobile()&&pair?ib('swap','Đổi bên','PanelRight'):''}</div>`;
 return `<main class="desk ${pair?'paired':''} ${swapped?'swapped':''}">${question}${pair?`<div role="separator" tabindex="0" aria-label="Độ rộng câu hỏi" aria-controls="question" aria-orientation="vertical" aria-valuenow="${ratio}" id="grip"></div><section class="ref"><div class="tools">${icon.BookOpen}<strong>Giáo trình mẫu</strong><span class="grow"></span>${ib('prev','Trang trước','ChevronLeft')}<span class="mono">${page}/19</span>${ib('next','Trang sau','ChevronRight')}${ib('plus','Phóng to','Plus')}${ib('minus','Thu nhỏ','Minus')}</div><div class="scroll">${paper()}</div></section>`:''}</main><footer class="dock">${dock}</footer>`
}

function cards(){
 const image=mode==='image';
 return `<main class="scroll paper"><article class="text card">
 <div class="line">${btn('image','Thẻ ảnh','',image?'on':'')}${btn('cloze','Cloze','',!image?'on':'')}<span class="grow"></span>${ib('cite','Dẫn chứng','BookOpen')}</div>
 <p class="eyebrow">Theo dõi trong gây mê</p>
 <h1>${image?'Vùng 1 che tên thông số nào?':'Điền tên thông số còn thiếu'}</h1>
 ${image?`<div class="pan"><div style="width:${zoom*100}%">${chart(!shown)}</div></div><div class="line center">${ib('minus','Thu nhỏ','Minus')}${btn('fit',Math.round(zoom*100)+'%')}${ib('plus','Phóng to','Plus')}</div>`:`<p class="cloze">Trong bảng mô phỏng, ${shown?'<strong>EtCO₂</strong>':'[ … ]'} được ghi bằng đơn vị mmHg tại cả ba thời điểm.</p>`}
 ${shown?'<div class="why"><h2>EtCO₂</h2><p>So sánh nhãn trục với đơn vị trên bảng. Bài tập sử dụng số liệu giả định.</p></div>':'<p class="sub">Tự trả lời trước khi lật thẻ.</p>'}
 <small>Giáo trình mẫu · Hình 2.2 · tr. 18</small></article></main>
 <footer class="dock">${shown?ranks():btn('show','Hiện đáp án','Eye','primary grow')}</footer>`
}
function library(){
 let pinned=v===1&&toc&&innerWidth>=(navWide?1088:900);
 return `<main class="reader ${pinned?'withlist':''}">${pinned?`<aside class="index scroll"><h2>Mục lục</h2>${contents()}</aside>`:''}
 <section class="ref">
 <div class="tools">${ib('toc','Mục lục','PanelLeft',pinned)}
 ${ib('prev','Trang trước','ChevronLeft')}${btn('pages',page+'/19','','mono')}${ib('next','Trang sau','ChevronRight')}<span class="grow"></span>
 ${!mobile()?`${ib('minus','Thu nhỏ','Minus')}${btn('fit',Math.round(zoom*100)+'%')}${ib('plus','Phóng to','Plus')}${ib('mark','Tô sáng đoạn ví dụ','Highlighter',marked)}${ib('bookmark','Đánh dấu trang','Bookmark',bookmarked)}`:''}
 ${ib('readerMenu','Thêm công cụ','MoreHorizontal')}</div>
 <div class="scroll" id="page">${paper()}${v===2?`<div class="floating">${btn('mark',marked?'Bỏ tô':'Tô đoạn mẫu','Highlighter')}${btn('studio','Tạo thẻ','SquareDashed')}</div>`:''}</div>
 </section></main>`
}
function contents(){return topics.map((t,i)=>btn('goto-'+(i+17),`<span class="mono">${17+i}</span>${t}`,'',i+17===page?'on':'')).join('')}
function readerTools(){
 modal('tools','Công cụ đọc',`<div class="choices">${btn('find','Tìm “dữ liệu”','Search')}${btn('mark',marked?'Bỏ tô sáng':'Tô sáng đoạn ví dụ','Highlighter')}${btn('bookmark',bookmarked?'Bỏ dấu trang':'Đánh dấu trang','Bookmark')}${btn('studio','Tạo thẻ ảnh','SquareDashed')}${btn('plus','Phóng to','Plus')}${btn('minus','Thu nhỏ','Minus')}${btn('fit','Vừa trang','Focus')}</div>`)
}
const steps=['Xác định thông số','Đọc hai mốc thời gian','Bàn giao số liệu'];
function osce(){
 const index=`<div class="choices">${btn('osce','Đọc bảng theo dõi','Workflow',hand?'':'on')}${btn('hand','Sổ tay · Đơn vị đo','BookOpen',hand?'on':'')}</div>`;
 return `<div class="noncds">${clinical}</div><main class="osce ${v===1?'master':''}">
 ${v===1&&innerWidth>=900?`<aside class="index scroll"><h2>Học liệu</h2>${index}</aside>`:''}
 <div class="scroll paper"><article class="text">
 <div class="line">${v===2||innerWidth<900?btn('catalog','Danh mục','List','outline'):''}<span class="grow"></span>${btn('source','Nguồn','BookOpen','outline')}</div>
 ${hand?`<p class="eyebrow">Sổ tay · Bài tập</p><h1>Đơn vị trên bảng theo dõi</h1>${table()}<h3>Đối chiếu theo hàng</h3><p>EtCO₂ · mmHg<br>SpO₂ · %</p>${btn('osce','Về trạm','ArrowLeft','primary')}`:
 `<p class="eyebrow">OSCE · Luyện tự do</p><h1>Đọc bảng theo dõi</h1>
 <div class="progress">${steps.map((_,i)=>`<i class="${i<=step?'filled':''}"></i>`).join('')}</div>
 ${step===3?`<h2>Đã hoàn thành 3 bước</h2>${btn('restart','Luyện lại','RotateCcw','primary')}`:
 paused?`<h2>Đang tạm dừng · Bước ${step+1}/3</h2>${btn('resume','Tiếp tục','','primary')}`:
 `${v===1?steps.map((t,i)=>`<div class="row ${i===step?'current':''}"><span class="mono">${n(i+1)}</span>${t}${i<step?icon.Check:''}</div>`).join(''):`<p>Bước ${step+1} / 3</p><h2>${steps[step]}</h2>`}
 <p>${['Nêu tên thông số có đơn vị mmHg trong bảng.','Đọc số liệu tại 08:10 và 08:15.','Tóm tắt thay đổi giữa hai lần ghi, kèm đơn vị.'][step]}</p>${table()}
 ${checked?`<div class="why"><b>Đối chiếu</b><p>${['EtCO₂','37 và 42 mmHg','EtCO₂ tăng 5 mmHg từ 08:10 đến 08:15.'][step]}</p></div>`:''}
 <div class="line">${btn('pause','Tạm dừng','','outline')}${btn(checked?'advance':'verify',checked?(step===2?'Hoàn thành':'Bước tiếp'):'Đối chiếu','Check','primary')}</div>`}`}
 </article></div></main>`
}
let boxes=[[2,2,12,11]],active=0,tool='select',historyList=[],redoList=[],saved=false,review=false,answers=['EtCO₂'];
const state=()=>structuredClone({boxes,active,answers});
function restore(s){({boxes,active,answers}=structuredClone(s));saved=review=shown=false}
function checkpoint(){historyList.push(state());redoList=[];saved=false}
const styleBox=([x,y,w,h])=>`left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
function canvas(){
 return `<div class="pan stage"><div id="canvas" class="${tool}" style="width:${zoom*100}%">${chart()}
 ${boxes.map((b,i)=>`<div class="box ${i===active?'selected':''}" data-index="${i}" style="${styleBox(b)}">${i+1}${v===1&&active===i&&tool==='select'?'<i class="handle"></i>':''}</div>`).join('')}</div></div>`
}
function studio(){
 const b=boxes[active];
 if(review)return `<main class="scroll paper"><article class="text"><h1>Vùng ${active+1} che gì?</h1><canvas id="review" width="1120" height="624" role="img" aria-label="Hình ôn mẫu"></canvas>
 ${shown?`<h2>${esc(answers[active])}</h2>${ranks()}`:btn('show','Hiện đáp án','Eye','primary')}${btn('edit','Về trình sửa','ArrowLeft')}</article></main>`;
 return `<main class="editor ${v===2?'wizard':''}"><section class="canvasarea">
 <div class="tools">
 ${v===1?ib('select','Chọn và kéo','MousePointer2',tool==='select')+ib('draw','Vẽ vùng mới','SquareDashed',tool==='draw'):btn('add','Thêm vùng','Plus')}
 ${ib('undo','Hoàn tác','Undo2')}${ib('redo','Làm lại','Redo2')}<span class="grow"></span>${ib('minus','Thu nhỏ','Minus')}${ib('fit','Vừa khung','Scan')}${ib('plus','Phóng to','Plus')}</div>
 ${canvas()}<small>Hình 2.2 · ${tool==='draw'?'Kéo trên hình để tạo vùng':v===1?'Kéo vùng hoặc góc dưới phải để sửa':'Chỉnh từng vùng bằng tọa độ bên dưới'}</small>
 </section>
 <aside class="inspector scroll"><div class="line"><h2>Vùng che</h2>${boxes.map((_,i)=>btn('box-'+i,i+1,'',active===i?'on':'outline')).join('')}${ib('add','Thêm vùng','Plus')}</div>
 ${b?`<div class="coords">${['Trái','Trên','Rộng','Cao'].map((t,i)=>`<label>${t} %<input type="number" min="0" max="100" step="1" data-coord="${i}" value="${b[i]}"></label>`).join('')}</div>
 <label>Đáp án vùng ${active+1}<input id="answer" maxlength="80" value="${esc(answers[active])}"></label>
 ${btn('remove','Xóa vùng','','link')}`:'<p>Thêm vùng để tạo thẻ.</p>'}
 <p class="sub">Bộ thẻ · Theo dõi trong gây mê<br>Chỉ lưu thử trong bộ nhớ tab.</p>
 ${btn('save','Lưu thử '+boxes.length+' thẻ','Check','primary','id="save" '+(!b||answers.some(a=>!a.trim())?'disabled':''))}
 ${saved?btn('review','Ôn vùng đã chọn','Eye','outline'):''}</aside></main>`
}
function paintMasked(){
 const el=$('#review'),img=new Image(), masks=structuredClone(boxes),reveal=shown;
 img.onload=()=>{const c=el.getContext('2d');c.drawImage(img,0,0,1120,624);if(!reveal)masks.forEach(([x,y,w,h],i)=>{c.fillStyle=i===active?'#b84730':'#334953';c.fillRect(Math.floor(x*11.2),Math.floor(y*6.24),Math.ceil(w*11.2)+2,Math.ceil(h*6.24)+2)})};
 img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(chart().replace('<svg','<svg xmlns="http://www.w3.org/2000/svg" width="560" height="312"'))
}

function canSplit(){return innerWidth-(navWide?240:52)>=1016}
function resizeSplit(p){
 const grip=$('#grip');if(!grip)return;
 const w=grip.parentElement.clientWidth-12;
 const min=48400/w,max=100-52000/w;
 ratio=Math.min(max,Math.max(min,p));
 grip.setAttribute('aria-valuenow',ratio.toFixed(2));grip.setAttribute('aria-valuemin',min.toFixed(2));grip.setAttribute('aria-valuemax',max.toFixed(2));
 grip.parentElement.style.setProperty('--q',ratio+'fr');grip.parentElement.style.setProperty('--p',(100-ratio)+'fr')
}
function render(focus=''){
 document.documentElement.dataset.theme=theme;
 document.documentElement.classList.toggle('touch',mobile());
 const navBar=group==='B'&&v===2&&!exam()?`<nav class="bottom">${[nav[0],nav[1],nav[2],nav[3],['menu','Thêm','Menu']].map(([a,t,i],k)=>btn(a,['Nhà','Học','PDF','Thẻ','Thêm'][k],i,k===(mode==='tutor'?1:3)?'on':'')).join('')}</nav>`:'';
 app.className=group==='B'?'phone':'';
 const main=group==='C'?library():group==='D'?osce():group==='E'?studio():['image','cloze'].includes(mode)?cards():study();
 app.innerHTML=header()+`<div class="body">${rail()}<div class="work">${main}${navBar}</div></div>`;
 resizeSplit(ratio);
 if($('#canvas'))editPointer();
 if($('#review'))paintMasked();
 if(focus)app.querySelector(`[data-a="${focus}"]`)?.focus({preventScroll:true})
}
function confirmExam(){
 const count=examAnswers.filter(x=>x>=0).length;
 modal('finish','Nộp bài thi?',`<p>Đã làm <b>${count}/3</b> · Bỏ trống <b>${3-count}</b> · Gắn cờ <b>${flags.filter(Boolean).length}</b></p><p>Thời gian còn lại <b class="mono time">${clock()}</b>. Đồng hồ vẫn chạy.</p><p>Sau khi nộp bạn chỉ có thể xem lại bài.</p><div class="line">${btn('close','Quay lại làm tiếp','','outline','autofocus')}${btn('finish','Xác nhận nộp bài','','primary')}</div>`)
}
function end(reason){
 if(!exam())return;
 sessionDone=true;deadline=0;close();score=reason+' · '+qs.filter((q,i)=>examAnswers[i]===q[2]).length+'/3 đúng';render('tutor')
}
setInterval(()=>{if(exam()){if(Date.now()>=deadline)end('Hết giờ');else $$('.time').forEach(e=>e.textContent=clock())}},300);
function doAction(key){
 if(exam()&&!/^(submit|finish|close|backq|nextq|question-\d|flag|choose-\d)$/.test(key))return;
 let [a,num]=key.split('-'),i=+num;
 const keep=layer==='evidence'&&['prev','next','plus','minus'].includes(a);
 const savedScroll=$$('.scroll').map(e=>[e.scrollTop,e.scrollLeft]);
 if(a==='close'){close();return}
 if(a==='clear'){const el=dialog.querySelector('input');el.value='';el.oninput({});el.focus();return}
 if(a==='theme'&&num){theme=num;render();return lab()}
 if(layer&&a!=='finish'&&!keep)close();
 if(a==='jump')return launch(num);
 if(a==='lab')return lab();
 if(a==='menu'||a==='palette')return menu(a==='palette');
 if(a==='home')return modal('home','Tổng quan · Mô phỏng',`<p>Chọn luồng thử với cùng dữ liệu mô phỏng.</p><div class="choices">${nav.slice(1,5).map(([k,t,g])=>btn(k,t,g)).join('')}</div>`);
 if(a==='settings')return lab();
 if(a==='library')return launch('C'+v);
 if(a==='studio')return launch('E'+v);
 if(a==='osce'&&group!=='D')return launch('D'+v);
 if(a==='nav')navWide=!navWide;
 if(a==='theme')theme=theme==='light'?'dark':theme==='dark'?'hybrid':'light';
 if(['tutor','exam','image','cloze'].includes(a)){
  $('#notice').textContent='';
  if(group!=='B')group=['image','cloze'].includes(a)?'B':'A';
  mode=a;item=rate=0;choice=-1;flag=shown=sessionDone=false;zoom=1;review=false;
  if(a==='exam'){deadline=Date.now()+15*60000;flags.fill(false);examAnswers.fill(-1)}
 }
 if(a==='flag'&&!shown){flag=!flag;flags[item]=flag}
 if(a==='choose'&&!shown){choice=i;if(exam())examAnswers[item]=i}
 if(a==='check'&&choice>=0&&!exam())shown=true;
 if(a==='show')shown=true;
 if(a==='again'){shown=flag=false;choice=-1;rate=0}
 if(a==='submit'||(a==='nextq'&&item===2))return confirmExam();
 if(a==='finish'&&layer==='finish')return end(Date.now()>=deadline?'Hết giờ':'Đã nộp');
 if(['question','backq','nextq'].includes(a)){item=a==='question'?i:item+(a==='backq'?-1:1);flag=flags[item];choice=examAnswers[item]}
 if(a==='rate'&&shown){rate=i+1;flash('Mức '+rate+' · Chưa ghi vào lịch FSRS')}
 if(a==='cite'){
   if(group!=='A'||v===2||!canSplit())return evidence();
   split=!split
 }
 if(a==='swap')swapped=!swapped;
 if(a==='inline')return modal('inline','Tạo Cloze tại chỗ',`<label>Nội dung<textarea autofocus rows="4">${esc(draft||'Tại 08:15, EtCO₂ là {{c1::42}} mmHg.')}</textarea></label>${btn('draft','Giữ nháp trong tab','','primary')}`);
 if(a==='draft'){draft=dialog.querySelector('textarea').value;flash('Đã giữ bản nháp')}
 if(a==='toc'&&v===1&&innerWidth>=(navWide?1088:900))toc=!toc;
 else if(a==='toc'||a==='pages')return modal('pages','Mục lục',`<div class="choices">${contents()}</div>`);
 if(a==='readerMenu')return readerTools();
 if(a==='find'){$('.book h3').scrollIntoView({block:'center'});$('.book h3').classList.add('highlight');return}
 if(a==='mark')marked=!marked;
 if(a==='bookmark'){bookmarked=!bookmarked;flash(bookmarked?'Đã đánh dấu trong tab':'Đã bỏ dấu')}
 if(['goto','prev','next'].includes(a)){memory[page]={marked,bookmarked};page=Math.max(17,Math.min(19,a==='goto'?i:page+(a==='prev'?-1:1)));({marked=false,bookmarked=false}=memory[page]||{})}
 if(a==='fit')zoom=1;
 if(a==='plus'||a==='minus')zoom=Math.max(1,Math.min(3,zoom+(a==='plus' ? .25 : -.25)));
 if(keep)return evidence();
 if(a==='catalog')return modal('catalog','Học liệu',btn('osce','Trạm mô phỏng','Workflow')+btn('hand','Sổ tay','BookOpen'));
 if(a==='hand'||a==='osce')hand=a==='hand';
 if(a==='source')return modal('source','Nguồn đối chiếu','<p>Giáo trình mẫu · Hình 2.2, trang 18. Số liệu dựng riêng cho thử nghiệm bố cục.</p>'+table());
 if(a==='pause')return modal('pause','Tạm dừng lượt luyện?',`<p>Bước ${step+1} được giữ trong tab.</p><div class="line">${btn('close','Tiếp tục','','outline','autofocus')}${btn('hold','Tạm dừng','','primary')}</div>`);
 if(a==='hold'||a==='resume')paused=a==='hold';
 if(a==='verify')checked=true;
 if(a==='advance'||a==='restart'){step=a==='restart'?0:step+1;checked=false}
 if(a==='draw'||a==='select')tool=a;
 if(a==='box')active=i;
 if(a==='add'){checkpoint();active=boxes.push([35,30,20,16])-1;answers.push('');tool='select'}
 if(a==='remove'){checkpoint();boxes.splice(active,1);answers.splice(active,1);active=Math.max(0,active-1);flash('Đã xóa · Có thể hoàn tác')}
 if(a==='undo'&&historyList.length){redoList.push(state());restore(historyList.pop())}
 if(a==='redo'&&redoList.length){historyList.push(state());restore(redoList.pop())}
 if(a==='save'){saved=true;flash('Đã lưu thử trong tab')}
 if(a==='review'||a==='edit'){review=a==='review';shown=false;rate=0;$('#notice').textContent=''}
 render(a==='show'?'':key);
 if(a==='show'){const target=$('.why h2')||$('.text h2');if(target){target.tabIndex=-1;target.focus({preventScroll:true})}}
 if(!['question','nextq','backq','goto','next','prev','again','image','cloze','exam','tutor','advance','review'].includes(a))$$('.scroll').forEach((el,k)=>{if(savedScroll[k])el.scrollTo(savedScroll[k][1],savedScroll[k][0])});
 if(a==='mark'&&marked)$('.book h3').scrollIntoView({block:'center'});
 if(a==='check'||a==='show')$('.why')?.scrollIntoView({block:'nearest'});
 if(a==='save')$('[data-a=review]')?.focus()
}
function editPointer(){
 const el=$('#canvas'),ans=$('#answer');
 if(ans)ans.oninput=()=>{answers[active]=ans.value;saved=false;$('#save').disabled=answers.some(a=>!a.trim());$('[data-a=review]')?.remove()};
 $$('[data-coord]').forEach(input=>input.onchange=()=>{
   checkpoint();let i=+input.dataset.coord,b=boxes[active];b[i]=Math.max(i<2?0:4,Math.min(100-b[(i+2)%4],Math.round(+input.value)));
   input.value=b[i];$('.box.selected').style.cssText=styleBox(b);$('[data-a=review]')?.remove()
 });
 if(v===2)return;
 el.onpointerdown=e=>{
  const rect=el.getBoundingClientRect(), hit=e.target.closest('.box'), create=tool==='draw',handle=e.target.matches('.handle');
  if(!e.isPrimary||(!hit&&!create))return;
  const before=state(), pos=e=>[Math.min(100,Math.max(0,Math.round(100*(e.clientX-rect.x)/rect.width))),Math.min(100,Math.max(0,Math.round(100*(e.clientY-rect.y)/rect.height)))];
  const [x,y]=pos(e);let box=hit;
  if(create){active=boxes.push([x,y,0,0])-1;answers.push('');box=document.createElement('div');box.className='box';el.append(box)}else active=+hit.dataset.index;
  const [l,t,w,h]=boxes[active];el.setPointerCapture(e.pointerId);
  el.onpointermove=ev=>{
   const [u,z]=pos(ev);
   boxes[active]=create?[Math.min(x,u),Math.min(y,z),Math.abs(u-x),Math.abs(z-y)]:handle?[l,t,Math.min(100-l,Math.max(4,w+u-x)),Math.min(100-t,Math.max(4,h+z-y))]:[Math.min(100-w,Math.max(0,l+u-x)),Math.min(100-h,Math.max(0,t+z-y)),w,h];
   box.style.cssText=styleBox(boxes[active])
  };
  el.onpointerup=ev=>{el.onpointermove(ev);if(boxes[active].slice(2).some(k=>k<4))restore(before);else if(JSON.stringify(boxes)!==JSON.stringify(before.boxes)){historyList.push(before);redoList=[];saved=false}tool='select';render()};
  el.onpointercancel=()=>{restore(before);render()}
 }
}
document.addEventListener('click',e=>{const b=e.target.closest('button[data-a]');if(b&&!b.disabled)doAction(b.dataset.a)});
document.addEventListener('pointerdown',e=>{
 if(e.target.id!=='grip')return;
 const grip=e.target,r=grip.parentElement.getBoundingClientRect();
 grip.setPointerCapture(e.pointerId);grip.onpointermove=t=>{if(grip.hasPointerCapture(t.pointerId))resizeSplit(((swapped?r.right-t.clientX:t.clientX-r.left)-6)*100/(r.width-12))}
});
document.addEventListener('compositionstart',()=>composing=true);
document.addEventListener('compositionend',()=>composing=false);
dialog.oncancel=e=>{e.preventDefault();if(!composing)close()};
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229||composing){if(e.key==='Escape'&&dialog.open)e.preventDefault();return}
 if(e.defaultPrevented||e.repeat||e.target.closest('input,textarea,select,[contenteditable]')||dialog.open)return;
 if(e.target.id==='grip'&&['ArrowRight','ArrowLeft','Home','End'].includes(e.key)){
  e.preventDefault();resizeSplit(e.key==='Home'?0:e.key==='End'?100:ratio+(swapped?-1:1)*(e.key==='ArrowLeft'?-2:2));return
 }
 let a;
 if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='k')a='palette';
 else if(e.altKey&&!e.ctrlKey&&!e.shiftKey&&/^[1-6]$/.test(e.key))a=nav[+e.key-1][0];
 else if(e.altKey||e.shiftKey||e.ctrlKey||e.metaKey)return;
 else if(e.key===' '&&!e.target.closest('button')&&$('[data-a=show]'))a='show';
 else if(e.key==='Enter'&&!e.target.closest('button')&&$('[data-a=check]'))a='check';
 else if(/^[1-4]$/.test(e.key)&&$('.ranks,.answers'))a=(shown?'rate-':'choose-')+(+e.key-1);
 if(a){e.preventDefault();doAction(a)}
});
let prevWidth=innerWidth;
window.addEventListener('resize',()=>{if(prevWidth!==innerWidth){prevWidth=innerWidth;render()}});
render();
