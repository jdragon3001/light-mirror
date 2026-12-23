// Free camera shared in feel with every other project: drag orbits, scroll or pinch zooms,
// right-drag or shift-drag pans, double-click focuses, F frames, R resets. It glides and settles.
import type { V3 } from '../types.ts';
type M = Float32Array<ArrayBuffer>;
export function mul(a: M, b: M): M { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export class Orbit {
  home = { yaw: 0.62, pitch: 0.3, dist: 1.55, at: [0, -0.06, -0.85] as V3 };
  goal = structuredClone(this.home); now = structuredClone(this.home); floor = -1.2; auto = false; private spin: [number, number] = [0, 0];
  drag(dx: number, dy: number) { this.auto = false; this.goal.yaw -= dx * 0.006; this.goal.pitch = clamp(this.goal.pitch + dy * 0.006, -0.35, 1.5); this.spin = [-dx * 0.006, dy * 0.006]; }
  release() { this.goal.yaw += this.spin[0] * 8; this.goal.pitch = clamp(this.goal.pitch + this.spin[1] * 8, -0.35, 1.5); this.spin = [0, 0]; }
  zoom(d: number) { this.goal.dist = clamp(this.goal.dist * Math.exp(d * 0.0015), 0.25, 6); }
  pan(dx: number, dy: number, h: number) { const { r, u } = this.axes(this.goal); const k = (this.goal.dist * 0.9) / h; for (let i = 0; i < 3; i++) this.goal.at[i] = clamp(this.goal.at[i] - (r[i] * dx - u[i] * dy) * k, -4, 4); }
  focus(p: V3) { this.goal.at = [...p]; this.goal.dist = Math.min(this.goal.dist, 0.7); }
  frame() { this.goal.at = [0, -0.05, -0.9]; this.goal.dist = 2.2; } reset() { this.goal = structuredClone(this.home); this.auto = false; }
  angle(yaw: number, pitch: number) { this.goal.yaw = yaw; this.goal.pitch = pitch; }
  private axes(s: typeof this.home) { const f = this.fwd(s); const r = unit(cross(f, [0, 1, 0])); return { f, r, u: cross(r, f) }; }
  private fwd(s: typeof this.home): V3 { return [-Math.sin(s.yaw) * Math.cos(s.pitch), -Math.sin(s.pitch), -Math.cos(s.yaw) * Math.cos(s.pitch)]; }
  eye(): V3 { const f = this.fwd(this.now); const e = this.now.at.map((v, i) => v - f[i] * this.now.dist) as V3; e[1] = Math.max(e[1], this.floor + 0.05); return e; }
  matrix(dt: number, aspect: number): M {
    if (this.auto) this.goal.yaw += dt * 0.2;
    const k = 1 - Math.exp(-dt * 9); const n = this.now, g = this.goal; n.yaw += (g.yaw - n.yaw) * k; n.pitch += (g.pitch - n.pitch) * k; n.dist += (g.dist - n.dist) * k; for (let i = 0; i < 3; i++) n.at[i] += (g.at[i] - n.at[i]) * k;
    const e = this.eye(), f = unit(sub(n.at, e)), r = unit(cross(f, [0, 1, 0])), u = cross(r, f);
    const view = new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, e), -dot(u, e), dot(f, e), 1]);
    const t = 1 / Math.tan(0.42), near = 0.02, far = 30; const proj = new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, far / (near - far), -1, 0, 0, (far * near) / (near - far), 0]);
    return mul(proj, view);
  }
}
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
