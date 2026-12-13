import assert from 'node:assert/strict';
import {existsSync,readdirSync,readFileSync,statSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const vendor=fileURLToPath(new URL('../public/vendor/foliate-js-78914ae-r1/',import.meta.url));

test('the public EPUB engine ships only its reachable modules and license notices',()=>{
 const entries=['view.js','overlayer.js','vendor/zip.js'];
 const reached=new Set<string>();
 while(entries.length){
  const file=entries.pop()!;
  if(reached.has(file))continue;
  assert.ok(existsSync(join(vendor,file)),file+' is required by the EPUB reader');
  reached.add(file);
  const source=readFileSync(join(vendor,file),'utf8');
  for(const [,dependency] of source.matchAll(/(?:^import\s+(?:.*?\sfrom\s+)?|\bimport\()(['"]\.\.?\/[\w./-]+\.js['"])/gm)){
   entries.push(join(dirname(file),dependency.slice(1,-1)).replaceAll('\\','/'));
  }
 }
 for(const module of ['epub.js','paginator.js','fixed-layout.js','frame-document.js','search.js']){
  assert.ok(reached.has(module),module+' is used by EPUB');
 }
 const published=readdirSync(vendor,{recursive:true}).map(String);
 assert.ok(published.includes('LICENSE'),'Foliate license must ship');
 assert.ok(!published.some(path=>/(?:^|[\\/])pdfjs(?:[\\/]|$)|\.map$|^reader\.html$/.test(path)),'old PDF.js, sourcemaps and standalone demos must stay out');
 const bytes=published.reduce((sum,file)=>{
  const entry=statSync(join(vendor,file));return sum+(entry.isFile()?entry.size:0);
 },0);
 assert.ok(bytes<400_000,`EPUB runtime weighs ${bytes} bytes`);
});
