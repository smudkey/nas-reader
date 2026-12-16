import {coverTarget,coverRemoteKey,decodeCover,displayCover,localCoverKey} from './cover-policy.mjs';
import {getLocalData,getOriginal,updateBookCover,updateLocalData} from './offline-db.mjs';
import {canTryNas,nasCover,offlineActive,originalUrl} from './offline-client.mjs';

const boundedImage=12*1024*1024;
const localTasks=new Map(),nasTasks=new Map(),changes=new Map();
let localTail=Promise.resolve(),networkActive=0;
const networkWaiting=[];
const passNetwork=()=>{while(networkActive<2&&networkWaiting.length){networkActive++;networkWaiting.shift()();}};
const network=task=>new Promise((resolve,reject)=>{
 networkWaiting.push(()=>Promise.resolve().then(task).then(resolve,reject).finally(()=>{networkActive--;passNetwork();}));passNetwork();
});

const dimensions=(width,height)=>{
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw new Error('封面尺寸无效。');
 const scale=Math.min(1,420/Math.max(width,height));
 return [Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))];
};
const canvasFor=(width,height)=>{
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 const ctx=canvas.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);return {canvas,ctx};
};
const canvasBlob=(canvas,quality)=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('无法保存封面图片。')),'image/jpeg',quality));
async function jpeg(canvas){
 try{
  let blob=await canvasBlob(canvas,.85);
  if(blob.size>90*1024)blob=await canvasBlob(canvas,.66);
  return blob;
 }finally{canvas.width=1;canvas.height=1;}
}
export async function pictureCover(file){
 if(!file?.size||file.size>boundedImage||!/^image\/(?:jpeg|png|webp)$/iu.test(file.type))throw new Error('请选择不超过 12 MB 的 JPG、PNG 或 WebP 图片。');
 const url=URL.createObjectURL(file),img=new Image();
 try{
  await new Promise((resolve,reject)=>{
   img.onload=resolve;img.onerror=()=>reject(new Error('无法读取这张封面图片。'));img.src=url;
  });
  const [width,height]=dimensions(img.naturalWidth,img.naturalHeight);
  const {canvas,ctx}=canvasFor(width,height);ctx.drawImage(img,0,0,width,height);return await jpeg(canvas);
 }finally{URL.revokeObjectURL(url);}
}

async function fromOriginal(entry,page=1){
 const original=entry.local?await getOriginal(entry.key):null;
 if(entry.version.format==='pdf'){
  const file=original?URL.createObjectURL(original):originalUrl(entry);
  if(!file)return null;
  const {openPdf}=await import('./local-pdf.mjs');const job=openPdf(file);
  try{
   const pdf=await job.promise;
   if(!Number.isSafeInteger(page)||page<1||page>pdf.numPages)throw new Error('请填写原文件内有效的页码。');
   const leaf=await pdf.getPage(page);
   try{
    const basis=leaf.getViewport({scale:1}),[width,height]=dimensions(basis.width,basis.height);
    const {canvas,ctx}=canvasFor(width,height);
    await leaf.render({canvas,canvasContext:ctx,viewport:leaf.getViewport({scale:Math.min(width/basis.width,height/basis.height)})}).promise;
    return await jpeg(canvas);
   }finally{leaf.cleanup();}
  }finally{await job.destroy().catch(()=>{});if(original)URL.revokeObjectURL(file);}
 }
 if(entry.version.format!=='epub')return null;
 const url=original?null:originalUrl(entry);
 const blob=original??(url?await fetch(url).then(response=>response.ok?response.blob():null):null);
 if(!blob?.size||blob.size>300*1024*1024)return null;
 const zipPath='/vendor/foliate-js-78914ae-r1/vendor/zip.js';
 const {ZipReader,BlobReader,configure}=await import(/* @vite-ignore */zipPath);
 configure({useWebWorkers:false});
 const archive=new ZipReader(new BlobReader(blob));
 try{
  const entries=await archive.getEntries();
  if(entries.length>24000||entries.reduce((bytes,item)=>bytes+item.uncompressedSize,0)>400*1024*1024||
    entries.some(item=>/\.(?:png|jpe?g|webp|svg|gif)$/iu.test(item.filename)&&item.uncompressedSize>boundedImage))return null;
 }finally{await archive.close();}
 const path='/vendor/foliate-js-78914ae-r1/view.js';
 const {makeBook}=await import(/* @vite-ignore */path);
 const book=await makeBook(new File([blob],'cover.epub',{type:'application/epub+zip'}));
 try{const source=await book.getCover?.();return source?await pictureCover(source).catch(()=>null):null;}
 finally{book.destroy?.();}
}

function prepareLocal(entry){
 if(!entry||!['epub','pdf'].includes(entry.version.format))return Promise.resolve(null);
 if(localTasks.has(entry.key))return localTasks.get(entry.key);
 if(localTasks.size>=30)return Promise.resolve(null);
 const task=localTail.then(async()=>{
  if(document.hidden||location.hash.startsWith('#book='))return null;
  const existing=await getLocalData(localCoverKey(entry.key));
  if(existing)return existing;
  const blob=await fromOriginal(entry).catch(()=>null);
  return updateBookCover(entry.key,current=>current??{kind:'automatic',blob});
 }).finally(()=>localTasks.delete(entry.key));
 localTail=task.catch(()=>{});localTasks.set(entry.key,task);return task;
}

export async function cachedMobileCover(book,entry,source){
 const target=coverTarget(book,entry,source);
 const [local,remote]=await Promise.all([entry?getLocalData(localCoverKey(entry.key)):null,target?getLocalData(coverRemoteKey(target)):null]);
 return {target,local,remote};
}

function readNas(target){
 const key=coverRemoteKey(target);
 if(nasTasks.has(key))return nasTasks.get(key);
 if(nasTasks.size>=28)return Promise.resolve(null);
 const rev=changes.get(key);
 const task=network(async()=>{
  if(document.hidden||location.hash.startsWith('#book='))return null;
  const result=decodeCover(await nasCover(target),target.library);
  if(!result||changes.get(key)!==rev)return null;
  if(result.state!=='pending')await updateLocalData(key,()=>result);
  return result;
 }).finally(()=>nasTasks.delete(key));
 nasTasks.set(key,task);return task;
}

export async function prepareMobileCover(book,entry,source){
 const {target,local,remote}=await cachedMobileCover(book,entry,source);
 if(local?.kind==='manual')return {cover:local,waiting:false};
 let current=remote,waiting=false;
 if(target&&offlineActive()&&canTryNas()&&(!remote||remote.revision!==book.cover?.revision&&!!book.cover?.revision||book.cover?.state==='pending')){
  const response=await readNas(target).catch(()=>null);
  if(response?.state!=='pending'&&response)current=response;
  waiting=response?.state==='pending';
 }
 const base=displayCover(local,current);
 if(base)return {cover:base,waiting};
 return {cover:displayCover(local??await prepareLocal(entry).catch(()=>null),current),waiting};
}

const payload=async blob=>btoa(Array.from(new Uint8Array(await blob.arrayBuffer()),byte=>String.fromCharCode(byte)).join(''));
export async function changeMobileCover({book,entry,source,version,scope,action,file,page}){
 const target=coverTarget(book,entry,source),remoteKey=coverRemoteKey(target);
 if(scope==='nas'&&target){
  const body=action==='upload'?{action,image:await payload(await pictureCover(file))}:action==='page'?{action,page,version:version.id}:{action};
  changes.set(remoteKey,Symbol());
  const result=decodeCover(await nasCover(target,body),target.library);
  if(!result)throw new Error('NAS 未确认封面更改。');
  await updateLocalData(remoteKey,()=>result.state==='pending'?undefined:result);
  if(entry)await updateBookCover(entry.key,current=>current?.kind==='manual'?undefined:current);
 }else if(entry){
  const blob=action==='reset'?null:action==='upload'?await pictureCover(file):await fromOriginal(entry,page);
  if(action!=='reset'&&!blob)throw new Error('本机找不到这个文件版本。');
  await updateBookCover(entry.key,()=>blob?{kind:'manual',source:action,page,blob}:undefined);
 }
 window.dispatchEvent(new CustomEvent('offline-cover-changed',{detail:{remoteKey,key:entry?.key}}));
}
