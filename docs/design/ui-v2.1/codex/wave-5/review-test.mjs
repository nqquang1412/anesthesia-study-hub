import assert from 'node:assert/strict';
import {run} from '../evidence/browser.mjs';

await run(async({js,load,size})=>{
  await size(1280,820);
  await load("wave-5/review.html");
  const check=()=>js(`(async()=>{
    await Promise.all([a.decode(),b.decode()]);
    return [a.naturalWidth,b.naturalWidth,state.length,document.documentElement.scrollWidth<=innerWidth, a.src.includes('/r1/')];
  })()`);
  assert.deepEqual(await check(),[1024,1024,casesLength('windows'),true,true]);
  await js('who.value="2";who.onchange();document.querySelector("#next").click()');
  assert.equal((await check())[4],false);
  await size(390,844);
  await js('platform.value="android";platform.onchange()');
  assert.deepEqual(await check(),[1080,1080,casesLength('android'),true,true]);
  assert.equal(await js('values()[0].value=16;record();form.checkValidity()'),false);
  assert.equal(await js('values()[0].value=14;record();side.value="B";restore();values()[0].value'),"");
  assert.equal(await js('side.value="A";restore();values()[0].value'),"14");
  console.log('Đã kiểm ảnh, đảo thứ tự, giới hạn điểm và hai cỡ màn hình');
});
function casesLength(p){return p==="android"?37:141}
