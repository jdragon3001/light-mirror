/** One-Euro filter (Casiez, Roussel, Vogel 2012): smooth when still, quick when moving. */
export class OneEuro {
  x = NaN; dx = 0; private t = 0;
  minCutoff: number; beta: number; dCutoff: number;
  constructor(minCutoff: number, beta: number, dCutoff = 4) { this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff; }
  reset() { this.x = NaN; this.dx = 0; }
  next(v: number, t: number) {
    if (Number.isNaN(this.x)) { this.x = v; this.t = t; return v; }
    const dt = Math.max(1e-3, t - this.t); this.t = t;
    const a = (fc: number) => { const r = 2 * Math.PI * fc * dt; return r / (r + 1); };
    this.dx += a(this.dCutoff) * ((v - this.x) / dt - this.dx);
    this.x += a(this.minCutoff + this.beta * Math.abs(this.dx)) * (v - this.x);
    return this.x;
  }
}
