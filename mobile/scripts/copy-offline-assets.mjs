import {existsSync} from 'node:fs';
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
const assets=existsSync('../frontend/public/vendor')?'../frontend/public':'./shared-reader/public';
// Source maps are only for debugging the vendored code; the JS and all PDF/OCR data still ship.
await cp(assets+'/vendor','dist/vendor',{recursive:true,filter:source=>!source.endsWith('.map')});
await cp(assets+'/licenses','dist/licenses',{recursive:true});
await mkdir('dist/ocr',{recursive:true});
await Promise.all([
 cp('node_modules/tesseract.js/dist/worker.min.js','dist/ocr/worker.min.js'),
 cp('node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js','dist/ocr/tesseract-core-lstm.wasm.js'),
 cp('node_modules/tesseract.js/LICENSE.md','dist/licenses/tesseract-js.txt'),
 cp('node_modules/tesseract.js-core/LICENSE','dist/licenses/tesseract-core.txt'),
 // AAPT transparently unpacks .gz assets and renames them. Use the same names on both platforms.
 ...['chi_sim','eng'].map(async lang=>writeFile(`dist/ocr/${lang}.traineddata`,
  gunzipSync(await readFile(`node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`)))),
]);
// The offline page has a privileged local bridge. EPUB pages must never be able to run scripts.
for(const name of ['paginator.js','fixed-layout.js']){
 const path='dist/vendor/foliate-js-78914ae-r1/'+name;
 const input=await readFile(path,'utf8');
 if(!input.includes("'allow-same-origin allow-scripts'"))throw new Error('Review EPUB sandbox before updating the vendor: '+name);
 await writeFile(path,input.replaceAll("'allow-same-origin allow-scripts'","'allow-same-origin'"));
}
