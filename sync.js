'use strict';
const teamSync=(()=>{
 const enc=new TextEncoder(),dec=new TextDecoder();
 const cursors={train:0,test:0};
 let base,keys,qa,name,running=false,started=false,timer,offline=false,last='',more=false,problem='',view;
 const nick=$('actor');
 nick.value=localStorage.getItem('mineagent:l1:actor')||'';
 function configure(url,s,lab){
   base=url;keys=s;qa=lab;
   name=nick.value.trim()||'标注员-'+crypto.randomUUID().slice(0,6);
   if(!qa)localStorage.setItem('mineagent:l1:actor',name);
 }
 async function call(split,writes,writer){
   const iv=crypto.getRandomValues(new Uint8Array(12)),key=keys[split];
   const packet=enc.encode(JSON.stringify({rev:data.rev,actor:writer||name,writes,since:cursors[split],qa}));
   const payload=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('request:'+split)},key,packet);
   const body=new Uint8Array(payload.byteLength+12);
   body.set(iv);body.set(new Uint8Array(payload),12);
   const resp=await fetch(base+'/sync/'+split,{method:'POST',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',body,signal:AbortSignal.timeout(14000)});
   if(!resp.ok)throw Error('服务不可用 '+resp.status);
   const b=new Uint8Array(await resp.arrayBuffer());
   const hex=Array.from(iv,x=>x.toString(16).padStart(2,'0')).join('');
   const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:b.subarray(0,12),additionalData:enc.encode('response:'+split+':'+hex)},key,b.subarray(12));
   const res=JSON.parse(dec.decode(clear));
   if(res.error)throw Error(res.error);
   return res;
 }
 function state(){
   if(!started)return;
   const {total,conflicts}=reviewStore.pending();
   const el=$('sync');
   el.dataset.mode=conflicts.length||error?'warn':offline?'down':total||more?'wait':'ok';
   el.textContent=error?'保存异常':conflicts.length?'冲突 '+conflicts.length+' 张':offline?'离线 · 待传 '+total:total?'待同步 '+total+' 张':more||!last?'同步中…':'已同步';
   const rec=cur&&reviewStore.info(cur.row.uid);
   const desc=rec?(rec.sync.conflict?'本图冲突 · 点击处理':rec.sync.dirty?'本图待传':'标注人 '+rec.sync.actor):'';
   $('by').textContent=desc;$('by').title=desc;
   el.title=(problem||('上次同步 '+last))+' · 点击查看详情';
 }
 function schedule(ms=450){
   clearTimeout(timer);timer=setTimeout(run,ms);
 }
 function changed(){
   if(!started)return;
   state();schedule(750);
 }
 function refresh(changed){
   Object.assign(data.reviews,changed);
   if(Object.keys(changed).length){
     stats();tiles();
     if(cur&&changed[cur.row.uid]){cur=null;openAt(idx)}
     else if(!cur&&sel[idx]&&changed[sel[idx].uid])openAt(idx);
   }
   state();
 }
 function serial(job){
   const t=chain.then(async()=>{
     if(error||drag||$('work').inert)throw Error('当前操作尚未结束');
     return await job();
   });
   chain=t.catch(()=>{});
   return t;
 }
 async function run(){
   if(!started||running||error)return;
   running=true;more=false;let retry=false;
   try{
     for(const split of Object.keys(keys)){
       const {writes,actor}=reviewStore.pending(split);
       const r=await call(split,writes,actor);
       if(r.changes.length||r.acks.length||r.conflicts.length){
         await serial(async()=>{
           const active=cur?.row.uid;
           const freeze=active&&r.changes.some(x=>x.uid===active)&&!writes.some(w=>w.uid===active)&&!reviewStore.info(active)?.sync.dirty;
           if(freeze)$('work').inert=true;
           try{refresh(await reviewStore.merge(split,r,writes))}
           finally{if(freeze)$('work').inert=false}
         });
       }
       cursors[split]=r.cursor;more=more||r.more;
     }
     offline=false;problem='';last=new Date().toLocaleTimeString('zh-CN',{hour12:false});
   }catch(e){
     if(e.message==='当前操作尚未结束')retry=true;
     else{
       offline=true;
       problem=e.name==='TypeError'||e.name==='TimeoutError'?'请连接校园网或 VPN，并允许本网站访问本地网络。':e.message;
     }
   }finally{
     running=false;state();
     schedule(retry?600:offline?12000:more||reviewStore.pending().total?200:5000);
     if($('teamPanel').open&&!view)show();
   }
 }
 function show(){
   if(!started)return;
   const {total,conflicts}=reviewStore.pending();
   $('syncInfo').textContent=name+'　·　'+(last?'最近同步 '+last:'尚未连接')+'　·　待传 '+total+' 张　·　冲突 '+conflicts.length+' 张';
   $('syncHint').textContent=problem||'修改会自动汇总到服务器。其他成员的进度每隔几秒更新。请在离开前确认显示“已同步”。';
   $('conflictList').replaceChildren();
   for(const uid of conflicts){
     const b=document.createElement('button');b.textContent=uid+'　比较版本';
     b.onclick=()=>compare(uid);$('conflictList').append(b)
   }
   if(!$('teamPanel').open)$('teamPanel').showModal();
 }
 function describe(r){
   return '标注人 '+(r.actor||r.sync.actor)+' · '+new Date(r.updated).toLocaleString()+'\n已判定 '+Object.keys(r.data.actions).length+' 个，补框 '+r.data.boxes.length+' 个，修边 '+Object.keys(r.data.edits).length+' 个\n备注：'+(r.data.note||'无');
 }
 function compare(uid){
   const r=reviewStore.info(uid),c=r?.sync.conflict;if(!c)return show();
   view={uid,v:c.v};$('compareBox').hidden=false;
   $('conflictId').textContent=uid+'　版本冲突';
   $('localText').textContent=describe(r);$('remoteText').textContent=describe(c);
 }
 async function decide(keep){
   if(!view||!confirm(keep?'确认用本机版本更新服务器？原服务器版本会保留在历史中。':'确认采用服务器版本？本机未上传的修改将被替换，请先备份需要保留的版本。'))return;
   const {uid,v}=view;
   try{
     await serial(async()=>{const updated=await reviewStore.resolve(uid,v,keep);refresh({[uid]:updated})});
     view=null;$('compareBox').hidden=true;show();schedule(0);
   }catch(e){alert(e.message)}
 }
 $('sync').onclick=show;$('by').onclick=()=>{show();if(cur)compare(cur.row.uid)};
 $('teamPanel').onclose=()=>{view=null;$('compareBox').hidden=true};
 $('closeTeam').onclick=()=>$('teamPanel').close();
 $('retrySync').onclick=()=>{schedule(0);show()};
 $('takeServer').onclick=()=>decide(false);$('keepMine').onclick=()=>decide(true);
 $('localCopy').onclick=()=>reviewStore.exportFile().catch(e=>alert(e.message));
 window.addEventListener('online',()=>schedule(0));
 window.addEventListener('offline',()=>{offline=true;state()});
 document.addEventListener('visibilitychange',()=>{if(started)run()});
 let leaving=false;
 function unsent(){
   if(leaving||!started)return false;
   const r=reviewStore.pending();
   return !!(r.total||r.conflicts.length);
 }
 function lock(){
   if(unsent()&&!confirm('仍有未上传或冲突的修改。锁定后请在此浏览器以相同访问范围重新解锁，以继续处理。'))return;
   leaving=true;location.reload()
 }
 function start(){started=true;state();schedule(0)}
 return {configure,start,changed,state,lock,unsent,actor:()=>name,workspace:()=>qa?':qa:'+qa:''};
})();
