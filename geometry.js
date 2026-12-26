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
// Use cumulative positions, with one gutter per boundary.
function segments(start,total,n,gap,weights=Array(n).fill(1)){
 const avail=total-gap*(n-1), sum=weights.reduce((a,b)=>a+b,0);
 if(avail<n)throw Error('Spacing too large for this canvas');
 let cum=0;return weights.map((weight,i)=>{
  const left=Math.round(avail*cum/sum);cum+=weight;const right=Math.round(avail*cum/sum);
  return {start:start+left+i*gap,size:right-left};
 });
}
export function framesFor({width,height,count,layout='grid',gap=1,margin=2}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||count<1||count>6)throw Error('Invalid dimensions or panel count');
 const short=Math.min(width,height), m=Math.round(short*margin/100), g=Math.round(short*gap/100);
 const W=width-2*m,H=height-2*m;
 if(W<1||H<1)throw Error('Margin too large');
 const rect=(x,y,w,h)=>({x,y,w,h});
 if(count===1)return [rect(m,m,W,H)];
 if(layout==='columns')return segments(m,W,count,g).map(s=>rect(s.start,m,s.size,H));
 if(layout==='rows')return segments(m,H,count,g).map(s=>rect(m,s.start,W,s.size));
 if(layout==='hero-top'){
  const [a,b]=segments(m,H,2,g,[3,2]);
  return [rect(m,a.start,W,a.size),...segments(m,W,count-1,g).map(s=>rect(s.start,b.start,s.size,b.size))];
 }
 if(layout==='hero-left'||layout==='hero-right'){
  const right=layout==='hero-right';
  const [a,b]=segments(m,W,2,g,right?[2,3]:[3,2]),hero=right?b:a,rest=right?a:b;
  return [rect(hero.start,m,hero.size,H),...segments(m,H,count-1,g).map(s=>rect(rest.start,s.start,rest.size,s.size))];
 }
 const cols=Math.ceil(Math.sqrt(count)),rows=Math.ceil(count/cols);
 // Balanced row counts, e.g. 5 => 3 + 2. Last row fills available width.
 const ys=segments(m,H,rows,g),out=[];
 let remaining=count;
 ys.forEach((y,i)=>{
  const n=Math.ceil(remaining/(rows-i));remaining-=n;
  segments(m,W,n,g).forEach(x=>out.push(rect(x.start,y.start,x.size,y.size)));
 });
 return out;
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
