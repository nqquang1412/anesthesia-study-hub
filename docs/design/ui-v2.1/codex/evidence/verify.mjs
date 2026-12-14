import {run,root} from './browser.mjs';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const read=p=>readFileSync(new URL(p,root),'utf8');
const docs=readdirSync(root).filter(n=>n.endsWith('.md'));
assert.equal(docs.length,12);
let total=0;
for(const f of [...docs,'references/qiaomu.md']) {
 const text=read(f);
 assert.ok(!text.includes('§')&&!text.includes('£{'),f);
 for(const l of text.split('\n'))assert.equal(l.split(String.fromCharCode(96)).length%2,1,l);
 for(const [,href] of text.matchAll(/\]\(([^)]+)\)/g)){
  if(/^https?:/.test(href))continue;
  assert.ok(existsSync(new URL(href,new URL(f,root))),f+' '+href);
  total++;
 }
}
const rows=read('evidence/baseline.csv').trim().split(/\r?\n/).slice(1);
assert.equal(rows.length,120);
for(const line of rows){
 const [f,,,sha]=line.split(',');
 assert.equal(createHash('sha256').update(readFileSync(new URL('../../../review/ui-ux-audit/'+f,root))).digest('hex'),sha);
}
const table=read('evidence/viewport.csv').trim().split('\n').slice(1).map(l=>l.split(','));
assert.equal(table.length,390);
assert.ok(table.every(r=>r[6]==='0'&&r[7]==='0'&&r[16]!=='0'));
const dock=read('evidence/dock.csv').trim().split('\n').slice(1).map(l=>l.split(','));
assert.equal(dock.length,48);assert.ok(dock.every(r=>r.length===12&&r[11]==='1'&&+r[10]>=48));
console.log('links',total,'audit SHA',rows.length,'layouts',table.length,'dock',dock.length);
await run(async({load,js,size,paint})=>{
 await size(1280,820);await load('comparisons/index.html');
 let views=0;
 for(let i=0;i<8;i++)for(let j=0;j<2;j++){
    if(i===5&&j)continue;
    await js('idx='+i+';q("select").selectedIndex='+j+';update()');
    await js('Promise.all([...document.images].map(x=>x.decode())).then(()=>1)');
    for(const link of await js('[...document.links].map(e=>e.href)'))assert.ok(existsSync(new URL(link)),link);
    await paint();
    assert.ok(await js('document.body.scrollWidth<=innerWidth'));
    views++
 }
 await size(360,640);await paint();assert.ok(await js('document.body.scrollWidth<=innerWidth'));
 console.log('comparison views',views)
});
