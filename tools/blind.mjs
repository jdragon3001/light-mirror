// Prepares and scores blind tests (C9, C13). The judge only ever sees numbered pictures.
//   node tools/blind.mjs make <name> <folder of real> <folder of ours> [n per side=20] [--crops]   -> out/blind/<name>/01.jpg.. and a sealed key outside that folder
//   node tools/blind.mjs score <name> <answers.json>     answers: { "01": "real" | "computer", ... }
// Everything is brought to the same size and the same JPEG quality, so nothing but the light can give it away.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { execFileSync } from 'node:child_process';
const [mode, name, a, b, n = '20'] = process.argv.slice(2), dir = `out/blind/${name}`, key = `out/blind-keys/${name}.json`; const pic = f => /\.(png|jpe?g|webp)$/i.test(f), vid = f => /\.(mp4|mkv|mov|webm)$/i.test(f);
if (mode === 'make') {
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.dirname(key), { recursive: true }); const take = d => fs.readdirSync(d).filter(f => pic(f) || vid(f)).map(f => path.join(d, f)).sort(() => crypto.randomInt(3) - 1).slice(0, +n);
  const R = take(a), O = take(b); if (R.length !== O.length) console.log(`note: ${R.length} real and ${O.length} ours; chance is not one half`); const all = [...R.map(f => [f, 'real']), ...O.map(f => [f, 'computer'])]; for (let i = all.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [all[i], all[j]] = [all[j], all[i]]; }
  const K = {}; all.forEach(([f, k], i) => { const id = String(i + 1).padStart(2, '0'); K[id] = { kind: k, file: f }; const size = process.argv.includes('--crops') ? 'scale=512:512' : 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720';
    if (vid(f)) execFileSync('nice', ['ffmpeg', '-y', '-v', 'error', '-threads', '2', '-t', '5', '-i', f, '-an', '-map_metadata', '-1', '-vf', size + ',fps=30', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', `${dir}/${id}.mp4`]); else execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', f, '-map_metadata', '-1', '-vf', size, '-q:v', '3', `${dir}/${id}.jpg`]); });
  fs.writeFileSync(key, JSON.stringify(K, null, 1)); console.log(`${all.length} in ${dir}; key in ${key}. Do not show the key or this command's inputs to the judge.`);
} else {
  const K = JSON.parse(fs.readFileSync(key, 'utf8')), A = JSON.parse(fs.readFileSync(a, 'utf8')); let r = 0, rn = 0, o = 0, on = 0; const caught = []; for (const [id, k] of Object.entries(K)) { if (!(id in A)) continue; const said = /real/i.test(JSON.stringify(A[id])); if (k.kind === 'real') { rn++; r += said; } else { on++; o += said; if (!said) caught.push(id + ' ' + path.basename(k.file)); } }
  const p = (r + o) / (rn + on || 1), se = Math.sqrt(p * (1 - p) * (1 / (rn || 1) + 1 / (on || 1))) || 1, gap = r / rn - o / on; console.log(`real called real ${r}/${rn} (${(100 * r / rn).toFixed(0)}%); ours called real ${o}/${on} (${(100 * o / on).toFixed(0)}%); gap ${(100 * gap).toFixed(0)} points, ${Math.abs(gap) < 1.64 * se ? 'within chance' : 'more than chance'} (one-sided 95%)`); console.log('caught:', caught.join(', '));
  fs.mkdirSync('out/checks', { recursive: true }); fs.writeFileSync(`out/checks/blind_${name}.json`, JSON.stringify({ real: [r, rn], ours: [o, on], gap, chance: Math.abs(gap) < 1.64 * se }));
}
