import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {existsSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
const local=path=>fileURLToPath(new URL(path,import.meta.url));
const shared=existsSync(local('../frontend/src/Reader.tsx'))?local('../frontend'):local('./shared-reader');
const {serveEpub}=await import(pathToFileURL(shared+'/src/serveEpub.mjs').href);
const {pdfAssets,servePdfAssets}=await import(pathToFileURL(shared+'/src/pdfAssetsBuild.mjs').href);
export default defineConfig({
 plugins:[serveEpub(),react(),pdfAssets(import.meta.url),servePdfAssets(import.meta.url)],publicDir:false,
 resolve:{alias:{'@reader':shared+'/src','../../frontend/src/reading-location.mjs':shared+'/src/reading-location.mjs'},dedupe:['react','react-dom','lucide-react','pdfjs-dist','fflate','marked']},
 build:{rollupOptions:{input:{main:local('./index.html'),offline:local('./offline.html'),settings:local('./settings.html')}},chunkSizeWarningLimit:1100}
});
