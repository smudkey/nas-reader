const id=value=>typeof value==='string'&&/^[a-f0-9]{32}$/u.test(value);
export const localCoverKey=key=>'cover:'+key;
export const coverRemoteKey=target=>target&&'cover-nas:'+JSON.stringify([target.origin,target.library,target.book]);

export function coverTarget(book,entry,source){
 const candidate=entry?.state?.syncTarget??(source?{origin:source.origin,library:source.library,book:book?.id}:
  entry&&!entry.local?{origin:entry.origin,library:entry.library,book:entry.book?.id}:null);
 return candidate?.origin&&id(candidate.library)&&id(candidate.book)?{origin:candidate.origin,library:candidate.library,book:candidate.book}:null;
}

export function decodeCover(value,library){
 if(value?.library!==library||!['ready','pending','missing'].includes(value.state))return null;
 if(value.state!=='ready')return {state:value.state};
 if(typeof value.revision!=='string'||value.revision.length>128||typeof value.image!=='string'||value.image.length>132_000)return null;
 try{
  const bytes=Uint8Array.from(atob(value.image),char=>char.charCodeAt(0));
  if(bytes.length<4||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)return null;
  return {state:'ready',revision:value.revision,source:value.source,page:value.page,blob:new Blob([bytes],{type:'image/jpeg'})};
 }catch{return null;}
}

export const displayCover=(local,remote)=>local?.kind==='manual'&&local.blob?local:remote?.blob?remote:local?.blob?local:null;
