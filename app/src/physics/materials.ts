import type { BallKind, V3 } from '../types.ts';
/** Real sizes and weights. Sources and choices: research/physics.md. */
export interface Material {
  radius: number; mass: number;      // m, kg
  hollow: boolean;                   // a thin shell turns more lazily than a solid ball
  bounce: number;                    // speed kept in a square hit on a wooden desk
  friction: number; roll: number;    // sliding, and slowing while rolling (fraction of g)
  drag: number;                      // air drag coefficient
  hold: number;                      // how eagerly it follows the hand, Hz: this is what makes it feel heavy
  breaks: number;                    // straight-in speed that breaks it, m/s (Infinity = never)
  color: V3; kind: 0 | 1 | 2 | 3 | 8; rough: number; blocks: number;
}
export const MATERIALS: Record<BallKind, Material> = {
  rubber:   { radius: 0.03,  mass: 0.124,  hollow: false, bounce: 0.82, friction: 0.8,  roll: 0.012, drag: 0.47, hold: 9,   breaks: Infinity, color: [0.62, 0.05, 0.04], kind: 0, rough: 0.55, blocks: 1 },
  steel:    { radius: 0.019, mass: 0.226,  hollow: false, bounce: 0.5,  friction: 0.25, roll: 0.004, drag: 0.47, hold: 5.5, breaks: Infinity, color: [0.56, 0.57, 0.58], kind: 1, rough: 0.12, blocks: 1 },
  pingpong: { radius: 0.02,  mass: 0.0027, hollow: true,  bounce: 0.87, friction: 0.35, roll: 0.008, drag: 0.45, hold: 12,  breaks: Infinity, color: [0.86, 0.84, 0.8],  kind: 0, rough: 0.4,  blocks: 0.85 },
  water:    { radius: 0.045, mass: 0.385,  hollow: false, bounce: 0.28, friction: 0.7,  roll: 0.05,  drag: 0.47, hold: 6,   breaks: 3.4,      color: [0.35, 0.62, 0.9],  kind: 8, rough: 0.08, blocks: 0.3 },
  glass:    { radius: 0.03,  mass: 0.052,  hollow: true,  bounce: 0.6,  friction: 0.3,  roll: 0.006, drag: 0.47, hold: 10,  breaks: 3.6,      color: [0.92, 0.97, 0.96], kind: 2, rough: 0.02, blocks: 0.2 },
  filament: { radius: 0.04,  mass: 0.05,   hollow: true,  bounce: 0.5,  friction: 0.4,  roll: 0.012, drag: 0.47, hold: 8,   breaks: Infinity, color: [1, 0.55, 0.2],    kind: 3, rough: 0.1,  blocks: 0 },
};
/** Share of the ball's bounce that a surface gives back, and its grip. */
export const SURFACES: Record<string, { give: number; grip: number }> = { desk: { give: 1, grip: 0.8 }, shelf: { give: 1, grip: 0.8 }, floor: { give: 0.95, grip: 0.9 }, wall: { give: 0.85, grip: 0.7 }, ceiling: { give: 0.85, grip: 0.7 }, surface: { give: 0.8, grip: 0.8 }, room: { give: 0.6, grip: 0.9 }, mirror: { give: 0.9, grip: 0.3 } };
