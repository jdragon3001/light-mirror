// Raw MediaPipe hands in, steady metric hands out. No browser calls, so the checks run it in Node.
import type { HandState } from '../types.ts';
import { OneEuro } from './filter.ts';
import { DEFAULT_PALM, type RawHand, solveHand } from './pose.ts';
import { type Camera, type V3, add, clamp, cross, dist, dot, len, lerp, mad, mul, norm, smoothstep, sub } from './vec.ts';

/** What the physics gets on top of HandState. */
export interface TrackedHand extends HandState {
  /** Held shut, with hysteresis; the moment of letting go is already decided here. */
  closed: boolean;
  /** Set for good once the hand opens: speed and spin the held thing should leave with. */
  thrown: { v: V3; spin: V3; n: number } | null;
}
interface Sample { t: number; joints: V3[]; grab: V3; knuckle: V3; grip: number; pinch: number; fist: number; up: V3 }

const MCP = [5, 9, 13, 17], TIP = [8, 12, 16, 20];
const mean = (p: V3[], ids: number[]): V3 => mul(ids.reduce((s, i) => add(s, p[i]), [0, 0, 0] as V3), 1 / ids.length);

/** 0 open .. 1 closed, from shape alone (independent of distance). */
export function gestures(j: V3[], palm: number) {
  const pinch = 1 - smoothstep(0.32, 0.8, dist(j[4], j[8]) / palm);
  const reach = MCP.reduce((s, m, i) => s + dist(j[TIP[i]], j[0]) / dist(j[m], j[0]), 0) / 4;
  return { pinch, fist: 1 - smoothstep(1.12, 1.62, reach) };
}
/** Where a held thing sits: between the finger tips for a pinch, in the hollow of the hand for a fist. */
export const gripPoint = (j: V3[], pinch: number, fist: number): V3 => {
  const palm = mean(j, [5, 9, 13, 17, 10, 14, 12, 16]);
  return lerp(lerp(j[4], j[8], 0.5), palm, clamp(0.5 + (fist - pinch) * 0.8, 0, 1));
};
/** Left or right from the bent shape alone. Checked by eye on a real clip: MediaPipe 1.5's own label is right for an unmirrored picture and agrees with this. */
export function bendSide(j: V3[]): number {
  const n = norm(cross(sub(j[9], j[0]), sub(j[17], j[5]))); // across: index -> little finger
  const curl = TIP.reduce((s, t, i) => s + dot(sub(j[t], j[MCP[i]]), n), 0) / 4;
  return -curl / DEFAULT_PALM; // > 0 left, < 0 right, near 0 unsure
}

export class HandTrack {
  side: 'left' | 'right'; /** seconds between two looks: a busy Mac looks 3 times a second instead of 30, and then a hand is not lost after a quarter second */ pace = 0; h: Sample[] = []; raw: { t: number; p: V3 }[] = []; seen = -1e9; score = 0; /** agreement with the model's own left/right label; a wrong first label is outvoted */ vote = 0; opened = false;
  closed = false; thrown: TrackedHand['thrown'] = null; private peak = 0; private openRun = 0; private n = 0; private sideSum = 0;
  private fx = new OneEuro(3.5, 14); private fy = new OneEuro(3.5, 14); private fz = new OneEuro(1.1, 2.2, 1.5);
  private rel = Array.from({ length: 63 }, () => new OneEuro(3, 10)); private fp = new OneEuro(5, 0.6); private ff = new OneEuro(5, 0.6); private blend = NaN;
  constructor(side: 'left' | 'right') { this.side = side; }

  /** t in seconds. */
  push(joints: V3[], palm: number, score: number, t: number, edge = false) {
    if (t - this.seen > Math.max(0.4, 3 * this.pace)) { this.h = []; this.raw = []; this.fx.reset(); this.fy.reset(); this.fz.reset(); this.fp.reset(); this.ff.reset(); this.rel.forEach(f => f.reset()); this.blend = NaN; }
    const g = gestures(joints, palm), root = mean(joints, [0, 5, 9, 13, 17]), d0 = -root[2];
    // Depth is the noisy axis: smooth its logarithm hard, then rebuild sideways position from the picture at that depth.
    const d = Math.exp(this.fz.next(Math.log(d0), t)), k = d / d0, x = root[0] * k, y = root[1] * k;
    const R: V3 = [this.fx.next(x, t), this.fy.next(y, t), -d];
    const J = joints.map((p, i): V3 => [0, 1, 2].map(a => R[a] + this.rel[i * 3 + a].next(p[a] - root[a], t)) as V3);
    const pinch = clamp(this.fp.next(g.pinch, t), 0, 1), fist = clamp(this.ff.next(g.fist, t), 0, 1);
    const b = clamp(0.5 + (fist - pinch) * 0.8, 0, 1), dt = this.h.length ? t - this.h[this.h.length - 1].t : 0;
    // While shut the grip point may only drift slowly between the two styles, so a held thing never hops.
    this.blend = Number.isNaN(this.blend) ? b : this.blend + (b - this.blend) * Math.min(1, dt * (this.closed ? 1.5 : 10));
    const pinchAt = lerp(J[4], J[8], 0.5), fistAt = mean(J, [5, 9, 13, 17, 10, 14, 12, 16]);
    const kn = mean(joints, [5, 9, 13]);
    this.raw.push({ t, p: [kn[0] * k, kn[1] * k, -d + (kn[2] - root[2])] });
    this.h.push({ t, joints: J, grab: lerp(pinchAt, fistAt, this.blend), knuckle: mean(J, [5, 9, 13]), grip: Math.max(g.pinch, g.fist), pinch, fist, up: norm(sub(J[9], J[0])) });
    if (this.h.length === 3) this.closed = this.h[2].grip > 0.62; // however it first appears, that is not a grab
    if (this.h.length > 24) { this.h.shift(); this.raw.shift(); }
    this.seen = t; this.score = score; this.sideSum = this.sideSum * 0.98 + bendSide(joints);
    if (this.closed || !edge) this.grip(t);
  }
  /** > 0 when the finger bend says left. */
  get leftness() { return this.sideSum; }

  private grip(t: number) {
    const g = this.h[this.h.length - 1].grip;
    if (!this.closed) { this.opened = true; if (g > 0.62 && (g > 0.85 || (this.h[this.h.length - 2]?.grip ?? 0) > 0.55)) { this.closed = true; this.peak = g; this.openRun = 0; } return; }
    this.peak = Math.max(this.peak * 0.995, g);
    const open = g < Math.min(0.42, this.peak * 0.5); this.openRun = open ? this.openRun + 1 : 0;
    if (this.openRun >= 2 || g < 0.12) this.release(t);
  }
  /** Fingers leave the thing before we can see them open, so go back to the last frame that was still fully shut. */
  private release(t: number) {
    let i = this.h.length - 1; while (i > 0 && this.h[i].t > t - 0.2 && this.h[i].grip < this.peak * 0.8) i--;
    this.closed = false; this.thrown = { ...this.velocityAt(this.h[i].t), n: ++this.n };
  }
  /** Best guess of the hand's speed around a moment, from the raw knuckles (they do not move when fingers open). */
  velocityAt(tr: number): { v: V3; spin: V3 } {
    const fit = (a: number, b: number): V3 | null => {
      const s = this.raw.filter(r => r.t >= a - 1e-4 && r.t <= b + 1e-4); if (s.length < 3) return null;
      const mt = s.reduce((x, r) => x + r.t, 0) / s.length, den = s.reduce((x, r) => x + (r.t - mt) ** 2, 0);
      return [0, 1, 2].map(k => s.reduce((x, r) => x + (r.t - mt) * r.p[k], 0) / den) as V3;
    };
    const step = this.raw.length > 1 ? clamp((this.raw[this.raw.length - 1].t - this.raw[Math.max(0, this.raw.length - 6)].t) / Math.min(5, this.raw.length - 1), 0.008, 0.07) : 0.033;
    const w = Math.max(0.067, step * 2); // three frames at 30 fps
    let v = fit(tr - w * 0.5, tr + w * 0.5) ?? fit(tr - w, tr) ?? fit(tr - 2 * w, tr) ?? ([0, 0, 0] as V3);
    // Averaging blunts a throw, and the hand is braking just after it: take the fastest three looks around the moment, plus Valve's 10%.
    let top = Math.hypot(v[0], v[1]); if (top > 0.4) for (let i = 2; i < this.raw.length; i++) { const m = this.raw[i - 1].t; if (m < tr - 0.09 || m > tr + 0.06 || this.raw[i].t - this.raw[i - 2].t > 0.16) continue; const q = fit(this.raw[i - 2].t, this.raw[i].t); if (q && Math.hypot(q[0], q[1]) > top) { v = q; top = Math.hypot(q[0], q[1]); } }
    if (top > 0.4) v = mul(v, 1.1);
    // Depth needs a longer look, and a small depth speed is most likely noise.
    const vz = (fit(tr - 0.14, tr + 0.04) ?? v)[2]; v = [v[0], v[1], (vz * vz * vz) / (vz * vz + 0.3 * 0.3)];
    const s = len(v); if (s > 9) v = mul(v, 9 / s);
    const b = this.h.filter(q => q.t <= tr + 0.02).slice(-4); let spin: V3 = [0, 0, 0];
    if (b.length > 1) { const q = b[b.length - 1], p = b[0]; spin = mul(cross(p.up, q.up), 1 / Math.max(0.03, q.t - p.t)); const m = len(spin); if (m > 25) spin = mul(spin, 25 / m); }
    return { v, spin };
  }

  /** The hand at any moment: between frames, a little ahead of the last one, or coasting while it is lost. */
  at(t: number): TrackedHand | null {
    const H = this.h, last = H[H.length - 1]; if (!last || H.length < 3) return null; // real clips show ghost hands that last one or two looks
    const lost = t - this.seen, prev = H[H.length - 2]; let v: V3 = [0, 0, 0];
    for (let i = Math.max(1, H.length - 3), n = H.length - i; i < H.length; i++) v = mad(v, sub(H[i].grab, H[i - 1].grab), 1 / Math.max(0.005, H[i].t - H[i - 1].t) / n);
    const m = len(v); if (m > 9) v = mul(v, 9 / m);
    const slow = 3 * this.pace; if (this.closed && lost > Math.max(0.17, slow) && m > 1.3) this.release(last.t); // too fast to see: that was the throw
    if (lost > Math.max(this.closed ? 0.6 : 0.25, slow)) { this.closed = false; return null; }
    let q = last, off: V3 = [0, 0, 0];
    if (lost >= 0) off = mul(v, 0.07 * (1 - Math.exp(-lost / 0.07)));
    else if (prev) { let i = H.length - 1; while (i > 1 && H[i - 1].t > t) i--; const a = H[i - 1], b = H[i], k = clamp((t - a.t) / Math.max(1e-3, b.t - a.t), 0, 1); q = { ...b, joints: a.joints.map((p, j) => lerp(p, b.joints[j], k)), grab: lerp(a.grab, b.grab, k), pinch: a.pinch + (b.pinch - a.pinch) * k, fist: a.fist + (b.fist - a.fist) * k }; }
    return { side: this.side, visible: true, confidence: this.score * (1 - smoothstep(0.06, 0.6, lost)), joints: q.joints.map(p => add(p, off)), pinch: q.pinch, fist: q.fist, grab: add(q.grab, off), velocity: v, closed: this.closed, thrown: this.thrown };
  }
}

/** Mostly out of the picture: the unseen half is made up. Such a hand may go on (throws leave the picture) but not begin, nor shut. */
const halfOut = (r: RawHand) => r.image.filter(p => p.x < 0.01 || p.y < 0.01 || p.x > 0.99 || p.y > 0.99).length > 6;

export class HandTracker {
  tracks: HandTrack[] = []; palm = DEFAULT_PALM; private pace = 0.033; private last = NaN;
  /** One camera frame of up to two raw hands; t in ms. */
  push(raws: RawHand[], cam: Camera, t: number) {
    const s = t / 1000; if (s > this.last) this.pace += (Math.min(0.33, s - this.last) - this.pace) * 0.4; this.last = s; for (const k of this.tracks) k.pace = this.pace; let found = raws.map(r => ({ r, s: solveHand(r, cam, this.palm) })).filter(f => f.s).map(f => ({ r: f.r, j: f.s!.joints, c: mean(f.s!.joints, [0, 5, 9, 13, 17]) }));
    // The same hand is sometimes reported twice.
    found = found.filter((f, i) => !found.some((g, k) => k !== i && Math.hypot(f.c[0] - g.c[0], f.c[1] - g.c[1]) < 0.045 && ((g.r.score ?? 1) > (f.r.score ?? 1) || ((g.r.score ?? 1) === (f.r.score ?? 1) && k < i))));
    // Or as a weak second hand a palm's width away; two real hands that close both score high.
    found = found.filter(f => (f.r.score ?? 1) > 0.8 || !found.some(g => g !== f && (g.r.score ?? 1) > (f.r.score ?? 1) && Math.hypot(f.c[0] - g.c[0], f.c[1] - g.c[1]) < 0.11));
    this.tracks = this.tracks.filter(k => s - k.seen < Math.max(0.7, 3 * this.pace));
    const pairs = found.flatMap(f => this.tracks.map(k => { const a = k.at(s); const p = k.h[k.h.length - 1].knuckle; return { f, k, d: a ? Math.min(Math.hypot(a.joints[9][0] - f.j[9][0], a.joints[9][1] - f.j[9][1]), Math.hypot(p[0] - f.j[9][0], p[1] - f.j[9][1])) : 0.25 }; })).sort((a, b) => a.d - b.d);
    const usedF = new Set(), usedT = new Set();
    for (const { f, k, d } of pairs) { if (usedF.has(f) || usedT.has(k) || d > 0.12 + 6 * Math.min(0.1, s - k.seen)) continue; usedF.add(f); usedT.add(k); k.push(f.j, this.palm, f.r.score ?? 1, s, halfOut(f.r)); k.vote = clamp(k.vote + (f.r.handedness === k.side.replace(/^./, c => c.toUpperCase()) ? 0.5 : -(f.r.score ?? 1)), -4, 3); if (k.vote < -3 && !(k.closed && k.opened)) { const o = this.tracks.find(q => q !== k); if (o) o.side = k.side; k.side = k.side === 'left' ? 'right' : 'left'; k.vote = 1; } }
    for (const f of found) if (!usedF.has(f) && !halfOut(f.r)) {
      if (this.tracks.length >= 2) { const old = this.tracks.findIndex(k => !usedT.has(k)); if (old < 0) continue; this.tracks.splice(old, 1); }
      const b = bendSide(f.j), want: 'left' | 'right' = Math.abs(b) > 0.35 ? (b > 0 ? 'left' : 'right') : f.r.handedness === 'Left' ? 'left' : 'right';
      const side = this.tracks.some(k => k.side === want) ? (want === 'left' ? 'right' : 'left') : want; const k = new HandTrack(side); k.pace = this.pace; k.push(f.j, this.palm, f.r.score ?? 1, s, halfOut(f.r)); this.tracks.push(k); usedT.add(k);
    }
  }
  at(t: number): TrackedHand[] { return this.tracks.map(k => k.at(t / 1000)).filter(h => h !== null); }
}
