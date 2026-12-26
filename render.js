import {outputSize,layoutGeometry,placement} from './geometry.js?v=0.1.1-g1.rc1';
export const imageSize=image=>[image.naturalWidth||image.width,image.naturalHeight||image.height];
function roundedPath(ctx,x,y,w,h,r){
 r=Math.max(0,Math.min(r,w/2,h/2));ctx.beginPath();
 if(!r){ctx.rect(x,y,w,h);return;}
 ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);ctx.lineTo(x+r,y+h);ctx.quadraticCurveTo(x,y+h,x,y+h-r);ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();
}
export function drawFrame(ctx,source,asset,frame,radius){
 const p=placement(frame,asset.w,asset.h,asset.crop),[iw,ih]=imageSize(source);
 ctx.save();roundedPath(ctx,frame.x,frame.y,frame.w,frame.h,radius);ctx.clip();
 ctx.drawImage(source,p.sx*iw,p.sy*ih,p.sw*iw,p.sh*ih,p.dx,p.dy,p.dw,p.dh);ctx.restore();
}
export function scene(style){
 const [width,height]=outputSize(style.ratio,style.longEdge);
 return {width,height,...layoutGeometry({width,height,count:style.assets.length,layout:style.layout,gap:style.gap,margin:style.margin,weights:style.weights}),radius:Math.min(width,height)*style.radius/100,bg:style.bg,transparent:style.transparent};
}
export function paintBackground(ctx,width,height,s,transparent){
 ctx.clearRect(0,0,width,height);if(!transparent){ctx.fillStyle=s.bg;ctx.fillRect(0,0,width,height);}
}
