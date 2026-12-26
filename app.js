'use strict';
const $=id=>document.getElementById(id),cv=$('photo'),ctx=cv.getContext('2d');
const colors=['','#04cca7','#ffac3e','#499cff','#ab88f3','#ff695d','#e1b402'];
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const text={none:'已查无目标',complete:'已查完整',missing:'有漏标',accept:'通过',reject:'驳回',revise:'需修订'};
const code=uid=>encodeURIComponent(uid);
let data,cats,sel=[],cur=null,idx=0,page=0,token=0,seq=0,done=0,chain=Promise.resolve(),error='',hold=false;
let manual=-1,selected=-1,tool='view',zoom=1,dx=0,dy=0,drag=null,historyMask=[],cursor=null;
const blank=()=>({actions:{},checks:{},boxes:[],edits:{},models:{},note:''});
const notify=(s,bad=false)=>{$('state').textContent=s;$('state').style.color=bad?'#ffaf88':''};
const val=id=>$(id).value;
const chk=id=>$(id).checked;
const pct=n=>n==null?'—':Math.round(n*100)+'%';
const dot=c=>'<i class="dot" style="background:'+colors[c]+'"></i>';
function reviewed(row,c=0){
  if(reviewStore.info(row.uid)?.sync?.conflict)return false;
  const d=data.reviews[row.uid]?.data;if(!d)return false;
  const good=k=>['none','complete'].includes(d.checks[k])&&
    row.items.filter(a=>a[0]==k).every(a=>d.actions[a[3]]==='reject'||(d.actions[a[3]]==='accept'&&d.checks[k]==='complete'))&&
    d.boxes.filter(b=>b.category_id==k).every(b=>b.accepted&&d.checks[k]==='complete')&&
    (d.checks[k]!=='complete'||d.boxes.some(b=>b.category_id==k&&b.accepted)||row.items.some(a=>a[0]==k&&d.actions[a[3]]==='accept'));
  return c?good(c):Object.keys(cats).every(good);
}
function stats(){
 let count=0;for(const row of data.images)if(reviewed(row))count++;
 $('progress').textContent='六类查漏完成 '+count.toLocaleString()+' / '+data.images.length.toLocaleString();
}
function save(){
 if(!cur||error)return;
 const item=cur,uid=item.row.uid,id=++seq,serialized=JSON.stringify(item.d);
 data.reviews[uid]={data:{checks:item.d.checks,actions:item.d.actions,boxes:item.d.boxes,edits:item.d.edits,models:item.d.models}};notify('正在保存…');teamSync.state();
 chain=chain.then(async()=>{
   if(error)return;
   try{
      const r=await reviewStore.save(uid,{rev:data.rev,n:item.n,data:JSON.parse(serialized)});
      item.n=r.n;done=id;
      if(id===seq){notify('已存本机');stats();assist.queueCount(item);tiles();teamSync.changed()}
   }catch(e){error=e.message;notify('保存失败',true);teamSync.state();$('export').textContent='导出当前图';$('savedOnly').hidden=false;alert(error+' 请选择“导出当前图”保留本次修改，刷新后导入单图备份。如有冲突，请先核对其他窗口的编辑。')}
 });
}
window.onbeforeunload=e=>{if(seq!==done||drag||teamSync.unsent()){e.preventDefault();e.returnValue=''}};
function filter(preserve=false){
 // While the sidecar is loading never present a provisional unfiltered item as the first task.
 if(teamSync.booting())return;
 if(assist.loading()){$('msg').textContent='正在整理人工待判…';return}
 const keep=preserve===true&&cur?cur.row:null;
 const c=+val('cat'),q=val('query').trim().toUpperCase(),s=val('source'),f=val('status');
 sel=data.images.filter(r=>{
  if(chk('helm')&&!r.helmet_without_person_ref)return false;
  if(val('split')&&val('split')!==r.split)return false;
  if(q&&(assist.direct(q)?r.uid.toUpperCase()!==q:!(''+r.uid+' '+r.scene).toUpperCase().includes(q)))return false;
  const a=c?r.items.filter(a=>a[0]===c):r.items,d=data.reviews[r.uid]?.data;
  if(val('assign')!=='all'&&Number(r.id)%Number(val('team'))!==Number(val('assign')))return false;
  if(!assist.include(r,c,d))return false;
  if(s==='hint'&&!r.hints.some(h=>!c||h.category_id===c))return false;
  if(s==='added'&&!a.some(o=>o[3]>31619))return false;
  if(s==='edited'&&!a.some(o=>o[4]))return false;
  if(s==='merged'&&!a.some(o=>o[5]))return false;
  if(s==='hat'&&(!r.items.some(o=>o[0]===6)||r.items.some(o=>o[0]===1)))return false;
  if(s==='absent'&&a.length)return false;
  if(s==='high'&&!a.some(o=>o[2]==='high'))return false;
  if(['reference','discovery'].includes(s)&&!a.some(o=>o[1]===s))return false;
  if(c&&!s&&!f&&!val('crossFilter')&&!a.length)return false;
  if(f==='todo'&&reviewed(r,c)||f==='done'&&!reviewed(r,c))return false;
  if(f==='conflict'&&!reviewStore.info(r.uid)?.sync.conflict)return false;
  if(f==='missing'&&!(c?d?.checks[c]==='missing':Object.values(d?.checks||{}).includes('missing')))return false;
  if(f==='revise'&&!a.some(o=>d?.actions[o[3]]==='revise'))return false;
  return true;
 });
 $('scope').textContent=c&&(!s&&f)?'查漏筛选包含无候选的图片':'按 → 换图，刷新队列可移除已处理项';
 assist.queueCount();
 if(keep){
   const pos=sel.indexOf(keep);
   if(pos<0){
     // Keep the current frame stable during an editing session.
     const later=new Set(data.images.slice(data.images.indexOf(keep)+1));
     const j=sel.findIndex(r=>later.has(r));
     sel.splice(j<0?sel.length:j,0,keep);
   }
   idx=sel.indexOf(keep);page=Math.floor(idx/step);tiles();

   return;
 }
 page=0;openAt(0);
}
const step=30;
// Retain the current frame for undo, but show and navigate only unfinished rows.
let visible=[];
function taskQueue(){return ['individual','pending','duplicate','helmet','look'].includes(val('crossFilter'))}
function adjacent(direction){
 const pos=direction>0?visible.find(i=>i>idx):visible.findLast(i=>i<idx);
 if(pos!==undefined)return pos;
 if(direction>0&&taskQueue()&&!visible.includes(idx)&&visible.length)return visible[0];
 return -1;
}
function tiles(){
 visible=sel.map((r,i)=>i).filter(i=>!taskQueue()||assist.remainingRow(sel[i]));
 const before=visible.findIndex(i=>i>=idx);
 page=Math.max(0,Math.floor((before<0?visible.length-1:before)/step));
 const pages=Math.ceil(visible.length/step);$('total').textContent=visible.length+' 张';
 $('prev').disabled=adjacent(-1)<0;$('next').disabled=adjacent(1)<0;
 $('pages').textContent=(pages?page+1:0)+' / '+pages+' 页';$('back').disabled=page<1;$('more').disabled=page>=pages-1;
 const top=$('list').scrollTop;
 $('list').innerHTML=visible.slice(page*step,(page+1)*step).map(i=>{
  const r=sel[i],ok=reviewed(r),high=assist.high(r),add=r.items.filter(a=>a[1]==='discovery').length;
  return '<button class="tile '+(idx===i?'selected':'')+'" data-index="'+i+'"><div class="line"><b>'+esc(r.uid)+'</b><span class="grow"></span><span class="tag '+(ok?'ok':high?'hot':'')+'">'+(ok?'查漏完成':high?'优先复核':assist.progress(r))+'</span></div><small>'+esc(r.scene)+' · '+r.items.length+' 实例 · '+add+' 补检'+assist.tile(r)+(r.hints.length?' · '+r.hints.length+' 待查框':'')+'</small></button>'
 }).join('')||'<div class="empty">'+(taskQueue()?'当前筛选下没有待判项':'没有匹配的图像')+'</div>';
 $('list').scrollTop=top;
}
async function openAt(i){
 const t=++token;
 if(drag)stop();
 await chain;if(error||t!==token)return;
 idx=i;page=Math.floor(i/step);tiles();$('list').querySelector('.selected')?.scrollIntoView({block:'nearest'});

 cur=null;manual=-1;selected=-1;historyMask=[];drag=null;cursor=null;hold=false;
 $('cards').innerHTML=$('hints').innerHTML=$('checks').innerHTML=$('extra').innerHTML=$('cc').textContent=$('ic').textContent=$('meta').textContent='';
 assist.clear();
 $('solo').checked=false;$('note').value='';$('note').disabled=true;
 $('msg').classList.remove('retry');$('msg').textContent=sel.length?'正在读取…':taskQueue()?'当前筛选下没有待判项':'没有符合条件的图片';$('uid').textContent=sel[i]?.uid||'—';
 fit();setTool('view');teamSync.state();if(!sel[i])return;
 try{
  let row=sel[i];const [img,r]=await online.picture(row);
  if(t===token)online.prefetch(sel[i+1]);
  if(t!==token)return;
  if(row.width!==img.naturalWidth||row.height!==img.naturalHeight)throw Error('图像尺寸不匹配');
  const d=r.data||blank();d.models||={};for(const a of r.items)a.map=decode(d.edits[a.id]||a.segmentation,row.width,row.height,a.category_id);
  cur={row,img,d,n:r.n,items:r.items,manuals:d.boxes.map(b=>manualMap(b,row))};selected=r.items.findIndex(a=>(!val('cat')||a.category_id==val('cat'))&&(val('source')!=='added'||a.id>31619)&&(val('source')!=='edited'||a.v2_choice)&&(val('source')!=='merged'||a.merged_ids));
  if(selected<0&&r.items.length)selected=0;
  $('msg').textContent='';$('meta').textContent=row.split+' · '+row.scene+' · '+row.width+' × '+row.height+(row.helmet_without_person_ref?' · 核查人员':'');
  $('note').value=d.note;$('note').disabled=false;$('bc').value=val('cat')||'1';
  const focusTarget=assist.open();panel();fit();setTool('view');
  if(focusTarget&&selected>=0){resize();focusBox(cur.items[selected].bbox)}
  teamSync.state();
 }catch(e){if(t===token){$('msg').textContent='加载失败 · '+e.message+'  点击重试';$('msg').classList.add('retry')}}
}
// COCO compressed counts use signed 5-bit chunks and a delta from two runs back.
function decode(seg,w,h,c){
 if(seg.size[0]!==h||seg.size[1]!==w)throw Error('掩码尺寸错误');
 const s=seg.counts,runs=[];let j=0;
 while(j<s.length){let v=0,b=0,a;do{if(j>=s.length||b>30)throw Error('RLE 截断');a=s.charCodeAt(j++)-48;v|=(a&31)<<b;b+=5}while(a&32);
 if(a&16)v|=-1<<b;if(runs.length>2)v+=runs[runs.length-2];runs.push(v)}
 const map=document.createElement('canvas');map.width=w;map.height=h;
 const m=map.getContext('2d',{willReadFrequently:true}),im=m.createImageData(w,h),rgb=colors[c].slice(1).match(/../g).map(a=>parseInt(a,16));
 let n=0;
 runs.forEach((len,i)=>{const end=n+len;if(len<0||end>w*h)throw Error('RLE 越界');if(i%2)for(;n<end;n++){
   const k=4*((n%h)*w+Math.floor(n/h));im.data[k]=rgb[0];im.data[k+1]=rgb[1];im.data[k+2]=rgb[2];im.data[k+3]=255;
 }else n=end});
 if(n!==w*h)throw Error('RLE 长度错误');m.putImageData(im,0,0);return map
}
function encode(map){
 const w=map.width,h=map.height,p=map.getContext('2d').getImageData(0,0,w,h).data,runs=[];let bit=0,len=0;
 for(let x=0;x<w;x++)for(let y=0;y<h;y++){const v=p[(y*w+x)*4+3]>=128?1:0;if(bit!==v){runs.push(len);len=0;bit=v}len++}
 runs.push(len);let s='';for(let i=0;i<runs.length;i++){let v=runs[i]-(i>2?runs[i-2]:0),more;
 do{let a=v&31;v>>=5;more=(a&16)?v!==-1:v!==0;if(more)a|=32;s+=String.fromCharCode(a+48)}while(more)}
 return {size:[h,w],counts:s}
}
function modelNames(a){return [a.model||'SAM3',a.model==='SAM2.1'?'SAM3':'SAM2.1']}
function modelSelector(a,d){
 if(!a.alt_segmentation)return a.model?'<small>'+esc(a.model)+' · 单模型候选</small>':'';
 const pair=modelNames(a),active=d.models[a.id]||pair[0];
 return '<div class="votes models">'+pair.map((v,j)=>'<button data-model="'+j+'" class="'+(active===v?'on':'')+'">'+v+(j===0?' 默认':'')+'</button>').join('')+'</div>';
}
function panel(){
 if(!cur)return;
 const d=cur.d;
 $('checks').innerHTML=Object.entries(cats).map(([k,name])=>{
  const n=cur.items.filter(a=>a.category_id==k).length+d.boxes.filter(b=>b.category_id==k).length;
  return '<div class="check">'+dot(k)+esc(name)+'<small>'+assist.groupLabel(k,n)+'</small><span class="grow"></span><select data-c="'+k+'" class="'+(d.checks[k]||'')+'">'+['','none','missing','complete'].map(v=>'<option value="'+v+'" '+(v===d.checks[k]?'selected':'')+'>'+(text[v]||'待查')+'</option>').join('')+'</select></div>'
 }).join('');
 $('cc').textContent=Object.keys(cats).filter(k=>reviewed(cur.row,k)).length+' / '+Object.keys(cats).length+' 已查漏';
 $('ic').textContent=cur.items.filter(a=>assist.finished(a)).length+' / '+cur.items.length+' 已判定';
 let top=$('cards').scrollTop;
 $('cards').innerHTML=cur.items.map((a,i)=>{
  const k=a.category_id;
  return '<div class="card '+(i===selected?'selected':'')+'" data-i="'+i+'"><div class="line">'+dot(k)+'<b>'+esc(cats[k])+'</b><span class="tag '+(a.source==='discovery'?'hot':'')+'">'+(a.id>31619?'二轮新增':a.source==='discovery'?'全图补检':'原框分割')+'</span><span class="grow"></span><small>#'+a.id+'</small></div><small>IoU '+pct(a.iou)+' · '+({high:'优先复核',medium:'常规复核',low:'快速复核'}[a.priority]||'待查')+(a.score!=null?' · 置信度 '+pct(a.score):'')+(d.edits[a.id]?' · 已修改':'')+'</small>'+(a.flags?.length?'<small style="color:#a05423">'+esc(a.flags.join(' · '))+'</small>':'')+assist.badge(a,d)+modelSelector(a,d)+'<div class="votes">'+['accept','revise','reject'].map(v=>'<button data-v="'+v+'" class="'+(d.actions[a.id]===v?v:'')+'">'+text[v]+'</button>').join('')+'</div></div>'
 }).join('')||'<div class="empty">没有候选，请逐类检查是否需要补框。</div>';
 $('cards').scrollTop=top;assist.render();
 $('hints').innerHTML=cur.row.hints.map((h,i)=>'<div class="batch"><button title="定位待排查框" data-hint="'+i+'">? '+(i+1)+' '+esc(cats[h.category_id])+' · '+esc(h.reason)+'</button><button data-create="'+i+'">转补框</button></div>').join('');
 assist.hints();
 $('extra').innerHTML=d.boxes.map((b,i)=>'<div class="batch"><button title="选中补框并手绘掩码" class="'+(i===manual?'on':'')+'" data-edit="'+i+'">'+esc(cats[b.category_id])+' '+b.bbox.join(',')+' · 手绘</button><button data-pass="'+i+'" class="'+(b.accepted?'on':'')+'">'+(b.accepted?'已通过':'通过')+'</button><button title="删除" data-del="'+i+'">×</button></div>').join('');
 paint()
}
$('checks').onchange=e=>assist.checkCategory(e.target.dataset.c,e.target.value);
function choose(i){assist.revealSelected(i);if(i!==selected||manual>=0){manual=-1;selected=i;historyMask=[];setTool('view')}panel()}
$('cards').onclick=e=>{
 if(e.target.dataset.pair!=null){assist.compare(e.target);return}
 const card=e.target.closest('[data-i]');if(!card)return;
 const i=+card.dataset.i,a=cur.items[i],d=cur.d,v=e.target.dataset.v;
 if(e.target.dataset.model!=null){
   const j=+e.target.dataset.model,p=modelNames(a);
   if((d.models[a.id]||p[0])!==p[j]){
     if(d.edits[a.id]&&d.edits[a.id].counts!==a.alt_segmentation.counts&&!confirm('切换模型会替换当前修边结果。继续吗？'))return;
     choose(i);historyMask=[];d.models[a.id]=p[j];updateMask(j?a.alt_segmentation:null);$('mask').checked=true;paint();
   }else choose(i);
   return;
 }
 if(v){
 if(v==='accept'&&d.edits[a.id]&&d.edits[a.id].counts===emptyCounts()){alert('空掩码不能通过');return}
 if(d.actions[a.id]===v)delete d.actions[a.id];else d.actions[a.id]=v;
 assist.invalidate(a);if(d.checks[a.category_id]!=='missing')delete d.checks[a.category_id];save()
 }
 const next=v?assist.afterVote(i):i;choose(next);
 if(!v)focusBox(a.bbox);else if(next!==i)fit();
};
function emptyCounts(){let m=document.createElement('canvas');m.width=cur.row.width;m.height=cur.row.height;return encode(m).counts}
function manualMap(b,row){
 if(b.segmentation)return decode(b.segmentation,row.width,row.height,b.category_id);
 const map=document.createElement('canvas');map.width=row.width;map.height=row.height;return map
}
function selectManual(i){selected=-1;manual=i;historyMask=[];setTool('view');panel()}
$('hints').onclick=e=>{
 const t=e.target.dataset;
 if(t.crossAdd!=null){assist.add(+t.crossAdd);return}
 if(t.crossHint!=null){assist.focus(+t.crossHint);return}
 if(t.hint==null&&t.create==null)return;
 const h=cur.row.hints[+(t.hint??t.create)];$('bbox').checked=true;$('solo').checked=false;focusBox(h.bbox);
 if(t.create!=null){
    const old=cur.d.boxes.findIndex(b=>b.category_id===h.category_id&&b.bbox.join()===h.bbox.join());
    if(old>=0){selectManual(old);return}
    const b={category_id:h.category_id,bbox:h.bbox,accepted:false};
    cur.d.boxes.push(b);cur.manuals.push(manualMap(b,cur.row));cur.d.checks[h.category_id]='missing';save();selectManual(cur.d.boxes.length-1)
 }
};
$('extra').onclick=e=>{
 const t=e.target.dataset,d=cur.d;
 if(t.edit!=null){selectManual(+t.edit);focusBox(d.boxes[manual].bbox);setTool('add')}
 if(t.pass!=null){
  const b=d.boxes[+t.pass];
  if(!b.segmentation||b.segmentation.counts===emptyCounts()){alert('需要先手绘非空掩码。');return}
  b.accepted=!b.accepted;d.checks[b.category_id]=b.accepted?'':'missing';if(b.accepted)delete d.checks[b.category_id];save();panel()
 }
 if(t.del!=null){
  const i=+t.del;if(!confirm('删除补框和对应手绘掩码？'))return;
  delete d.checks[d.boxes[i].category_id];d.boxes.splice(i,1);cur.manuals.splice(i,1);save();choose(assist.first());
 }
};
$('note').oninput=()=>{if(cur){cur.d.note=val('note');save()}};


function fit(){if(cur){zoom=Math.min(cv.width/cur.row.width,cv.height/cur.row.height);dx=(cv.width-zoom*cur.row.width)/2;dy=(cv.height-zoom*cur.row.height)/2}paint()}
function focusBox([x,y,w,h]){zoom=Math.min(18,cv.width/(w+40)/1.45,cv.height/(h+40)/1.45);dx=cv.width/2-zoom*(x+w/2);dy=cv.height/2-zoom*(y+h/2);paint()}
function resize(){
 const w=cv.clientWidth,h=cv.clientHeight;
 if(w<=0||h<=0)return;
 const stay=cur&&zoom>0&&cv.width>0&&cv.height>0&&zoom>1.03*Math.min(cv.width/cur.row.width,cv.height/cur.row.height);
 const cx=(cv.width/2-dx)/zoom,cy=(cv.height/2-dy)/zoom;
 cv.width=w;cv.height=h;
 if(stay){dx=w/2-zoom*cx;dy=h/2-zoom*cy;paint()}else fit();
}
new ResizeObserver(resize).observe($('stage'));resize();
function paint(){
 ctx.clearRect(0,0,cv.width,cv.height);if(!cur)return;
 ctx.save();ctx.translate(dx,dy);ctx.scale(zoom,zoom);ctx.imageSmoothingEnabled=zoom<2;
 ctx.drawImage(cur.img,0,0);
 if(!hold){
 const show=cur.items.map((a,i)=>i).filter(i=>i!==selected&&!chk('solo'));if(selected>=0)show.push(selected);
 for(const i of show){
 const a=cur.items[i],active=i===selected;
 if(assist.hidden(a))continue;
 ctx.globalAlpha=(active?1:.64)*((cur.d.actions[a.id]==='reject'&&!active) ? .25 : 1);
 if(chk('mask')){ctx.save();ctx.globalAlpha*=+val('opacity')/100;ctx.drawImage(a.map,0,0);ctx.restore()}
 if(chk('bbox')){
 const [x,y,w,h]=a.bbox;ctx.strokeStyle=colors[a.category_id];ctx.lineWidth=(active?2.3:1.2)/zoom;ctx.strokeRect(x,y,w,h);
 ctx.save();ctx.translate(x,y);ctx.scale(1/zoom,1/zoom);ctx.font='bold 12px sans-serif';
 const t=assist.prefix(a)+cats[a.category_id]+' #'+a.id,tw=ctx.measureText(t).width+10,ty=y*zoom+dy>=18?-18:0;
 ctx.fillStyle=colors[a.category_id];ctx.fillRect(0,ty,tw,18);ctx.fillStyle='#11232b';ctx.fillText(t,5,ty+13);ctx.restore()
 }}
 ctx.globalAlpha=1;ctx.lineWidth=2/zoom;ctx.setLineDash([6/zoom,4/zoom]);
 if(chk('bbox')&&!chk('solo'))cur.row.hints.forEach((h,i)=>{
   ctx.save();ctx.strokeStyle='#ffdc30';ctx.lineWidth=2/zoom;ctx.strokeRect(...h.bbox);
   ctx.font='bold '+(14/zoom)+'px sans-serif';ctx.fillStyle='#ffdc30';ctx.fillText('? '+(i+1),h.bbox[0]+3/zoom,h.bbox[1]+16/zoom);ctx.restore();
 });
 assist.outline(ctx);
 cur.d.boxes.forEach((b,i)=>{
  if(i!==manual&&(chk('solo')||chk('crossOnly')&&b.accepted))return;
  ctx.save();if(chk('mask')){ctx.globalAlpha=val('opacity')/100;ctx.drawImage(cur.manuals[i],0,0);ctx.globalAlpha=1}
  if(chk('bbox')){ctx.strokeStyle=colors[b.category_id];ctx.strokeRect(...b.bbox)}ctx.restore();
 })
 if(drag?.kind==='box'){ctx.strokeStyle='white';ctx.strokeRect(drag.x,drag.y,drag.fx-drag.x,drag.fy-drag.y)}
 if(cursor&&['add','remove'].includes(tool)){ctx.setLineDash([]);ctx.strokeStyle='white';ctx.lineWidth=1.5/zoom;ctx.beginPath();ctx.arc(cursor.x,cursor.y,+val('size')/2,0,Math.PI*2);ctx.stroke()}
 }
 ctx.restore()
}
function setTool(t){
 if(manual<0&&selected<0&&['add','remove'].includes(t))return;
 tool=t;
 document.querySelectorAll('[data-tool]').forEach(b=>{b.classList.toggle('on',b.dataset.tool===t);b.disabled=manual<0&&selected<0&&b.dataset.tool!=='view'});
 $('undo').disabled=!historyMask.length;$('reset').disabled=manual>=0?!cur.d.boxes[manual].segmentation:selected<0||!cur?.d.edits[cur?.items[selected]?.id];
 $('newbox').classList.toggle('on',t==='box');
 $('tip').textContent=t==='box'?'在图中拖动标记漏标目标，点击下方补框可手绘掩码。Esc 取消。':t==='view'?'滚轮缩放 · 空格看原图 · ← → 换图 · 1 通过 / 2 修订 / 3 驳回':'仅修订选中掩码，松开保存。按 Esc 返回选择模式。';
 cv.style.cursor=t==='view'?'grab':'crosshair';
 if(['add','remove'].includes(t)){$('mask').checked=true;$('solo').checked=true}
 paint()
}
function point(e){const r=cv.getBoundingClientRect();return {x:(e.clientX-r.left-dx)/zoom,y:(e.clientY-r.top-dy)/zoom}}
function scale(f,x=cv.width/2,y=cv.height/2){const z=Math.max(.03,Math.min(30,zoom*f));dx=x-(x-dx)*z/zoom;dy=y-(y-dy)*z/zoom;zoom=z;paint()}
cv.onwheel=e=>{e.preventDefault();if(!drag)scale(e.deltaY>0 ? .82 : 1.22,e.offsetX,e.offsetY)};
function stroke(x,y){
 const a=manual>=0?{...cur.d.boxes[manual],map:cur.manuals[manual]}:cur.items[selected],m=a.map.getContext('2d');m.save();
 m.globalCompositeOperation=drag.kind==='remove'?'destination-out':'source-over';
 m.strokeStyle=m.fillStyle=colors[a.category_id];m.lineWidth=+val('size');m.lineCap='round';
 m.beginPath();m.moveTo(drag.x,drag.y);m.lineTo(x,y);m.stroke();m.beginPath();m.arc(x,y,m.lineWidth/2,0,2*Math.PI);m.fill();m.restore();drag.x=x;drag.y=y;
}
cv.onpointerdown=e=>{
 if(!cur||drag||hold||e.button!==0)return;
 const p=point(e);cv.setPointerCapture(e.pointerId);drag={kind:tool,x:p.x,y:p.y,fx:p.x,fy:p.y,ox:e.clientX,oy:e.clientY,dx,dy};
 if(tool==='add'||tool==='remove'){historyMask.push((manual>=0?cur.d.boxes[manual].segmentation:cur.d.edits[cur.items[selected].id])||null);if(historyMask.length>20)historyMask.shift();stroke(p.x,p.y);paint()}
};
cv.onpointermove=e=>{
 if(!cur)return;
 const p=cursor=point(e);
 if(drag){
 if(drag.kind==='view'){dx=drag.dx+e.clientX-drag.ox;dy=drag.dy+e.clientY-drag.oy}
 else if(drag.kind==='box'){drag.fx=p.x;drag.fy=p.y}
 else stroke(p.x,p.y)
 }if(drag||['add','remove'].includes(tool))paint()
};
function updateMask(seg){
 if(manual>=0){
   const d=cur.d,b=d.boxes[manual];
   if(seg)b.segmentation=seg;else delete b.segmentation;
   b.accepted=false;d.checks[b.category_id]='missing';cur.manuals[manual]=manualMap(b,cur.row);save();panel();setTool(tool);return;
 }
 if(selected<0)return;
 const a=cur.items[selected],d=cur.d;
 if(seg)d.edits[a.id]=seg;else delete d.edits[a.id];
 a.map=decode(seg||a.segmentation,cur.row.width,cur.row.height,a.category_id);
 d.actions[a.id]='revise';assist.invalidate(a);if(d.checks[a.category_id]!=='missing')delete d.checks[a.category_id];save();panel();setTool(tool)
}
function stop(){
 if(!drag||!cur)return;
 const p=drag;drag=null;
 if(p.kind==='view'){
 if(Math.abs(dx-p.dx)+Math.abs(dy-p.dy)<4){
 const x=Math.floor(p.x),y=Math.floor(p.y);
 const i=chk('solo')||hold?-1:cur.items.findIndex(a=>{
   if(!assist.pickable(a))return false;
   if(chk('mask')&&+val('opacity')>0)return a.map.getContext('2d').getImageData(x,y,1,1).data[3]>0;
   const [l,t,w,h]=a.bbox;
   return chk('bbox')&&x>=l&&x<l+w&&y>=t&&y<t+h;
 });
 if(i>=0){choose(i);$('cards').querySelector('.selected')?.scrollIntoView({block:'nearest'})}}
 }else if(p.kind==='box'){
 const clamp=(v,m)=>Math.max(0,Math.min(m,Math.round(v)));
 const [x,x2]=[p.x,p.fx].map(x=>clamp(x,cur.row.width)).sort((a,b)=>a-b),[y,y2]=[p.y,p.fy].map(y=>clamp(y,cur.row.height)).sort((a,b)=>a-b);
 if(x2>x&&y2>y){let k=+val('bc');const b={category_id:k,bbox:[x,y,x2-x,y2-y],accepted:false};cur.d.boxes.push(b);cur.manuals.push(manualMap(b,cur.row));cur.d.checks[k]='missing';save();selectManual(cur.d.boxes.length-1);$('extra').scrollLeft=$('extra').scrollWidth}
 setTool('view')
 }else updateMask(encode(manual>=0?cur.manuals[manual]:cur.items[selected].map));
 paint()
}
cv.onpointerup=stop;cv.onpointercancel=stop;cv.onpointerleave=()=>{cursor=null;paint()};
$('newbox').onclick=()=>setTool(tool==='box'?'view':'box');
$('drawbar').onclick=e=>{if(e.target.dataset.tool)setTool(e.target.dataset.tool)};
$('undo').onclick=()=>{if(historyMask.length)updateMask(historyMask.pop())};
$('reset').onclick=()=>{historyMask=[];if(selected>=0)delete cur.d.models[cur.items[selected].id];updateMask(null)};
$('plus').onclick=()=>scale(1.33);$('minus').onclick=()=>scale(.75);$('fit').onclick=fit;
for(const id of ['mask','bbox','opacity','solo','size'])$(id).oninput=paint;
for(const [id,direction] of [['prev',-1],['next',1]]){
 $(id).onclick=()=>{const i=adjacent(direction);if(i>=0)openAt(i)};
}
$('back').onclick=()=>openAt(visible[(page-1)*step]);$('more').onclick=()=>openAt(visible[(page+1)*step]);
$('list').onclick=e=>{const b=e.target.closest('[data-index]');if(b)openAt(+b.dataset.index)};
$('export').onclick=async()=>{await chain;if(!error){try{await reviewStore.exportFile();notify('已导出备份')}catch(e){alert(e.message)}}else if(cur){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({format:'DsLMF_L1_review_v1',dataset_sha256:data.rev,categories:cats,reviews:[{uid:cur.row.uid,id:cur.row.id,scene:cur.row.scene,width:cur.row.width,height:cur.row.height,split:cur.row.split,helmet_without_person_ref:cur.row.helmet_without_person_ref,n:cur.n+1,updated:new Date().toISOString(),data:cur.d}]})]));a.download=cur.row.uid+'_unsaved.json';a.click()
}};
window.onkeydown=e=>{
 if($('crossCompare').open||$('crossDialog').open||$('work').hidden||$('work').inert||$('manual').open||$('teamPanel').open)return;
 if(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)&&!(e.code==='Space'&&e.target.type==='checkbox'))return;
 if(e.key==='Escape'){if(drag?.kind==='box')drag=null;else if(drag)stop();setTool('view');return}
 if(drag)return;
 if(!e.repeat&&!e.ctrlKey&&!e.metaKey&&selected>=0&&['1','2','3'].includes(e.key)){
  $('cards').querySelector('.selected:not([hidden]) [data-v="'+['accept','revise','reject'][+e.key-1]+'"]')?.click();
  return
 }
 if(e.code==='Space'){e.preventDefault();hold=true;paint()}
 if(e.key==='ArrowLeft')$('prev').click();if(e.key==='ArrowRight')$('next').click()
};
window.onkeyup=e=>{if(e.code==='Space'){hold=false;paint()}};window.onblur=()=>{hold=false;paint()};
async function init(){
 data=await online.index();cats=data.categories;
 for(const [k,name] of Object.entries(cats))for(const id of ['cat','bc'])$(id).add(new Option(name,k));
 for(const id of ['cat','source','status','split','helm'])$(id).onchange=filter;
 $('query').oninput=filter;
 const qs=new URLSearchParams(location.search);
 if(qs.get('split')==='all'&&!$('split').disabled)$('split').value='';
 if(['test','train'].includes(qs.get('split'))&&!$('split').disabled)$('split').value=qs.get('split');
 if(/^(?:[2-9]|1[0-9]|20)$/.test(qs.get('team'))){$('team').value=qs.get('team');makeGroups();if(+qs.get('part')>=1&&+qs.get('part')<=+val('team'))$('assign').value=String(+qs.get('part')-1)}

 const q=qs.get('queue'),target=qs.get('uid'),direct=data.images.find(r=>r.uid===target);
 const allSplits=()=>{if(!$('split').disabled&&!qs.has('split'))$('split').value=''};
 $('crossFilter').value='';
 if(target){
   // A UID explicitly addresses a single row regardless of other query parameters.
   // An unavailable / out-of-scope UID must never silently open an unrelated row.
   $('query').value=target;
   if(direct)$('split').value=direct.split;
   $('assign').value='all';
 }else if(['added','edited','merged','hat'].includes(q)){
   allSplits();$('source').value=q;
 }else if(['helmet-missing','helmet-found'].includes(q)){
   allSplits();$('cat').value='1';$('source').value=q==='helmet-missing'?'absent':'discovery';$('helm').checked=true;
 }else{
   allSplits();
   if(['conflict','revise','missing','done','todo'].includes(q))$('status').value=q;
   else if(q!=='all')$('crossFilter').value=q&&[...$('crossFilter').options].some(o=>o.value===q)?q:'individual';
 }
 $('crossFilter').onchange=()=>{
   assist.resetRetry();$('crossOnly').checked=true;
   if(['miss','human'].includes(val('crossFilter')))$('coverage').open=true;
   filter()
 };
 $('status').onchange=()=>{
   if(val('status')){assist.resetRetry();$('crossFilter').value=''}
   filter();
 };
 $('crossRefresh').onclick=()=>filter();
 $('crossAll').onclick=()=>{
   assist.resetRetry();
   for(const id of ['cat','source','query','status','crossFilter'])$(id).value='';
   $('helm').checked=false;$('crossOnly').checked=false;$('assign').value='all';
   if(!$('split').disabled)$('split').value='';
   filter();
 };
 notify('本机自动保存');stats();filter()
}



$('savedOnly').onclick=async()=>{try{await reviewStore.exportFile()}catch(e){alert(e.message)}};
$('msg').onclick=()=>{if($('msg').classList.contains('retry'))openAt(idx)};
for(let n=2;n<=20;n++)$('team').add(new Option(n+' 人分工',n));
function makeGroups(){
 $('assign').replaceChildren(new Option('全组','all'));
 for(let i=0;i<+val('team');i++)$('assign').add(new Option('第 '+(i+1)+' 组',i));
}
makeGroups();$('team').onchange=()=>{makeGroups();filter()};$('assign').onchange=filter;
$('share').onclick=async()=>{
 let u=new URL(location.href);u.search='';u.hash='';
 u.searchParams.set('v','cross4');
 u.searchParams.set('split',val('split')||'all');
 u.searchParams.set('queue',val('crossFilter')||val('status')||'all');
 if(val('assign')!=='all'){u.searchParams.set('team',val('team'));u.searchParams.set('part',1+Number(val('assign')))}
 try{await navigator.clipboard.writeText(u.href);notify('已复制分工链接')}catch{prompt('复制分工链接，另行提供访问文件',u.href)}
};
$('backup').onchange=async e=>{
 const f=e.target.files[0];e.target.value='';if(!f||error)return;
 await chain;if(error)return;
 $('work').inert=true;
 try{
  const note=await reviewStore.importFile(f);data=await online.index();stats();filter();teamSync.changed();alert(note)
 }catch(e){alert(e.message)}finally{$('work').inert=false}
};
$('lock').onclick=async()=>{await chain;if(!error)teamSync.lock()};
$('help').onclick=()=>$('manual').showModal();
$('choose').onclick=()=>$('access').click();
let unlocking=false;
async function enter(file){
 if(!file||unlocking)return;unlocking=true;
 const report=$('feedback');report.textContent='正在解密图像索引和读取本机进度…';$('choose').disabled=true;
 try{await online.unlock(file)}catch(e){report.textContent=e.message||'无法解锁，请检查文件后重试';$('choose').disabled=false;unlocking=false}
}
$('access').onchange=e=>{let f=e.target.files[0];e.target.value='';enter(f)};
$('gate').ondragover=e=>{e.preventDefault();$('choose').classList.add('drag')};
$('gate').ondragleave=()=>$('choose').classList.remove('drag');
$('gate').ondrop=e=>{e.preventDefault();$('choose').classList.remove('drag');enter(e.dataTransfer.files[0])};

/* Optional, split-scoped review suggestions. Never write suggestions into the
   shared record until the operator explicitly accepts eligible instances. */
const assist=(()=>{
 const byUid=new Map(),status=new Map();
 let fetchSplit,locator=-1,reveal=false,lastConflict=false,interacted=false;
 const entry=new URLSearchParams(location.search);
 let jumpKey=entry.get('instance'),retryQueue='';
 const loading=()=>!status.size||[...status.values()].includes('loading');
 const direct=q=>q===entry.get('uid')?.toUpperCase();
 let touched=false;
 for(const action of ['pointerdown','keydown','input'])
   $('work').addEventListener(action,()=>{touched=true},{capture:true,once:true});
 const preserveFrame=()=>!!cur&&(touched||!!seq||!!entry.get('uid'));
 const resetRetry=()=>{retryQueue=''};
 function applyQueue(){
   if(loading())return;
   const failed=[...status.values()].includes('failed');
   if(failed&&val('crossFilter')&&!['individual','human','miss','rejected'].includes(val('crossFilter'))){
     retryQueue=val('crossFilter');
     $('crossFilter').value='';
   }else if(!failed&&retryQueue&&!val('crossFilter')){
     if(!cur||!interacted&&!drag&&manual<0&&tool==='view'&&!historyMask.length&&seq===done&&!error&&!document.querySelector('dialog[open]')){
       $('crossFilter').value=retryQueue;
     }
     retryQueue='';
   }
   if((!teamSync.booting()&&!cur)||val('crossFilter')||retryQueue){
     if(cur&&(error||drag||manual>=0||tool!=='view'||historyMask.length||seq!==done||document.querySelector('dialog[open]')))return;
     filter();
   }
 }
 const own=(o,key)=>Object.prototype.hasOwnProperty.call(o||{},key);
 const assert=ok=>{if(!ok)throw Error('复核数据不匹配')};
 const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
 const final=v=>v==='accept'||v==='reject';
 // The build injects storage's pure validator here, without touching storage
 // or the current draft. A suggested contour must also have nonzero area.
 const checkHint=(()=>{
     const fail = message => { throw new Error(message); };
  const check = (ok, msg='审核记录格式无效') => { if (!ok) fail(msg); };
  const plain = o => !!o && typeof o==='object' && Object.getPrototypeOf(o)===Object.prototype;
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const shape = (obj,keys) => plain(obj) && Object.keys(obj).every(k=>keys.includes(k));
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

   return (row,k,box,cut)=>{
     const b={category_id:k,bbox:box,accepted:cut!=null};
     if(cut!=null){
       assert(typeof cut==='string'&&cut.length<=360000);
       b.segmentation={size:[row.height,row.width],counts:cut};
     }
     validate({rows:new Map([[row.uid,row]]),cats},row.uid,{...blank(),boxes:[b]});
   };
 })();
 function validate(split,p){
   assert(p?.version==='cross4'&&p.rev===data.rev&&object(p.images));
   const rows=data.images.filter(r=>r.split===split),items=new Map();
   assert(Object.keys(p.images).length===rows.length);
   for(const r of rows){
     const a=p.images[r.uid];
     assert(own(p.images,r.uid)&&object(a)&&Array.isArray(a.ok)&&Array.isArray(a.look)&&Array.isArray(a.miss)&&Array.isArray(a.yes)&&Array.isArray(a.no));
     const ids=new Map(r.items.map(v=>[v[3],v[0]]));
     const all=a.ok.concat(a.look,a.yes,a.no);
     assert(new Set(all).size===all.length&&all.every(id=>Number.isSafeInteger(id)&&ids.has(id)));
     const previous=a.previous===undefined?[]:a.previous;
     assert(Array.isArray(previous)&&new Set(previous).size===previous.length&&
       previous.every(id=>Number.isSafeInteger(id)&&ids.has(id)));
     const why=a.why??{};
     assert(object(why)&&Object.entries(why).every(([id,t])=>String(Number(id))===id&&ids.has(Number(id))&&typeof t==='string'));
     const cuts=a.cuts||[];
     assert(Array.isArray(cuts)&&(!cuts.length||cuts.length===a.miss.length));
     const miss=a.miss.map((m,i)=>{
       assert(Array.isArray(m)&&m.length===6&&m.every(Number.isFinite));
       const [k,x,y,w,h,score]=m;
       assert(Number.isInteger(k)&&own(cats,k)&&score>=0&&score<=1);
       const cut=cuts[i],box=[x,y,w,h];
       try{checkHint(r,k,box,cut)}
       catch{return {k,score,invalid:true}}
       return {k,box,score,cut};
     });
     // The structured relationship controls eligibility. Reason text can flag
     // a missing or conflicting relationship, never create one on its own.
     assert(object(a.keep));
     const keep=new Map(),duplicates=new Map(),watch=new Map();
     assert(a.watch===undefined||object(a.watch));
     for(const [key,refs] of Object.entries(a.watch||{})){
       const id=Number(key),k=ids.get(id);
       assert(String(id)===key&&[1,6].includes(k)&&[...a.yes,...a.no,...a.ok].includes(id)&&Array.isArray(refs)&&refs.length&&
         new Set(refs).size===refs.length&&refs.every(j=>Number.isSafeInteger(j)&&ids.get(j)===(k===1?6:1)));
       watch.set(id,refs);
     }
     for(const [key,ref] of Object.entries(a.keep)){
       const id=Number(key);
       assert(String(id)===key&&a.no.includes(id)&&Number.isSafeInteger(ref)&&
         ids.has(ref)&&ids.get(ref)===ids.get(id)&&(a.yes.includes(ref)||a.ok.includes(ref)));
       keep.set(id,ref);
       if(!duplicates.has(ref))duplicates.set(ref,[]);
       duplicates.get(ref).push(id);
     }
     for(const id of a.no){
       const reason=why[id]||'';
       if(reason.includes('重复'))assert(keep.has(id));
       for(const m of reason.matchAll(/与\s*#(\d+)\s*重复/g))assert(keep.get(id)===Number(m[1]));
     }
     // Text links never create automatic decisions or modify keep or duplicates.
     const links=new Map();
     for(const [id,k] of ids){
       const refs=new Map();
       if(keep.has(id))refs.set(keep.get(id),'原建议保留');
       for(const ref of duplicates.get(id)||[])refs.set(ref,'原建议排除');
       for(const m of (why[id]||'').matchAll(/与\s*#(\d+)\s*疑似重复/g)){
         const ref=Number(m[1]);
         if(ref!==id&&ids.get(ref)===k&&!refs.has(ref))refs.set(ref,'疑似重复');
       }
       // Person-to-helmet comparisons are display-only. They never create a keep link.
       if(k===1)for(const m of (why[id]||'').matchAll(/对照帽\s*#(\d+)/g)){
         const ref=Number(m[1]);
         if(ids.get(ref)===6)refs.set(ref,'安全帽');
       }
       if(refs.size)links.set(id,refs);
     }
     const batch=a.importWatch;
     if(batch!==undefined){
       assert((split==='test'||split==='train')&&object(batch)&&Number.isSafeInteger(batch.v)&&batch.v>0&&object(batch.targets));
       const star=t=>{const c=keep.get(t)??t;return [c,...(duplicates.get(c)||[])]};
       for(const [key,refs] of Object.entries(batch.targets)){
         const i=Number(key),group=star(i);
         assert(ids.has(i)&&String(i)===key&&object(refs)&&all.includes(i));
         const linked=new Set(group.flatMap(t=>(watch.get(t)||[]).flatMap(star)));
         assert(linked.size&&linked.size===Object.keys(refs).length);
         for(const [n,v] of Object.entries(refs)){
           assert(linked.has(+n)&&String(+n)===n&&Array.isArray(v)&&v.length===3);
           const [act,model,mask]=v;
           assert([null,'accept','reject'].includes(act)&&[null,'SAM3','SAM2.1'].includes(model));
           assert(mask===null||object(mask)&&typeof mask.counts==='string'&&mask.size?.[0]===r.height&&mask.size?.[1]===r.width);
         }
       }
     }
     items.set(r.uid,{batch,uid:r.uid,previous:new Set(previous),ok:new Set(a.ok),look:new Set(a.look),yes:new Set(a.yes),no:new Set(a.no),why,miss,keep,duplicates,links,watch});
   }
   return items;
 }
 async function load(s){
   status.set(s,'loading');statusLine();
   try{
     const verified=validate(s,await fetchSplit(s));
     for(const [uid,v] of verified)byUid.set(uid,v);
     status.set(s,'ready');
   }catch{status.set(s,'failed')}
   statusLine();applyQueue();
   if(sel.length)tiles();
   if(cur?.row.split===s){
     if(!drag&&manual<0&&tool==='view'&&!historyMask.length&&(!interacted||selected<0)){open();setTool('view')}
     else if(selected>=0){
       if(current(cur.items[selected])!=='human')$('crossOnly').checked=false;
       revealSelected(selected);
     }
     panel();
   }
 }
 function statusLine(){
   const busy=[...status.values()].includes('loading');
   const failed=[...status].filter(([,a])=>a==='failed').map(([s])=>s==='train'?'训练集':'测试集');
   $('crossFilter').disabled=busy;
   for(const option of $('crossFilter').options)
     option.disabled=!!failed.length&&!byUid.size&&!['','individual','human','miss','rejected'].includes(option.value);
   $('crossStatus').hidden=!failed.length&&!busy;
   $('crossStatus').querySelector('span').textContent=failed.length?failed.join('、')+'缺少复核建议，仍可人工审核。':'正在读取模型建议…';
   $('crossRetry').hidden=!failed.length;
 }
 function start(scopes,loader){
   fetchSplit=loader;
   for(const split of scopes)void load(split);
 }
 $('crossRetry').onclick=()=>{for(const [s,state] of status)if(state==='failed')void load(s)};
 const conflict=row=>!!reviewStore.info(row.uid)?.sync?.conflict;
 const edited=(d,id)=>own(d?.models,id)||own(d?.edits,id);
 function sameChanged(x,d,id){
   const ref=x?.keep.get(id);
   return ref!==undefined&&(edited(d,ref)||['reject','revise'].includes(d?.actions?.[ref]))||
     !!x?.duplicates.get(id)?.some(r=>edited(d,r)||['accept','revise'].includes(d?.actions?.[r]));
 }
 function linkedChange(x,d,id){
   if(!x||!x.watch.size)return false;
   // A linked decision confirmed in the same import is valid only for that precise neighborhood.
   const pinned=x.batch?.targets?.[id];
   const vote=d?.actions?.[id],aligned=vote==='reject'&&x.no.has(id)||vote==='accept'&&(x.ok.has(id)||x.yes.has(id));
   if(pinned&&aligned&&!edited(d,id)&&(reviewStore.info(x.uid)?.sync?.base||0)>=x.batch.v){
     return Object.entries(pinned).some(([j,[action,model,seg]])=>{
       const current=d?.edits?.[j]??null;
       return (d?.actions?.[j]??null)!==action||(d?.models?.[j]??null)!==model||
        (current?.counts??null)!==(seg?.counts??null)||(current?.size?.[0]??null)!==(seg?.size?.[0]??null)||
        (current?.size?.[1]??null)!==(seg?.size?.[1]??null);
     });
   }
   // Check the direct dependency and the entire same-object star. Never follow a cycle.
   const center=x.keep.get(id)??id;
   return [center,...(x.duplicates.get(center)||[])].some(i=>x.watch.get(i)?.some(j=>{
     const ref=x.keep.get(j)??j;
     return [ref,...(x.duplicates.get(ref)||[])].some(t=>{
       const vote=d?.actions?.[t];
       return edited(d,t)||vote==='revise'||(x.no.has(t)?vote==='accept':vote==='reject');
     });
   }));
 }
 function broken(x,d,id){return sameChanged(x,d,id)||linkedChange(x,d,id)}
 // All automated paths (including filtered tiles) share the same eligibility test.
 // No overlay field is copied into d by a read or by the ordinary save() function.
 function mode(x,d,id,k){
   // A previously saved action has no provenance. Preserve it. If later edits broke
   // a relationship, the affected class must be confirmed separately before bulk completion.
   const vote=d?.actions?.[id];
   const aligned=(vote==='reject'&&x?.no.has(id))||(vote==='accept'&&(x?.ok.has(id)||x?.yes.has(id)));
   if(aligned&&broken(x,d,id)&&!['complete','none'].includes(d?.checks?.[k]))return 'human';
   if(final(d?.actions?.[id]))return 'done';
   return 'human';
 }
 function invalidate(a){
   // Called by an explicit vote/mask change only. Do not change another instance's
   // action or mask. Re-open the coverage check that depended on the changed evidence.
   const d=cur.d,x=byUid.get(cur.row.uid);
   if(!x||![1,6].includes(a.category_id))return;
   const center=x.keep.get(a.id)??a.id;
   const changed=new Set([center,...(x.duplicates.get(center)||[])]);
   for(const item of cur.items){
     const k=item.category_id,id=item.id;
     if(a.category_id===k||!['complete','none'].includes(d.checks[k]))continue;
     const ref=x.keep.get(id)??id;
     if(![ref,...(x.duplicates.get(ref)||[])].some(i=>x.watch.get(i)?.some(j=>changed.has(j))))continue;
     const aligned=(d.actions[id]==='reject'&&x.no.has(id))||(d.actions[id]==='accept'&&(x.ok.has(id)||x.yes.has(id)));
     if(aligned&&linkedChange(x,d,id))delete d.checks[k];
   }
 }
 function source(row){return conflict(row)?null:byUid.get(row.uid)}
 function current(a){return mode(source(cur.row),cur.d,a.id,a.category_id)}
 function summary(row,d){
   const x=source(row),counts={yes:0,no:0,ok:0,human:0,done:0};
   for(const [k,,,id] of row.items)counts[mode(x,d,id,k)]++;
   return counts;
 }
 const topics={rejected:'仅当前驳回',auto:'仅原自动处理',ok:'仅原成组项',pending:'仅上轮待判',duplicate:'仅重复待判',helmet:'仅帽误人待判',excluded:'仅原排除项',record:'仅回查历史通过项'};
 // Keep the original reason searchable even when source() deliberately
 // disables suggestions for a sync conflict. This never enables a vote.
 function topicMatch(query,x,d,id,k,locked){
   if(query==='rejected')return d?.actions?.[id]==='reject';
   if(!x)return false;
   if(query==='auto')return x.yes.has(id)||x.no.has(id)||x.ok.has(id);
   if(query==='ok')return x.ok.has(id);
   if(query==='pending')return x.previous.has(id)&&mode(locked?null:x,d,id,k)==='human';
   if(query==='excluded')return x.no.has(id);
   if(query==='record')return (x.why[id]||'').includes('历史通过需回查')&&d?.actions?.[id]!=='reject';
   if(!locked&&mode(x,d,id,k)!=='human')return false;
   const why=x.why[id]||'';
   if(query==='duplicate')return why.includes('疑似重复')||sameChanged(x,d,id);
   return query==='helmet'&&(why.includes('仅帽待查')||k===1&&linkedChange(x,d,id));
 }
 function inTopic(a){
   return (!val('cat')||a.category_id==val('cat'))&&
     topicMatch(val('crossFilter'),byUid.get(cur.row.uid),cur.d,a.id,a.category_id,conflict(cur.row));
 }
 function onList(a){
   if(!chk('crossOnly'))return true;
   if(topics[val('crossFilter')])return inTopic(a);
   if(val('cat')&&a.category_id!=val('cat'))return false;
   return current(a)==='human';
 }
 function include(row,c,d){
   const query=val('crossFilter');
   if(!query)return true;
   const x=source(row),match=k=>!c||k===c;
   if(topics[query]){
     const raw=byUid.get(row.uid),locked=conflict(row);
     return row.items.some(([k,,,id])=>match(k)&&topicMatch(query,raw,d,id,k,locked));
   }
   const unresolved=k=>match(k)&&!['complete','none'].includes(d?.checks?.[k]);
   const missing=x?.miss.some(({k})=>unresolved(k))||row.hints?.some(h=>unresolved(h.category_id))||Object.keys(d?.checks||{}).some(k=>match(+k)&&d.checks[k]==='missing');
   if(query==='individual')return row.items.some(([k,,,id])=>match(k)&&mode(x,d,id,k)==='human');
   if(query==='fast')return !!x&&!row.hints?.length&&!x.miss.length&&row.items.some(([k,,,id])=>match(k)&&d?.actions?.[id]==='accept')&&!summary(row,d).human;
   if(query==='miss')return !!missing||!!d?.boxes?.some(b=>match(b.category_id)&&!b.accepted);
   if(query==='human'){
     if(conflict(row))return true;
     if(missing||d?.boxes?.some(b=>match(b.category_id)&&!b.accepted))return true;
     // With no positive instance we require class-by-class inspection.
     if(x?.no.size&&!d?.boxes?.some(b=>b.accepted)&&!row.items.some(([k,,,id])=>
       d?.actions?.[id]==='accept')&&
       Object.keys(cats).some(k=>unresolved(+k)))return true;
   }
   return row.items.some(([k,,,id])=>{
     if(!match(k))return false;
     const m=mode(x,d,id,k);

     if(query==='look')return m==='human'&&(x?.look.has(id)||broken(x,d,id));
     return query===m;
   });
 }
 function taskCount(row){
   const query=val('crossFilter'),d=data.reviews[row.uid]?.data,c=+val('cat'),x=source(row);
   const old=byUid.get(row.uid)?.previous;
   return row.items.filter(([k,,,id])=>(!c||k===c)&&(query!=='pending'||old?.has(id))&&mode(x,d,id,k)==='human').length;
 }
 const remaining=new Map();
 function queueCount(item){
   if(!['individual','pending'].includes(val('crossFilter')))return;
   if(!item){
     remaining.clear();
     for(const row of sel)remaining.set(row.uid,taskCount(row));
   }else if(sel.includes(item.row))remaining.set(item.row.uid,taskCount(item.row));
   let n=0;for(const v of remaining.values())n+=v;
   $('scope').textContent=n?'待判 '+n.toLocaleString()+' 项 · 按 → 换图':'待判 0 项 · 本队列已清空';
 }
 function remainingRow(row){
   if(['individual','pending'].includes(val('crossFilter')))return (remaining.get(row.uid)||0)>0;
   return include(row,+val('cat'),data.reviews[row.uid]?.data);
 }
 function progress(row){
   if(conflict(row))return '同步冲突';
   return row.items.length?(summary(row,data.reviews[row.uid]?.data).human?'待判':'已判定'):'无候选';
 }
 function tile(r){
   const x=source(r),n=summary(r,data.reviews[r.uid]?.data);
   return (val('crossFilter')==='pending'?' · 上轮待判 '+taskCount(r):n.human?' · 待判 '+n.human:'')+
     (n.done?' · 已判 '+n.done:'')+(x?.miss.length?' · 疑漏 '+x.miss.length:'');
 }
 function high(row){
   const x=source(row),d=data.reviews[row.uid]?.data;
   return row.items.some(([k,,level,id])=>mode(x,d,id,k)==='human'&&
     (level==='high'||x?.look.has(id)||broken(x,d,id)));
 }
 function clear(){
   locator=-1;reveal=false;lastConflict=false;interacted=false;
   if(pairDialog.open)pairDialog.close();
   closeReview();
   $('crossReview').disabled=true;
   $('crossBar').hidden=true;$('crossEmpty').hidden=true;
 }
 function badge(a,d){
   const x=byUid.get(cur.row.uid);if(!x)return '';
   const id=a.id,m=current(a),lost=broken(x,d,id);
   const label=x.no.has(id)?'原机器判定 · 排除':x.yes.has(id)||x.ok.has(id)?'原机器判定 · 通过':x.why[id]?.includes('历史通过需回查')?'历史回查':x.look.has(id)?'重点复核':'候选实例';
   const desc=d.actions[id]?'当前 · '+text[d.actions[id]]:edited(d,id)?'已调整 · 待判':'待判';
   const why=x.why[id];
   return '<div class="crossBadge '+(m==='human'?'risk':d.actions[id]==='reject'?'excluded':'agreed')+'"><span>'+label+'</span><span>'+desc+'</span></div>'+
     (lost&&m==='human'?'<small class="crossRisk">'+(linkedChange(x,d,id)?'关联人员或安全帽已改动，请核对当前轮廓。':x.no.has(id)?'保留项已更改，请复核此框。':'关联重复项已更改，请人工判定保留框。')+
       (final(d.actions[id])?'已保留原判定，请单独重新确认本类查漏。':'')+'</small>':'')+
     (why?'<small class="crossWhy" title="'+esc(why)+'">'+esc(why)+'</small>':'')+pairLinks(x,a);
 }
 function pairLinks(x,a){
   const refs=x.links.get(a.id);
   if(!refs)return '';
   return '<div class="crossLinks">'+[...refs].map(([ref,label])=>
     '<button type="button" aria-haspopup="dialog" data-pair="'+ref+'">对照 · '+label+' #'+ref+'</button>'
   ).join('')+'</div>';
 }
 // A separate canvas keeps the selection, tool, undo stack and draft intact.
 const pairDialog=$('crossCompare'),pairImage=$('crossPairImage');
 const pairDecision=$('crossPairDecision');
 let pairCheck=null;
 function pairAllowed(item,a,b){
   if(item!==cur||drag||manual>=0||tool!=='view'||historyMask.length||error||seq!==done||
      $('work').inert||$('teamPanel').open||$('manual').open||$('crossDialog').open||stale())return false;
   const x=source(item.row),d=item.d,k=a.category_id;
   if(!x||a.id===b.id||k!==b.category_id||own(d.checks,k))return false;
   for(const [u,v] of [[a,b],[b,a]]){
     const id=u.id,refs=x.links.get(id);
     if(!x.look.has(id)||current(u)!=='human'||own(d.actions,id)||edited(d,id)||
        refs?.size!==1||refs.get(v.id)!=='疑似重复')return false;
     // A third reference, even if malformed or out of scope, makes the pair ambiguous.
     for(const m of (x.why[id]||'').matchAll(/与\s*#(\d+)\s*疑似重复/g))if(+m[1]!==v.id)return false;
   }
   for(const [id,refs] of x.links){
     if(id!==a.id&&id!==b.id&&(refs.has(a.id)||refs.has(b.id)))return false;
   }
   return true;
 }
 function setupPair(item,a,b){
   pairDecision.replaceChildren();pairDecision.hidden=true;pairCheck=null;
   if(!pairAllowed(item,a,b))return;
   const version=item.n,request=token,serial=seq,initial=JSON.stringify(item.d);
   const valid=()=>pairDialog.open&&item.n===version&&request===token&&serial===seq&&
     pairAllowed(item,a,b)&&JSON.stringify(item.d)===initial;
   pairCheck=()=>{if(!valid())pairDecision.hidden=true};
   for(const [keeper,removed] of [[a,b],[b,a]]){
     const button=document.createElement('button');
     button.type='button';button.dataset.keep=String(keeper.id);
     button.textContent='保留 #'+keeper.id+'　排除 #'+removed.id;
     button.onkeydown=e=>{if(e.key==='Enter'||e.code==='Space')e.preventDefault()};
     button.onclick=e=>{
       if(!e.isTrusted||e.detail<1||pairDecision.hidden||button.parentNode!==pairDecision)return;
       if(!valid()){pairDecision.hidden=true;return}
       pairDecision.hidden=true;pairCheck=null;pairDialog.close();
       item.d.actions[keeper.id]='accept';item.d.actions[removed.id]='reject';
       invalidate(keeper);invalidate(removed);
       save();choose(first());fit();
     };
     pairDecision.append(button);
   }
   pairDecision.hidden=false;
 }
 function compare(button){
   if(!cur||drag||pairDialog.open||$('crossDialog').open||$('work').inert||$('teamPanel').open||$('manual').open)return;
   const item=cur,a=item.items[+button.closest('[data-i]').dataset.i],ref=+button.dataset.pair;
   const label=byUid.get(item.row.uid)?.links.get(a.id)?.get(ref),b=item.items.find(v=>v.id===ref);
   if(!label||!b)return;
   const head=label==='安全帽'&&a.category_id===1&&b.category_id===6;
   if(!head&&b.category_id!==a.category_id)return;
   const boxes=[a.bbox,b.bbox],{width,height}=item.row;
   const left=Math.min(...boxes.map(r=>r[0])),top=Math.min(...boxes.map(r=>r[1]));
   const right=Math.max(...boxes.map(r=>r[0]+r[2])),bottom=Math.max(...boxes.map(r=>r[1]+r[3]));
   const pad=Math.max(4,.2*Math.max(right-left,bottom-top));
   const x=Math.max(0,left-pad),y=Math.max(0,top-pad);
   const w=Math.min(width,right+pad)-x,h=Math.min(height,bottom+pad)-y;
   if(!(w>0&&h>0))return;
   const scale=Math.min(1440/w,1080/h);
   pairImage.width=Math.ceil(w*scale);pairImage.height=Math.ceil(h*scale);
   const controls=$('crossPairButtons').querySelectorAll('button');
   controls[0].textContent=(head?'人员 #':'本框 #')+a.id;controls[1].textContent=(head?'安全帽 #':'对方 #')+b.id;
   $('crossPairTitle').textContent=cats[a.category_id]+' #'+a.id+' · '+label+' #'+b.id;
   function show(side){
     if(cur!==item)return pairDialog.close();
     const g=pairImage.getContext('2d'),target=[a,b][side];
     g.setTransform(scale,0,0,scale,-x*scale,-y*scale);
     g.drawImage(item.img,0,0);
     if(target){
       g.globalAlpha=.38;g.drawImage(target.map,0,0);g.globalAlpha=1;
       g.lineWidth=5/scale;g.strokeStyle='#08343c';g.strokeRect(...target.bbox);
       g.lineWidth=3/scale;g.strokeStyle='#54ffe0';g.strokeRect(...target.bbox);
     }
     controls.forEach((el,i)=>el.setAttribute('aria-pressed',String(i===side)));
     const decision=target&&(text[item.d.actions[target.id]]||'未判定');
     $('crossPairState').textContent=(target?'#'+target.id+' · '+decision:'原图局部')+(pairDecision.hidden?'　只读对照，不改变判定':'　切换视图不会保存。选择下方方案同时判定两项。');
   }
   for(const el of controls)el.onclick=()=>show(+el.dataset.side);
   setupPair(item,a,b);show(1);pairDialog.showModal();
 }
 $('crossPairClose').onclick=()=>pairDialog.close();
 pairDialog.onclose=()=>{
   if(pairDialog.open)return;
   for(const el of $('crossPairButtons').querySelectorAll('button'))el.onclick=null;
   pairCheck=null;pairDecision.hidden=true;pairDecision.replaceChildren();pairImage.width=0;
 };
 function groupLabel(k,n){return n?n+' 个':'无候选'}
 // The cards, mask layer, box labels and hit testing share one visibility predicate.
 function hidden(a){return !onList(a)}
 function prefix(a){return cur.d.actions[a.id]==='reject'?'驳回 · ':''}
 function pickable(a){return !hidden(a)}
 function revealSelected(i){
   if(i>=0)interacted=true;
   if(jumpKey&&entry.get('uid')===cur?.row.uid)jumpKey=cur.items[i]?String(cur.items[i].id):null;
   if(cur?.items[i]&&hidden(cur.items[i])){
     reveal=true;$('crossOnly').checked=false;
   }
 }
 function order(){
   const x=source(cur.row);
   const rank=a=>{
     const m=current(a),focus=(!val('cat')||a.category_id==val('cat'))&&
       (val('source')!=='added'||a.id>31619)&&(val('source')!=='edited'||a.v2_choice)&&(val('source')!=='merged'||a.merged_ids);
     const priority=m==='human'?(x?.look.has(a.id)||broken(x,cur.d,a.id)?0:1):m==='ok'?2:m==='yes'?3:m==='no'?4:5;
     return (topics[val('crossFilter')]&&inTopic(a)?-20:0)+(focus?0:10)+priority;
   };
   return cur.items.map((a,i)=>({i,rank:rank(a)})).sort((a,b)=>a.rank-b.rank).map(a=>a.i);
 }
 function first(){
   if(!cur)return -1;
   return order().find(i=>pickable(cur.items[i]))??-1;
 }
 function open(){
   if(!cur)return;
   selected=first();lastConflict=conflict(cur.row);
   $('cards').scrollTop=0;
   // A known instance can be revealed and focused, never modified by a URL.
   if(jumpKey&&!interacted&&entry.get('uid')===cur.row.uid){
     const key=jumpKey;
     const pos=cur.items.findIndex(a=>String(a.id)===key);
     if(pos>=0){
       selected=pos;reveal=true;interacted=true;$('crossOnly').checked=false;
       $('bbox').checked=true;$('solo').checked=false;
       return true;
     }
     selected=-1;
     $('meta').textContent='本图没有指定的实例，请核对链接';
   }
   return false;
 }
 function eligible(){
   return cur?cur.items.filter(a=>current(a)==='ok'):[];
 }
 function render(){
   const {row,items,d}=cur,x=byUid.get(row.uid),n=summary(row,d);
   const topic=topics[val('crossFilter')];
   $('crossOnlyLabel').textContent=topic||'仅人工待查';
   const cards=Array.from($('cards').querySelectorAll('[data-i]'));
   for(const i of order()){
     const card=cards[i];
     card.hidden=!onList(items[i]);
     $('cards').append(card);
   }
   const locked=conflict(row);
   const count=['individual','pending'].includes(val('crossFilter'))?taskCount(row):n.human;
   $('crossCounts').textContent=locked?'本图存在同步冲突':count?(val('crossFilter')==='pending'?'上轮待判 ':'人工待查 ')+count:'本图无待判项';
   const positive=items.filter(a=>d.actions[a.id]==='accept').length,negative=items.filter(a=>d.actions[a.id]==='reject').length;
   $('crossAutoLine').hidden=!x||locked||!(x.yes.size+x.no.size+x.ok.size);
   $('crossAuto').textContent=[positive?'已通过 '+positive:'',negative?'已驳回 '+negative:''].filter(Boolean).join(' · ');
   $('crossAuto').title='本图当前判定，包含已保存的机器判定与人工修改。';
   $('crossReveal').setAttribute('aria-pressed',String(reveal));
   $('crossReveal').textContent=reveal?(topic?'返回专项筛选':'返回人工待查'):'查看/纠正自动处理';
   $('crossBar').hidden=false;
   $('crossEmpty').hidden=!items.length||cards.some(card=>!card.hidden);
   reviewState();
   const focus=$('cards').querySelector('.selected:not([hidden])');
   if(focus){
     const list=$('cards'),area=list.getBoundingClientRect(),card=focus.getBoundingClientRect();
     if(card.top<area.top||card.bottom>area.bottom)list.scrollTop+=card.top-area.top;
   }
 }
 function toggle(automatic){
   if(!cur||drag)return;
   reveal=automatic;
   if(reveal){
     $('crossOnly').checked=false;
     const x=byUid.get(cur.row.uid);
     const selectedAuto=cur.items.findIndex(a=>x?.no.has(a.id));
     const i=selectedAuto>=0?selectedAuto:cur.items.findIndex(a=>x?.yes.has(a.id)||x?.ok.has(a.id));
     $('solo').checked=false;$('bbox').checked=true;$('mask').checked=true;
     choose(i);fit();
   }else if(manual<0){choose(first());$('cards').scrollTop=0}
   else panel();
 }
 $('crossOnly').onchange=()=>{
   $('crossOnly').blur();$('solo').checked=false;toggle(false);
 };
 $('coverageAll').onclick=()=>{
   if(!cur||drag)return;
   $('solo').checked=false;$('mask').checked=true;$('bbox').checked=true;
   $('crossOnly').checked=false;toggle(false);fit();
 };
 $('crossReveal').onclick=()=>{
   if(!cur||drag)return;
   $('crossOnly').checked=reveal;
   toggle(!reveal);
 };
 function afterVote(i){
   if(current(cur.items[i])==='human')return i;
   return chk('crossOnly')||hidden(cur.items[i])?first():i;
 }
 function stale(){
   const record=reviewStore.info(cur.row.uid);
   return conflict(cur.row)||!!record&&record.n!==cur.n;
 }
 function checkCategory(k,v){
   if(!cur||!own(cats,k)||drag||error||$('work').inert||$('crossDialog').open)return;
   const d=cur.d,group=cur.items.filter(a=>a.category_id==k);
   const fail=msg=>{alert(msg);panel()};
   if(stale())return fail('本图有同步冲突或新版本，请先核对。');
   if(v==='none'||v==='complete'){
     const values=group.map(a=>d.actions[a.id]);
     const extra=d.boxes.filter(b=>b.category_id==k);
     if(v==='none'&&values.some(s=>s!=='reject'))return fail('已有通过项或尚有候选未处理，请先核实。');
     if(v==='complete'&&(!values.includes('accept')&&!extra.some(b=>b.accepted)||values.some(s=>!final(s))))
       return fail('请先判定该类剩余候选，且至少通过一项。');
     if(extra.some(b=>v==='none'||!b.accepted))return fail('该类仍有补框，请核对。');
   }

   if(v)d.checks[k]=v;else delete d.checks[k];
   save();
   if(manual<0&&chk('crossOnly')&&(selected<0||!pickable(cur.items[selected])))choose(first());
   else panel();
 }
 // The full-frame shortcut can only fill blank fields after a separate,
 // explicit review of all six classes. It never infers absent classes silently.
 let preview=null;
 const dialog=$('crossDialog'),reviewButton=$('crossReview'),commitButton=$('crossCommit');
 function offer(){
   if(!cur||!cur.items.length)return {block:'没有实例，请逐类查漏'};
   const {row,items,d}=cur,x=byUid.get(row.uid);
   if(!x||status.get(row.split)!=='ready')return {block:'尚未取得本分区的复核建议'};
   if(error||drag||seq!==done||$('work').inert)return {block:'请先结束当前编辑并完成本机保存'};
   if(stale())return {block:'请先处理本图同步冲突'};
   if(d.boxes.some(b=>!b.accepted||!b.segmentation))return {block:'存在未通过的补框'};
   if(Object.values(d.checks).includes('missing'))return {block:'仍有类别标记为漏标'};
   if(row.hints?.length||x.miss.length)return {block:'本图有定位提示，请人工逐类查漏'};
   const classes=Object.keys(cats);
   if(classes.length!==6||classes.some(k=>!['1','2','3','4','5','6'].includes(k)))return {block:'类别不完整'};
   const fill={},lines=[];
   let total=0;
   if(items.some(a=>current(a)!=='done'))return {block:'请先处理待判或需修订的候选'};
   for(const k of classes){
     const group=items.filter(a=>a.category_id==k);
     const drop=group.filter(a=>d.actions[a.id]==='reject').length;
     const count=group.filter(a=>d.actions[a.id]==='accept').length+d.boxes.filter(b=>b.category_id==k).length;
     const conclusion=count?'complete':'none',fixed=own(d.checks,k);
     if(fixed&&d.checks[k]!==conclusion)return {block:'已有查漏结论与当前判定不符，请逐项核对'};
     if(!fixed)fill[k]=conclusion;
     lines.push({k,count,drop,conclusion,fixed});
     total+=count;
   }
   if(!Object.keys(fill).length)return {block:'本图已完成查漏'};
   if(!total)return {block:'全图零通过，请逐类核实是否无目标'};
   return {fill,lines,total};
 }
 function unchanged(plan){
   return preview&&!plan.block&&preview.item===cur&&preview.uid===cur.row.uid&&preview.n===cur.n&&
     preview.token===token&&preview.seq===seq&&preview.d===JSON.stringify(cur.d)&&preview.plan===JSON.stringify(plan);
 }
 function reviewState(){
   if(pairCheck)pairCheck();
   if(cur&&lastConflict!==conflict(cur.row)){
     lastConflict=conflict(cur.row);
     if(!drag&&manual<0&&tool==='view'&&!historyMask.length){selected=first();setTool('view')}
     else if(selected>=0){$('crossOnly').checked=false;revealSelected(selected)}
     panel();return;
   }
   const plan=offer();
   if(cur&&!$('crossEmpty').hidden){
     $('crossEmpty').textContent=taskQueue()?(visible.length?'本图待判已处理，可换图或取消勾选回看。':'当前筛选下没有待判项，可取消勾选回看。'):'本图无匹配卡片，可取消勾选回看。';
   }
   reviewButton.disabled=!!plan.block;
   for(const button of $('hints').querySelectorAll('[data-cross-add]')){
     const h=cur&&byUid.get(cur.row.uid)?.miss[+button.dataset.crossAdd];
     button.disabled=!h||!allowDraft(h.k,h.box);
   }
   reviewButton.title=plan.block||'先预览六类的查漏结论，核实无误后再保存';
   if(dialog.open&&!unchanged(plan)){
     commitButton.disabled=true;$('crossStale').hidden=false;
   }
 }
 function closeReview(){
   preview=null;
   if(dialog.open)dialog.close();
 }
 reviewButton.onclick=()=>{
   const plan=offer();
   if(plan.block||dialog.open||$('manual').open||$('teamPanel').open)return reviewState();
   preview={item:cur,uid:cur.row.uid,n:cur.n,token,seq,d:JSON.stringify(cur.d),plan:JSON.stringify(plan)};
   $('crossTitle').textContent='核对全图　'+cur.row.uid;
   $('crossProposed').textContent='本图已通过 '+plan.total+' 个实例，含已确认的补框。本次只保存查漏结论。';
   $('crossRows').innerHTML=plan.lines.map(r=>'<tr><th>'+esc(cats[r.k])+'</th><td>'+r.count+'</td><td>'+r.drop+'</td><td class="'+(r.fixed?'fixed':'')+'">'+(r.fixed?'保留 · ':'')+text[r.conclusion]+'</td></tr>').join('');
   const raw=$('crossRaw');
   raw.width=Math.min(840,cur.row.width);raw.height=Math.round(raw.width*cur.row.height/cur.row.width);
   raw.getContext('2d').drawImage(cur.img,0,0,raw.width,raw.height);
   commitButton.disabled=false;$('crossStale').hidden=true;
   dialog.showModal();$('crossCancel').focus();
 };
 $('crossCancel').onclick=closeReview;
 dialog.oncancel=()=>{preview=null};
 dialog.onkeydown=e=>{
   if(e.target===commitButton&&(e.key==='Enter'||e.code==='Space'))e.preventDefault();
   e.stopPropagation();
 };
 commitButton.onclick=e=>{
   // A physical click/tap is required. Enter, Space, synthesized keyboard
   // clicks and dispatches from the existing key bindings cannot commit.
   if(!dialog.open||!e.isTrusted||e.detail<1||commitButton.disabled)return;
   const plan=offer();
   if(!unchanged(plan)){commitButton.disabled=true;$('crossStale').hidden=false;return}
   commitButton.disabled=true;

   Object.assign(cur.d.checks,plan.fill);
   closeReview();save();panel();
 };
 const observer=new MutationObserver(reviewState);
 // sync.state() also runs on a conflict-only merge, when no data is replaced
 // and the original sync.refresh() therefore skips stats() and tiles().
 let syncConflicts='';
 new MutationObserver(()=>{
   if(!data)return;
   const next=JSON.stringify(reviewStore.pending().conflicts.sort());
   if(syncConflicts!==next){
     syncConflicts=next;
     if(!teamSync.booting()&&cur){stats();queueCount();tiles()}
   }
 }).observe($('sync'),{childList:true,characterData:true,subtree:true});
 for(const id of ['state','sync'])observer.observe($(id),{childList:true,characterData:true,subtree:true});
 observer.observe($('work'),{attributes:true,attributeFilter:['inert']});
 for(const event of ['pointerdown','pointerup','pointercancel'])cv.addEventListener(event,reviewState);
 document.addEventListener('keyup',e=>{if(e.key==='Escape')reviewState()});
 function hints(){
   const x=byUid.get(cur.row.uid);if(!x)return;
   const nodes=x.miss.map(({k,score,cut,box,invalid},i)=>{
     const b=document.createElement('button');b.dataset.crossHint=i;
     b.textContent='疑似漏标 '+(i+1)+' · '+cats[k];
     if(invalid){
       b.disabled=true;b.textContent+=' · 请手动核查';
       b.title='框或轮廓无效，未载入草稿。请对照原图手动补标。';
       return b;
     }
     b.title='点击定位，不会添加标注。模型分数 '+score.toFixed(2);
     b.classList.toggle('active',locator===i);
     if(!cut)return b;
     const group=document.createElement('div');group.className='batch';
     const use=document.createElement('button');use.type='button';use.dataset.crossAdd=i;
     const existing=cur.d.boxes.some(e=>e.category_id===k&&e.bbox.join()===box.join());
     use.textContent=existing?'已转补标':'载入轮廓';
     use.title='将机器轮廓载入待核对补框，仍需人工通过。已有查漏、修改或冲突时请手动处理。';
     use.disabled=existing||!allowDraft(k,box);
     group.append(b,use);
     return group;
   });
   $('hints').prepend(...nodes);
 }
 function allowDraft(k,box){
   if(!cur||error||drag||$('work').inert||$('teamPanel').open||$('crossDialog').open||
      reviewStore.info(cur.row.uid)?.sync.conflict||own(cur.d.checks,k))return false;
   const [x,y,w,h]=box;
   return !cur.d.boxes.some(b=>{
     const [l,t,u,v]=b.bbox;
     return b.category_id===k&&Math.max(0,Math.min(x+w,l+u)-Math.max(x,l))*Math.max(0,Math.min(y+h,t+v)-Math.max(y,t))>.36*Math.min(w*h,u*v);
   });
 }
 function add(i){
   const h=cur&&byUid.get(cur.row.uid)?.miss[i];
   if(!h?.cut||!allowDraft(h.k,h.box))return;
   const {width,height}=cur.row;
   const r={category_id:h.k,bbox:[...h.box],accepted:false,segmentation:{size:[height,width],counts:h.cut}};
   let map;
   try{checkHint(cur.row,h.k,r.bbox,h.cut);map=manualMap(r,cur.row)}
   catch{alert('框或轮廓无效，未载入草稿。请手动补标。');return}
   locator=-1;
   $('bbox').checked=true;$('solo').checked=false;
   cur.d.boxes.push(r);cur.manuals.push(map);cur.d.checks[h.k]='missing';
   save();selectManual(cur.d.boxes.length-1);focusBox(r.bbox);
   $('extra').scrollTop=$('extra').scrollHeight;
 }
 function focus(i){
   const hint=cur&&byUid.get(cur.row.uid)?.miss[i];if(!hint||hint.invalid||drag)return;
   locator=locator===i?-1:i;
   if(locator>=0){
     $('bbox').checked=true;$('solo').checked=false;setTool('view');focusBox(hint.box);
   }else fit();
   panel();
 }
 function outline(g){
   if(locator<0||!chk('bbox')||chk('solo'))return;
   const hint=byUid.get(cur.row.uid)?.miss[locator];if(!hint)return;
   const [x,y,w,h]=hint.box;
   g.save();g.setLineDash([7/zoom,4/zoom]);g.strokeStyle='#081f36';g.lineWidth=4/zoom;
   g.strokeRect(x,y,w,h);g.strokeStyle='#49dafa';g.lineWidth=2/zoom;g.strokeRect(x,y,w,h);g.restore();
 }
 return {loading,direct,preserveFrame,queueCount,progress,remainingRow,finished:a=>current(a)==='done',resetRetry,start,invalidate,include,tile,high,clear,badge,compare,open,render,hints,focus,add,outline,afterVote,first,groupLabel,checkCategory,hidden,prefix,pickable,revealSelected};
})();
