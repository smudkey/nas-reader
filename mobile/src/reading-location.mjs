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
 if(mode==='original'&&integer(x)&&integer(y))return true;
 const previous=fraction(left),latest=fraction(right);
 if(previous!==null&&latest!==null)return Math.abs(previous-latest)<=.0001;
 return previous===null&&latest===null&&integer(x)&&integer(y)&&!a&&!b;
}

export function mayCompareProgress(bookKey,activeReader){
 const active=activeReader();
 return Array.isArray(active)?!active.includes(bookKey):bookKey!==active;
}
