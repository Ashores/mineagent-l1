/* Local, encrypted review data. No access keys are persisted. */
(() => {
  'use strict';
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8', {fatal:true});
  const format = 'DsLMF_L1_review_v1';
  const fail = message => { throw new Error(message); };
  const check = (ok, msg='审核记录格式无效') => { if (!ok) fail(msg); };
  const plain = o => !!o && typeof o==='object' && Object.getPrototypeOf(o)===Object.prototype;
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const shape = (obj,keys) => plain(obj) && Object.keys(obj).every(k=>keys.includes(k));
  const clone = value => structuredClone(value);
  let session;
  function active() {
    if (!session) fail('请先解锁数据集');
    return session;
  }
  function openDB(name) {
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open(name,1);
      request.onupgradeneeded=()=>request.result.createObjectStore('entries',{keyPath:'slot'});
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>resolve(request.result);
    });
  }
  function read(ctx,slot) {
    return new Promise((resolve,reject)=>{
      const tx=ctx.db.transaction('entries','readonly'), store=tx.objectStore('entries');
      const req=slot===undefined?store.getAll():store.get(slot);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error||new Error('本机记录读取失败'));
    });
  }
  // Encrypt before opening the write transaction, then check and write atomically.
  function commit(ctx,changes) {
    if(!changes.length)return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const tx=ctx.db.transaction('entries','readwrite'),store=tx.objectStore('entries');
      let conflict=false;
      tx.oncomplete=()=>{
        for(const entry of changes)ctx.local.set(entry.uid,entry.value);
        resolve();
      };
      tx.onabort=()=>reject(new Error(conflict?'其他窗口已更新审核记录，请先备份当前修改再刷新。':
          tx.error?.name==='QuotaExceededError'?'浏览器存储空间不足，请导出备份。':'审核记录写入失败'));
      for (const {expected,record} of changes) {
        const req=store.get(record.slot);
        req.onsuccess=()=>{
          if(conflict)return;
          const uid=ctx.ids[record.slot];
          if ((req.result?.n??ctx.seed[uid]?.n??0)!==expected) {
            conflict=true;tx.abort();return;
          }
          store.put(record);
        };
      }
    });
  }
  function params(ctx,iv,uid,n) {
    return {name:'AES-GCM',iv,additionalData:enc.encode(JSON.stringify([ctx.name,uid,n]))};
  }
  function edit(ctx,prev){
    return {base:prev?.base||0,mid:crypto.randomUUID(),actor:ctx.actor,dirty:true,conflict:prev?.conflict||null};
  }
  async function pack(ctx,uid,expected,data,updated,sync=edit(ctx,ctx.local.get(uid)?.sync),same=false) {
    const iv=crypto.getRandomValues(new Uint8Array(12)),n=expected+(same?0:1);
    const value={n,data,updated,sync};
    const cipher=await crypto.subtle.encrypt(params(ctx,iv,uid,n),ctx.key,enc.encode(JSON.stringify(value)));
    return {expected,uid,value,record:{slot:ctx.slot.get(uid),n,iv,cipher}};
  }
  async function unpack(ctx,record) {
    const {slot,n,iv,cipher}=record,uid=ctx.ids[slot];
    try {
      const bytes=await crypto.subtle.decrypt(params(ctx,iv,uid,n),ctx.key,cipher);
      const {updated,data,sync}=JSON.parse(dec.decode(bytes));
      return {n,updated,data,sync:sync||edit(ctx)};
    } catch {
      fail('本机审核记录无法解密。请确认访问密钥和数据版本，原记录已保留。');
    }
  }
  // COCO compressed RLE is a signed, delta-coded run length stream.
  function mask(m,w,h,required) {
    check(shape(m,['size','counts']) && Array.isArray(m.size) && m.size.length===2 &&
      m.size[0]===h && m.size[1]===w && typeof m.counts==='string','掩码尺寸或格式不符');
    const s=m.counts,capacity=w*h,prior=[0,0];
    let total=0,area=0,runs=0,i=0;
    while(i<s.length){
      let value=0,unit=1,code;
      do {
        check(i<s.length && unit<=2**25,'掩码编码截断或过长');
        code=s.charCodeAt(i++)-48;check(code>=0 && code<64,'掩码编码字符无效');
        value+=(code&31)*unit;unit*=32;
      }while(code&32);
      if(code&16)value-=unit;
      if(runs>2)value+=prior[runs%2];
      check(value>=0 && (runs===0||value>0) && total+value<=capacity,'掩码范围错误');
      prior[runs%2]=value;total+=value;
      if(runs%2)area+=value;
      runs++;
    }
    check(total===capacity && (!required||area>0),'掩码不完整或已通过空掩码');
  }
  function validate(ctx,uid,d) {
    const row=ctx.rows.get(uid);
    check(row,'此图不在当前访问范围内');
    const {width:w,height:h}=row;
    const ids=new Set(row.items.map(a=>String(a[3])));
    check(shape(d,['checks','actions','boxes','note','edits','models']) &&
      typeof d.note==='string' && d.note.length<=12000 && Array.isArray(d.boxes) &&
      [d.actions,d.checks,d.edits,d.models].every(plain));
    for(const [k,v] of Object.entries(d.actions))check(ids.has(k)&&['accept','reject','revise'].includes(v),'实例编号或审核判定无效');
    for(const [k,v] of Object.entries(d.models))check(ids.has(k)&&['SAM3','SAM2.1'].includes(v),'实例编号或模型无效');
    for(const [k,v] of Object.entries(d.edits)){
      check(ids.has(k),'掩码与本图实例不匹配');
      mask(v,w,h,d.actions[k]==='accept');
    }
    for(const b of d.boxes){
      check(shape(b,['category_id','bbox','accepted','segmentation']) &&
        Number.isSafeInteger(b.category_id) && own(ctx.cats,b.category_id) &&
        Array.isArray(b.bbox) && b.bbox.length===4 && b.bbox.every(Number.isFinite) &&
        (!own(b,'accepted')||typeof b.accepted==='boolean'),'补框类别或格式无效');
      const [x,y,bw,bh]=b.bbox;
      check(x>=0&&y>=0&&bw>0&&bh>0&&x+bw<=w&&y+bh<=h,'补框超出图像范围');
      if(b.accepted||own(b,'segmentation'))mask(b.segmentation,w,h,b.accepted);
    }
    for(const [k,v] of Object.entries(d.checks)){
      check(own(ctx.cats,k)&&['complete','none','missing'].includes(v),'查漏类别或状态无效');
      if(v==='missing')continue;
      const acts=row.items.filter(a=>String(a[0])===k).map(a=>d.actions[a[3]]);
      const extras=d.boxes.filter(b=>String(b.category_id)===k);
      check(v==='none'?acts.every(a=>a==='reject')&&!extras.length:
        acts.every(a=>a==='accept'||a==='reject')&&extras.every(b=>b.accepted)&&(extras.length||acts.includes('accept')),
        '查漏状态与实际审核判定冲突');
    }
  }
  async function snapshot(ctx,initialize=false) {
    const reviews=clone(ctx.seed),records=await read(ctx);
    for(let i=0;i<records.length;i+=32){
      await Promise.all(records.slice(i,i+32).map(async r=>{
        const uid=ctx.ids[r.slot];
        const entry=await unpack(ctx,r);
        if(initialize)ctx.local.set(uid,entry);
        const {n,updated,data}=entry;
        reviews[uid]={n,updated,data};
      }));
    }
    return reviews;
  }
  async function init(index,key,actor,workspace) {
    check(key?.algorithm?.name==='AES-GCM'&&['encrypt','decrypt'].every(u=>key.usages.includes(u)),'请使用支持加密和解密的访问密钥');
    const ids=index.images.map(r=>r.uid).sort();
    const scope=[...new Set(index.images.map(r=>r.split))].sort().join('-');
    const name='MineAgent-L1-v1:'+index.rev+':'+scope+workspace;
    const ctx={name,key,actor,local:new Map(),rev:index.rev,cats:index.categories,ids,seed:clone(index.reviews||{}),
      rows:new Map(index.images.map(row=>[row.uid,row])),slot:new Map(ids.map((uid,i)=>[uid,i]))};
    check(ctx.rows.size===ids.length,'索引含重复图号');
    for(const [uid,r] of Object.entries(ctx.seed))validate(ctx,uid,r.data);
    ctx.db=await openDB(name);
    let reviews;
    try { reviews=await snapshot(ctx,true); }
    catch(e){ctx.db.close();throw e}
    session?.db.close();
    session=ctx;
    return {...index,reviews};
  }
  async function load(uid) {
    const ctx=active();check(ctx.rows.has(uid),'未找到图号');
    const entry=await read(ctx,ctx.slot.get(uid));
    const r=entry?await unpack(ctx,entry):clone(ctx.seed[uid]);
    if(entry&&ctx.local.get(uid)?.n!==r.n)ctx.local.set(uid,r);
    return r?{n:r.n,data:r.data}:{n:0,data:null};
  }
  async function save(uid,{rev,n,data}) {
    const ctx=active();
    check(ctx.rev===rev&&Number.isSafeInteger(n)&&n>=0,'数据版本或记录序号不符');
    validate(ctx,uid,data);
    await commit(ctx,[await pack(ctx,uid,n,data,new Date().toISOString())]);
    return {n:n+1};
  }
  async function exportFile() {
    const ctx=active(),current=await snapshot(ctx);
    const reviews=Object.entries(current).map(([uid,r])=>{
      const {id,width,height,scene,split,helmet_without_person_ref}=ctx.rows.get(uid);
      return {uid,id,width,height,scene,split,helmet_without_person_ref,...r};
    });
    const file=new Blob([JSON.stringify({format,dataset_sha256:ctx.rev,categories:ctx.cats,reviews})],{type:'application/json'});
    const a=document.createElement('a');a.download='DsLMF_L1_review_'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
    a.href=URL.createObjectURL(file);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }
  const stable=x=>JSON.stringify(x,(k,v)=>plain(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
  async function importFile(file) {
    const ctx=active();
    let payload;
    try {payload=JSON.parse((await file.text()).replace(/^\uFEFF/,''))}
    catch {fail('无法读取审核 JSON 备份')}
    check(payload?.format===format&&payload.dataset_sha256===ctx.rev,'备份格式或数据集版本不匹配');
    check(Array.isArray(payload.reviews)&&payload.reviews.length<=ctx.ids.length&&stable(payload.categories)===stable(ctx.cats),'备份类别或数据范围不匹配');
    const local=await snapshot(ctx),seen=new Set(),apply=[],conflict=[];
    for(const r of payload.reviews){
      const uid=r?.uid,row=ctx.rows.get(uid);
      check(row&&!seen.has(uid)&&row.id===r.id&&row.split===r.split&&row.width===r.width&&row.height===r.height&&row.scene===r.scene,
        '备份含重复图号、越权图片或不匹配的分区、场景和尺寸');
      seen.add(uid);
      check(Number.isSafeInteger(r.n)&&r.n>=0&&typeof r.updated==='string'&&Number.isFinite(Date.parse(r.updated)),'审核版本或时间无效');
      validate(ctx,uid,r.data);
      const prev=local[uid];
      if(prev&&stable(prev.data)===stable(r.data))continue;
      if(prev&&ctx.seed[uid]&&stable(ctx.seed[uid].data)===stable(r.data))continue;
      (prev?conflict:apply).push(r);
    }
    if(conflict.length&&confirm('有 '+conflict.length+' 张图与已有审核记录冲突。确定会用备份覆盖这些记录，取消会跳过冲突项并继续导入其他记录。'))apply.push(...conflict);
    const writes=[];
    for(const r of apply)writes.push(await pack(ctx,r.uid,local[r.uid]?.n??0,r.data,r.updated));
    await commit(ctx,writes);
    return '已导入 '+writes.length+' 张，跳过 '+(seen.size-writes.length)+' 张未变更或有冲突的图片。';
  }
  const sizes=new WeakMap();
  function pending(split){
    const ctx=active(),writes=[],conflicts=[],oversize=[];
    let size=0,total=0,actor='';
    for(const [uid,{sync:m,data}] of ctx.local){
      if(split&&ctx.rows.get(uid).split!==split)continue;
      if(m.conflict){conflicts.push(uid);continue}
      if(!m.dirty)continue;
      if(!sizes.has(data))sizes.set(data,enc.encode(JSON.stringify(data)).length);
      if(sizes.get(data)>2097152){oversize.push(uid);continue}
      total++;
      if(!split||writes.length>=10||size>1500000||actor&&actor!==m.actor)continue;
      actor=m.actor;
      writes.push({uid,base:m.base,mid:m.mid,data});
      size+=sizes.get(data);
    }
    return {writes,total,conflicts,actor,oversize};
  }
  async function merge(split,reply,sent){
    const ctx=active(),plans=[],changed={};
    const incoming=new Map();
    for(const row of [...reply.changes,...reply.conflicts]){
      check(ctx.rows.get(row.uid)?.split===split&&Number.isSafeInteger(row.v)&&row.v>0,'服务器记录分区或版本错误');
      if(!incoming.has(row.uid)||incoming.get(row.uid).v<row.v)incoming.set(row.uid,row);
    }
    const ack=new Map(reply.acks.map(a=>[a.uid,a]));
    for(const uid of new Set([...incoming.keys(),...ack.keys()])){
      const old=ctx.local.get(uid),remote=incoming.get(uid),ok=ack.get(uid);
      let m=old?.sync,replace=false;
      if(ok){
        const req=sent.find(w=>w.uid===uid&&w.mid===ok.mid);
        check(req&&m&&ok.v>req.base,'服务器回执不匹配');
        if(m.base===req.base&&!m.conflict){
          m={...m,base:ok.v,dirty:m.mid!==req.mid};
        }
      }
      if(remote&&remote.v>Math.max(m?.base||0,m?.conflict?.v||0)){
        validate(ctx,uid,remote.data);
        const same=old&&stable(old.data)===stable(remote.data);
        if(m?.dirty&&!same){
          m={...m,conflict:remote};
        }else{
          m={base:remote.v,actor:remote.actor,mid:remote.mid,dirty:false};
          replace=!same;
        }
      }
      if(m===old?.sync)continue;
      const n=old?.n??ctx.seed[uid]?.n??0;
      if(replace)changed[uid]={data:remote.data,n:n+1,updated:remote.updated};
      const {data,updated}=replace?remote:old;
      plans.push(await pack(ctx,uid,n,data,updated,m,!replace));
    }
    await commit(ctx,plans);
    return changed;
  }
  const info=uid=>active().local.get(uid);
  async function resolve(uid,v,keep){
    const ctx=active(),local=info(uid),remote=local?.sync.conflict;
    check(remote&&remote.v===v,'对方又更新了这张图，请重新比较。');
    const next=keep?local:remote;
    const sync=keep?edit(ctx,{base:v}):{base:v,actor:remote.actor,mid:remote.mid,dirty:false};
    await commit(ctx,[await pack(ctx,uid,local.n,next.data,keep?new Date().toISOString():next.updated,sync)]);
    return {data:next.data,n:local.n+1};
  }
  window.reviewStore=Object.freeze({init,load,save,exportFile,importFile,pending,merge,resolve,info});
})();
