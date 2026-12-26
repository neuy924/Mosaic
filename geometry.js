// Pure, integer-pixel layout and normalized image crop math.
export const RATIOS = [
 ['1:1',1,1],['4:5',4,5],['5:4',5,4],['9:16',9,16],['16:9',16,9],
 ['3:2',3,2],['2:3',2,3],['4:3',4,3],['3:4',3,4],['2.39:1',239,100],
 ['A4 portrait',2480,3508],['A4 landscape',3508,2480]
];
export const LAYOUTS = [['grid','Grid'],['columns','Columns'],['rows','Rows'],['hero-left','Hero left'],['hero-top','Hero top'],['hero-right','Hero right']];
export const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
export function outputSize(ratio,longEdge) {
 const [rw,rh]=ratio, edge=Math.round(clamp(Number(longEdge)||2160,320,4096));
 if(!(rw>0&&rh>0&&Number.isFinite(rw/rh))) throw Error('Invalid ratio');
 return rw>=rh ? [edge,Math.max(1,Math.round(edge*rh/rw))] : [Math.max(1,Math.round(edge*rw/rh)),edge];
}
// A small hierarchy of weighted row/column groups; leaves are stable panel indices.
// All templates use the same integer-pixel geometry at preview and export.
function treeFor(n,layout){
 const leaf=i=>({i}), group=(id,axis,children,weights)=>({id,axis,children,weights});
 const leaves=Array.from({length:n},(_,i)=>leaf(i));
 if(n===1)return leaves[0];
 if(layout==='columns'||layout==='rows')return group('root',layout==='columns'?'x':'y',leaves);
 if(layout==='hero-top')return group('root','y',[leaves[0],group('rest','x',leaves.slice(1))],[3,2]);
 if(layout==='hero-left'||layout==='hero-right'){
  const rest=group('rest','y',leaves.slice(1)),right=layout==='hero-right';
  return group('root','x',right?[rest,leaves[0]]:[leaves[0],rest],right?[2,3]:[3,2]);
 }
 const cols=Math.ceil(Math.sqrt(n)),rows=Math.ceil(n/cols),children=[];
 let i=0;
 for(let row=0;row<rows;row++){
  const k=Math.ceil((n-i)/(rows-row));
  children.push(group('row'+row,'x',leaves.slice(i,i+k)));i+=k;
 }
 return group('root','y',children);
}
export function layoutGeometry({width,height,count,layout='grid',gap=1,margin=2,weights={}}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||count<1||count>6)throw Error('Invalid dimensions or panel count');
 const short=Math.min(width,height),m=Math.round(short*margin/100),g=Math.round(short*gap/100);
 const W=width-2*m,H=height-2*m;
 if(W<1||H<1)throw Error('Margin too large');
 const frames=[],handles=[];
 function visit(node,r){
  if(node.i!==undefined){frames[node.i]=r;return;}
  const {id,axis,children}=node,n=children.length;
  if(n===1){visit(children[0],r);return;}
  const x=axis==='x',total=x?r.w:r.h,start=x?r.x:r.y,avail=total-g*(n-1);
  if(avail<n)throw Error('Spacing too large for this canvas');
  const raw=weights[id],ws=raw?.length===n&&raw.every(v=>Number.isFinite(v)&&v>0)?raw:node.weights||Array(n).fill(1);
  const sum=ws.reduce((a,b)=>a+b,0),normalized=ws.map(v=>v/sum);
  let cumulative=0,last=0;
  const segments=normalized.map((weight,i)=>{
   cumulative+=weight;
   const end=i===n-1?avail:clamp(Math.round(avail*cumulative),last+1,avail-(n-i-1));
   const seg={start:start+last+i*g,size:end-last};last=end;return seg;
  });
  segments.forEach((s,i)=>visit(children[i],x?{x:s.start,y:r.y,w:s.size,h:r.h}:{x:r.x,y:s.start,w:r.w,h:s.size}));
  for(let i=0;i<n-1;i++){
   const a=segments[i],b=segments[i+1],boundary=a.start+a.size+g/2;
   handles.push({id:id+':'+i,group:id,index:i,axis,position:boundary,cross:x?r.y+r.h/2:r.x+r.w/2,
    crossStart:x?r.y:r.x,crossSize:x?r.h:r.w,available:avail,weights:normalized,pairStart:a.start,pairSize:a.size+b.size,gap:g});
  }
 }
 visit(treeFor(count,layout),{x:m,y:m,w:W,h:H});
 return {frames,handles};
}
export function framesFor(opts){return layoutGeometry(opts).frames;}
// Only adjacent siblings change. The gutter and every other group stay fixed.
export function resizeWeights(handle,coordinate){
 const {index,weights,pairSize,pairStart,gap}=handle;
 const pair=weights[index]+weights[index+1],min=Math.min(pairSize/2,Math.max(1,pairSize*.12));
 const fraction=clamp((coordinate-pairStart-gap/2),min,pairSize-min)/pairSize;
 const out=[...weights];out[index]=pair*fraction;out[index+1]=pair*(1-fraction);return out;
}
export function placement(frame,iw,ih,crop={mode:'cover',zoom:1,u:.5,v:.5}){
 const {x,y,w,h}=frame;
 if(!(iw>0&&ih>0&&w>0&&h>0))throw Error('Invalid image or frame');
 if(crop.mode==='contain'){
  const s=Math.min(w/iw,h/ih),dw=iw*s,dh=ih*s;
  return {sx:0,sy:0,sw:1,sh:1,dx:x+(w-dw)/2,dy:y+(h-dh)/2,dw,dh,u:.5,v:.5};
 }
 const s=Math.max(w/iw,h/ih)*clamp(Number(crop.zoom)||1,1,4);
 const sw=Math.min(1,w/(iw*s)),sh=Math.min(1,h/(ih*s));
 const u=clamp(Number.isFinite(crop.u)?crop.u:.5,sw/2,1-sw/2),v=clamp(Number.isFinite(crop.v)?crop.v:.5,sh/2,1-sh/2);
 return {sx:u-sw/2,sy:v-sh/2,sw,sh,dx:x,dy:y,dw:w,dh:h,u,v};
}
export function panCrop(frame,iw,ih,start,dx,dy){
 const p=placement(frame,iw,ih,start);
 if(start.mode==='contain')return {...start};
 return {...start,u:clamp(p.u-dx*p.sw/frame.w,p.sw/2,1-p.sw/2),
  v:clamp(p.v-dy*p.sh/frame.h,p.sh/2,1-p.sh/2)};
}
export function layoutLabel(id){return LAYOUTS.find(x=>x[0]===id)?.[1]||'Grid';}

// Keep the source point under the moving pinch midpoint when the crop permits.
export function pinchCrop(frame,iw,ih,start,scale,from,to){
 const base={...start,mode:'cover',zoom:start.mode==='contain'?1:start.zoom},p=placement(frame,iw,ih,base);
 const zoom=clamp(base.zoom*scale,1,4),next={...base,zoom};
 const q=placement(frame,iw,ih,next);
 const u=p.u+((from.x-frame.x)/frame.w-.5)*p.sw-((to.x-frame.x)/frame.w-.5)*q.sw;
 const v=p.v+((from.y-frame.y)/frame.h-.5)*p.sh-((to.y-frame.y)/frame.h-.5)*q.sh;
 return {...next,u:clamp(u,q.sw/2,1-q.sw/2),v:clamp(v,q.sh/2,1-q.sh/2)};
}
