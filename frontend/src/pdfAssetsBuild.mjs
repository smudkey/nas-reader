import {readFileSync,readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';

// Keep PDF.js decoder filenames stable: the worker requests them by name.
const fixed={
 wasm:['openjpeg.wasm','openjpeg_nowasm_fallback.js','jbig2.wasm','jbig2_nowasm_fallback.js',
       'qcms_bg.wasm','LICENSE_JBIG2','LICENSE_OPENJPEG','LICENSE_PDFJS_JBIG2','LICENSE_PDFJS_OPENJPEG',
       'LICENSE_PDFJS_QCMS','LICENSE_QCMS'],
 iccs:['CGATS001Compat-v2-micro.icc','LICENSE'],
};
function collect(from){
 const root=dirname(createRequire(from).resolve('pdfjs-dist/package.json'));
 const files={...fixed,
  cmaps:readdirSync(join(root,'cmaps')).filter(name=>name.endsWith('.bcmap')||name==='LICENSE'),
  standard_fonts:readdirSync(join(root,'standard_fonts')).filter(name=>/\.(?:pfb|ttf)$|^LICENSE/.test(name)),
 };
 return new Map(Object.entries(files).flatMap(([folder,names])=>names.map(name=>{
  const file=folder+'/'+name;
  return ['/pdfjs/'+file,join(root,file)];
 })));
}

export function pdfAssets(from){
 const assets=collect(from);
 return {
  name:'reader-pdf-codecs',
  apply:'build',
  generateBundle(){
   for(const [fileName,sourceFile] of assets)this.emitFile({type:'asset',fileName:fileName.slice(1),source:readFileSync(sourceFile)});
  },
 };
}

export function servePdfAssets(from){
 const assets=collect(from);
 return {
  name:'reader-pdf-codecs-dev',
  configureServer(server){
   server.middlewares.use('/pdfjs',(request,response,next)=>{
    const name=String(request.url||'').split('?')[0],source=assets.get('/pdfjs'+name);
    if(!['GET','HEAD'].includes(request.method)||!source)return next();
    response.setHeader('Content-Type',name.endsWith('.wasm')?'application/wasm':name.endsWith('.js')?'text/javascript':'application/octet-stream');
    response.end(request.method==='HEAD'?undefined:readFileSync(source));
   });
  },
 };
}
