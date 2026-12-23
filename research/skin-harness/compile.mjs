// Compile engine shaders in Dawn and print every error. node compile.mjs
import { create, globals } from 'webgpu'; import fs from 'node:fs'; import path from 'node:path';
Object.assign(globalThis, globals); const E = path.resolve(import.meta.dirname, '../../engine');
const read = n => fs.readFileSync(`${E}/${n}.wgsl`, 'utf8');
const inc = (n, seen = new Set()) => { if (seen.has(n)) return ''; seen.add(n); let s = read(n); if (n === 'material' && seen.has('common')) s = s.replace(/^const PI\b.*$/m, '').replace(/^fn lum\(.*$/m, ''); return s.replace(/^\/\/!include (\w+).*$/gm, (_, k) => inc(k, seen)); };
const gpu = create([]); const d = await (await gpu.requestAdapter()).requestDevice(); let bad = 0;
for (const n of process.argv.slice(2)) { const code = inc(n); const i = await d.createShaderModule({ code }).getCompilationInfo();
  for (const m of i.messages) { bad += m.type === 'error'; console.log(n, m.type, m.lineNum, m.message, '|', code.split('\n')[m.lineNum - 1]); } console.log(n, 'compiled'); }
d.destroy(); process.exit(bad ? 1 : 0);
