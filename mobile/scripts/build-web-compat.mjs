import {build} from 'esbuild';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {installReaderCompatibility} from '../src/web-compat.mjs';

const {outputFiles}=await build({
 entryPoints:['src/web-compat-polyfills.mjs'],bundle:true,format:'iife',minify:true,write:false,
 target:['chrome89','safari14'],legalComments:'inline'
});
const polyfills=outputFiles[0].text;
const needsWorkerPolyfills=`[Object.hasOwn,Array.prototype.at,Array.prototype.findLast,Uint8Array.prototype.at,URL.parse,Map.prototype.getOrInsert,Map.prototype.getOrInsertComputed,WeakMap.prototype.getOrInsertComputed,Promise.try,Promise.withResolvers,globalThis.Iterator?.prototype?.map,Math.sumPrecise,ArrayBuffer.prototype.transferToFixedLength,Uint8Array.fromBase64,Uint8Array.prototype.toBase64,Uint8Array.prototype.toHex,Uint8Array.prototype.with,Set.prototype.intersection].some(fn=>typeof fn!=='function')`;
const needsEpubPolyfills=`[Object.groupBy,Map.groupBy,Array.prototype.findLastIndex].some(fn=>typeof fn!=='function')`;
const script=`(()=>{const need=${needsWorkerPolyfills};if(need||${needsEpubPolyfills}){${polyfills}};(${installReaderCompatibility.toString()})(need?${JSON.stringify(polyfills)}:"");})();\n`;
await mkdir('dist',{recursive:true});
await writeFile('dist/nas-web-compat.js',script);
await writeFile('dist/core-js-LICENSE.txt',await readFile('node_modules/core-js/LICENSE'));
