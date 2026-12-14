export type PdfFit='width'|'page';
export type PdfCrop={x:number;y:number;w:number;h:number};
export const pdfUncropped:PdfCrop={x:0,y:0,w:1,h:1};

export function fitPdfScale(size:{w:number;h:number},width:number,height:number,fit:PdfFit){
 const widthScale=Math.max(1,width)/size.w;
 return fit==='page'?Math.min(widthScale,Math.max(1,height)/size.h):widthScale;
}

export function findPdfInk(rgba:Uint8ClampedArray,w:number,h:number):PdfCrop|null{
 if(w<8||h<8)return null;
 const rows=new Uint16Array(h),cols=new Uint16Array(w);
 // Ignore scanner edge noise and isolated flecks, then put breathing room
 // back around the detected content. Never trim away significant borders.
 const edgeX=Math.max(1,Math.floor(w*.005)),edgeY=Math.max(1,Math.floor(h*.005));
 for(let y=edgeY;y<h-edgeY;y++)for(let x=edgeX;x<w-edgeX;x++){
  const i=(y*w+x)*4;
  if(rgba[i+3]>=128&&(rgba[i]+rgba[i+1]+rgba[i+2])/3<218){rows[y]++;cols[x]++;}
 }
 const minRow=Math.max(1,Math.floor(w*.006)),minCol=Math.max(1,Math.floor(h*.006));
 const first=(items:Uint16Array,min:number)=>items.findIndex(n=>n>=min);
 const last=(items:Uint16Array,min:number)=>{for(let i=items.length-1;i>=0;i--)if(items[i]>=min)return i;return -1;};
 const l=first(cols,minCol),r=last(cols,minCol),t=first(rows,minRow),b=last(rows,minRow);
 if(l<0||t<0||r-l<w*.07||b-t<h*.015)return null;
 const padX=Math.ceil(w*.035),padY=Math.ceil(h*.035);
 const x=Math.max(0,l-padX),y=Math.max(0,t-padY);
 const right=Math.min(w,r+1+padX),bottom=Math.min(h,b+1+padY);
 return {x:x/w,y:y/h,w:(right-x)/w,h:(bottom-y)/h};
}

/** A gutter must be empty across most text rows and have ink on *both* sides.
 * Reject sparse illustration pages; manual 2/3-column controls are independent.
 */
export function detectPdfGutter(rgba:Uint8ClampedArray,w:number,h:number):number|null{
 if(w<80||h<80)return null;
 const cols=new Uint32Array(w);
 let rows=0;
 for(let y=Math.floor(.15*h);y<.90*h;y++){
  let l=0,r=0;
  for(let x=Math.floor(.08*w);x<.92*w;x++){
   const i=(y*w+x)*4;
   if(rgba[i+3]<128||rgba[i]+rgba[i+1]+rgba[i+2]>620)continue;
   cols[x]++;
   if(x<.42*w)l++;else if(x>.58*w)r++;
  }
  if(l>w*.025&&r>w*.025)rows++;
 }
 if(rows<h*.1)return null;
 let start=0,best=0,center=0;
 for(let x=Math.floor(.39*w);x<=.61*w;x++){
  if(cols[x]>Math.max(1,rows*.04)){start=0;continue;}
  if(!start)start=x;
  if(x-start+1>best){best=x-start+1;center=(start+x+1)/(2*w);}
 }
 return best>=w*.023&&center>.41&&center<.59?center:null;
}

export function columnBounds(ink:PdfCrop,columns:number,part:number,gutter:number|null):PdfCrop{
 if(columns<=1)return ink;
 const at=Math.max(0,Math.min(columns-1,part)),right=ink.x+ink.w;
 const split=(i:number)=>i===0?ink.x:i===columns?right:columns===2&&gutter!==null?gutter:ink.x+ink.w*i/columns;
 const x=Math.max(ink.x,split(at)-.012);
 return {...ink,x,w:Math.min(right,split(at+1)+.012)-x};
}

// A null target means the entire column has been read. Evenly spaced
// stops make the reverse trip symmetric, including after a manual pan.
export function pdfScreen(top:number,height:number,total:number,direction:number){
 const end=Math.max(0,total-height);
 if(height<1||end<=1||(direction>0?top>=end-1:top<=1))return null;
 const step=end/Math.ceil(end/(height*.90));
 const stop=direction>0?Math.floor((top+1)/step)+1:Math.ceil((top-1)/step)-1;
 return Math.min(end,Math.max(0,Math.round(stop*step)));
}

export function pdfScreenLabel(top:number,height:number,total:number){
 const end=total-height;
 if(end<=1||height<1)return '';
 const steps=Math.ceil(end/(height*.9));
 const index=Math.max(0,Math.min(steps,Math.round(top/end*steps)));
 return (index+1)+' / '+(steps+1)+' 屏';
}
