// Kuro (2026-12-26): 「始まった」の知らせで起き、その回が終わるまで見届ける。
// 終わりの記録が出れば静かに終わる。止まった知らせが来たか、期限までに何も出なければ、1回だけ知らせる。
// 読むのは公開の2か所だけ（hub-signal の signal/vh、vh-observe-run の vh-trial-head）。オッズが取れたかは見分けられない。
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {toWire} from './vh-signal.mjs';
// 終わっているはずの時刻。1レースの回は開始の55分後、全レースの回は最後の取得（朝11:45ごろ・昼16:20ごろ）の後。
// どの回から全レースかは vh/all-races-from.json。Surface の設定 all_races_from と同じ値にする
const DUE={one:{1:'10:15',2:'13:45'},all:{1:'11:55',2:'16:40'}};
export function dueOf(slot,allFrom){
 const day=typeof allFrom==='string'&&/^\d{4}-\d{2}-\d{2}-[12]$/.test(allFrom)?new Date(allFrom.slice(0,10)+'T00:00:00Z'):null;   // 実在する日付だけ
 if(!day||!Number.isFinite(+day)||day.toISOString().slice(0,10)!==allFrom.slice(0,10))throw Error('bad_all_races_from');
 return Date.parse(slot.date+'T'+DUE[slot.date+'-'+slot.segment>=allFrom?'all':'one'][slot.segment]+':00+09:00');
}
export const STARTED=/^signal\/vh\/(\d{4}-\d{2}-\d{2})-seg([12])-started-[0-9a-f]{64}\.json$/;
// earlier：この知らせより前からあったファイル。同じ回の始まりが先に届いていれば、先の見張りに任せて二重に動かない
export function slotsFrom(files,raceDays,earlier=[]){
 const id=x=>x[1]+'#'+x[2],seen=new Set(earlier.map(f=>STARTED.exec(f)).filter(Boolean).map(id));
 const m=new Map();for(const f of files){const x=STARTED.exec(f);if(x&&raceDays.includes(x[1])&&!seen.has(id(x)))m.set(x[1]+'#'+x[2],{date:x[1],segment:Number(x[2])});}
 return [...m.values()];
}
const exactHead=h=>h!==null&&typeof h==='object'&&typeof h.hash==='string'&&Object.keys(h).sort().join()==='hash,run_id,seq'&&Number.isSafeInteger(h.seq)&&h.seq>=0&&/^[0-9a-f]{64}$/.test(h.hash);
// 1つの枠は1回しか動かないので、同じ日・同じ朝昼の停止の知らせは、必ずその回のもの。停止と終わりの記録が両方あれば、停止を優先する。
export function judge({slot,heads,signals}){
 const mine=signals.filter(s=>s.date===slot.date&&s.segment===slot.segment);
 for(const e of ['halted','stopped'])if(mine.some(s=>s.event===e))return e;
 const run='trial-'+slot.date.replaceAll('-','')+slot.segment+'-1';
 // 公開側に行が出るのは、その回が最後まで進み、保存を確かめた後だけ（vh-observe-run の head-plan.mjs）。形が違う行は終わりと認めない
 return heads.some(h=>exactHead(h)&&h.run_id===run)?'done':'waiting';
}
const NAME=s=>Number(s.date.slice(5,7))+'/'+Number(s.date.slice(8))+' '+(s.segment===1?'朝':'昼')+'の回';
const WHY={unfinished:'始まりましたが、終わりの記録が出ていません。途中で止まった恐れがあります',unreadable:'結果の置き場所を読めず、終わったか確かめられません',stopped:'止まったという知らせが来ました',halted:'完全に停止したという知らせが来ました'};
export const key=slot=>'[VH '+slot.date+'-'+slot.segment+']';   // 異常の種類が変わっても同じ。重複を防ぐ目印
export const title=(slot,result)=>key(slot)+' VH異常：'+NAME(slot)+'（'+({unfinished:'終わりの記録なし',unreadable:'確認できず',stopped:'停止',halted:'完全停止'})[result]+'）';
export const body=(slot,result)=>NAME(slot)+'：'+WHY[result]+'。\nクロのチャットを開いて「VH見て」と伝えてください。Surfaceの再起動や手動での起動はしないでください。\n';
export async function watch({slot,allFrom,read,now,sleep,everySec=60}){
 const deadline=dueOf(slot,allFrom);
 for(;;){
  let r='unreadable';try{r=judge({slot,...read()});}catch{}
  if(r==='done')return 'done';
  if(r==='stopped'||r==='halted')return r;
  if(now()>=deadline)return r==='waiting'?'unfinished':r;
  await sleep(Math.min(everySec*1000,Math.max(1000,deadline-now())));
 }
}
const parse=t=>t.split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l);}catch{return null;}});
export function reader({git,signalRemote,signalRef,headRemote,headRef}){
 return ()=>{
  git(['fetch','-q','--no-tags',signalRemote,'+'+signalRef+':refs/vhw/signal']);git(['fetch','-q','--no-tags','--depth=1',headRemote,'+'+headRef+':refs/vhw/head']);
  const names=git(['ls-tree','-r','--name-only','refs/vhw/signal','--','signal/vh']).split('\n').filter(n=>/^signal\/vh\/[^/]+\.json$/.test(n)),signals=[];
  for(const n of names)if(/-(stopped|halted)-/.test(n))try{const v=JSON.parse(git(['show','refs/vhw/signal:'+n]));toWire(v);signals.push(v);}catch{}
  return {heads:parse(git(['show','refs/vhw/head:heads-trial.jsonl'])),signals};
 };
}
// 同じ枠の知らせが、過去のどこかに1つでもあれば出さない
export function report({slot,result,titles,create}){
 if(titles().some(t=>t.startsWith(key(slot))))return 'already';
 create(title(slot,result),body(slot,result));return 'created';
}
// 複数の回が一度に届いても並べて見届ける。pending＝まだ片付いていない回、sending＝送ったが結果が分からない回。予備の知らせはこの2つを見る
export async function watchAll({slots,watchOne,titles,send,save}){
 const pending=new Set(slots.map(key)),sending=new Set(),put=()=>save([...pending],[...sending]);put();
 await Promise.all(slots.map(async slot=>{
  const k=key(slot);
  try{
   const result=await watchOne(slot);console.log('VH_FINISH '+slot.date+' seg'+slot.segment+' '+result);
   if(result!=='done')console.log('VH_ALERT '+report({slot,result,titles,create:(t,b)=>{
    sending.add(k);put();
    try{send(t,b);}catch(e){if(e.notCreated)sending.delete(k);throw e;}
   }}));
   pending.delete(k);
  }catch{console.log('VH_ALERT failed');}
  put();
 }));
 return pending.size===0;
}
// 断られた（HTTP 4xx）と分かる時だけ「作られていない」。時間切れや通信の切断は、作られたかもしれないので分けておく
export const notCreated=r=>r.status!==null&&/\(HTTP 4\d\d\)/.test(r.stderr??'');
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 // 1つの操作は15秒まで。判定の時刻は DUE
 const run=(cmd,a)=>{const r=spawnSync(cmd,a,{encoding:'utf8',timeout:15000,maxBuffer:32*1024*1024});if(r.status!==0)throw Object.assign(Error(cmd+'_failed'),{notCreated:notCreated(r)});return r.stdout;};
 const git=a=>run('git',a),repo=process.env.GITHUB_REPOSITORY,{BEFORE,AFTER,RUNNER_TEMP}=process.env;
 const titles=()=>run('gh',['api','--paginate','repos/'+repo+'/issues?state=all&per_page=100','--jq','.[].title']).split('\n');
 const send=(t,b)=>run('gh',['api','repos/'+repo+'/issues','-f','title='+t,'-f','body='+b,'--jq','.number']);
 const lines=a=>a.map(x=>x+'\n').join('');
 const save=(p,s)=>{writeFileSync(RUNNER_TEMP+'/vh-pending',lines(p));writeFileSync(RUNNER_TEMP+'/vh-sending',lines(s));};
 const days=JSON.parse(readFileSync('vh/race-days.json','utf8')),allFrom=JSON.parse(readFileSync('vh/all-races-from.json','utf8'));
 const files=git(['diff','--name-only','--diff-filter=A',BEFORE,AFTER]).split('\n'),earlier=git(['ls-tree','-r','--name-only',BEFORE,'--','signal/vh']).split('\n');
 const read=reader({git,signalRemote:'origin',signalRef:'refs/heads/main',headRemote:'https://github.com/kskknhkkmr-beep/vh-observe-run.git',headRef:'refs/heads/vh-trial-head'});
 const watchOne=slot=>watch({slot,allFrom,read,now:()=>Date.now(),sleep:ms=>new Promise(f=>setTimeout(f,ms))});
 if(!await watchAll({slots:slotsFrom(files,days,earlier),watchOne,titles,send,save}))process.exitCode=1;   // 次の段（予備の知らせ）が動く
}
