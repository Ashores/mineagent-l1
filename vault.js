'use strict';
const online=(()=>{
 const $=id=>document.getElementById(id);
 const enc=new TextEncoder(),dec=new TextDecoder();
 let catalog,keys={},localKey;
 const buffer=new Map();
 const rawKey=s=>{
   if(!/^[A-Za-z0-9_-]{43}$/.test(s))throw Error('访问文件无效，请选择对应的 .key 文件。');
   return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
 };
 const readGz=async bytes=>{
   const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
   return await new Response(stream).json()
 };
 async function readEnc(path,key,optional=false) {
   let b;
   for(let j=0;j<3;j++){
     try {
       let r=await fetch(optional?path+'?v=batch22':path,{credentials:'omit',referrerPolicy:'no-referrer',cache:j?'reload':'default',signal:AbortSignal.timeout(optional?10000:25000)});
       if(!r.ok)throw Error(r.status);
       b=new Uint8Array(await r.arrayBuffer());break
     } catch(e) {
       if(optional||j===2)throw Error('下载失败，请检查网络后重试。');
       await new Promise(r=>setTimeout(r,600*(j+1)));
     }
   }
   try{return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.subarray(0,12),additionalData:enc.encode(path)},key,b.subarray(12)))}
   catch{throw Error('解密失败，请确认访问文件与数据版本一致。')}
 }
 async function unlock(file){
   if(!file)return;
   if(!window.crypto?.subtle||!window.indexedDB||!window.DecompressionStream||!window.AbortSignal?.timeout)throw Error('请使用新版 Chrome 或 Edge 打开网站。');
   if(file.size>512)throw Error('请选择小于 512 字节的 .key 访问文件。');
   let auth;
   try{auth=JSON.parse((await file.text()).trim())}catch{throw Error('请选择 MineAgent 的 .key 文件。')}
   if(auth.format!=='MineAgent-L1-V2'||!auth.train)throw Error('访问文件格式不正确。');
   let scopes=auth.test?['train','test']:['train'];
   const syncKeys={};
   let parts=await Promise.all(scopes.map(async scope=>{
     let key=await crypto.subtle.importKey('raw',rawKey(auth[scope]),'AES-GCM',false,['decrypt']);
     keys[scope]=key;
     return readGz(await readEnc('vault/'+scope+'.bin',key));
   }));
   let rows=parts.flatMap(x=>x.images);
   for(const s of scopes){
     const source=await crypto.subtle.importKey('raw',rawKey(auth[s]),'HKDF',false,['deriveKey']);
     syncKeys[s]=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode(parts[0].rev),info:enc.encode('mineagent-sync-v1:'+s)},source,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
   }
   const box=Uint8Array.from(atob('+NWlziMavsxLymfRB3vKbevyy5GGEJBY6DLrZ2wadxLq9joTGh7WvtEx/lHviUV43XAVdDI='),x=>x.charCodeAt(0));
   const endpoint=dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:box.slice(0,12),additionalData:enc.encode('sync-server-v1')},keys.train,box.slice(12)));
   if(parts.some(x=>x.rev!==parts[0].rev)||rows.length!==(auth.test?6384:4256))throw Error('数据索引版本不一致。');
   const hk=await crypto.subtle.importKey('raw',rawKey(auth.test||auth.train),'HKDF',false,['deriveKey']);
   localKey=await crypto.subtle.deriveKey({name:'HKDF',salt:enc.encode(parts[0].rev),info:enc.encode('review:'+scopes.join('_')),hash:'SHA-256'},hk,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
   catalog={rev:parts[0].rev,categories:parts[0].categories,images:rows,reviews:Object.assign({},...parts.map(x=>x.reviews))};
   teamSync.configure(endpoint,syncKeys,auth.qa);
   let release;
   if(!navigator.locks)throw Error('请使用支持标签页锁的新版 Chrome 或 Edge。');
   await new Promise((resolve,reject)=>{
     navigator.locks.request('MineAgent:editor:'+catalog.rev+':'+scopes.join('_')+teamSync.workspace(),{ifAvailable:true},lock=>{
       if(!lock){reject(Error('本浏览器已有同一范围的标注页。请返回原标签页，或锁定它后再打开。'));return}
       return new Promise(done=>{release=done;resolve()})
     }).catch(reject);
   });
   if(!auth.test){
     $('split').replaceChildren(new Option('训练集','train'));$('split').disabled=true;
   }
   $('scopeTag').textContent=auth.test?'全量访问':'仅训练集';
   try{await init()}catch(e){release();throw e}
   $('gate').hidden=true;$('work').hidden=false;resize();
   teamSync.start();
   // Sidecars are optional and use only keys already unlocked for this browser.
   assist.start(scopes,async split=>{
     const path='vault/review_'+split+'.bin';
     return readGz(await readEnc(path,keys[split],true));
   });
 }
 async function loadRow(row) {
   let b=await readEnc(row.rel,keys[row.split]);
   let n=new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(0,true);
   let a=await readGz(b.subarray(4,4+n));
   if(a.uid!==row.uid)throw Error('图号核对失败');
   return {items:a.items,blob:new Blob([b.subarray(4+n)],{type:'image/jpeg'})}
 }
 function get(row){
   if(!buffer.has(row.uid)){
    const job=loadRow(row).catch(e=>{buffer.delete(row.uid);throw e});
    buffer.set(row.uid,job);
    if(buffer.size>5)buffer.delete(buffer.keys().next().value);
   }
   return buffer.get(row.uid);
 }
 async function picture(row){
   const [r,saved]=await Promise.all([get(row),reviewStore.load(row.uid)]);
   const url=URL.createObjectURL(r.blob);let img=new Image();
   try{img.src=url;await img.decode()}finally{URL.revokeObjectURL(url)}
   return [img,{items:structuredClone(r.items),...saved}]
 }
 function prefetch(row){if(row&&!navigator.connection?.saveData)get(row).catch(()=>{})}
 const index=()=>reviewStore.init(catalog,localKey,teamSync.actor(),teamSync.workspace());
 return {unlock,index,picture,prefetch};
})();
document.getElementById('closeHelp').onclick=()=>document.getElementById('manual').close();
