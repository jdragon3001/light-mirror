// C13: zoomed crops (eye, nose shadow, hairline, ear, stubble, glasses, collar, wall) judged alone among real crops. Reads `tools/blind.mjs score crops`.
import fs from 'node:fs'; let b; try { b = JSON.parse(fs.readFileSync('out/checks/blind_crops.json', 'utf8')); } catch { console.log('FAIL crops: not judged yet'); process.exit(1); }
const ok = b.chance && b.ours[1] >= 16; console.log(`${ok ? 'pass' : 'FAIL'} crops: ours called real ${b.ours.join('/')}, real called real ${b.real.join('/')}`); process.exit(ok ? 0 : 1);
