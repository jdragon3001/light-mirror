// C9: a fresh judge names each picture or clip real or computer-made. Film must sit at chance beside real ones; Live must be called real at least 35% of the time.
// Reads the sealed results of `tools/blind.mjs score film|live`. It cannot pass without a judged round of at least 40 items.
import fs from 'node:fs'; const read = n => { try { return JSON.parse(fs.readFileSync(`out/checks/blind_${n}.json`, 'utf8')); } catch { return null; } }; let ok = true;
for (const [n, pass] of [['film', b => b.chance], ['live', b => b.ours[0] / b.ours[1] >= 0.35]]) { const b = read(n); if (!b) { console.log(`FAIL ${n}: not judged yet`); ok = false; continue; }
  const total = b.real[1] + b.ours[1], good = total >= 40 && pass(b); ok &&= good; console.log(`${good ? 'pass' : 'FAIL'} ${n}: ours called real ${b.ours.join('/')}, real called real ${b.real.join('/')}${total < 40 ? `, only ${total} items of 40` : ''}`); }
process.exit(ok ? 0 : 1);
