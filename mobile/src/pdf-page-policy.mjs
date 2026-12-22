function evidence(text){
 const useful=text.match(/[\p{L}\p{N}]/gu)?.length??0,replacement=text.match(/\uFFFD/gu)?.length??0;
 return {useful,corrupt:replacement>2&&replacement>useful/4};
}
export function hasReliableText(text){
 const {useful,corrupt}=evidence(text);
 return useful>=24&&!corrupt;
}
export function choosePdfPath(text,{ink,largeImage}){
 if(hasReliableText(text))return 'native';
 const {corrupt}=evidence(text);
 if(text.trim()&&!corrupt&&!largeImage)return 'native';
 return ink||largeImage||corrupt?'scan':'blank';
}
export function pagePriority(pages,requested){
 if(!Number.isInteger(requested)||requested<1)return [...pages];
 const wanted=[requested,requested+1,requested+2,requested-1],remaining=new Set(pages);
 const first=wanted.filter(page=>remaining.delete(page));
 return [...first,...remaining];
}

export function pdfPaintEvidence(list,view,ops){
 let ink=false,largeImage=false,matrix=[1,0,0,1,0,0];
 const saved=[];
 const area=Math.max(1,Math.abs((view[2]-view[0])*(view[3]-view[1])));
 const imageOps=new Set(['paintImageXObject','paintInlineImageXObject','paintImageMaskXObject','paintInlineImageXObjectGroup',
  'paintImageXObjectRepeat','paintImageMaskXObjectGroup','paintImageMaskXObjectRepeat'].map(name=>ops[name]).filter(Boolean));
 const otherInk=new Set(['constructPath','fill','eoFill','stroke','fillStroke','shadingFill','showText','showSpacedText',
  'paintSolidColorImageMask','paintFormXObjectBegin'].map(name=>ops[name]).filter(Boolean));
 const multiply=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],
  a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
 for(let i=0;i<list.fnArray.length;i++){
  const op=list.fnArray[i],args=list.argsArray[i];
  if(op===ops.save)saved.push(matrix);
  else if(op===ops.restore)matrix=saved.pop()??matrix;
  else if(op===ops.transform&&args?.length===6)matrix=multiply(matrix,args);
  else if(op===ops.paintFormXObjectBegin){saved.push(matrix);if(args?.[0]?.length===6)matrix=multiply(matrix,args[0]);}
  else if(op===ops.paintFormXObjectEnd)matrix=saved.pop()??matrix;
  else if(imageOps.has(op)){
   ink=true;
   if(Math.abs(matrix[0]*matrix[3]-matrix[1]*matrix[2])/area>=.42)largeImage=true;
  }else if(otherInk.has(op))ink=true;
 }
 return {ink,largeImage};
}

// The same small RGB preview used for blank detection can rule in a
// full-bleed photograph. A small illustration, coloured background or
// limited-palette diagram alone is not enough to skip OCR.
export function rasterKind(pixels){
 let low=255,high=0,colour=0,ink=0;
 const bins=new Set();
 for(let n=0;n<pixels.length;n+=4){
  const r=pixels[n],g=pixels[n+1],b=pixels[n+2];
  const light=(2*r+5*g+b)/8;
  low=Math.min(low,light);high=Math.max(high,light);
  if(light<228)ink++;
  if(Math.max(r,g,b)-Math.min(r,g,b)>36)colour++;
  bins.add(((r>>4)<<8)|((g>>4)<<4)|(b>>4));
 }
 if(high-low<=5)return 'blank';
 const count=pixels.length/4;
 return bins.size>150&&ink>count*.42&&colour>count*.16?'photo':'scan';
}
