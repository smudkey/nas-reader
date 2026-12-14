import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

// Vite normally rejects ?import requests for public files. Foliate also
// imports sibling modules, so serve its pinned tree without transforms in dev.
export function serveEpub(){
 const folder=new URL('../public/vendor/foliate-js-78914ae-r1/',import.meta.url);
 return {
  name:'reader-epub-dev',apply:'serve',
  configureServer(server){
   server.middlewares.use('/vendor/foliate-js-78914ae-r1',(request,response,next)=>{
    const name=request.url?.split('?')[0].slice(1);
    if(request.method!=='GET'||!name||!/^(?:vendor\/)?[\w-]+\.js$/.test(name))return next();
    try{
     const bytes=readFileSync(fileURLToPath(new URL(name,folder)));
     response.setHeader('Content-Type','text/javascript; charset=utf-8');
     response.end(bytes);
    }catch{next();}
   });
  }
 };
}
