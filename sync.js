'use strict';
const teamSync=(()=>{
 const enc=new TextEncoder(),dec=new TextDecoder();
 const cursors={train:0,test:0};
 let base,keys,qa,name,running=false,started=false,timer,offline=false,last='',more=false,problem='',view;
 let boot=true,loaded=0,continuation=null;
 const nick=$('actor');
 const clean=s=>Array.from((s||'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().toWellFormed()).slice(0,32).join('');
 nick.value=localStorage.getItem('mineagent:l1:actor')||'';
 function configure(url,s,lab){
   base=url;keys=s;qa=lab;
   name=clean(nick.value)||'标注员-'+crypto.randomUUID().slice(0,6);
   if(!qa)localStorage.setItem('mineagent:l1:actor',name);
 }
 async function call(split,writes,writer){
   const iv=crypto.getRandomValues(new Uint8Array(12)),key=keys[split];
   const packet=enc.encode(JSON.stringify({rev:data.rev,actor:clean(writer)||name,writes,since:cursors[split],qa}));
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
   const {total,conflicts,oversize}=reviewStore.pending();
   const el=$('sync'),busy=more||!last||seq!==done;
   el.dataset.mode=conflicts.length||error?'warn':offline?'down':total||busy?'wait':'ok';
   el.textContent=error?'保存异常':conflicts.length?'冲突 '+conflicts.length+' 张':offline?'离线 · 待传 '+total:total?'待同步 '+total+' 张':busy?'同步中…':'已同步';
   if(oversize.length){el.dataset.mode='warn';el.textContent='超限 '+oversize.length+' 张'}
   $('localOnly').hidden=!offline;
   if(boot&&!offline)$('msg').textContent='正在同步审核记录…'+(loaded?' 已读取 '+loaded.toLocaleString()+' 条':'');
   const rec=cur&&reviewStore.info(cur.row.uid);
   const desc=rec?(rec.sync.conflict?'本图冲突 · 点击处理':rec.sync.dirty?'本图待传':rec.sync.actor==='L1自动复核'?'最近更新 · L1自动复核':'标注人 '+rec.sync.actor):'';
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
 let needsFilter=false;
 function refresh(changed){
   Object.assign(data.reviews,changed);
   if(boot)return;
   if(Object.keys(changed).length)needsFilter=true;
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
   running=true;let retry=false,again=false;
   const activeSplits=continuation||Object.keys(keys),follow=[];
   try{
     for(const split of activeSplits){
       const {writes,actor}=reviewStore.pending(split);
       const r=await call(split,writes,actor);
       again=again||!!r.more;
       if(r.more)follow.push(split);
       if(r.more||r.changes.length||r.acks.length||r.conflicts.length){more=true;state()}
       if(r.changes.length||r.acks.length||r.conflicts.length){
         await serial(async()=>{
           const active=cur?.row.uid;
           const freeze=active&&r.changes.some(x=>x.uid===active)&&!writes.some(w=>w.uid===active)&&!reviewStore.info(active)?.sync.dirty;
           if(freeze)$('work').inert=true;
           try{refresh(await reviewStore.merge(split,r,writes))}
           finally{if(freeze)$('work').inert=false}
         });
       }
       cursors[split]=r.cursor;
       if(boot)loaded+=r.changes.length;
     }
     continuation=follow.length?follow:null;
     more=again;offline=false;problem='';
     if(!again)last=new Date().toLocaleTimeString('zh-CN',{hour12:false});
   }catch(e){
     continuation=null;
     if(e.message==='当前操作尚未结束')retry=true;
     else{
       offline=true;
       problem=e.name==='TypeError'||e.name==='TimeoutError'?'请连接校园网或 VPN，并允许本网站访问本地网络。':e.message;
     }
   }finally{
     const ready=boot&&(!retry&&!more||offline);
     if(ready)boot=false;
     running=false;state();
     if(ready){stats();filter()}
     if(needsFilter&&!more&&!retry&&!offline&&!error&&!drag&&!$('work').inert&&!document.querySelector('dialog[open]')&&seq===done&&
        !assist.loading()&&(cur||!sel.length)){
       needsFilter=false;
       filter(assist.preserveFrame());
     }
     if(!retry&&!offline&&more)queueMicrotask(run);
     else schedule(retry?600:offline?12000:reviewStore.pending().total?200:5000);
     if($('teamPanel').open&&!view)show();
   }
 }
 function show(){
   if(!started)return;
   const {total,conflicts,oversize}=reviewStore.pending();
   $('syncInfo').textContent=name+'　·　'+(last?'最近同步 '+last:'尚未连接')+'　·　待传 '+total+' 张　·　冲突 '+conflicts.length+' 张';
   $('syncHint').textContent=problem||'修改会自动汇总到服务器。其他成员的进度每隔几秒更新。请在离开前确认显示“已同步”。';
   if(oversize.length)$('syncHint').textContent+='\n以下图片的单图标注超过 2 MiB，仅存本机，请先备份再检查掩码。其余图照常同步。\n'+oversize.join('、');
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
 async function differences(uid,a,b,target,request){
   const lines=[],ids=[];
   const pair=(l,r)=>[l,r].map(s=>text[s]||s||'待判').join(' / ');
   for(const k of Object.keys(cats)){
     if(a.checks[k]!==b.checks[k])lines.push(cats[k]+'　'+pair(a.checks[k],b.checks[k]));
   }
   const row=data.images.find(x=>x.uid===uid);
   for(const [cls,,,id] of row.items){
     const parts=[];
     if(a.actions[id]!==b.actions[id])parts.push(pair(a.actions[id],b.actions[id]));
     if(a.models[id]!==b.models[id])parts.push(pair(a.models[id]||'默认模型',b.models[id]||'默认模型'));
     if(a.edits[id]?.counts!==b.edits[id]?.counts)parts.push('掩码不同');
     if(parts.length){ids.push(id);lines.push(cats[cls]+' #'+id+'　'+parts.join('，'))}
   }
   const extra=JSON.stringify(a.boxes)!==JSON.stringify(b.boxes);
   if(extra)lines.push('补框位置、判定或手绘掩码不同');
   const info=document.createElement('p');
   info.textContent='差异（本机 / 服务器）\n'+(lines.join('\n')||'仅备注或记录格式不同');
   target.append(info);
   if(!ids.length&&!extra)return;
   const [img,r]=await online.picture(row);
   if(view!==request)return;
   const holder=document.createElement('div');holder.style.display='flex';holder.style.gap='4px';
   for(const d of [a,b]){
     const out=document.createElement('canvas');out.width=Math.min(800,row.width);out.height=out.width*row.height/row.width;
     out.style.width='49%';out.style.height='auto';out.title=d===a?'本机':'服务器';
     const pen=out.getContext('2d');pen.scale(out.width/row.width,out.height/row.height);
     pen.drawImage(img,0,0);pen.globalAlpha=.7;
     const paintMask=(s,c)=>pen.drawImage(decode(s,row.width,row.height,c),0,0);
     for(const item of r.items)if(ids.includes(item.id)&&d.actions[item.id]!=='reject')paintMask(d.edits[item.id]||item.segmentation,item.category_id);
     if(extra)for(const box of d.boxes){
       pen.lineWidth=4;pen.strokeStyle=colors[box.category_id];pen.strokeRect(...box.bbox);
       if(box.segmentation)paintMask(box.segmentation,box.category_id);
     }
     holder.append(out);
   }
   target.append(holder);
 }
 function compare(uid){
   const r=reviewStore.info(uid),c=r?.sync.conflict;if(!c)return show();
   view={uid,v:c.v};$('compareBox').hidden=false;
   $('conflictId').textContent=uid+'　版本冲突';
   $('localText').textContent=describe(r);$('remoteText').textContent=describe(c);
   const box=$('diff');box.replaceChildren();
   differences(uid,r.data,c.data,box,view).catch(()=>{if(view?.uid===uid)box.append('预览加载失败，请检查网络后重试。')});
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
   return !!(r.total||r.conflicts.length||r.oversize.length);
 }
 function lock(){
   if(unsent()&&!confirm('仍有未上传或冲突的修改。锁定后请在此浏览器以相同访问范围重新解锁，以继续处理。'))return;
   leaving=true;location.reload()
 }
 function start(){started=true;state();schedule(0)}
 return {configure,start,changed,state,lock,unsent,booting:()=>boot,actor:()=>name,workspace:()=>qa?':qa:'+qa:''};
})();
