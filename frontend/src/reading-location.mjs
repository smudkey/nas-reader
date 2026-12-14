const integer=value=>Number.isSafeInteger(value)&&value>=0;
export const textReadingAnchor=position=>{
 const anchor=position?.textAnchor;
 return anchor&&integer(anchor.section)&&Number.isSafeInteger(anchor.paragraph)&&anchor.paragraph>=-1&&integer(anchor.offset)?anchor:null;
};
const fraction=position=>Number.isFinite(position?.fraction)?Math.min(1,Math.max(0,position.fraction)):null;

export function epubStartCfi(value){
 if(typeof value!=='string'||!value.startsWith('epubcfi(')||!value.endsWith(')'))return '';
 const body=value.slice(8,-1),parts=[];
 let escaped=false,depth=0,last=0;
 for(let index=0;index<body.length;index++){
  const char=body[index];
  if(escaped){escaped=false;continue;}
  if(char==='^'){escaped=true;continue;}
  if(char==='[')depth++;
  else if(char===']')depth--;
  else if(char===','&&depth===0){parts.push(body.slice(last,index));last=index+1;}
 }
 parts.push(body.slice(last));
 return depth!==0||escaped?'':parts.length===3?parts[0]+parts[1]:parts.length===1?body:'';
}

export function sameReadingLocation(left,right,leftStatus,rightStatus){
 if(leftStatus&&rightStatus&&(leftStatus==='finished')!==(rightStatus==='finished'))return false;
 if(!left||!right||!Object.keys(left).length||!Object.keys(right).length)
  return (!left||!Object.keys(left).length)&&(!right||!Object.keys(right).length);
 if(left.mode&&right.mode&&left.mode!==right.mode)return false;
 const a=textReadingAnchor(left),b=textReadingAnchor(right);
 if(a&&b)return a.section===b.section&&a.paragraph===b.paragraph&&a.offset===b.offset;
 const mode=left.mode||right.mode;
 if(mode==='epub'||!mode){
  const x=epubStartCfi(left.cfi),y=epubStartCfi(right.cfi);
  if(x&&y)return x===y;
 }
 const x=a?.section??left.section,y=b?.section??right.section;
 if(integer(x)&&integer(y)&&x!==y)return false;
 // The original PDF uses page identity. Scroll pixels differ across screens and zoom levels.
 if(mode==='original'&&integer(x)&&integer(y)){
  if(left.pdfView&&right.pdfView&&left.pdfView.columns===right.pdfView.columns){
   if(left.pdfView.part!==right.pdfView.part)return false;
   const a=left.pdfView.ratio,b=right.pdfView.ratio;
   // Ignore layout rounding and older records that only stored pixels.
   if(Number.isFinite(a)&&Number.isFinite(b))return Math.abs(a-b)<=.05;
  }
  return true;
 }
 const previous=fraction(left),latest=fraction(right);
 if(previous!==null&&latest!==null)return Math.abs(previous-latest)<=.0001;
 return previous===null&&latest===null&&integer(x)&&integer(y)&&!a&&!b;
}

export function progressLocation(position,status){
 if(status==='finished')return '已读完';
 if(!position||!Object.keys(position).length)return '尚无阅读记录';
 const {fraction,section,mode}=position;
 const percentage=Number.isFinite(fraction)?Math.round(Math.max(0,Math.min(1,fraction))*100)+'%':'';
 const original=mode==='original'&&Number.isInteger(section)?'原第 '+(section+1)+' 页':'';
 const column=original&&position.pdfView?.columns!==1&&integer(position.pdfView?.part)?'第 '+(position.pdfView.part+1)+' 栏':'';
 return [original,column,percentage].filter(Boolean).join(' · ')||(Number.isInteger(section)?'第 '+(section+1)+' 节':'已记录阅读位置');
}

export function progressComparison(a,aStatus,b,bStatus){
 const simple=[progressLocation(a,aStatus),progressLocation(b,bStatus)];
 if(simple[0]!==simple[1])return simple;
 const more=(position,status)=>{
  if(position?.mode==='original'&&Number.isFinite(position.pdfView?.ratio))
   return '页内位置 '+Math.round(position.pdfView.ratio*100)+'%';
  const anchor=textReadingAnchor(position);
  if(anchor)return '第 '+(anchor.section+1)+' 节 · '+(anchor.paragraph<0?'篇首':'第 '+(anchor.paragraph+1)+' 段 · 段内位置 '+(anchor.offset+1));
  const cfi=epubStartCfi(position?.cfi);
  if(cfi)return 'EPUB 位置 '+cfi;
  if(Number.isFinite(position?.fraction))return (position.fraction*100).toFixed(3).replace(/\.?0+$/u,'')+'%'+(Number.isInteger(position.section)?' · 第 '+(position.section+1)+' 节':'');
  return progressLocation(position,status);
 };
 const precise=[more(a,aStatus),more(b,bStatus)];
 if(precise[0]!==precise[1])return simple.map((label,index)=>label===precise[index]?label:label+' · '+precise[index]);
 const mode=position=>({text:'文字重排',epub:'EPUB 原书',original:'PDF 原页'})[position?.mode];
 return precise.map((label,index)=>[label,mode(index===0?a:b)].filter(Boolean).join(' · '));
}
