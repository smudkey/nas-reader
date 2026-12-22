// Shared by the reader, EPUB documents and the offline pagination engine.
// Only generic CSS families are requested. Font files come from the user's own device.
export const faces=[
 {id:'system',name:'系统默认',family:'system-ui,sans-serif'},
 {id:'serif',name:'衬线',family:'serif'},
 {id:'sans',name:'无衬线',family:'sans-serif'},
 {id:'mono',name:'等宽',family:'monospace'}
];
export const weights=[300,400,500,600,700];
export function readingWeight(value?:number){return value&&weights.includes(value)?value:400;}
export const isDeviceFont=(id?:string)=>!!id&&/^local-[0-9a-f]{32}$/.test(id);
let installed:{scope:string;id:string;face:FontFace;name:string}|undefined;

export function readingFontId(id?:string){
 if(id==='round')return 'sans';
 return id&&(isDeviceFont(id)||faces.some(f=>f.id===id))?id:'serif';
}
export function readingFont(id?:string){
 if(installed&&installed.id===id)return '"'+installed.face.family+'",serif';
 const current=readingFontId(id);
 return faces.find(face=>face.id===current)?.family??'serif';
}
export function attachDeviceFont(doc:Document,id?:string){
 if(installed&&id===installed.id&&!doc.fonts.has(installed.face))doc.fonts.add(installed.face);
}

type RecordData={id:string;name:string;bytes:ArrayBuffer};
function fontStore(scope:string,change?:RecordData|null){
 return new Promise<RecordData|undefined>((resolve,reject)=>{
  const db=indexedDB.open('nas-reader-device-font',1);
  db.onupgradeneeded=()=>db.result.createObjectStore('fonts');
  db.onerror=()=>reject(db.error);
  db.onsuccess=()=>{
   const connection=db.result;
   try{
    const tx=connection.transaction('fonts',change===undefined?'readonly':'readwrite');
    const store=tx.objectStore('fonts');
    const get=change===undefined?store.get(scope):null;
    if(change===null)store.delete(scope);
    else if(change)store.put(change,scope);
    tx.oncomplete=()=>resolve(get?.result);
    tx.onabort=()=>reject(tx.error);
   }catch(error){reject(error);}
   finally{connection.close();}
  };
 });
}
async function decode(data:RecordData){
 if(!isDeviceFont(data.id))throw Error('字体记录无效');
 return new FontFace('Reader-'+data.id,data.bytes).load();
}
function register(scope:string,data:RecordData,face:FontFace){
 if(installed)document.fonts.delete(installed.face);
 installed={scope,id:data.id,name:data.name,face};
 attachDeviceFont(document,data.id);
 return installed;
}
export async function deviceFont(scope:string){
 if(installed?.scope===scope)return installed;
 const data=await fontStore(scope);
 if(!data)return;
 const face=await decode(data);
 return register(scope,data,face);
}
export async function prepareFont(scope:string,id?:string){
 if(isDeviceFont(id))await deviceFont(scope).catch(()=>undefined);
}
export async function importFont(scope:string,file:File){
 if(!/\.(ttf|otf|woff2?)$/i.test(file.name))throw Error('请选择 TTF、OTF、WOFF 或 WOFF2 字体。');
 if(!file.size||file.size>32*1024*1024)throw Error('请选择不超过 32 MB 的非空字体文件。');
 const id='local-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
 const data={id,name:file.name,bytes:await file.arrayBuffer()};
 const face=await decode(data).catch(()=>{throw Error('无法识别这个字体，请换一个字体文件。');});
 await fontStore(scope,data);
 return register(scope,data,face);
}
export async function removeFont(scope:string){
 await fontStore(scope,null);
 if(installed?.scope===scope){document.fonts.delete(installed.face);installed=undefined;}
}
