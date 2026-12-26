import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {slotsFrom,judge,watch,reader,title,body,key,report} from './vh-finish-watch.mjs';import {buildSignal,toWire} from './vh-signal.mjs';
const H='a'.repeat(64),D='2026-12-26',S={date:D,segment:1},days=[D,'2026-12-27'],at=t=>Date.parse(D+'T'+t+'+09:00');
const E={...process.env,GIT_AUTHOR_NAME:'t',GIT_AUTHOR_EMAIL:'t@t',GIT_COMMITTER_NAME:'t',GIT_COMMITTER_EMAIL:'t@t'};
const g=(cwd,a)=>{const r=spawnSync('git',a,{cwd,encoding:'utf8',env:E});if(r.status!==0)throw Error(a.join(' ')+r.stderr);return r.stdout;};
function world(){
 const root=mkdtempSync(join(tmpdir(),'vhf-')),mk=(n,b,f,t)=>{const d=join(root,n);g(root,['init','-q','-b',b,d]);mkdirSync(join(d,'signal/vh'),{recursive:true});writeFileSync(join(d,f),t);g(d,['add','.']);g(d,['commit','-qm','i']);return d;};
 const sig=mk('sig','main','README.md','x'),head=mk('head','vh-trial-head','heads-trial.jsonl',''),w=join(root,'w');g(root,['clone','-q',sig,w]);
 const put=(d,f,t)=>{writeFileSync(join(d,f),t);g(d,['add','.']);g(d,['commit','-qm','c']);};
 return {read:reader({git:a=>g(w,a),signalRemote:'origin',signalRef:'refs/heads/main',headRemote:head,headRef:'refs/heads/vh-trial-head'}),
  signal:(event,o={})=>{const s=buildSignal({event,date:D,segment:1,reason_class:event==='stopped'?'refused':'none',consecutive_denied:0,...o});put(sig,`signal/vh/${s.date}-seg${s.segment}-${event}-${H}.json`,toWire(s)+'\n');},
  finish:(run)=>put(head,'heads-trial.jsonl',JSON.stringify({seq:5,hash:H,run_id:run})+'\n')};
}
async function go(w,{from='09:20:10',events={},...o}={}){let n=at(from),polls=0;const r=await watch({slot:S,read:()=>{polls++;return w.read();},now:()=>n,sleep:async ms=>{n+=ms;for(const [t,f] of Object.entries(events))if(n>=at(t)){delete events[t];f();}},everySec:300,...o});return {r,min:Math.round((n-at('09:20:00'))/60000),polls};}
test('今朝の実例：始まっただけで記録も停止の知らせもない → 10:10に異常',async()=>{const w=world();w.signal('started');const x=await go(w);assert.deepEqual([x.r,x.min],['unfinished',50]);assert.equal(title(S,x.r),'[VH 2026-12-26-1] VH異常：12/26 朝の回（終わりの記録なし）');});
test('正常に終わった回は、終わった時点で静かに終了',async()=>{const w=world();w.signal('started');const x=await go(w,{events:{'09:40:00':()=>w.finish('trial-202612261-1')}});assert.equal(x.r,'done');assert.ok(x.min<=26);});
test('断られて止まった・完全停止は、期限を待たずに知らせる（記録が出ていても）',async()=>{
 for(const e of ['stopped','halted']){const w=world();w.signal('started');const x=await go(w,{events:{'09:30:00':()=>{w.signal(e);w.finish('trial-202612261-1');}}});assert.equal(x.r,e);assert.ok(x.min<=16);}
});
test('別の回・別の日の記録や知らせを、この回のものと間違えない',async()=>{const w=world();w.signal('stopped',{segment:2});w.signal('stopped',{date:'2026-12-27'});w.finish('trial-202612262-1');assert.equal((await go(w)).r,'unfinished');});
test('途中の読み取り失敗は続ける。最後まで読めなければ「確認できず」',async()=>{
 const w=world();let k=0;const flaky={read:()=>{if(++k<3)throw Error('net');return w.read();}};w.finish('trial-202612261-1');assert.equal((await go(flaky)).r,'done');
 assert.equal((await go({read:()=>{throw Error('net');}})).r,'unreadable');
});
test('遅れて届いた始まりの知らせは、待たずに判定',async()=>{const w=world(),x=await go(w,{from:'11:00:00'});assert.deepEqual([x.r,x.polls],['unfinished',1]);});
test('対象は開催日の started だけ。試験の知らせ・ほかの種類・変な名前では動かない',()=>{
 const f=(d,s,e)=>`signal/vh/${d}-seg${s}-${e}-${H}.json`;
 assert.deepEqual(slotsFrom([f(D,1,'started'),f(D,1,'started'),f('2026-12-25',1,'started'),f(D,2,'stopped'),'signal/vh/x.json',f(D,3,'started'),'../'+f(D,1,'started')],days),[S]);
});
test('知らせの文に、レースやオッズの情報はない',()=>{for(const r of ['unfinished','unreadable','stopped','halted'])assert.ok(!/undefined|http|race/.test(title(S,r)+body(S,r)));});
test('ジン1：最後の読み取りが2分かかっても、始まりの時刻から60分以内に判定が出る',async()=>{
 let n=at('10:09:59');const r=await watch({slot:S,read:()=>{n+=120000;return {heads:[],signals:[]};},now:()=>n,sleep:async ms=>{n+=ms;}});
 assert.equal(r,'unfinished');assert.ok(n<=at('10:13:00'));
});
test('ジン2：形が正式でない行は、終わりと認めない',()=>{
 const run='trial-202612261-1',ok={seq:5,hash:H,run_id:run},j=h=>judge({slot:S,heads:[h],signals:[]});assert.equal(j(ok),'done');
 for(const h of [{run_id:run},{...ok,seq:-1},{...ok,seq:'5'},{...ok,hash:'x'},{...ok,extra:1},{...ok,run_id:run+'0'},null,[],'x'])assert.equal(j(h),'waiting');
});
test('ジン2：停止と終わりの記録が両方あれば停止。別の回の停止・再開は混ざらない',()=>{
 const heads=[{seq:5,hash:H,run_id:'trial-202612261-1'}],s=(event,o)=>({event,date:D,segment:1,...o});
 assert.equal(judge({slot:S,heads,signals:[s('stopped')]}),'stopped');assert.equal(judge({slot:S,heads,signals:[s('stopped',{segment:2}),s('halted',{date:'2026-12-25'}),s('resumed')]}),'done');
});
test('ジン2：種類が変わっても、101件より前にあっても、同じ回の知らせは1つだけ',()=>{
 const made=[],old=Array.from({length:250},(_,i)=>'別の件'+i),titles=()=>[...made,...old],create=t=>made.push(t);
 assert.deepEqual(['unfinished','unreadable','stopped'].map(result=>report({slot:S,result,titles,create})),['created','already','already']);
 assert.equal(report({slot:{date:D,segment:2},result:'stopped',titles,create}),'created');assert.equal(made.length,2);
 assert.equal(report({slot:S,result:'stopped',titles:()=>[...old,key(S)+' x'],create:()=>assert.fail()}),'already');
 assert.throws(()=>report({slot:S,result:'stopped',titles:()=>{throw Error('gh');},create}));
});
