import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,chmodSync,existsSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {slotsFrom,judge,watch,reader,title,body,key,report,watchAll,notCreated,dueOf} from './vh-finish-watch.mjs';import {buildSignal,toWire} from './vh-signal.mjs';
const H='a'.repeat(64),D='2026-12-26',S={date:D,segment:1},days=[D,'2026-12-27'],at=t=>Date.parse(D+'T'+t+'+09:00');
const ONE='2026-12-27-2';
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
async function go(w,{from='09:20:10',events={},...o}={}){let n=at(from),polls=0;const r=await watch({slot:S,allFrom:ONE,read:()=>{polls++;return w.read();},now:()=>n,sleep:async ms=>{n+=ms;for(const [t,f] of Object.entries(events))if(n>=at(t)){delete events[t];f();}},everySec:300,...o});return {r,min:Math.round((n-at('09:20:00'))/60000),polls};}
test('今朝の実例：始まっただけで記録も停止の知らせもない → 10:15に異常',async()=>{const w=world();w.signal('started');const x=await go(w);assert.deepEqual([x.r,x.min],['unfinished',55]);assert.equal(title(S,x.r),'[VH 2026-12-26-1] VH異常：12/26 朝の回（終わりの記録なし）');});
test('正常に終わった回は、終わった時点で静かに終了',async()=>{const w=world();w.signal('started');const x=await go(w,{events:{'09:40:00':()=>w.finish('trial-202612261-1')}});assert.equal(x.r,'done');assert.ok(x.min<=26);});
test('断られて止まった・完全停止は、期限を待たずに知らせる（記録が出ていても）',async()=>{
 for(const e of ['stopped','halted']){const w=world();w.signal('started');const x=await go(w,{events:{'09:30:00':()=>{w.signal(e);w.finish('trial-202612261-1');}}});assert.equal(x.r,e);assert.ok(x.min<=16);}
});
test('別の回・別の日の記録や知らせを、この回のものと間違えない',async()=>{const w=world();w.signal('stopped',{segment:2});w.signal('stopped',{date:'2026-12-27'});w.finish('trial-202612262-1');assert.equal((await go(w)).r,'unfinished');});
test('途中の読み取り失敗は続ける。最後まで読めなければ「確認できず」',async()=>{
 const w=world();let k=0;const flaky={read:()=>{if(++k<3)throw Error('net');return w.read();}};w.finish('trial-202612261-1');assert.equal((await go(flaky)).r,'done');
 assert.equal((await go({read:()=>{throw Error('net');}})).r,'unreadable');
});
test('遅れて届いた始まりの知らせは、待たずに判定',async()=>{const w=world(),x=await go(w,{from:'12:30:00'});assert.deepEqual([x.r,x.polls],['unfinished',1]);});
test('対象は開催日の started だけ。試験の知らせ・ほかの種類・変な名前では動かない',()=>{
 const f=(d,s,e)=>`signal/vh/${d}-seg${s}-${e}-${H}.json`;
 assert.deepEqual(slotsFrom([f(D,1,'started'),f(D,1,'started'),f('2026-12-25',1,'started'),f(D,2,'stopped'),'signal/vh/x.json',f(D,3,'started'),'../'+f(D,1,'started')],days),[S]);
});
test('知らせの文に、レースやオッズの情報はない',()=>{for(const r of ['unfinished','unreadable','stopped','halted'])assert.ok(!/undefined|http|race/.test(title(S,r)+body(S,r)));});
test('ジン1：最後の読み取りが2分かかっても、期限のすぐ後に判定が出る',async()=>{
 let n=at('10:14:59');const r=await watch({slot:S,allFrom:ONE,read:()=>{n+=120000;return {heads:[],signals:[]};},now:()=>n,sleep:async ms=>{n+=ms;}});
 assert.equal(r,'unfinished');assert.ok(n<=at('10:20:00'));
});
test('ジン2：形が正式でない行は、終わりと認めない',()=>{
 const run='trial-202612261-1',ok={seq:5,hash:H,run_id:run},j=h=>judge({slot:S,heads:[h],signals:[]});assert.equal(j(ok),'done');
 for(const h of [{run_id:run},{...ok,seq:-1},{...ok,seq:'5'},{...ok,hash:'x'},{...ok,extra:1},{...ok,run_id:run+'0'},null,[],'x',{...ok,hash:[H]}])assert.equal(j(h),'waiting');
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
test('1レースの回が開始から50分で終わっても、異常にしない',async()=>{const w=world();w.signal('started');assert.equal((await go(w,{events:{'10:10:00':()=>w.finish('trial-202612261-1')}})).r,'done');});
const yml=readFileSync(new URL('../.github/workflows/vh-finish-watch.yml',import.meta.url),'utf8'),S2={date:D,segment:2};
function fallback({pending,sending=[],titles=[],listFails=false}){
 const d=mkdtempSync(join(tmpdir(),'vhfb-')),log=join(d,'made'),L=a=>a.map(x=>x+'\n').join('');
 writeFileSync(join(d,'gh'),`#!/bin/sh\nif [ "$1" = api ]; then ${listFails?'exit 1':`cat "${d}/titles"`}; else echo "$*" >> "${log}"; fi\n`);chmodSync(join(d,'gh'),0o755);
 writeFileSync(join(d,'titles'),L(titles));if(pending){writeFileSync(join(d,'vh-pending'),L(pending));writeFileSync(join(d,'vh-sending'),L(sending));}
 const sh=yml.split('        run: |\n')[1].split('\n        env:')[0].replace(/^ {10}/gm,'');
 const r=spawnSync('bash',['-e','-c',sh],{encoding:'utf8',env:{PATH:d+':'+process.env.PATH,RUNNER_TEMP:d,GITHUB_REPOSITORY:'o/r',GITHUB_RUN_ID:'7'}});
 return {code:r.status,made:existsSync(log)?readFileSync(log,'utf8').split('\n').filter(Boolean):[]};
}
test('予備：同じ回の知らせがあれば出さない。なければ1件だけ',()=>{
 let x=fallback({pending:[key(S)],titles:['別の件',title(S,'stopped')]});assert.deepEqual([x.code,x.made],[0,[]]);
 x=fallback({pending:[key(S)]});assert.equal(x.code,0);assert.equal(x.made.length,1);assert.ok(x.made[0].includes(key(S)));
});
test('予備：送った結果が分からない回は、一覧に見えなくても送り直さず失敗のまま',()=>{for(const listFails of [false,true]){const x=fallback({pending:[key(S)],sending:[key(S)],listFails});assert.deepEqual([x.code,x.made],[1,[]]);}});
test('予備：複数の回が残れば、それぞれ1件ずつ。片方が不明でも、もう片方は出す',()=>{
 let x=fallback({pending:[key(S),key(S2)]});assert.equal(x.code,0);assert.equal(x.made.length,2);
 x=fallback({pending:[key(S),key(S2)],sending:[key(S)]});assert.equal(x.code,1);assert.equal(x.made.length,1);assert.ok(x.made[0].includes(key(S2)));
});
test('予備：どの回か分からない失敗は、別の知らせ',()=>assert.ok(fallback({}).made[0].includes('どの回か分からない')));
async function all(o){let st;const ok=await watchAll({slots:[S,S2],titles:()=>[],save:(p,s)=>{st=[p,s];},...o});return {ok,pending:st[0],sending:st[1]};}
test('2つの回が同時に届き、先の回だけ知らせに失敗しても、その回が残る',async()=>{
 const x=await all({watchOne:async s=>s.segment===1?'unfinished':'done',send:()=>{throw Error('timeout');}});assert.deepEqual(x,{ok:false,pending:[key(S)],sending:[key(S)]});
 const y=await all({watchOne:async s=>s.segment===1?'unfinished':'done',send:()=>{throw Object.assign(Error('no'),{notCreated:true});}});assert.deepEqual(y,{ok:false,pending:[key(S)],sending:[]});
 const z=await all({watchOne:async()=>'stopped',send:()=>{}});assert.deepEqual([z.ok,z.pending],[true,[]]);
});
test('作られていないと言えるのは、はっきり断られた時だけ',()=>{
 assert.equal(notCreated({status:1,stderr:'gh: Forbidden (HTTP 403)'}),true);
 for(const r of [{status:null,stderr:''},{status:1,stderr:'gh: Bad Gateway (HTTP 502)'},{status:1,stderr:'connection reset'}])assert.equal(notCreated(r),false);
});
test('同じ回の始まりが2回届いたら、後の方は動かない。別の回は待たせない',()=>{
 const f=(s,h)=>`signal/vh/${D}-seg${s}-started-${h.repeat(64)}.json`;
 assert.deepEqual(slotsFrom([f(1,'b')],days,[f(1,'a')]),[]);assert.deepEqual(slotsFrom([f(2,'b')],days,[f(1,'a')]),[S2]);
 assert.match(yml,/group: vh-finish-watch-\$\{\{ github\.sha \}\}\n {2}cancel-in-progress: false/);
});
test('昼の回は、16:21に終われば正常、16:40を過ぎたら異常。GitHubの6時間の上限にも収まる',async()=>{
 const run=async(end)=>{const w=world();let n=at('11:50:20');const r=await watch({slot:S2,allFrom:D+'-1',read:w.read,now:()=>n,sleep:async ms=>{n+=ms;if(end&&n>=at(end)){end=null;w.finish('trial-202612262-1');}},everySec:900});return [r,n];};
 assert.equal((await run('16:21:00'))[0],'done');const [r,n]=await run();assert.equal(r,'unfinished');assert.ok(n<=at('16:41:00')&&n-at('11:50:00')<340*60000);
});
test('切替の境目：12/27の朝までは開始の55分後、昼からは全レースの期限',()=>{
 const due=(date,segment)=>new Date(dueOf({date,segment},ONE)+9*3600e3).toISOString().slice(5,16);
 assert.deepEqual([due(D,1),due(D,2),due('2026-12-27',1),due('2026-12-27',2),due('2027-01-04',1),due('2027-01-04',2)],['12-26T10:15','12-26T13:45','12-27T10:15','12-27T16:40','01-04T11:55','01-04T16:40']);
 for(const v of [undefined,null,'all','2026-12-27','2026-12-27-3','2026-13-01-1','2026-02-30-2'])assert.throws(()=>dueOf(S,v));
 assert.equal(JSON.parse(readFileSync(new URL('../vh/all-races-from.json',import.meta.url),'utf8')),ONE);
});
test('全レースの朝が11:46に終わっても、異常にしない',async()=>{const w=world();assert.equal((await go(w,{allFrom:D+'-1',events:{'11:46:00':()=>w.finish('trial-202612261-1')}})).r,'done');});
test('始まらなかった時の見張り：昼の予定時刻と、昼と判断する条件が同じ',()=>{
 const y=readFileSync(new URL('../.github/workflows/vh-surface-watch.yml',import.meta.url),'utf8'),crons=[...y.matchAll(/- cron: '([^']+)'/g)].map(m=>m[1]);
 assert.deepEqual(crons,['45 0 * * *','15 3 * * *']);assert.equal(/github\.event\.schedule == '([^']+)' && '2' \|\| '1'/.exec(y)[1],crons[1]);
});
