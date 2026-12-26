import {RATIOS,LAYOUTS,clamp,outputSize,framesFor,placement,panCrop,layoutLabel} from './geometry.js?v=0.1.0-g1.rc2';
import {scene,drawFrame,paintBackground,imageSize} from './render.js?v=0.1.0-g1.rc2';
import {BUILD,checkHostedBuild,updatePageURL} from './updates.js?v=0.1.0-g1.rc2';
const $=id=>document.getElementById(id);
const state={assets:[],selected:-1,layout:'grid',ratio:[1,1],ratioName:'1:1',longEdge:2160,margin:2,gap:1,radius:0,bg:'#ffffff',transparent:false,tab:'images'};
const DEFAULT_CROP=()=>({mode:'cover',zoom:1,u:.5,v:.5});
let importing=false,renderQueued=false,drag=null,exportJob=null,prepared=null,preparedURL=null;
const dims=()=>outputSize(state.ratio,state.longEdge);
const frames=()=>{const [width,height]=dims();return framesFor({width,height,count:state.assets.length,layout:state.layout,gap:state.gap,margin:state.margin});};
const selected=()=>state.assets[state.selected];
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
  return {blob,name,w,h,preview,crop:DEFAULT_CROP()};
 }catch(e){if(preview)releaseCanvas(preview);throw e;}finally{closeImage(image);}
}
async function importFiles(files,{replace=false}={}){
 if(importing||exportJob)return;
 files=[...files];if(!files.length)return;
 if(replace&&state.assets.length&&!confirm('Replace the current collage? Export it first if you want to keep it.'))return;
 importing=true;updateButtons();notice('Importing photos…');
 const slots=replace?6:6-state.assets.length,errors=[],added=[];
 try{
  for(const [i,file] of files.slice(0,Math.max(0,slots)).entries()){
   notice('Importing '+(i+1)+' of '+Math.min(files.length,slots)+'…');
   try{added.push(await loadAsset(file,file.name||'Photo'));}catch(e){errors.push((file.name||'Photo')+': '+e.message);}
  }
  if(files.length>slots)errors.push('Only '+Math.max(0,slots)+' remaining photo slots; '+(files.length-Math.max(0,slots))+' file(s) not added.');
  if(added.length){
   if(replace){state.assets.forEach(a=>releaseCanvas(a.preview));state.assets=added;state.selected=0;}
   else{state.selected=state.assets.length;state.assets.push(...added);}
   if(state.assets.length===3&&state.layout==='grid')state.layout='hero-left';
   setTab('layout');renderTray();renderTemplates();
  }
  notice(errors.length?(added.length?added.length+' added. ':'')+errors.join('\n'):(added.length?added.length+' photo'+(added.length===1?'':'s')+' added.':'No photos added.'),!!errors.length);
 }finally{importing=false;updateButtons();updateCrop();scheduleRender();$('files').value='';}
}
function setTab(tab){
 state.tab=tab;document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
 for(const name of ['images','layout','canvas','crop'])$('panel-'+name).hidden=name!==tab;
 if(tab==='crop')updateCrop();
}
function selectIndex(index,{cropTab=false}={}){
 state.selected=index>=0&&index<state.assets.length?index:-1;
 [...$('tray').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===state.selected)));
 if(cropTab)setTab('crop');
 updateButtons();updateCrop();scheduleRender();
}
function updateButtons(){
 const n=state.assets.length,$sel=state.selected;
 $('countLabel').textContent=n+' / 6';$('add').disabled=importing||n>=6;$('start').disabled=importing;$('sample').disabled=importing;
 $('export').disabled=!n||importing||!!exportJob;$('reset').disabled=!n||importing;
 $('earlier').disabled=importing||$sel<=0;$('later').disabled=importing||$sel<0||$sel>=n-1;$('remove').disabled=importing||$sel<0;
}
function renderTray(){
 $('tray').replaceChildren();
 state.assets.forEach((asset,i)=>{
  const button=document.createElement('button');button.type='button';button.className='thumb';button.title=asset.name;button.setAttribute('aria-label','Photo '+(i+1)+': '+asset.name);
  button.setAttribute('aria-pressed',String(i===state.selected));
  const c=document.createElement('canvas');c.width=c.height=124;
  const p=placement({x:0,y:0,w:124,h:124},asset.w,asset.h);
  c.getContext('2d').drawImage(asset.preview,p.sx*asset.preview.width,p.sy*asset.preview.height,p.sw*asset.preview.width,p.sh*asset.preview.height,0,0,124,124);
  const label=document.createElement('span');label.textContent=(i+1)+'. '+asset.name;button.append(c,label);button.addEventListener('click',()=>selectIndex(i));$('tray').append(button);
 });
}
function renderTemplates(){
 const n=Math.max(1,state.assets.length),[width,height]=dims();
 $('templates').replaceChildren();
 for(const [id,name] of LAYOUTS){
  const button=document.createElement('button');button.type='button';button.className='template';button.dataset.layout=id;button.setAttribute('aria-pressed',String(id===state.layout));
  const c=document.createElement('canvas');c.width=c.height=100;const ctx=c.getContext('2d');
  const sc=Math.min(86/width,86/height), ox=(100-width*sc)/2,oy=(100-height*sc)/2;
  ctx.fillStyle='#dedfd8';ctx.fillRect(ox,oy,width*sc,height*sc);
  const f=framesFor({width,height,count:n,layout:id,gap:Math.max(state.gap,1),margin:Math.max(state.margin,1)});
  f.forEach((r,i)=>{ctx.fillStyle=['#687f73','#a8aba0','#8c9b91','#a8b5a6','#77877d','#b8bdb2'][i%6];ctx.fillRect(ox+r.x*sc,oy+r.y*sc,r.w*sc,r.h*sc);});
  const label=document.createElement('span');label.textContent=name;button.append(c,label);
  button.addEventListener('click',()=>{state.layout=id;[...$('templates').children].forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.layout===id)));updateCrop();scheduleRender();});$('templates').append(button);
 }
}
function scheduleRender(){if(renderQueued)return;renderQueued=true;requestAnimationFrame(()=>{renderQueued=false;renderPreview();});}
function renderPreview(){
 const has=state.assets.length>0;
 $('empty').hidden=has;$('previewWrap').hidden=!has;$('stageMeta').hidden=!has;
 if(!has){$('outline').style.display='none';return;}
 try{
  const s=scene(state),c=$('preview'),scale=Math.min(1,1600/Math.max(s.width,s.height)),w=Math.max(1,Math.round(s.width*scale)),h=Math.max(1,Math.round(s.height*scale));
  if(c.width!==w)c.width=w;if(c.height!==h)c.height=h;
  const ctx=c.getContext('2d');if(!ctx)throw Error('Preview canvas unavailable');
  ctx.setTransform(w/s.width,0,0,h/s.height,0,0);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  paintBackground(ctx,s.width,s.height,s,s.transparent);
  state.assets.forEach((asset,i)=>drawFrame(ctx,asset.preview,asset,s.frames[i],s.radius));
  const wrap=$('previewWrap');wrap.style.setProperty('--ratio',s.width/s.height);wrap.style.setProperty('--stage-height',Math.max(160,Math.floor(window.innerHeight*(window.innerWidth<=720?.46:.70)))+'px');
  $('sizeLabel').textContent=s.width+' × '+s.height+' px';$('layoutLabel').textContent=layoutLabel(state.layout);
  const outline=$('outline'),f=s.frames[state.selected];
  if(f){Object.assign(outline.style,{display:'block',left:f.x/s.width*100+'%',top:f.y/s.height*100+'%',width:f.w/s.width*100+'%',height:f.h/s.height*100+'%',borderRadius:Math.min(s.radius/f.w,s.radius/f.h)*100+'%'});}
  else outline.style.display='none';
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
function editCrop(fn){const a=selected();if(!a)return;fn(a.crop,placement(frames()[state.selected],a.w,a.h,a.crop));updateCrop();scheduleRender();}
function point(e){const c=$('preview').getBoundingClientRect(),[w,h]=dims();return{x:(e.clientX-c.left)/c.width*w,y:(e.clientY-c.top)/c.height*h};}
$('preview').addEventListener('pointerdown',e=>{
 if(importing||exportJob||drag||e.button!==0)return;
 const p=point(e),fs=frames(),i=fs.findIndex(r=>p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h);if(i<0)return;
 selectIndex(i,{cropTab:true});const a=selected();if(a.crop.mode!=='cover')return;
 e.preventDefault();$('preview').setPointerCapture(e.pointerId);drag={id:e.pointerId,x:p.x,y:p.y,i,start:{...a.crop},frame:fs[i]};
});
$('preview').addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const p=point(e),a=state.assets[drag.i];if(!a)return;a.crop=panCrop(drag.frame,a.w,a.h,drag.start,p.x-drag.x,p.y-drag.y);updateCrop();scheduleRender();});
function endDrag(e,cancel=false){if(!drag||drag.id!==e.pointerId)return;if(cancel&&state.assets[drag.i])state.assets[drag.i].crop=drag.start;drag=null;updateCrop();scheduleRender();}
$('preview').addEventListener('pointerup',e=>endDrag(e));$('preview').addEventListener('pointercancel',e=>endDrag(e,true));$('preview').addEventListener('lostpointercapture',e=>endDrag(e,true));
document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.tab)));
for(const id of ['start','add'])$(id).addEventListener('click',()=>$('files').click());
$('files').addEventListener('change',e=>importFiles(e.target.files));
$('earlier').addEventListener('click',()=>reorder(-1));$('later').addEventListener('click',()=>reorder(1));
function reorder(dir){const i=state.selected,j=i+dir;if(i<0||j<0||j>=state.assets.length)return;[state.assets[i],state.assets[j]]=[state.assets[j],state.assets[i]];state.selected=j;renderTray();updateButtons();updateCrop();scheduleRender();}
$('remove').addEventListener('click',()=>{const i=state.selected;if(i<0)return;const [asset]=state.assets.splice(i,1);releaseCanvas(asset.preview);state.selected=Math.min(i,state.assets.length-1);renderTray();renderTemplates();updateButtons();updateCrop();scheduleRender();});
$('reset').addEventListener('click',()=>{
 if(!confirm('Start a new collage? The current session is not saved.'))return;
 state.assets.forEach(a=>releaseCanvas(a.preview));Object.assign(state,{assets:[],selected:-1,ratio:[1,1],ratioName:'1:1',layout:'grid',longEdge:2160,margin:2,gap:1,radius:0,bg:'#ffffff',transparent:false});
 syncCanvasControls();renderTray();renderTemplates();setTab('images');notice();updateButtons();scheduleRender();
});
for(const [name,w,h] of RATIOS){const option=document.createElement('option');option.value=name;option.textContent=name;$('ratio').append(option);}
const customOpt=document.createElement('option');customOpt.value='Custom';customOpt.textContent='Custom ratio';$('ratio').append(customOpt);
function syncCanvasControls(){
 $('ratio').value=state.ratioName;$('customRatio').hidden=state.ratioName!=='Custom';$('ratioW').value=state.ratio[0];$('ratioH').value=state.ratio[1];
 for(const key of ['margin','gap','radius']){$(key).value=state[key];$(key+'Val').value=state[key]+'%';}
 $('background').value=state.bg;$('transparent').checked=state.transparent;
}
$('ratio').addEventListener('change',e=>{
 if(e.target.value==='Custom'){$('customRatio').hidden=false;$('ratioW').value=state.ratio[0];$('ratioH').value=state.ratio[1];return;}
 const r=RATIOS.find(x=>x[0]===e.target.value);if(!r)return;state.ratioName=r[0];state.ratio=[r[1],r[2]];$('customRatio').hidden=true;renderTemplates();updateCrop();scheduleRender();
});
$('applyRatio').addEventListener('click',()=>{
 const w=Number($('ratioW').value),h=Number($('ratioH').value);
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>4096||h>4096||w/h>10||h/w>10){notice('Enter whole positive dimensions up to 4096, with a ratio between 1:10 and 10:1.',true);return;}
 state.ratioName='Custom';state.ratio=[w,h];notice('Custom ratio applied.');renderTemplates();updateCrop();scheduleRender();
});
for(const key of ['margin','gap','radius'])$(key).addEventListener('input',e=>{state[key]=Number(e.target.value);$(key+'Val').value=state[key]+'%';if(key!=='radius'){renderTemplates();updateCrop();}scheduleRender();});
$('background').addEventListener('input',e=>{state.bg=e.target.value;scheduleRender();});document.querySelectorAll('[data-bg]').forEach(b=>b.addEventListener('click',()=>{state.bg=b.dataset.bg;$('background').value=state.bg;state.transparent=false;$('transparent').checked=false;scheduleRender();}));
$('transparent').addEventListener('change',e=>{state.transparent=e.target.checked;scheduleRender();});
document.querySelectorAll('[data-fit]').forEach(b=>b.addEventListener('click',()=>editCrop(c=>{c.mode=b.dataset.fit;})));
$('zoom').addEventListener('input',e=>editCrop(c=>c.zoom=Number(e.target.value)));
$('panX').addEventListener('input',e=>editCrop((c,p)=>c.u=p.sw/2+(1-p.sw)*Number(e.target.value)/100));
$('panY').addEventListener('input',e=>editCrop((c,p)=>c.v=p.sh/2+(1-p.sh)*Number(e.target.value)/100));
$('resetCrop').addEventListener('click',()=>{const a=selected();if(a){a.crop=DEFAULT_CROP();updateCrop();scheduleRender();}});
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
 if(importing||state.assets.length)return;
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
 if(!state.assets.length||importing)return;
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
 const edge=validEdge();if(!edge||exportJob||!state.assets.length)return;
 clearPrepared();const start=performance.now(),job={cancelled:false};exportJob=job;setExportBusy(true);$('cancel').disabled=false;
 const mime=$('format').value,quality=Number($('quality').value)/100;
 // Snapshot only metadata and references; original source bytes are not copied.
 const snapshot={...state,longEdge:edge,ratio:[...state.ratio],assets:state.assets.map(a=>({...a,crop:{...a.crop}}))};
 let out,verified;
 try{
  const s=scene(snapshot);out=document.createElement('canvas');out.width=s.width;out.height=s.height;
  const ctx=out.getContext('2d');if(!ctx)throw Error('Cannot allocate export canvas. Choose a smaller size.');
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  paintBackground(ctx,s.width,s.height,s,s.transparent&&mime==='image/png');
  for(const [i,asset] of snapshot.assets.entries()){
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
 if(importing||exportJob){updateMessage('Finish importing or exporting before updating.');return;}
 if(state.assets.length&&!window.confirm('Reload to v'+availableBuild+'? This prototype does not autosave. Your current collage and imported photos will be cleared. Export first, or cancel to keep editing.'))return;
 location.assign(updatePageURL(location.href,availableBuild));
});
syncCanvasControls();setTab('images');renderTray();renderTemplates();updateButtons();scheduleRender();
