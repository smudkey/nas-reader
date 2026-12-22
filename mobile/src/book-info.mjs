const textFields={topic:[32,'主分类'],title:[240,'书名'],author:[240,'作者'],publisher:[240,'出版社'],isbn:[13,'ISBN'],series:[240,'系列'],description:[4000,'简介']};
const numberFields={year:[9999,'出版年份'],print_pages:[100000,'页数']};

export function bookInfoChanges(book,values){
 const result={};
 for(const [key,[limit,label]] of Object.entries(textFields)){
  if(!Object.hasOwn(values,key))continue;
  const value=String(values[key]??'').trim();
  if(key==='title'&&!value)throw new Error('请输入书名。');
  if(value.length>limit)throw new Error(label+'最多可填 '+limit+' 个字符。');
  if(value!==String(book[key]??'').trim())result[key]=value;
 }
 if(Object.hasOwn(values,'tags')){
  const tags=[...new Set(String(values.tags??'').split(/[,，]/u).map(value=>value.trim()).filter(Boolean))];
  if(tags.length>100||tags.some(tag=>tag.length>120))throw new Error('最多可填 100 个标签，每个标签最多 120 个字符。');
  if(JSON.stringify(tags)!==JSON.stringify(book.tags??[]))result.tags=tags;
 }
 for(const [key,[limit,label]] of Object.entries(numberFields)){
  if(!Object.hasOwn(values,key))continue;
  const text=String(values[key]??'').trim(),value=text?Number(text):null;
  if(text&&(!/^\d+$/.test(text)||!Number.isSafeInteger(value)||value<1||value>limit))
   throw new Error(label+'应为 1 到 '+limit+' 之间的整数。');
  if(value!==(book[key]??null))result[key]=value;
 }
 return result;
}

export function readingSummary(book,state){
 const validPosition=value=>Number.isFinite(value?.fraction)||Number.isFinite(value?.section);
 const fallback=book.progress?.position;
 const pending=!!(state?.draft||state?.sending||state?.conflict);
 const remoteDate=Date.parse(book.progress?.updated??''),localDate=Date.parse(state?.base??'');
 const remoteNewer=!pending&&Number.isFinite(remoteDate)&&(!Number.isFinite(localDate)||remoteDate>localDate);
 const position=!remoteNewer&&validPosition(state?.position)?state.position:fallback;
 let status=!remoteNewer&&state?.status&&state.status!=='to_read'?state.status:book.status;
 if((!status&&validPosition(position))||(status==='to_read'&&state?.openedAt&&!remoteNewer))status='reading';
 if(status!=='reading'&&status!=='finished')status='to_read';
 const percent=status==='finished'?100:Number.isFinite(position?.fraction)?
  Math.round(Math.max(0,Math.min(1,position.fraction))*100):status==='to_read'?0:null;
 return {status,label:({to_read:'待读',reading:'在读',finished:'已读完'})[status],percent};
}
