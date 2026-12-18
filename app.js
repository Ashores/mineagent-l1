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
  const d=data.reviews[row.uid]?.data;if(!d)return false;
  const good=k=>['none','complete'].includes(d.checks[k])&&
    row.items.filter(a=>a[0]==k).every(a=>d.actions[a[3]]==='reject'||(d.actions[a[3]]==='accept'&&d.checks[k]==='complete'))&&
    d.boxes.filter(b=>b.category_id==k).every(b=>b.accepted&&d.checks[k]==='complete')&&
    (d.checks[k]!=='complete'||d.boxes.some(b=>b.category_id==k&&b.accepted)||row.items.some(a=>a[0]==k&&d.actions[a[3]]==='accept'));
  return c?good(c):Object.keys(cats).every(good);
}
function stats(){
 let count=0;for(const row of data.images)if(reviewed(row))count++;
 $('progress').textContent='全库已审完 '+count.toLocaleString()+' / '+data.images.length.toLocaleString();
}
function save(){
 if(!cur||error)return;
 const item=cur,uid=item.row.uid,id=++seq,serialized=JSON.stringify(item.d);
 data.reviews[uid]={data:{checks:item.d.checks,actions:item.d.actions,boxes:item.d.boxes}};notify('正在保存…');
 chain=chain.then(async()=>{
   if(error)return;
   try{
      const r=await reviewStore.save(uid,{rev:data.rev,n:item.n,data:JSON.parse(serialized)});
      item.n=r.n;done=id;
      if(id===seq){notify('已存本机');stats();tiles();teamSync.changed()}
   }catch(e){error=e.message;notify('保存失败',true);$('export').textContent='导出当前图';$('savedOnly').hidden=false;alert(error+' 请选择“导出当前图”保留本次修改，刷新后导入单图备份。如有冲突，请先核对其他窗口的编辑。')}
 });
}
window.onbeforeunload=e=>{if(seq!==done||drag||teamSync.unsent()){e.preventDefault();e.returnValue=''}};
function filter(){
 const c=+val('cat'),q=val('query').trim().toUpperCase(),s=val('source'),f=val('status');
 sel=data.images.filter(r=>{
  if(chk('helm')&&!r.helmet_without_person_ref)return false;
  if(val('split')&&val('split')!==r.split)return false;
  if(q&&!(''+r.uid+' '+r.scene).toUpperCase().includes(q))return false;
  const a=c?r.items.filter(a=>a[0]===c):r.items,d=data.reviews[r.uid]?.data;
  if(val('assign')!=='all'&&Number(r.id)%Number(val('team'))!==Number(val('assign')))return false;
  if(s==='hint'&&!r.hints.some(h=>!c||h.category_id===c))return false;
  if(s==='added'&&!a.some(o=>o[3]>31619))return false;
  if(s==='edited'&&!a.some(o=>o[4]))return false;
  if(s==='merged'&&!a.some(o=>o[5]))return false;
  if(s==='hat'&&(!r.items.some(o=>o[0]===6)||r.items.some(o=>o[0]===1)))return false;
  if(s==='absent'&&a.length)return false;
  if(s==='high'&&!a.some(o=>o[2]==='high'))return false;
  if(['reference','discovery'].includes(s)&&!a.some(o=>o[1]===s))return false;
  if(c&&!s&&!f&&!a.length)return false;
  if(f==='todo'&&reviewed(r,c)||f==='done'&&!reviewed(r,c))return false;
  if(f==='missing'&&!(c?d?.checks[c]==='missing':Object.values(d?.checks||{}).includes('missing')))return false;
  if(f==='revise'&&!a.some(o=>d?.actions[o[3]]==='revise'))return false;
  return true;
 });
 $('scope').textContent=c&&(!s&&f)?'查漏筛选包含无候选的图片':'筛选结果固定，修改筛选条件后刷新';
 page=0;openAt(0);
}
const step=30;
function tiles(){
 const pages=Math.ceil(sel.length/step);$('total').textContent=sel.length+' 张';
 $('pages').textContent=(pages?page+1:0)+' / '+pages+' 页';$('back').disabled=page<1;$('more').disabled=page>=pages-1;
 const top=$('list').scrollTop;
 $('list').innerHTML=sel.slice(page*step,(page+1)*step).map((r,j)=>{
  const i=j+page*step,ok=reviewed(r),high=r.items.some(a=>a[2]==='high'),add=r.items.filter(a=>a[1]==='discovery').length;
  return '<button class="tile '+(idx===i?'selected':'')+'" data-index="'+i+'"><div class="line"><b>'+esc(r.uid)+'</b><span class="grow"></span><span class="tag '+(ok?'ok':high?'hot':'')+'">'+(ok?'已审完':high?'优先复核':data.reviews[r.uid]?'审核中':'待审核')+'</span></div><small>'+esc(r.scene)+' · '+r.items.length+' 实例 · '+add+' 补检'+(r.hints.length?' · '+r.hints.length+' 待查框':'')+'</small></button>'
 }).join('')||'<div class="empty">没有匹配的图像</div>';
 $('list').scrollTop=top;
}
async function openAt(i){
 const t=++token;
 if(drag)stop();
 await chain;if(error||t!==token)return;
 idx=i;page=Math.floor(i/step);tiles();$('list').querySelector('.selected')?.scrollIntoView({block:'nearest'});
 $('prev').disabled=i===0;$('next').disabled=i>=sel.length-1;
 cur=null;manual=-1;selected=-1;historyMask=[];drag=null;cursor=null;hold=false;
 $('cards').innerHTML=$('hints').innerHTML=$('checks').innerHTML=$('extra').innerHTML=$('cc').textContent=$('ic').textContent=$('meta').textContent='';
 $('solo').checked=false;$('note').value='';$('note').disabled=true;
 $('msg').classList.remove('retry');$('msg').textContent=sel.length?'正在读取…':'没有符合条件的图片';$('uid').textContent=sel[i]?.uid||'—';
 fit();setTool('view');if(!sel[i])return;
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
  panel();fit();setTool('view');teamSync.state();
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
  return '<div class="check">'+dot(k)+esc(name)+'<small>'+(n?n+' 个':'无候选')+'</small><span class="grow"></span><select data-c="'+k+'" class="'+(d.checks[k]||'')+'">'+['','none','missing','complete'].map(v=>'<option value="'+v+'" '+(v===d.checks[k]?'selected':'')+'>'+(text[v]||'待查')+'</option>').join('')+'</select></div>'
 }).join('');
 $('cc').textContent=Object.keys(cats).filter(k=>reviewed(cur.row,k)).length+' / '+Object.keys(cats).length+' 已审完';
 $('ic').textContent=Object.keys(d.actions).length+' / '+cur.items.length+' 已判定';
 let top=$('cards').scrollTop;
 $('cards').innerHTML=cur.items.map((a,i)=>{
  const k=a.category_id;
  return '<div class="card '+(i===selected?'selected':'')+'" data-i="'+i+'"><div class="line">'+dot(k)+'<b>'+esc(cats[k])+'</b><span class="tag '+(a.source==='discovery'?'hot':'')+'">'+(a.id>31619?'二轮新增':a.source==='discovery'?'全图补检':'原框分割')+'</span><span class="grow"></span><small>#'+a.id+'</small></div><small>IoU '+pct(a.iou)+' · '+({high:'优先复核',medium:'常规复核',low:'快速复核'}[a.priority]||'待查')+(a.score!=null?' · 置信度 '+pct(a.score):'')+(d.edits[a.id]?' · 已修改':'')+'</small>'+(a.flags?.length?'<small style="color:#a05423">'+esc(a.flags.join(' · '))+'</small>':'')+modelSelector(a,d)+'<div class="votes">'+['accept','revise','reject'].map(v=>'<button data-v="'+v+'" class="'+(d.actions[a.id]===v?v:'')+'">'+text[v]+'</button>').join('')+'</div></div>'
 }).join('')||'<div class="empty">没有候选，请逐类检查是否需要补框。</div>';
 $('cards').scrollTop=top;
 $('hints').innerHTML=cur.row.hints.map((h,i)=>'<div class="batch"><button title="定位待排查框" data-hint="'+i+'">? '+(i+1)+' '+esc(cats[h.category_id])+' · '+esc(h.reason)+'</button><button data-create="'+i+'">转补框</button></div>').join('');
 $('extra').innerHTML=d.boxes.map((b,i)=>'<div class="batch"><button title="选中补框并手绘掩码" class="'+(i===manual?'on':'')+'" data-edit="'+i+'">'+esc(cats[b.category_id])+' '+b.bbox.join(',')+' · 手绘</button><button data-pass="'+i+'" class="'+(b.accepted?'on':'')+'">'+(b.accepted?'已通过':'通过')+'</button><button title="删除" data-del="'+i+'">×</button></div>').join('');
 paint()
}
$('checks').onchange=e=>{
 const k=e.target.dataset.c,v=e.target.value,d=cur.d;
 const a=cur.items.filter(a=>a.category_id==k);
 if(v==='none'&&a.some(o=>d.actions[o.id]!=='reject')){alert('请先逐一驳回该类候选。');panel();return}
 if(v==='complete'&&((!a.some(o=>d.actions[o.id]==='accept')&&!d.boxes.some(b=>b.category_id==k&&b.accepted))||a.some(o=>!['accept','reject'].includes(d.actions[o.id])))){alert('请先判定该类全部候选，并至少通过一个。');panel();return}
 if(['none','complete'].includes(v)&&d.boxes.some(b=>b.category_id==k&&(v==='none'||!b.accepted))){alert('该类仍有补框，请核对。');panel();return}
 if(v)d.checks[k]=v;else delete d.checks[k];save();panel()
};
function choose(i){if(i!==selected||manual>=0){manual=-1;selected=i;historyMask=[];setTool('view')}panel()}
$('cards').onclick=e=>{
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
 if(d.checks[a.category_id]!=='missing')delete d.checks[a.category_id];save()
 }choose(i);if(!v)focusBox(a.bbox)
};
function emptyCounts(){let m=document.createElement('canvas');m.width=cur.row.width;m.height=cur.row.height;return encode(m).counts}
function manualMap(b,row){
 if(b.segmentation)return decode(b.segmentation,row.width,row.height,b.category_id);
 const map=document.createElement('canvas');map.width=row.width;map.height=row.height;return map
}
function selectManual(i){selected=-1;manual=i;historyMask=[];setTool('view');panel()}
$('hints').onclick=e=>{
 const t=e.target.dataset;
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
  delete d.checks[d.boxes[i].category_id];d.boxes.splice(i,1);cur.manuals.splice(i,1);save();choose(cur.items.length?0:-1);
 }
};
$('note').oninput=()=>{if(cur){cur.d.note=val('note');save()}};


function fit(){if(cur){zoom=Math.min(cv.width/cur.row.width,cv.height/cur.row.height);dx=(cv.width-zoom*cur.row.width)/2;dy=(cv.height-zoom*cur.row.height)/2}paint()}
function focusBox([x,y,w,h]){zoom=Math.min(18,cv.width/(w+40)/1.45,cv.height/(h+40)/1.45);dx=cv.width/2-zoom*(x+w/2);dy=cv.height/2-zoom*(y+h/2);paint()}
function resize(){cv.width=cv.clientWidth;cv.height=cv.clientHeight;fit()}
new ResizeObserver(resize).observe($('stage'));resize();
function paint(){
 ctx.clearRect(0,0,cv.width,cv.height);if(!cur)return;
 ctx.save();ctx.translate(dx,dy);ctx.scale(zoom,zoom);ctx.imageSmoothingEnabled=zoom<2;
 ctx.drawImage(cur.img,0,0);
 if(!hold){
 const show=cur.items.map((a,i)=>i).filter(i=>i!==selected&&!chk('solo'));if(selected>=0)show.push(selected);
 for(const i of show){
 const a=cur.items[i],active=i===selected;
 ctx.globalAlpha=(active?1:.64)*((cur.d.actions[a.id]==='reject'&&!active) ? .25 : 1);
 if(chk('mask')){ctx.save();ctx.globalAlpha*=+val('opacity')/100;ctx.drawImage(a.map,0,0);ctx.restore()}
 if(chk('bbox')){
 const [x,y,w,h]=a.bbox;ctx.strokeStyle=colors[a.category_id];ctx.lineWidth=(active?2.3:1.2)/zoom;ctx.strokeRect(x,y,w,h);
 ctx.save();ctx.translate(x,y);ctx.scale(1/zoom,1/zoom);ctx.font='bold 12px sans-serif';
 const t=cats[a.category_id]+' #'+a.id,tw=ctx.measureText(t).width+10,ty=y*zoom+dy>=18?-18:0;
 ctx.fillStyle=colors[a.category_id];ctx.fillRect(0,ty,tw,18);ctx.fillStyle='#11232b';ctx.fillText(t,5,ty+13);ctx.restore()
 }}
 ctx.globalAlpha=1;ctx.lineWidth=2/zoom;ctx.setLineDash([6/zoom,4/zoom]);
 if(chk('bbox')&&!chk('solo'))cur.row.hints.forEach((h,i)=>{
   ctx.save();ctx.strokeStyle='#ffdc30';ctx.lineWidth=2/zoom;ctx.strokeRect(...h.bbox);
   ctx.font='bold '+(14/zoom)+'px sans-serif';ctx.fillStyle='#ffdc30';ctx.fillText('? '+(i+1),h.bbox[0]+3/zoom,h.bbox[1]+16/zoom);ctx.restore();
 });
 cur.d.boxes.forEach((b,i)=>{
  if(chk('solo')&&i!==manual)return;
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
 d.actions[a.id]='revise';if(d.checks[a.category_id]!=='missing')delete d.checks[a.category_id];save();panel();setTool(tool)
}
function stop(){
 if(!drag||!cur)return;
 const p=drag;drag=null;
 if(p.kind==='view'){
 if(Math.abs(dx-p.dx)+Math.abs(dy-p.dy)<4){
 const x=Math.floor(p.x),y=Math.floor(p.y);
 const i=chk('solo')?-1:cur.items.findIndex(a=>a.map.getContext('2d').getImageData(x,y,1,1).data[3]>0);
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
$('prev').onclick=()=>{if(idx>0)openAt(idx-1)};$('next').onclick=()=>{if(idx<sel.length-1)openAt(idx+1)};
$('back').onclick=()=>openAt((page-1)*step);$('more').onclick=()=>openAt((page+1)*step);
$('list').onclick=e=>{const b=e.target.closest('[data-index]');if(b)openAt(+b.dataset.index)};
$('export').onclick=async()=>{await chain;if(!error){try{await reviewStore.exportFile();notify('已导出备份')}catch(e){alert(e.message)}}else if(cur){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({format:'DsLMF_L1_review_v1',dataset_sha256:data.rev,categories:cats,reviews:[{uid:cur.row.uid,id:cur.row.id,scene:cur.row.scene,width:cur.row.width,height:cur.row.height,split:cur.row.split,helmet_without_person_ref:cur.row.helmet_without_person_ref,n:cur.n+1,updated:new Date().toISOString(),data:cur.d}]})]));a.download=cur.row.uid+'_unsaved.json';a.click()
}};
window.onkeydown=e=>{
 if($('work').hidden||$('work').inert||$('manual').open||$('teamPanel').open)return;
 if(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)&&!(e.code==='Space'&&e.target.type==='checkbox'))return;
 if(e.key==='Escape'){if(drag?.kind==='box')drag=null;else if(drag)stop();setTool('view');return}
 if(drag)return;
 if(!e.repeat&&!e.ctrlKey&&!e.metaKey&&selected>=0&&['1','2','3'].includes(e.key)){
  $('cards').querySelector('.selected [data-v="'+['accept','revise','reject'][+e.key-1]+'"]')?.click();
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

 const q=new URLSearchParams(location.search).get('queue');
 if(['added','edited','merged','hat'].includes(q)){$('split').value='';$('source').value=q}
 const target=new URLSearchParams(location.search).get('uid');if(target&&data.images.some(r=>r.uid===target)){$('split').value=data.images.find(r=>r.uid===target).split;$('query').value=target}
 if(['helmet-missing','helmet-found'].includes(q)){
  $('split').value='';$('cat').value='1';$('source').value=q==='helmet-missing'?'absent':'discovery';$('helm').checked=true;
 }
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
 u.searchParams.set('split',val('split')||'all');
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
