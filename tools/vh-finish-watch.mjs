// Kuro (2026-12-26): 「始まった」の知らせで起き、その回が終わるまで見届ける。
// 終わりの記録が出れば静かに終わる。止まった知らせが来たか、期限までに何も出なければ、1回だけ知らせる。
// 読むのは公開の2か所だけ（hub-signal の signal/vh、vh-observe-run の vh-trial-head）。オッズが取れたかは見分けられない。
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {toWire} from './vh-signal.mjs';
const START={1:'09:20',2:'12:50'};
export const STARTED=/^signal\/vh\/(\d{4}-\d{2}-\d{2})-seg([12])-started-[0-9a-f]{64}\.json$/;
export function slotsFrom(files,raceDays){
 const m=new Map();for(const f of files){const x=STARTED.exec(f);if(x&&raceDays.includes(x[1]))m.set(x[1]+'#'+x[2],{date:x[1],segment:Number(x[2])});}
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
export async function watch({slot,read,now,sleep,limitMin=70,everySec=60}){
 const deadline=Date.parse(slot.date+'T'+START[slot.segment]+':00+09:00')+limitMin*60000;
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
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 // 1つの操作は15秒まで。判定の期限は70分（朝は9:30以降・昼は13:00以降のレースを取るので、正常でも終わりが遅くなる）
 const run=(cmd,a)=>{const r=spawnSync(cmd,a,{encoding:'utf8',timeout:15000,maxBuffer:32*1024*1024});if(r.status!==0)throw Error(cmd+'_failed');return r.stdout;};
 const git=a=>run('git',a),repo=process.env.GITHUB_REPOSITORY;
 const titles=()=>run('gh',['api','--paginate','repos/'+repo+'/issues?state=all&per_page=100','--jq','.[].title']).split('\n');
 // 予備の知らせと目印を共有する。sending がある時は、送った結果が分からないことがある
 const note=(name,text)=>{const d=process.env.RUNNER_TEMP;if(d)writeFileSync(d+'/'+name,text);};
 const send=(t,b)=>run('gh',['issue','create','--repo',repo,'--title',t,'--body',b]);
 const create=(t,b)=>{note('vh-sending','1');send(t,b);};
 const days=JSON.parse(readFileSync('vh/race-days.json','utf8'));
 const files=git(['diff','--name-only','--diff-filter=A',process.env.BEFORE,process.env.AFTER]).split('\n');
 const read=reader({git,signalRemote:'origin',signalRef:'refs/heads/main',headRemote:'https://github.com/kskknhkkmr-beep/vh-observe-run.git',headRef:'refs/heads/vh-trial-head'});
 let failed=false;
 for(const slot of slotsFrom(files,days)){                 // ふつうは1つ。2つ届いても、遅れた方は期限を過ぎているので待たない
  note('vh-slot',key(slot));
  const result=await watch({slot,read,now:()=>Date.now(),sleep:ms=>new Promise(f=>setTimeout(f,ms))});
  console.log('VH_FINISH '+slot.date+' seg'+slot.segment+' '+result);
  if(result!=='done')try{console.log('VH_ALERT '+report({slot,result,titles,create}));}catch{failed=true;}
 }
 if(failed)process.exitCode=1;                             // 知らせを出せなかった時は、次の段（予備の知らせ）が動く
}
