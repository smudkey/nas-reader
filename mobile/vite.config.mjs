import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const local=path=>fileURLToPath(new URL(path,import.meta.url));
const shared=existsSync(local('../frontend/src/Reader.tsx'))?local('../frontend'):local('./shared-reader');
export default defineConfig({
 plugins:[react()],publicDir:false,
 resolve:{alias:{'@reader':shared+'/src'},dedupe:['react','react-dom','lucide-react','pdfjs-dist','fflate']},
 build:{rollupOptions:{input:{main:local('./index.html'),offline:local('./offline.html'),settings:local('./settings.html')}},chunkSizeWarningLimit:1100}
});
