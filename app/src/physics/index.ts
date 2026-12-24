// Balls, the light orb and the room, in camera space and metres. Rapier does contacts; air, hands, body and feel are here.
import RAPIER from '@dimforge/rapier3d-compat';
import type { BallKind, HandState, Prop, Seen, V3, World } from '../types.ts';
import type { TrackedHand } from '../hands/tracker.ts';
import { add, clamp, cross, dot, len, lerp, mad, mul, norm, sub } from '../hands/vec.ts';
import { basisOf, type Plane, type Room, RoomModel } from '../room/index.ts';
import { MATERIALS, SURFACES, type Material } from './materials.ts';
import { inside, quat, rows, stretch, toA, toV } from './maths.ts';

const H = 1 / 240, G = 9.81, AIR = 1.2;
const REACH = 0.085, ORB_REACH = 0.13;      // how far from the hand a thing may be and still be taken, m
const ID3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
type Side = 'left' | 'right';
type AnyHand = HandState & Partial<Pick<TrackedHand, 'closed' | 'thrown'>>;
interface Ball { id: number; kind: BallKind; m: Material; body: RAPIER.RigidBody; col: RAPIER.Collider; /** place and speed just before the engine's step */ p: V3; v: V3; hold: Side | 'mouse' | null; axis: V3; amp: number; ampV: number; hitAt: number; free: Map<Side, number>; gone: number; touching: boolean; trail: V3[] }
interface Shard { body: RAPIER.RigidBody; size: V3; seed: number; age: number }
interface Drop { p: V3; v: V3; r: number; age: number; flat: V3 | null }
interface Grip { side: Side; closed: boolean; closedAt: number; thrown: number; now: V3; prev: V3; vel: V3; hand: AnyHand; what: number | 'orb' | null; start: V3; orbAt: V3 }
type Ev = { kind: BallKind; surface: string; speed: number; pos: V3 };
type EvName = 'hit' | 'break' | 'grab' | 'throw';

export interface LiveWorld extends World {
  /** Newest picture of the person, for soft contact with the body. Cheap: call it for every new frame. */
  setBody(seen: Seen): void;
  /** Use a room built elsewhere (checks), or read the current one. */
  useRoom(room: Room): void; room(): Room;
  /** Drag a surface (names from planes()) until it passes through `to`; null undoes that. */
  correctPlane(name: string, to: V3 | null): void;
  /** Checks only: exact state of one ball, and putting it somewhere. */
  ball(id: number): { pos: V3; vel: V3; spin: V3; held: string | null; kind: BallKind } | null;
  shove(id: number, pos: V3, vel: V3, spin?: V3): void;
}

export async function createWorld(): Promise<LiveWorld> {
  await RAPIER.init();
  const w = new RAPIER.World({ x: 0, y: -G, z: 0 }); w.timestep = H; w.integrationParameters.lengthUnit = 0.05; w.integrationParameters.maxCcdSubsteps = 4;
  const RULE = RAPIER.CoefficientCombineRule, model = new RoomModel(), fns: Record<EvName, ((e: Ev) => void)[]> = { hit: [], break: [], grab: [], throw: [] }, say = (k: EvName, e: Ev) => fns[k].forEach(f => f(e));
  const balls = new Map<number, Ball>(), names = new Map<number, string>(), grips = new Map<Side, Grip>();
  let shards: Shard[] = [], drops: Drop[] = [], fixed: RAPIER.RigidBody | null = null, room: Room = { up: [0, 1, 0], planes: [], rest: null, version: 0 }, nextId = 1, acc = 0, time = 0;
  let orb: V3 = [0.26, 0.05, -0.5], mouse: { id: 'orb' | number; to: V3; v: V3; at: number } | null = null;
  let person: { w: number; h: number; d: Float32Array; a: Uint8Array; f: number; asp: number } | null = null, view = { f: 0.38, asp: 16 / 9 };
  const at = (b: Ball) => toA(b.body.translation()), orbHolder = () => [...grips.values()].find(g => g.what === 'orb');

  // ---- room -> colliders
  const area = (p: Plane) => { let s: V3 = [0, 0, 0]; for (let i = 1; i < p.polygon.length - 1; i++) s = add(s, cross(sub(p.polygon[i], p.polygon[0]), sub(p.polygon[i + 1], p.polygon[0]))); return len(s) / 2; };
  const same = (a: Room, b: Room) => a.planes.length === b.planes.length && !a.rest === !b.rest && a.planes.every(p => { const q = b.planes.find(x => x.name === p.name); return !!q && dot(p.normal, q.normal) > 0.99999 && Math.abs(p.d - q.d) < 0.003 && Math.abs(area(p) - area(q)) < 0.12 * area(p); });
  function build(r: Room) {
    if (fixed && same(r, room)) return;
    // What lies on a surface goes up with it instead of being shot out of it.
    for (const p of r.planes) { const o = room.planes.find(q => q.name === p.name); if (!o || p.d <= o.d) continue; for (const b of [...[...balls.values()].map(b => b.body), ...shards.map(s => s.body)]) { const x = toA(b.translation()), h = dot(o.normal, x) - o.d; if (h > -0.02 && h < 0.07 && inside(o.polygon, o.normal, x)) b.setTranslation(toV(mad(x, p.normal, p.d - o.d)), true); } }
    if (fixed) w.removeRigidBody(fixed); names.clear(); room = r; w.gravity = toV(mul(r.up, -G)); const base = (fixed = w.createRigidBody(RAPIER.RigidBodyDesc.fixed()));
    const put = (d: RAPIER.ColliderDesc | null, name: string) => { if (!d) return; const s = SURFACES[name.replace(/ \d+$/, '')] ?? SURFACES.surface; names.set(w.createCollider(d.setRestitution(s.give).setRestitutionCombineRule(RULE.Multiply).setFriction(s.grip).setFrictionCombineRule(RULE.Multiply), base).handle, name); };
    const slab = (n: V3, d: number, name: string) => { const [a, b] = basisOf(n), c = mul(n, d - 0.5); put(RAPIER.ColliderDesc.cuboid(80, 80, 0.5).setTranslation(...c).setRotation(quat(a, b, n)), name); };
    for (const p of r.planes) { if (p.name === 'floor' || (p.solid && /^(wall|ceiling)/.test(p.name))) slab(p.normal, p.d, p.name); else if (p.polygon.length > 2) put(RAPIER.ColliderDesc.convexHull(new Float32Array(p.polygon.flatMap(q => [...q, ...mad(q, p.normal, -0.05)]))), p.name); }
    if (r.rest) put(RAPIER.ColliderDesc.trimesh(r.rest.v, r.rest.i), 'room');
    slab([0, 0, -1], 0.06, 'mirror'); // the glass of the mirror itself, just in front of the camera
    for (const b of balls.values()) b.body.wakeUp();
  }

  // ---- balls
  function spawn(kind: BallKind, pos: V3 = [0, 0.1, -0.45]): number {
    const m = MATERIALS[kind], body = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(...pos).setCcdEnabled(true)), I = (m.hollow ? 2 / 3 : 0.4) * m.mass * m.radius ** 2;
    const col = w.createCollider(RAPIER.ColliderDesc.ball(m.radius).setMassProperties(m.mass, toV([0, 0, 0]), toV([I, I, I]), { x: 0, y: 0, z: 0, w: 1 }).setRestitution(m.bounce).setRestitutionCombineRule(RULE.Multiply).setFriction(m.friction).setFrictionCombineRule(RULE.Multiply), body);
    const b: Ball = { id: nextId++, kind, m, body, col, p: pos, v: [0, 0, 0], hold: null, axis: [0, 1, 0], amp: 0, ampV: 0, hitAt: -1, free: new Map(), gone: 0, touching: false, trail: [] };
    balls.set(b.id, b); if (balls.size > 24) { const old = [...balls.values()].find(x => !x.hold); if (old) remove(old); } return b.id;
  }
  function remove(b: Ball) { w.removeRigidBody(b.body); balls.delete(b.id); for (const g of grips.values()) if (g.what === b.id) g.what = null; if (mouse?.id === b.id) mouse = null; }
  function shatter(b: Ball, n: V3, speed: number, surface: string) {
    const c = at(b), R = b.m.radius, rnd = Math.random, [t1, t2] = basisOf(n); say('break', { kind: b.kind, surface, speed, pos: c }); remove(b);
    if (b.kind === 'water') { for (let i = 0; i < 34; i++) { const a = rnd() * 6.283, out = add(mul(t1, Math.cos(a)), mul(t2, Math.sin(a))); drops.push({ p: add(c, mul(out, R * rnd())), v: add(mul(out, (0.4 + rnd()) * speed * 0.45), mul(n, rnd() * rnd() * speed * 0.7)), r: 0.004 + 0.009 * rnd() ** 2, age: 0, flat: null }); } return; }
    for (let i = 0; i < 22; i++) {
      const a = rnd() * 6.283, u = rnd() * 2 - 1, k = Math.sqrt(1 - u * u), dir = norm(add(add(mul(t1, k * Math.cos(a)), mul(t2, k * Math.sin(a))), mul(n, u))), s = 0.007 + 0.013 * rnd(), size: V3 = [s, s * (0.6 + 0.5 * rnd()), 0.0016], [x, y] = basisOf(dir), v = add(mul(dir, speed * (0.15 + 0.4 * rnd())), mul(n, speed * 0.2 * rnd()));
      const body = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(...mad(c, dir, R * 0.7)).setRotation(quat(x, y, dir)).setCcdEnabled(true).setLinvel(...v).setAngvel(toV([rnd() * 30 - 15, rnd() * 30 - 15, rnd() * 30 - 15])).setAngularDamping(0.6));
      w.createCollider(RAPIER.ColliderDesc.cuboid(size[0] * 0.6, size[1] * 0.6, size[2]).setDensity(2500).setRestitution(0.25).setFriction(0.5), body); shards.push({ body, size, seed: Math.floor(rnd() * 1000), age: 0 });
    }
    while (shards.length > 88) w.removeRigidBody(shards.shift()!.body);
  }

  // ---- hands: taking, holding, letting go
  /** Distance from the grip point to a ball's skin; depth counts a third, because one camera sees it badly. */
  const reach = (g: Grip, p: V3, r: number) => Math.min(...[g.now, lerp(g.prev, g.now, 0.5)].map(q => { const d = sub(p, q); return Math.max(0, Math.hypot(d[0], d[1]) - r) + 0.3 * Math.max(0, Math.abs(d[2]) - r); }));
  function readHands(hands: AnyHand[]) {
    for (const side of ['left', 'right'] as const) {
      const h = hands.find(x => x.side === side && x.visible); let g = grips.get(side);
      if (!h) { if (g) { if (g.what !== null) letGo(g, null, g.vel); grips.delete(side); } continue; }
      const k = Math.max(h.pinch, h.fist);
      if (!g) { g = { side, closed: h.closed ?? k > 0.62, closedAt: -9, thrown: h.thrown?.n ?? 0, now: h.grab, prev: h.grab, vel: h.velocity, hand: h, what: null, start: h.grab, orbAt: orb }; grips.set(side, g); }
      g.prev = g.now; g.now = h.grab; g.vel = h.velocity; g.hand = h; const shut = h.closed ?? (g.closed ? k > 0.4 : k > 0.62);
      if (shut && !g.closed) { g.closed = true; g.closedAt = time; }
      else if (!shut && g.closed) { g.closed = false; if (g.what !== null) { const t = h.thrown && h.thrown.n !== g.thrown ? h.thrown : null; letGo(g, t?.spin ?? null, t?.v ?? h.velocity); } }
      if (h.thrown) g.thrown = h.thrown.n;
      if (g.closed && g.what === null && time - g.closedAt < 0.22) take(g); // a hand that shuts a little early still catches
    }
  }
  function take(g: Grip) {
    let best = REACH, what: Grip['what'] = null; const slack = clamp(len(g.vel) * 0.03, 0, 0.05);
    for (const b of balls.values()) { if ((b.free.get(g.side) ?? -9) > time - 0.25) continue; let d = reach(g, at(b), b.m.radius); for (const q of b.trail) d = Math.min(d, reach(g, q, b.m.radius) + 0.015); if ((d -= slack) < best) { best = d; what = b.id; } }
    if (what === null && mouse?.id !== 'orb' && reach(g, orb, 0.02) - slack < ORB_REACH) what = 'orb';
    if (what === null) return; for (const o of grips.values()) if (o !== g && o.what === what) o.what = null; // one hand passes it to the other
    g.what = what; g.start = g.now; g.orbAt = orb;
    if (what === 'orb') return say('grab', { kind: 'filament', surface: 'hand', speed: 0, pos: orb });
    const b = balls.get(what)!; b.hold = g.side; b.body.wakeUp(); if (mouse?.id === what) mouse = null; say('grab', { kind: b.kind, surface: 'hand', speed: len(b.v), pos: at(b) });
  }
  function letGo(g: Grip, spin: V3 | null, v: V3) {
    const what = g.what; g.what = null; if (what === 'orb') return say('throw', { kind: 'filament', surface: 'hand', speed: 0, pos: orb }); // the light just stays where it is
    const b = what === null ? null : balls.get(what); if (!b) return; b.hold = null; b.free.set(g.side, time);
    b.v = aim(at(b), len(v) < 0.25 ? mul(v, 0.5) : v, g.side); b.body.setLinvel(toV(b.v), true); b.body.setAngvel(toV(spin ?? [0, 0, 0]), true); say('throw', { kind: b.kind, surface: 'hand', speed: len(b.v), pos: at(b) });
  }
  /** Gentle help only: a throw already heading within 14 degrees of the other open hand or of a resting ball bends a little towards it. */
  function aim(p: V3, v: V3, from: Side): V3 {
    const flat = Math.hypot(v[0], v[1]); if (flat < 0.8) return v; let best = 0.24, want: V3 | null = null, catching = false;
    const look = (q: V3, hand: boolean) => { const d = sub(q, p), L = Math.hypot(d[0], d[1]); if (L < 0.12 || L > 1.5) return; const T = L / flat, x = d[0] / T, y = d[1] / T + 0.5 * G * T, a = Math.abs(Math.atan2(v[0] * y - v[1] * x, v[0] * x + v[1] * y)); if (a < best) { best = a; want = [x, y, d[2] / T]; catching = hand; } };
    for (const g of grips.values()) if (g.side !== from && g.what === null && !g.closed) look(g.now, true);
    for (const b of balls.values()) if (!b.hold && len(b.v) < 0.1) look(at(b), false);
    if (!want) return v; const q = lerp(v, want, 0.5); if (catching) q[2] = v[2] + (want[2] - v[2]) * 0.9; return q;
  }

  // ---- one small step
  function tick(f: number) {
    time += H;
    for (const b of balls.values()) {
      const p = at(b), m = b.m; if (b.body.isSleeping() && !b.hold) { b.v = [0, 0, 0]; if (![...grips.values()].some(g => len(sub(g.now, p)) < 0.18 + m.radius)) continue; b.body.wakeUp(); }
      let v = toA(b.body.linvel()), o = toA(b.body.angvel()), a: V3 = [0, 0, 0]; const air = (0.5 * AIR * Math.PI * m.radius ** 2) / m.mass, s = len(v);
      if (s > 0.05) { a = mul(v, -air * m.drag * s); const x = cross(o, v), l = len(x); if (l > 1e-3) { const S = (len(o) * m.radius) / s; a = mad(a, x, (air * s * s * S) / (2 * S + 1) / l); } } // drag, and the curve of a spinning ball
      let to: V3 | null = null, tv: V3 = [0, 0, 0];
      if (b.hold === 'mouse') { if (mouse?.id === b.id) { to = mouse.to; tv = mouse.v; } } else if (b.hold) { const g = grips.get(b.hold); if (g?.what === b.id) { to = lerp(g.prev, g.now, f); tv = g.vel; } }
      if (!to) b.hold = null;
      if (to) { // a spring to the hand: soft for steel, crisp for a ping-pong ball; its weight is carried, less a little sag
        const W = 2 * Math.PI * m.hold, d = sub(to, p); let pull = add(mul(d, W * W), mul(sub(tv, v), 1.7 * W)); const l = len(pull); if (l > 260) pull = mul(pull, 260 / l);
        a = add(add(a, pull), mul(room.up, G * (1 - Math.min(0.25, m.mass * 0.6)))); o = mul(o, 1 - 4 * H); if (len(d) > 0.5) b.body.setTranslation(toV(mad(p, d, 0.3)), true);
      } else a = add(add(a, handPush(b, p, v)), bodyPush(p, v, m.radius));
      v = mad(v, a, H);
      if (b.touching && !to) { const q = len(v), loss = m.roll * G * H; if (q < 2.5) { const z = q > loss ? 1 - loss / q : 0; v = mul(v, z); o = mul(o, z); } }
      const q = len(v); if (q > 14) v = mul(v, 14 / q);
      b.p = toA(b.body.translation()); b.v = v; b.body.setLinvel(toV(v), !!to || len(a) > 0.01); b.body.setAngvel(toV(o), false);
    }
    w.step();
    for (const b of [...balls.values()]) if (!b.body.isSleeping()) after(b);
    for (const d of drops) { d.age += H; if (d.flat) continue; d.v = mad(d.v, room.up, -G * H); const q = mad(d.p, d.v, H); for (const p of room.planes) { const h0 = dot(p.normal, d.p) - p.d, h1 = dot(p.normal, q) - p.d; if (h0 >= 0 && h1 < 0 && (p.solid || p.name === 'floor' || inside(p.polygon, p.normal, q))) { d.flat = p.normal; d.p = mad(q, p.normal, 0.0006 - h1); break; } } if (!d.flat) d.p = q; }
  }
  /** What did that step do to the ball? A jump in speed that the forces do not explain is a hit. */
  function after(b: Ball) {
    const v = toA(b.body.linvel()), g = mad(b.v, room.up, -G * H), dv = sub(v, g), j = len(dv), p = at(b); let surface = '';
    b.touching = false; w.contactPairsWith(b.col, c => { let on = false; w.contactPair(b.col, c, m => { if (m.numContacts() > 0) on = true; }); if (on) { b.touching = true; surface = names.get(c.handle) ?? 'ball'; } });
    if (j > 0.12) {
      const n = mul(dv, 1 / j), speed = Math.max(0, -dot(g, n)); if (!surface) { const q = w.projectPoint(toV(p), true, undefined, undefined, b.col); surface = (q && names.get(q.collider.handle)) ?? 'ball'; }
      if (speed > 0.15) {
        if (speed > b.m.breaks && surface !== 'ball') return shatter(b, n, speed, surface);
        if (surface !== 'ball' && !b.hold && speed > 0.25) rebound(b, v, p, (SURFACES[surface.replace(/ \d+$/, '')] ?? SURFACES.surface).give);
        b.axis = n; if (b.kind === 'water') b.ampV -= Math.min(14, speed * 5); else b.amp = Math.min(b.amp, -Math.min(b.kind === 'rubber' ? 0.13 : 0.02, speed * 0.02));
        if (time - b.hitAt > 0.03 && !(b.hold && speed < 0.5)) { b.hitAt = time; say('hit', { kind: b.kind, surface, speed, pos: p }); }
      }
    }
    if (b.kind === 'water') { // one stretch wave at about 6 Hz that dies in half a second; it sits a little flat
      if (b.hold && j / H > 4) { b.axis = norm(dv); b.ampV += Math.min(60, j / H) * H * 0.6; } const W = 2 * Math.PI * 6; b.ampV += (-W * W * (b.amp - (b.touching ? -0.07 : 0)) - 0.18 * W * b.ampV) * H; b.amp = clamp(b.amp + b.ampV * H, -0.3, 0.35);
    } else b.amp *= Math.exp(-H / 0.03);
    const z = -p[2], out = p[2] > 0.1 || z > 8 || Math.abs(p[0]) > z * view.f * view.asp * 1.5 + 0.4 || p[1] < -z * view.f - 0.5 || p[1] > 6; b.gone = out && !b.hold ? b.gone + H : 0; if (b.gone > 3 || !Number.isFinite(p[0] + p[1] + p[2])) remove(b);
  }
  /** Within one step a fast ball sinks up to a centimetre before the engine notices, then loses its bounce climbing out. Put it back where it touched, with the speed it had there, worked out from before the step. */
  function rebound(b: Ball, v: V3, p: V3, give: number) {
    const q = w.projectPoint(toV(p), false, undefined, undefined, b.col, undefined, c => names.has(c.handle)); if (!q || q.isInside) return;
    const m = sub(p, toA(q.point)), d = len(m); if (d < 1e-5) return; const u = mul(m, 1 / d), gap = d - b.m.radius, gap0 = gap + dot(sub(b.p, p), u), into = -dot(b.v, u); if (into < 0.2 || Math.abs(gap) > b.m.radius) return;
    // The engine runs an eighth of a step of gravity ahead of the true path (measured), on the way in and on the way out.
    const tilt = dot(u, room.up), lead = 0.125 * G * H * tilt, there = Math.sqrt(Math.max(0, (into + lead) ** 2 + 2 * G * gap0 * tilt));
    b.body.setTranslation(toV(mad(p, u, -gap)), true); b.body.setLinvel(toV(mad(v, u, there * b.m.bounce * give + lead - dot(v, u))), true);
  }
  /** Hands push softly: tracked joints shake, and a hard contact would kick the ball about. Depth is trusted half as much. */
  function handPush(b: Ball, p: V3, v: V3): V3 {
    let f: V3 = [0, 0, 0];
    for (const g of grips.values()) {
      if ((b.free.get(g.side) ?? -9) > time - 0.3 || len(sub(g.now, p)) > 0.25) continue; const J = g.hand.joints; let deep = 0, dir: V3 = [0, 0, 0];
      const test = (q: V3, r: number) => { const d = sub(p, q), e = Math.hypot(d[0], d[1], d[2] * 0.5), x = r + b.m.radius - e; if (x > 0 && e > 1e-4) { dir = mad(dir, [d[0] / e, d[1] / e, (d[2] * 0.25) / e], x); deep = Math.max(deep, x); } };
      test(mul([0, 5, 9, 13, 17].reduce((s, i) => add(s, J[i]), [0, 0, 0] as V3), 0.2), 0.036); for (let i = 1; i < 21; i++) test(J[i], 0.011);
      if (!deep) continue; const n = norm(dir), rel = dot(sub(v, g.vel), n), W = 2 * Math.PI * 9; f = mad(f, n, clamp(W * W * Math.min(deep, 0.04) - (rel < 0 ? 1.3 : 0.5) * W * rel, 0, 220));
    }
    return f;
  }
  /** The person is a soft cushion 22 cm deep behind the front that the camera sees; further back, the ball is behind them. */
  function bodyPush(p: V3, v: V3, r: number): V3 {
    const B = person, z = -p[2]; if (!B || z < 0.1) return [0, 0, 0];
    const depth = (dx: number, dy: number) => { const x = Math.floor((((p[0] + dx) / (z * B.f * B.asp)) * 0.5 + 0.5) * B.w), y = Math.floor((0.5 - ((p[1] + dy) / (z * B.f)) * 0.5) * B.h), i = y * B.w + x; return x >= 0 && y >= 0 && x < B.w && y < B.h && B.a[i] > 127 ? B.d[i] : 0; };
    const d = depth(0, 0), deep = z + r - d; if (!d || deep <= 0 || deep > 0.22) return [0, 0, 0]; const e = 0.03, off = d + e;
    const n = norm([clamp(((depth(e, 0) || off) - (depth(-e, 0) || off)) / (2 * e), -2, 2), clamp(((depth(0, e) || off) - (depth(0, -e) || off)) / (2 * e), -2, 2), 1]), W = 2 * Math.PI * 7; return mul(n, clamp(W * W * Math.min(deep, 0.05) - 1.5 * W * dot(v, n), 0, 200));
  }
  /** The light moves further than the hand in depth, so a hand in front of the chest can still carry it behind the head. */
  const orbGoal = (g: Grip): V3 => { const z = clamp(g.orbAt[2] + (g.now[2] - g.start[2]) * 2.2, -2.5, -0.15), k = z / g.now[2]; return [g.now[0] * k, g.now[1] * k, z]; };

  build(model.room.planes.length ? model.room : new RoomModel().add(new Float32Array(144), null, 16, 9, 0.73)); // a guessed desk and floor until the room is seen
  // In the browser the room is fitted in a worker; in Node (the checks) right here.
  const fitter = typeof Worker === 'function' && typeof document !== 'undefined' ? new Worker(new URL('../room/worker.ts', import.meta.url), { type: 'module' }) : null; let fitting = false;
  if (fitter) { fitter.onmessage = e => { fitting = false; build(e.data as Room); }; fitter.onerror = e => { fitting = false; console.warn('room worker', e.message); }; }
  const setBody = (s: Seen) => { view = { f: Math.tan(s.fovY / 2), asp: s.width / s.height }; person = s.cpu && s.person ? { w: s.cpu.w, h: s.cpu.h, d: s.cpu.depth, a: s.cpu.alpha, ...view } : null; };
  return {
    setRoom(s) { setBody(s); if (!s.cpu || fitting) return; const { roomDepth: depth, roomKnown: known, w: cw, h: ch } = s.cpu; if (fitter) { fitting = true; fitter.postMessage({ depth, known, w: cw, h: ch, fovY: s.fovY }); } else build(model.add(depth, known, cw, ch, s.fovY)); },
    setBody, useRoom: build, room: () => room, correctPlane(name, to) { if (fitter) fitter.postMessage({ name, to }); else build(model.correct(name, to)); },
    setOrb(p) { if (!orbHolder() && mouse?.id !== 'orb') orb = [...p]; },
    orb: () => ({ pos: [...orb], held: mouse?.id === 'orb' || !!orbHolder() }),
    spawn,
    step(dt, hands) {
      dt = clamp(dt, 0, 0.1); readHands(hands); acc += dt; const n = Math.floor(acc / H + 1e-9); for (let i = 1; i <= n; i++) tick(i / n); acc = Math.max(0, acc - n * H);
      if (mouse) mouse.v = mul(mouse.v, Math.exp(-dt / 0.08));
      for (const b of balls.values()) { b.trail.push(at(b)); if (b.trail.length > 6) b.trail.shift(); }
      const g = orbHolder(), to = mouse?.id === 'orb' ? mouse.to : g ? orbGoal(g) : null; if (to) orb = lerp(orb, to, 1 - Math.exp(-dt * 16));
      for (const s of shards) s.age += dt; while (shards.length && shards[0].age > 14) w.removeRigidBody(shards.shift()!.body); drops = drops.filter(d => d.age < 2.6);
    },
    props() {
      const out: (Prop & { id?: number })[] = [];
      for (const b of balls.values()) { const m = b.m, R = rows(b.body.rotation()), B = Math.abs(b.amp) > 0.002 ? stretch(b.axis, b.amp, R) : R; out.push({ id: b.id, shape: b.kind === 'water' ? 'balloon' : 'ball', pos: mad(at(b), b.body.isSleeping() ? [0, 0, 0] : toA(b.body.linvel()), acc), radius: m.radius, basis: B.map(x => x * m.radius), color: m.color, kind: m.kind, rough: m.rough, blocks: m.blocks, variant: b.id }); }
      for (const d of drops) { const r = d.r * clamp(2.6 - d.age, 0, 1); out.push({ pos: d.p, radius: r, basis: (d.flat ? stretch(d.flat, -0.82, ID3) : stretch(norm(d.v), Math.min(0.5, len(d.v) * 0.12), ID3)).map(x => x * r), color: MATERIALS.water.color, kind: 2, rough: 0.05, blocks: 0 }); }
      for (const s of shards) { const k = clamp((14 - s.age) / 2, 0, 1); out.push({ shape: 'shard', pos: toA(s.body.translation()), radius: s.size[0], basis: rows(s.body.rotation()).map((x, i) => x * k * [s.size[0], s.size[1], s.size[0]][i % 3]), color: MATERIALS.glass.color, kind: 2, rough: 0.02, blocks: 0, variant: s.seed }); }
      return out;
    },
    orbs: () => [...balls.values()].filter(b => b.kind === 'filament').map(b => ({ pos: at(b), rgb: [0.5, 0.24, 0.08] as V3, radius: b.m.radius })),
    drag(id, to) {
      const b = id === 'orb' ? null : balls.get(id);
      if (!to) { if (mouse?.id !== id) return; mouse = null; if (b) { b.hold = null; b.body.setLinvel(toV(mul(b.v, Math.min(1, 6 / (len(b.v) || 1)))), true); } return; }
      const now = performance.now() / 1000; if (mouse?.id === id) { mouse.v = lerp(mouse.v, mul(sub(to, mouse.to), 1 / Math.max(0.004, now - mouse.at)), 0.5); const s = len(mouse.v); if (s > 6) mouse.v = mul(mouse.v, 6 / s); mouse.to = to; mouse.at = now; return; }
      if (id !== 'orb' && !b) return; mouse = { id, to, v: [0, 0, 0], at: now }; for (const g of grips.values()) if (g.what === id) g.what = null; if (b) { b.hold = 'mouse'; b.body.wakeUp(); }
    },
    clear() { for (const b of [...balls.values()]) remove(b); for (const s of shards) w.removeRigidBody(s.body); shards = []; drops = []; },
    planes: () => room.planes.map(p => ({ name: p.name, point: mul(p.polygon.reduce((s, q) => add(s, q), [0, 0, 0] as V3), 1 / Math.max(1, p.polygon.length)), normal: p.normal, polygon: p.polygon })),
    on(e, f) { fns[e].push(f); },
    ball(id) { const b = balls.get(id); return b ? { pos: at(b), vel: toA(b.body.linvel()), spin: toA(b.body.angvel()), held: b.hold, kind: b.kind } : null; },
    shove(id, p, v, s = [0, 0, 0]) { const b = balls.get(id)!; b.body.setTranslation(toV(p), true); b.body.setLinvel(toV(v), true); b.body.setAngvel(toV(s), true); b.v = v; },
  };
}
