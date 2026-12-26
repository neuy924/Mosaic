import {RATIOS,LAYOUTS,clamp,outputSize,framesFor,placement,panCrop,pinchCrop,resizeWeights,layoutLabel} from './geometry.js?v=0.1.1-g1.rc1';
import {scene,drawFrame,paintBackground,imageSize} from './render.js?v=0.1.1-g1.rc1';
import {BUILD,checkHostedBuild,updatePageURL} from './updates.js?v=0.1.1-g1.rc1';
const $=id=>document.getElementById(id);
const initial=()=>({assets:[],selected:-1,layout:'grid',weights:{},fixedGrid:false,ratio:[1,1],ratioName:'1:1',longEdge:2160,margin:2,gap:1,radius:0,bg:'#ffffff',transparent:false,tab:'images'});
const state=initial();
const DEFAULT_CROP=()=>({mode:'cover',zoom:1,u:.5,v:.5});
let importing=false,renderQueued=false,drag=null,resizeDrag=null,exportJob=null,prepared=null,preparedURL=null;
let tool='photo',swapFrom=-1,importTarget=null,focusMode=false,nextId=0;
const history=[],knownAssets=new Map();
let continuousBefore=null;
const dims=()=>outputSize(state.ratio,state.longEdge);
const frames=()=>{const [width,height]=dims();return framesFor({width,height,count:state.assets.length,layout:state.layout,gap:state.gap,margin:state.margin,weights:state.weights});};
const selected=()=>state.assets[state.selected];
const filled=()=>state.assets.filter(Boolean).length;
const busy=()=>importing||!!exportJob;
const cloneState=()=>({...state,ratio:[...state.ratio],weights:Object.fromEntries(Object.entries(state.weights).map(([k,v])=>[k,[...v]])),assets:state.assets.map(a=>a?{...a,crop:{...a.crop}}:null)});
function signature(s){return JSON.stringify([s.assets.map(a=>a?[a.id,a.crop]:null),s.layout,s.weights,s.fixedGrid,s.ratio,s.ratioName,s.margin,s.gap,s.radius,s.bg,s.transparent]);}
function pruneHistory(){
 const retained=()=>new Set([state,...history].flatMap(s=>s.assets.filter(Boolean).map(a=>a.id)));
 // Keep recent metadata snapshots; originals/previews are shared, not copied.
 while(history.length>15)history.shift();
 const live=new Set(state.assets.filter(Boolean).map(a=>a.id));
 const extra=()=>[...retained()].filter(id=>!live.has(id)).reduce((n,id)=>{const a=knownAssets.get(id);return n+(a?.blob.size||0)+(a?a.preview.width*a.preview.height*4:0);},0);
 while(history.length>1&&extra()>160*1024*1024)history.shift();
 const keep=retained();
 for(const [id,a] of knownAssets)if(!keep.has(id)){releaseCanvas(a.preview);knownAssets.delete(id);}
}
function commit(before){if(before&&signature(before)!==signature(state)){history.push(before);pruneHistory();}updateButtons();}
function flushContinuous(){if(continuousBefore){const before=continuousBefore;continuousBefore=null;commit(before);}}
function edit(fn){if(busy()||drag||resizeDrag)return;flushContinuous();const before=cloneState();fn();commit(before);}
function continuous(fn){if(busy()||drag||resizeDrag)return;if(!continuousBefore)continuousBefore=cloneState();fn();}
function syncEditor(){syncCanvasControls();renderTray();renderTemplates();updateCrop();updateButtons();scheduleRender();}
function setTool(next){tool=next;swapFrom=-1;updateButtons();scheduleRender();}
function undo(){
 if(busy()||drag||resizeDrag)return;flushContinuous();
 const previous=history.pop();if(!previous)return;
 const tab=state.tab;Object.assign(state,previous,{tab});if(!state.assets.length&&focusMode)$('focus').click();setTool('photo');pruneHistory();syncEditor();notice('Last edit undone.');
}
$('undo').addEventListener('click',undo);
function notice(message='',error=false){$('notice').textContent=message;$('notice').classList.toggle('error',error);}
function exportStatus(message='',error=false){$('exportStatus').textContent=message;$('exportStatus').classList.toggle('error',error);}
function canvasBlob(canvas,type='image/png',quality){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Image encoding failed. Try a smaller size.')),type,quality));}
function releaseCanvas(c){c.width=1;c.height=1;}
function closeImage(image){image?.close?.();}
async function decode(blob){
 if(typeof createImageBitmap==='function'){
  try{const bitmap=await createImageBitmap(blob,{imageOrientation:'from-image'});if(bitmap.width&&bitmap.height)return bitmap;closeImage(bitmap);}catch{/* fallback */}
 }
 const url=URL.createObjectURL(blob);
 try{const img=new Image();await new Promise((ok,fail)=>{img.onload=ok;img.onerror=()=>fail(Error('This image could not be decoded'));img.src=url;});
  if(!img.naturalWidth||!img.naturalHeight)throw Error('Image has no dimensions');
  return img;
 }finally{URL.revokeObjectURL(url);}
}
async function supportedRaster(blob){
 const a=new Uint8Array(await blob.slice(0,64).arrayBuffer()), ascii=(i,n)=>String.fromCharCode(...a.slice(i,i+n));
 return (a[0]===0xff&&a[1]===0xd8&&a[2]===0xff)||
  (a[0]===137&&ascii(1,3)==='PNG'&&a[4]===13&&a[5]===10&&a[6]===26&&a[7]===10)||
  (ascii(0,4)==='RIFF'&&ascii(8,4)==='WEBP')||
  (ascii(4,4)==='ftyp'&&/(heic|heix|hevc|hevx|heis|hevm|hevs|mif1|msf1)/.test(ascii(8,56)));
}
async function loadAsset(blob,name){
 if(blob.size>80*1024*1024)throw Error('File exceeds the prototype’s 80 MB import limit');
 if(!await supportedRaster(blob))throw Error('Unsupported file. Choose JPEG, PNG, WebP or HEIC/HEIF.');
 const image=await decode(blob);let preview;
 try{
  const [w,h]=imageSize(image);const scale=Math.min(1,1600/Math.max(w,h));
  preview=document.createElement('canvas');preview.width=Math.max(1,Math.round(w*scale));preview.height=Math.max(1,Math.round(h*scale));
  const ctx=preview.getContext('2d');if(!ctx)throw Error('Not enough memory for preview');
  ctx.drawImage(image,0,0,preview.width,preview.height);
  const asset={id:++nextId,blob,name,w,h,preview,crop:DEFAULT_CROP()};knownAssets.set(asset.id,asset);return asset;
 }catch(e){if(preview)releaseCanvas(preview);throw e;}finally{closeImage(image);}
}
function pickPhoto(index=null){
 if(busy())return;
 importTarget=index;$('files').multiple=index===null;$('files').value='';$('files').click();
}
async function importFiles(files,{target=null}={}){
 if(busy()||drag||resizeDrag)return;
 files=[...files];if(!files.length)return;
 flushContinuous();const before=cloneState(),oldCount=state.assets.length;
 const capacity=target!==null?1:state.fixedGrid?state.assets.length-filled():6-filled();
 if(capacity<=0){notice('No empty panels. Increase the panel count in Layout or replace a photo.',true);return;}
 importing=true;updateButtons();notice('Importing photos…');
 const errors=[],added=[];
 try{
  for(const [i,file] of files.slice(0,capacity).entries()){
   notice('Importing '+(i+1)+' of '+Math.min(files.length,capacity)+'…');
   try{added.push(await loadAsset(file,file.name||'Photo'));}catch(e){errors.push((file.name||'Photo')+': '+e.message);}
  }
  if(files.length>capacity)errors.push('Only '+capacity+' available panel(s); '+(files.length-capacity)+' file(s) not added.');
  if(added.length){
   if(target!==null){state.assets[target]=added[0];state.selected=target;}
   else {
    let first=-1;
    for(const a of added){let i=state.assets.indexOf(null);if(i<0)i=state.assets.length;state.assets[i]=a;if(first<0)first=i;}
    state.selected=first;
   }
   if(oldCount!==state.assets.length){state.weights={};if(!state.fixedGrid&&oldCount===0&&state.assets.length===3&&state.layout==='grid')state.layout='hero-left';}
   commit(before);setTool('photo');
   if(oldCount===0)setTab('layout');
   renderTray();renderTemplates();
  }
  notice(errors.length?(added.length?added.length+' added. ':'')+errors.join('\n'):(added.length?added.length+' photo'+(added.length===1?'':'s')+' added.':'No photos added.'),!!errors.length);
 }finally{importing=false;pruneHistory();updateButtons();updateCrop();scheduleRender();$('files').value='';}
}
function setTab(tab){
 state.tab=tab;document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
 for(const name of ['images','layout','canvas','crop'])$('panel-'+name).hidden=name!==tab;
 if(tab==='crop')updateCrop();
}
function selectIndex(index){
 state.selected=index>=0&&index<state.assets.length?index:-1;
 [...$('tray').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===state.selected)));
 updateButtons();updateCrop();scheduleRender();
}
function swapAt(i){
 if(swapFrom<0){if(!state.assets[i]){notice('Choose a photo first.');return;}swapFrom=i;selectIndex(i);notice('Tap another panel to swap.');return;}
 if(i===swapFrom){setTool('photo');notice('Swap cancelled.');return;}
 const from=swapFrom;edit(()=>{[state.assets[from],state.assets[i]]=[state.assets[i],state.assets[from]];state.selected=i;});
 setTool('photo');syncEditor();notice('Panels swapped.');
}
function choosePanel(i,{openEmpty=true}={}){
 if(busy())return;
 if(tool==='swap'){swapAt(i);return;}
 selectIndex(i);if(openEmpty&&!state.assets[i])pickPhoto(i);
}
function updateButtons(){
 const n=state.assets.length,k=filled(),i=state.selected,locked=busy()||!!drag||!!resizeDrag;
 $('countLabel').textContent=k+' / '+(state.fixedGrid?n:6);
 $('add').disabled=locked||(state.fixedGrid?k>=n:k>=6);$('start').disabled=locked;$('sample').disabled=locked;$('createGrid').disabled=locked;
 $('export').disabled=!k||locked;$('reset').disabled=!n||locked;$('undo').disabled=locked||(!history.length&&!continuousBefore);
 $('earlier').disabled=locked||!selected()||i<=0;$('later').disabled=locked||!selected()||i>=n-1;$('remove').disabled=locked||!selected();
 $('replacePhoto').hidden=!selected();$('replacePhoto').disabled=locked;
 $('panelCount').disabled=locked;[...$('panelCount').options].forEach(o=>o.disabled=Number(o.value)<k);
 $('resetSizes').disabled=locked||!Object.keys(state.weights).length;
 $('canvasActions').hidden=!n;
 $('swap').disabled=busy()||!!drag||!!resizeDrag||n<2||!k;
 $('resizePanels').disabled=busy()||!!drag||n<2;
 $('swap').setAttribute('aria-pressed',String(tool==='swap'));$('resizePanels').setAttribute('aria-pressed',String(tool==='resize'));
 $('swap').textContent=tool==='swap'?'Cancel swap':'⇄ Swap';
 $('resizePanels').textContent=tool==='resize'?'Done resizing':'↔ Resize';
 $('gestureHint').textContent=tool==='resize'?'Drag a divider':tool==='swap'?'Tap the other panel':'Drag or pinch a photo';
}
function renderTray(){
 $('tray').replaceChildren();
 state.assets.forEach((asset,i)=>{
  const button=document.createElement('button');button.type='button';button.className='thumb';button.title=asset?.name||'Add photo';
  button.setAttribute('aria-label',asset?'Panel '+(i+1)+': '+asset.name:'Add photo to panel '+(i+1));
  button.setAttribute('aria-pressed',String(i===state.selected));
  if(asset){
   const c=document.createElement('canvas');c.width=c.height=124;
   const p=placement({x:0,y:0,w:124,h:124},asset.w,asset.h);
   c.getContext('2d').drawImage(asset.preview,p.sx*asset.preview.width,p.sy*asset.preview.height,p.sw*asset.preview.width,p.sh*asset.preview.height,0,0,124,124);button.append(c);
  }else{const plus=document.createElement('div');plus.className='thumb-empty';plus.textContent='+';button.append(plus);}
  const label=document.createElement('span');label.textContent=(i+1)+'. '+(asset?.name||'Empty');button.append(label);button.addEventListener('click',()=>choosePanel(i));$('tray').append(button);
 });
}
function setPanelCount(n){
 if(busy()||drag||resizeDrag||!Number.isInteger(n)||n<filled()||n<1||n>6)return;
 edit(()=>{
  if(n<state.assets.length){const current=selected();const overflow=state.assets.slice(n).filter(Boolean);state.assets=state.assets.slice(0,n);for(const a of overflow)state.assets[state.assets.indexOf(null)]=a;if(current)state.selected=state.assets.indexOf(current);}
  else while(state.assets.length<n)state.assets.push(null);
  state.selected=Math.min(Math.max(0,state.selected),n-1);state.fixedGrid=true;state.weights={};
 });
 setTool('photo');syncEditor();
}
function renderTemplates(){
 const n=state.assets.length||4,[width,height]=dims();$('panelCount').value=String(n);
 $('templates').replaceChildren();
 for(const [id,name] of LAYOUTS){
  const button=document.createElement('button');button.type='button';button.className='template';button.dataset.layout=id;button.setAttribute('aria-pressed',String(id===state.layout));
  const c=document.createElement('canvas');c.width=c.height=100;const ctx=c.getContext('2d');
  const sc=Math.min(86/width,86/height), ox=(100-width*sc)/2,oy=(100-height*sc)/2;
  ctx.fillStyle='#dedfd8';ctx.fillRect(ox,oy,width*sc,height*sc);
  const f=framesFor({width,height,count:n,layout:id,gap:Math.max(state.gap,1),margin:Math.max(state.margin,1)});
  f.forEach((r,i)=>{ctx.fillStyle=['#687f73','#a8aba0','#8c9b91','#a8b5a6','#77877d','#b8bdb2'][i%6];ctx.fillRect(ox+r.x*sc,oy+r.y*sc,r.w*sc,r.h*sc);});
  const label=document.createElement('span');label.textContent=name;button.append(c,label);
  button.addEventListener('click',()=>{if(busy()||drag||resizeDrag)return;edit(()=>{if(!state.assets.length){state.assets=[null,null,null,null];state.fixedGrid=true;state.selected=0;}if(state.layout!==id){state.layout=id;state.weights={};}});setTool('photo');syncEditor();});$('templates').append(button);
 }
}
function scheduleRender(){if(renderQueued)return;renderQueued=true;requestAnimationFrame(()=>{renderQueued=false;renderPreview();});}
function renderPreview(){
 const has=state.assets.length>0;
 $('empty').hidden=has;$('previewWrap').hidden=!has;$('stageMeta').hidden=!has;
 if(!has){$('outline').style.display='none';$('handles').hidden=true;return;}
 try{
  const s=scene(state),c=$('preview'),scale=Math.min(1,1600/Math.max(s.width,s.height)),w=Math.max(1,Math.round(s.width*scale)),h=Math.max(1,Math.round(s.height*scale));
  if(c.width!==w)c.width=w;if(c.height!==h)c.height=h;
  const ctx=c.getContext('2d');if(!ctx)throw Error('Preview canvas unavailable');
  ctx.setTransform(w/s.width,0,0,h/s.height,0,0);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  paintBackground(ctx,s.width,s.height,s,s.transparent);
  state.assets.forEach((asset,i)=>{
   const f=s.frames[i];
   if(asset){drawFrame(ctx,asset.preview,asset,f,s.radius);return;}
   // Placeholders exist in the editor only; exports use the selected background.
   ctx.fillStyle='#e9e9e4';ctx.fillRect(f.x,f.y,f.w,f.h);
   ctx.strokeStyle='#b9bdb5';ctx.lineWidth=Math.max(1,Math.min(f.w,f.h)/100);
   const cx=f.x+f.w/2,cy=f.y+f.h/2,d=Math.min(f.w,f.h)*.12;
   ctx.beginPath();ctx.moveTo(cx-d,cy);ctx.lineTo(cx+d,cy);ctx.moveTo(cx,cy-d);ctx.lineTo(cx,cy+d);ctx.stroke();
  });
  const wrap=$('previewWrap');wrap.style.setProperty('--ratio',s.width/s.height);const stage=$('previewWrap').parentElement;const height=focusMode||window.innerWidth>720?stage.clientHeight:window.innerHeight*.68;wrap.style.setProperty('--stage-height',Math.max(130,Math.floor(height))+'px');
  $('sizeLabel').textContent=s.width+' × '+s.height+' px';$('layoutLabel').textContent=layoutLabel(state.layout);
  const outline=$('outline'),f=s.frames[state.selected];
  if(f){Object.assign(outline.style,{display:'block',left:f.x/s.width*100+'%',top:f.y/s.height*100+'%',width:f.w/s.width*100+'%',height:f.h/s.height*100+'%',borderRadius:Math.min(s.radius/f.w,s.radius/f.h)*100+'%'});}
  else outline.style.display='none';
 renderHandles(s);
 }catch(e){notice('Preview failed: '+e.message,true);}
}
function updateCrop(){
 const a=selected();$('cropControls').hidden=!a;$('selectionLabel').textContent=a?'Photo '+(state.selected+1):'Select a photo';if(!a)return;
 document.querySelectorAll('[data-fit]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.fit===a.crop.mode)));
 const f=frames()[state.selected],p=placement(f,a.w,a.h,a.crop),cover=a.crop.mode==='cover';
 const cx=p.sw<1-1e-8?(p.u-p.sw/2)/(1-p.sw)*100:50,cy=p.sh<1-1e-8?(p.v-p.sh/2)/(1-p.sh)*100:50;
 $('zoom').value=a.crop.zoom;$('zoomVal').value=Number(a.crop.zoom.toFixed(2))+'×';$('zoom').disabled=!cover;
 $('panX').value=Math.round(cx);$('panY').value=Math.round(cy);$('panXVal').value=Math.round(cx)+'%';$('panYVal').value=Math.round(cy)+'%';$('panX').disabled=!cover||p.sw>=1-1e-8;$('panY').disabled=!cover||p.sh>=1-1e-8;
}
function editCrop(fn,{live=false}={}){
 const run=()=>{const a=selected();if(!a)return;fn(a.crop,placement(frames()[state.selected],a.w,a.h,a.crop));updateCrop();scheduleRender();};
 if(live)continuous(run);else edit(run);
}
function point(e){const c=$('preview').getBoundingClientRect(),[w,h]=dims();return{x:(e.clientX-c.left)/c.width*w,y:(e.clientY-c.top)/c.height*h};}
function hit(p,fs){return fs.findIndex(r=>p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h);}
const midpoint=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const canvas=$('preview');
canvas.addEventListener('pointerdown',e=>{
 if(busy()||resizeDrag||e.button!==0||tool==='resize')return;
 const p=point(e);
 if(drag){
  if(e.pointerType!=='touch'||drag.points.size!==1||!state.assets[drag.i]||tool!=='photo')return;
  e.preventDefault();canvas.setPointerCapture(e.pointerId);drag.points.set(e.pointerId,p);
  const [a,b]=[...drag.points.values()];drag.pinching=true;drag.moved=true;
  drag.origin=midpoint(a,b);drag.distance=Math.max(1,distance(a,b));drag.start={...state.assets[drag.i].crop};
  return;
 }
 const fs=frames(),i=hit(p,fs);if(i<0)return;
 flushContinuous();const before=cloneState();
 if(tool!=='swap')selectIndex(i);
 e.preventDefault();canvas.setPointerCapture(e.pointerId);
 drag={i,before,frame:fs[i],points:new Map([[e.pointerId,p]]),origin:p,start:state.assets[i]?{...state.assets[i].crop}:null,moved:false,pinching:false,tool};updateButtons();
});
canvas.addEventListener('pointermove',e=>{
 if(!drag||!drag.points.has(e.pointerId))return;
 const p=point(e),a=state.assets[drag.i];drag.points.set(e.pointerId,p);
 if(drag.tool!=='photo'||!a)return;
 if(drag.points.size===2){
  const [p1,p2]=[...drag.points.values()];
  a.crop=pinchCrop(drag.frame,a.w,a.h,drag.start,distance(p1,p2)/drag.distance,drag.origin,midpoint(p1,p2));drag.moved=true;
 }else if(drag.start?.mode==='cover'){
  const dx=p.x-drag.origin.x,dy=p.y-drag.origin.y;
  if(Math.hypot(dx,dy)>dims()[0]*.004)drag.moved=true;
  if(drag.moved)a.crop=panCrop(drag.frame,a.w,a.h,drag.start,dx,dy);
 }
 updateCrop();scheduleRender();
});
function endDrag(e,cancel=false){
 if(!drag||!drag.points.has(e.pointerId))return;
 const d=drag;d.points.delete(e.pointerId);
 if(cancel){drag=null;Object.assign(state,d.before);syncEditor();return;}
 if(d.points.size){
  d.origin=[...d.points.values()][0];d.start={...state.assets[d.i].crop};return;
 }
 drag=null;
 if(d.tool==='swap'){swapAt(d.i);updateButtons();return;}
 if(!d.moved&&!state.assets[d.i])pickPhoto(d.i);
 commit(d.before);updateCrop();scheduleRender();
}
canvas.addEventListener('pointerup',e=>endDrag(e));canvas.addEventListener('pointercancel',e=>endDrag(e,true));canvas.addEventListener('lostpointercapture',e=>endDrag(e,true));
function renderHandles(s){
 const layer=$('handles');layer.hidden=tool!=='resize';
 if(layer.hidden)return;
 const existing=new Map([...layer.children].map(b=>[b.dataset.handle,b]));
 for(const h of s.handles){
  let b=existing.get(h.id);
  if(!b){b=document.createElement('button');b.type='button';b.className='divider-handle';b.dataset.handle=h.id;
   b.setAttribute('aria-label','Resize '+(h.axis==='x'?'vertical':'horizontal')+' divider');b.addEventListener('pointerdown',startResize);b.addEventListener('pointermove',moveResize);b.addEventListener('pointerup',endResize);b.addEventListener('pointercancel',cancelResize);b.addEventListener('lostpointercapture',cancelResize);b.addEventListener('keydown',keyResize);layer.append(b);}
  b.classList.toggle('horizontal',h.axis==='y');b.style.left=(h.axis==='x'?h.position/s.width:h.cross/s.width)*100+'%';b.style.top=(h.axis==='y'?h.position/s.height:h.cross/s.height)*100+'%';
  existing.delete(h.id);
 }
 for(const b of existing.values())if(!resizeDrag)b.remove();
}
function startResize(e){
 if(busy()||drag||resizeDrag||e.button!==0)return;
 const h=scene(state).handles.find(h=>h.id===e.currentTarget.dataset.handle);if(!h)return;
 flushContinuous();e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
 const p=point(e);resizeDrag={id:e.pointerId,h,before:cloneState(),origin:p[h.axis]};updateButtons();
}
function applyResize(h,coord){state.weights={...state.weights,[h.group]:resizeWeights(h,coord)};updateCrop();scheduleRender();}
function moveResize(e){const d=resizeDrag;if(!d||d.id!==e.pointerId)return;const p=point(e);if(Math.abs(p[d.h.axis]-d.origin)<.01){state.weights=d.before.weights;updateCrop();scheduleRender();return;}applyResize(d.h,d.h.position+p[d.h.axis]-d.origin);}
function endResize(e){if(!resizeDrag||resizeDrag.id!==e.pointerId)return;const d=resizeDrag;resizeDrag=null;commit(d.before);scheduleRender();}
function cancelResize(e){if(!resizeDrag||resizeDrag.id!==e.pointerId)return;const d=resizeDrag;resizeDrag=null;Object.assign(state,d.before);syncEditor();}
function keyResize(e){
 const h=scene(state).handles.find(h=>h.id===e.currentTarget.dataset.handle);
 if(!h)return;
 const dir=(h.axis==='x'?['ArrowLeft','ArrowRight']:['ArrowUp','ArrowDown']).indexOf(e.key);if(dir<0)return;
 e.preventDefault();edit(()=>applyResize(h,h.position+(dir===0?-1:1)*h.available*.03));
}
document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>{if(!busy())setTab(b.dataset.tab);}));
for(const id of ['start','add'])$(id).addEventListener('click',()=>pickPhoto());
$('replacePhoto').addEventListener('click',()=>{if(selected())pickPhoto(state.selected);});
$('files').addEventListener('change',e=>{const target=importTarget;importTarget=null;importFiles(e.target.files,{target});});
$('files').addEventListener('cancel',()=>{importTarget=null;});
$('createGrid').addEventListener('click',()=>{setPanelCount(4);setTab('layout');});
$('panelCount').addEventListener('change',e=>setPanelCount(Number(e.target.value)));
$('resetSizes').addEventListener('click',()=>{edit(()=>state.weights={});syncEditor();});
$('swap').addEventListener('click',()=>{if(busy()||drag||resizeDrag)return;if(tool==='swap'){setTool('photo');notice('Swap cancelled.');}else{setTool('swap');if(selected()){swapFrom=state.selected;notice('Tap another panel to swap.');}else notice('Tap the first photo, then the destination.');}});
$('resizePanels').addEventListener('click',()=>{if(!busy()&&!resizeDrag){setTool(tool==='resize'?'photo':'resize');notice(tool==='resize'?'Drag a divider handle to resize adjacent panels.':'');}});
$('focus').addEventListener('click',()=>{focusMode=!focusMode;document.body.classList.toggle('focus-mode',focusMode);$('focus').setAttribute('aria-pressed',String(focusMode));$('focus').textContent=focusMode?'⤢ Tools':'⤢ Focus';scheduleRender();});
$('earlier').addEventListener('click',()=>reorder(-1));$('later').addEventListener('click',()=>reorder(1));
function reorder(dir){const i=state.selected,j=i+dir;if(!selected()||j<0||j>=state.assets.length)return;edit(()=>{[state.assets[i],state.assets[j]]=[state.assets[j],state.assets[i]];state.selected=j;});syncEditor();}
$('remove').addEventListener('click',()=>{const i=state.selected;if(!selected())return;edit(()=>{if(state.fixedGrid)state.assets[i]=null;else{state.assets.splice(i,1);state.weights={};}state.selected=Math.min(i,state.assets.length-1);});setTool('photo');syncEditor();});
$('reset').addEventListener('click',()=>{
 if(busy()||drag||resizeDrag||!confirm('Start a new collage? The current session and undo history will be cleared.'))return;
 history.length=0;continuousBefore=null;Object.assign(state,initial());pruneHistory();setTool('photo');
 if(focusMode)$('focus').click();syncEditor();setTab('images');notice();
});
for(const [name,w,h] of RATIOS){const option=document.createElement('option');option.value=name;option.textContent=name;$('ratio').append(option);}
const customOpt=document.createElement('option');customOpt.value='Custom';customOpt.textContent='Custom ratio';$('ratio').append(customOpt);
function syncCanvasControls(){
 $('ratio').value=state.ratioName;$('customRatio').hidden=state.ratioName!=='Custom';$('ratioW').value=state.ratio[0];$('ratioH').value=state.ratio[1];
 for(const key of ['margin','gap','radius']){$(key).value=state[key];$(key+'Val').value=state[key]+'%';}
 $('background').value=state.bg;$('transparent').checked=state.transparent;
}
$('ratio').addEventListener('change',e=>{
 if(busy())return;
 if(e.target.value==='Custom'){$('customRatio').hidden=false;$('ratioW').value=state.ratio[0];$('ratioH').value=state.ratio[1];return;}
 const r=RATIOS.find(x=>x[0]===e.target.value);if(!r)return;edit(()=>{state.ratioName=r[0];state.ratio=[r[1],r[2]];});syncEditor();
});
$('applyRatio').addEventListener('click',()=>{
 const w=Number($('ratioW').value),h=Number($('ratioH').value);
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>4096||h>4096||w/h>10||h/w>10){notice('Enter whole positive dimensions up to 4096, with a ratio between 1:10 and 10:1.',true);return;}
 edit(()=>{state.ratioName='Custom';state.ratio=[w,h];});syncEditor();notice('Custom ratio applied.');
});
for(const key of ['margin','gap','radius'])$(key).addEventListener('input',e=>continuous(()=>{state[key]=Number(e.target.value);$(key+'Val').value=state[key]+'%';if(key!=='radius'){renderTemplates();updateCrop();}scheduleRender();}));
$('background').addEventListener('input',e=>continuous(()=>{state.bg=e.target.value;scheduleRender();}));
document.querySelectorAll('[data-bg]').forEach(b=>b.addEventListener('click',()=>{edit(()=>{state.bg=b.dataset.bg;state.transparent=false;});syncCanvasControls();scheduleRender();}));
$('transparent').addEventListener('change',e=>{edit(()=>state.transparent=e.target.checked);scheduleRender();});
document.querySelectorAll('[data-fit]').forEach(b=>b.addEventListener('click',()=>editCrop(c=>{c.mode=b.dataset.fit;})));
$('zoom').addEventListener('input',e=>editCrop(c=>c.zoom=Number(e.target.value),{live:true}));
$('panX').addEventListener('input',e=>editCrop((c,p)=>c.u=p.sw/2+(1-p.sw)*Number(e.target.value)/100,{live:true}));
$('panY').addEventListener('input',e=>editCrop((c,p)=>c.v=p.sh/2+(1-p.sh)*Number(e.target.value)/100,{live:true}));
for(const key of ['margin','gap','radius','background','zoom','panX','panY'])for(const event of ['change','blur'])$(key).addEventListener(event,flushContinuous);
$('resetCrop').addEventListener('click',()=>{edit(()=>{const a=selected();if(a)a.crop=DEFAULT_CROP();});updateCrop();scheduleRender();});
window.addEventListener('resize',scheduleRender);
const work=document.querySelector('.work');
work.addEventListener('dragover',e=>{if(e.dataTransfer?.types.includes('Files')){e.preventDefault();work.classList.add('drag-over');}});
work.addEventListener('dragleave',e=>{if(!work.contains(e.relatedTarget))work.classList.remove('drag-over');});
work.addEventListener('drop',e=>{e.preventDefault();work.classList.remove('drag-over');if(e.dataTransfer?.files.length)importFiles(e.dataTransfer.files);});
async function sampleFile(w,h,palette,name){
 const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d'),[sky,light,mountain,hills]=palette;
 const gradient=x.createLinearGradient(0,0,0,h);gradient.addColorStop(0,sky);gradient.addColorStop(1,light);x.fillStyle=gradient;x.fillRect(0,0,w,h);
 x.fillStyle=light;x.beginPath();x.arc(w*.69,h*.27,Math.min(w,h)*.13,0,Math.PI*2);x.fill();
 x.fillStyle=mountain;x.beginPath();x.moveTo(0,h*.74);x.lineTo(w*.28,h*.4);x.lineTo(w*.51,h*.64);x.lineTo(w*.76,h*.35);x.lineTo(w,h*.63);x.lineTo(w,h);x.lineTo(0,h);x.fill();
 x.fillStyle=hills;x.beginPath();x.moveTo(0,h*.79);x.bezierCurveTo(w*.30,h*.63,w*.57,h*.88,w,h*.7);x.lineTo(w,h);x.lineTo(0,h);x.fill();
 const blob=await canvasBlob(c,'image/png');releaseCanvas(c);return new File([blob],name,{type:'image/png'});
}
$('sample').addEventListener('click',async()=>{
 if(busy()||state.assets.length)return;
 importing=true;updateButtons();
 try{
  const a=await sampleFile(1200,900,['#a0b6ac','#e9d8b5','#70877e','#455e55'],'Sample 1.png');
  const b=await sampleFile(800,1200,['#c1b09c','#e4cda7','#8d8776','#645e51'],'Sample 2.png');
  const c=await sampleFile(950,1200,['#849eae','#d0d9d4','#607f8e','#3d5665'],'Sample 3.png');
  importing=false;await importFiles([a,b,c]);
 }catch(e){notice('Example could not be generated: '+e.message,true);}finally{importing=false;updateButtons();}
});
function clearPrepared(){
 if(preparedURL){URL.revokeObjectURL(preparedURL);preparedURL=null;}prepared=null;$('readyActions').hidden=true;$('share').hidden=true;
}
function validEdge(){const n=Number($('edge').value);return Number.isInteger(n)&&n>=320&&n<=4096?n:null;}
function updateExport(){
 clearPrepared();exportStatus('');
 const edge=validEdge(),mime=$('format').value;
 if(edge){const [w,h]=outputSize(state.ratio,edge);$('exportSize').textContent=w+' × '+h+' px';}
 else $('exportSize').textContent='Enter 320–4096 px';
 $('prepare').disabled=!edge||!!exportJob;$('qualityRow').hidden=mime==='image/png';
 $('qualityVal').value=$('quality').value+'%';
 document.querySelectorAll('[data-edge]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.edge)===edge)));
 $('exportHint').textContent=(edge>2160?'Large export: verify it on your iPhone. ':'')+(state.transparent&&mime!=='image/png'?'Non-PNG output uses your chosen background. ':'')+'Photos are processed in this browser.';
}
$('export').addEventListener('click',()=>{
 if(!filled()||importing)return;
 $('edge').value=state.longEdge;if(state.transparent)$('format').value='image/png';updateExport();$('exportDialog').showModal();
});
$('edge').addEventListener('input',updateExport);$('format').addEventListener('change',updateExport);$('quality').addEventListener('input',updateExport);
document.querySelectorAll('[data-edge]').forEach(b=>b.addEventListener('click',()=>{$('edge').value=b.dataset.edge;updateExport();}));
function setExportBusy(busy){
 for(const el of [$('edge'),$('format'),$('quality'),$('closeDialog'),...document.querySelectorAll('[data-edge]')])el.disabled=busy;
 $('prepare').disabled=busy||!validEdge();$('cancel').hidden=!busy;
}
$('cancel').addEventListener('click',()=>{if(exportJob){exportJob.cancelled=true;$('cancel').disabled=true;exportStatus('Cancelling after current image…');}});
$('exportDialog').addEventListener('cancel',e=>{if(exportJob)e.preventDefault();});
$('exportDialog').addEventListener('close',clearPrepared);
$('prepare').addEventListener('click',async()=>{
 const edge=validEdge();if(!edge||exportJob||!filled())return;
 clearPrepared();const start=performance.now(),job={cancelled:false};exportJob=job;setExportBusy(true);$('cancel').disabled=false;
 const mime=$('format').value,quality=Number($('quality').value)/100;
 // Snapshot only metadata and references; original source bytes are not copied.
 const snapshot={...cloneState(),longEdge:edge};
 let out,verified;
 try{
  const s=scene(snapshot);out=document.createElement('canvas');out.width=s.width;out.height=s.height;
  const ctx=out.getContext('2d');if(!ctx)throw Error('Cannot allocate export canvas. Choose a smaller size.');
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  paintBackground(ctx,s.width,s.height,s,s.transparent&&mime==='image/png');
  for(const [i,asset] of snapshot.assets.entries()){
   if(!asset)continue;
   if(job.cancelled)throw Error('Export cancelled');
   exportStatus('Rendering photo '+(i+1)+' of '+snapshot.assets.length+'…');
   let image;
   try{image=await decode(asset.blob);if(job.cancelled)throw Error('Export cancelled');drawFrame(ctx,image,asset,s.frames[i],s.radius);}
   finally{closeImage(image);}
   await new Promise(resolve=>requestAnimationFrame(resolve));
  }
  if(job.cancelled)throw Error('Export cancelled');exportStatus('Encoding image…');
  const blob=await canvasBlob(out,mime,quality);releaseCanvas(out);out=null;
  if(job.cancelled)throw Error('Export cancelled');if(blob.type!==mime)throw Error('Requested format not supported. Choose JPEG or PNG.');
  verified=await decode(blob);const [w,h]=imageSize(verified);
  if(w!==s.width||h!==s.height)throw Error('Export dimensions did not match. Choose a smaller size.');
  closeImage(verified);verified=null;if(job.cancelled)throw Error('Export cancelled');
  const ext=mime==='image/jpeg'?'jpg':mime==='image/png'?'png':'webp', name='MOSAIC-'+s.width+'x'+s.height+'-'+new Date().toISOString().replaceAll(':','-').replace(/\.\d+Z$/,'Z')+'.'+ext;
  prepared=new File([blob],name,{type:mime});preparedURL=URL.createObjectURL(prepared);
  $('readyActions').hidden=false;
  try{$('share').hidden=!(typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&navigator.canShare({files:[prepared]}));}catch{$('share').hidden=true;}
  state.longEdge=edge;scheduleRender();updateCrop();renderTemplates();exportStatus('Ready: '+w+' × '+h+' px · '+(blob.size/1024/1024).toFixed(2)+' MB · '+((performance.now()-start)/1000).toFixed(1)+' s. Choose Download or Share / Save.');
 }catch(e){clearPrepared();exportStatus(job.cancelled?'Export cancelled.':('Export failed: '+e.message+' No reduced-size export was created.'),!job.cancelled);}
 finally{if(out)releaseCanvas(out);closeImage(verified);exportJob=null;setExportBusy(false);updateButtons();}
});
$('download').addEventListener('click',()=>{if(!prepared||!preparedURL)return;const a=document.createElement('a');a.href=preparedURL;a.download=prepared.name;document.body.append(a);a.click();a.remove();exportStatus('Download requested. Check your browser’s downloads or Files.');});
$('share').addEventListener('click',async()=>{if(!prepared)return;try{await navigator.share({files:[prepared],title:'MOSAIC collage'});exportStatus('Share sheet completed. Check your selected destination to confirm saving.');}catch(e){exportStatus(e.name==='AbortError'?'Share cancelled.':'Share unavailable; use Download instead.',e.name!=='AbortError');}});
let availableBuild=null;
$('buildVersion').textContent='v'+BUILD;
function updateMessage(message){$('updateStatus').hidden=false;$('updateStatus').textContent=message;}
$('checkUpdate').addEventListener('click',async()=>{
 const button=$('checkUpdate');button.disabled=true;availableBuild=null;$('applyUpdate').hidden=true;
 updateMessage('Checking the published version…');
 try{
  const result=await checkHostedBuild();
  if(result.status==='current')updateMessage('You are up to date (v'+BUILD+').');
  else{availableBuild=result.version;updateMessage('Published build v'+result.version+' is available. Export any unfinished collage before reloading.');$('applyUpdate').hidden=false;}
 }catch{updateMessage('Unable to check for updates. Check your connection or try again later.');}
 finally{button.disabled=false;}
});
$('applyUpdate').addEventListener('click',()=>{
 if(!availableBuild)return;
 if(importing||exportJob||drag||resizeDrag){updateMessage('Finish importing or exporting before updating.');return;}
 if(state.assets.length&&!window.confirm('Reload to v'+availableBuild+'? This prototype does not autosave. Your current collage and imported photos will be cleared. Export first, or cancel to keep editing.'))return;
 location.assign(updatePageURL(location.href,availableBuild));
});
syncCanvasControls();setTab('images');renderTray();renderTemplates();updateButtons();scheduleRender();
