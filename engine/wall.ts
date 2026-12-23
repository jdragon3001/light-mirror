// The measured wall behind a person is often too near: with somebody close to the camera the room network pulls the room in. A wall that cuts through
// the back of the head hides every lamp held behind it. Here is the least a real head allows, and one smooth stretch that gives it.
type V3 = [number, number, number];
/** Head length, brow to back of the head, 99th percentile of 4082 men: 215 mm (ANSUR II, 2012; mean 200, largest 225). Measured from the eyes, about 2 cm further back, it leaves room for hair. */
export const HEAD = 0.215;
/** A lamp of 4 cm radius fits between head and wall. */
export const LAMP = 0.08;
/** Distance of what stands behind the head: a quarter of it is nearer. z: metres, row-major, person taken out. focal: in picture heights. */
export function wallAt(z: ArrayLike<number>, w: number, h: number, eye: V3, focal: number) {
  const d = -eye[2], f = focal * h, cx = w / 2 + (eye[0] * f) / d, cy = h / 2 - (eye[1] * f) / d, v: number[] = []; const lo = (a: number) => Math.max(0, Math.floor(a)), step = Math.max(1, Math.round(w / 320));
  for (let y = lo(cy - (0.15 * f) / d); y < Math.min(h, cy + (0.1 * f) / d); y += step) for (let x = lo(cx - (0.09 * f) / d); x < Math.min(w, cx + (0.09 * f) / d); x += step) { const q = z[y * w + x]; if (q > 0.05) v.push(q); }
  return v.length ? v.sort((a, b) => a - b)[v.length >> 2] : Infinity;
}
export interface Stretch { k: number; eye: number; wall: number }
/** How much further the things behind the face must stand. k = 1: far enough already. */
export function stretchFor(z: ArrayLike<number>, w: number, h: number, eye: V3 | null | undefined, focal: number): Stretch { if (!eye) return { k: 1, eye: 0, wall: 1 }; const wall = wallAt(z, w, h, eye, focal), e = -eye[2]; return { k: Math.max(1, (e + HEAD + LAMP) / wall), eye: e, wall }; }
/** Everything keeps its place in the picture and moves out along the line of sight: not at all up to the face, by all of k from halfway to the wall on. One factor there, so flat walls stay flat. */
export function stretched(z: Float32Array, s: Stretch) {
  if (s.k <= 1) return z; const a = Math.min(s.eye, s.wall - 0.04), b = a + 0.5 * (s.wall - a);
  return z.map(v => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return v * (1 + (s.k - 1) * t * t * (3 - 2 * t)); });
}
/** For Live. The wall is as far as the furthest place the head has been asks for: it never comes back, so it does not breathe with the person, and it moves over about a second. */
export class WallHold {
  now: Stretch = { k: 1, eye: 0, wall: 1 }; private goal = 1; private last = 0; private sent = 1;
  /** The room was measured afresh: ask again how far it must go, but go there smoothly. */
  fresh() { this.goal = 1; }
  /** Returns true when the wall has moved enough to be sent on. t: milliseconds. */
  step(z: ArrayLike<number>, w: number, h: number, eye: V3 | null, focal: number, t: number) {
    if (eye) { const s = stretchFor(z, w, h, eye, focal); if (s.k > this.goal * 1.01) { this.goal = s.k; this.now = { ...s, k: this.now.k }; } }
    const dt = Math.min(500, Math.max(0, t - this.last)); this.last = t; let k = this.now.k + (this.goal - this.now.k) * (1 - Math.exp(-dt / 400)); if (Math.abs(this.goal - k) < 5e-4) k = this.goal; this.now.k = k;
    if (Math.abs(k - this.sent) < (k === this.goal ? 1e-9 : 0.002)) return false; this.sent = k; return true;
  }
}
