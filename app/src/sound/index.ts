// Every sound is made here from ringing modes and noise; nothing is recorded, nothing is loaded.
import type { BallKind, V3 } from '../types.ts';
type Hit = { kind: BallKind; surface: string; speed: number; pos: V3 };
export interface Sound { hit(e: Hit): void; break(e: Hit): void; setMuted(b: boolean): void; resume(): void }
/** f Hz, ring seconds (to -60 dB), level. Ball voices, then what the struck surface adds. */
type Mode = [number, number, number];
const BALL: Record<BallKind, { modes: Mode[]; click: number; tone: number; level: number; body: number }> = {
  rubber: { modes: [[165, 0.09, 1], [340, 0.05, 0.4]], click: 0.25, tone: 900, level: 0.55, body: 0.8 },
  steel: { modes: [[3150, 0.35, 0.5], [5230, 0.28, 0.35], [7900, 0.2, 0.2], [11200, 0.12, 0.1]], click: 0.7, tone: 5200, level: 0.6, body: 1 },
  pingpong: { modes: [[1180, 0.035, 0.5], [2350, 0.03, 0.7], [5900, 0.018, 0.3]], click: 0.5, tone: 4200, level: 0.4, body: 0.25 },
  water: { modes: [[92, 0.16, 1], [150, 0.12, 0.6], [231, 0.08, 0.25]], click: 0.2, tone: 420, level: 0.6, body: 0.5 },
  glass: { modes: [[2650, 0.42, 0.5], [4410, 0.36, 0.4], [6870, 0.25, 0.28], [9300, 0.16, 0.14]], click: 0.4, tone: 6500, level: 0.42, body: 0.45 },
  filament: { modes: [[1890, 0.22, 0.5], [3320, 0.18, 0.35], [5650, 0.1, 0.2]], click: 0.3, tone: 5000, level: 0.35, body: 0.4 },
};
const SURFACE: Record<string, Mode[]> = { desk: [[118, 0.11, 0.9], [205, 0.09, 0.6], [388, 0.06, 0.4], [742, 0.04, 0.22]], shelf: [[160, 0.1, 0.8], [330, 0.07, 0.5], [620, 0.05, 0.25]], wall: [[96, 0.09, 0.8], [172, 0.07, 0.5], [290, 0.04, 0.2]], floor: [[74, 0.12, 1], [131, 0.09, 0.6], [240, 0.05, 0.25]], mirror: [[640, 0.12, 0.35], [1530, 0.14, 0.3], [2870, 0.1, 0.2]], room: [[130, 0.05, 0.5], [260, 0.03, 0.2]], ball: [], hand: [[110, 0.03, 0.4]] };

export function createSound(shared?: BaseAudioContext): Sound {
  let ac: BaseAudioContext | null = shared ?? null, bus: GainNode | null = null, noise: AudioBuffer | null = null, muted = false; const recent: number[] = [];
  const open = () => { if (!ac) ac = new AudioContext({ latencyHint: 'interactive' }); if (!bus) { const c = ac; bus = c.createGain(); bus.gain.value = muted ? 0 : 0.5; const lim = c.createDynamicsCompressor(); lim.threshold.value = -14; lim.ratio.value = 8; lim.attack.value = 0.002; lim.release.value = 0.12; bus.connect(lim).connect(c.destination); noise = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } return ac; };
  /** The picture is mirrored, so left and right swap; far things are quieter. */
  const place = (e: Hit, level: number) => { const c = open(), g = c.createGain(), p = c.createStereoPanner(); g.gain.value = level * Math.min(1, 0.6 / Math.max(0.35, -e.pos[2])); p.pan.value = Math.max(-0.7, Math.min(0.7, -e.pos[0] * 1.2)); g.connect(p).connect(bus!); if (!shared) setTimeout(() => { g.disconnect(); p.disconnect(); }, 3500); return g; };
  const ring = (to: AudioNode, t: number, [f, len, a]: Mode, bend = 1) => { const c = ac!, o = c.createOscillator(), g = c.createGain(); a = Math.max(a, 1e-5); o.frequency.setValueAtTime(f * bend, t); if (bend !== 1) o.frequency.exponentialRampToValueAtTime(f, t + 0.03); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a, t + 0.0012); g.gain.exponentialRampToValueAtTime(a * 0.001, t + len + 0.004); o.connect(g).connect(to); o.start(t); o.stop(t + len + 0.02); };
  const puff = (to: AudioNode, t: number, len: number, f: number, q: number, a: number, type: BiquadFilterType = 'bandpass', end = f) => { const c = ac!, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(); s.buffer = noise; b.type = type; b.frequency.setValueAtTime(f, t); if (end !== f) b.frequency.exponentialRampToValueAtTime(end, t + len); b.Q.value = q; g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(a * 0.001, t + len); s.connect(b).connect(g).connect(to); s.start(t, Math.random() * 0.4); s.stop(t + len + 0.01); };
  const ready = () => !muted && (shared || (ac && ac.state === 'running'));
  const me: Sound = {
    hit(e) {
      if (!ready() || e.speed < 0.15) return; const c = open(), t = c.currentTime; while (recent[0] < t - 0.1) recent.shift(); if (recent.length > 7) return; recent.push(t);
      const b = BALL[e.kind], hard = Math.min(1, e.speed / 4), to = place(e, b.level * Math.min(1, (e.speed / 3) ** 1.2)), vary = 1 + (Math.random() - 0.5) * 0.05, soft = e.surface === 'hand' || e.surface === 'room';
      // A faster hit touches for a shorter time, so it wakes the high notes more.
      b.modes.forEach(([f, l, a], i) => ring(to, t, [f * vary * (1 + (Math.random() - 0.5) * 0.02), l * (soft ? 0.4 : 1), a * (0.35 + 0.65 * hard) ** i], e.kind === 'rubber' || e.kind === 'water' ? 1.25 : 1));
      (SURFACE[e.surface.replace(/ \d+$/, '')] ?? SURFACE.room).forEach(([f, l, a]) => ring(to, t, [f * vary, l, a * b.body]));
      puff(to, t, 0.006 + 0.012 * (1 - hard), b.tone * (0.6 + 0.6 * hard), 0.8, b.click * (soft ? 0.3 : 1));
    },
    break(e) {
      if (!ready()) return; const c = open(), t = c.currentTime, to = place(e, 0.75);
      if (e.kind === 'water') { puff(to, t, 0.018, 2600, 0.6, 1.2); puff(to, t + 0.004, 0.22, 1500, 0.7, 0.8, 'bandpass', 420); puff(to, t + 0.05, 0.5, 3200, 0.5, 0.22, 'highpass'); for (let i = 0; i < 16; i++) ring(to, t + 0.06 + Math.random() ** 1.5 * 0.7, [700 + Math.random() * 1900, 0.02 + Math.random() * 0.03, 0.1 * Math.random()], 0.7); }
      else { puff(to, t, 0.03, 5200, 0.5, 1); puff(to, t, 0.25, 7800, 0.6, 0.35, 'highpass'); BALL.glass.modes.forEach(m => ring(to, t, m)); for (let i = 0; i < 42; i++) { const d = Math.random() ** 2.2 * 0.9; ring(to, t + d, [2400 + Math.random() ** 1.4 * 9000, 0.03 + Math.random() * 0.16, 0.16 * Math.random() * Math.exp(-d * 2)]); } }
    },
    setMuted(b) { muted = b; if (bus && ac) bus.gain.setTargetAtTime(b ? 0 : 0.5, ac.currentTime, 0.02); },
    resume() { const c = open(); if (!shared && c.state === 'suspended') void (c as AudioContext).resume(); },
  };
  if (!shared && typeof addEventListener === 'function') addEventListener('keydown', () => me.resume(), { once: true });
  return me;
}
