import test from 'node:test';
import assert from 'node:assert/strict';
import {markdownParts} from '../src/markdown-parts.mjs';

test('offline Markdown preserves code, wide tables, and Unicode boundaries',()=>{
 const code='# 报告\n~~~js\n# 注释\n~~~\n';
 const table='## 财务表\n|年度|数值|\n|---|---|\n'+'|2025|1283|\n'.repeat(2500)+'\n';
 const after='## 结论\n说明';
 assert.deepEqual([...markdownParts(code+table+after)],[code,table,after]);
 const segment='📚'.repeat(16000)+'\n';
 assert.deepEqual([...markdownParts(segment+'下一句')],[segment+'下一句']);
});
