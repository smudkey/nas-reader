import {serveEpub} from './src/serveEpub.mjs';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {pdfAssets,servePdfAssets} from './src/pdfAssetsBuild.mjs';
export default defineConfig({plugins:[serveEpub(),react(),pdfAssets(import.meta.url),servePdfAssets(import.meta.url)],server:{proxy:{'/api':'http://127.0.0.1:8765'}},build:{chunkSizeWarningLimit:1100}});
