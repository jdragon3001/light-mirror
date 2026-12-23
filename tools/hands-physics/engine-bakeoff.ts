// Rapier vs Jolt on what this app needs: small fast balls, thin things, right bounce height, speed.
// Run: node tools/hands-physics/engine-bakeoff.ts
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../app/package.json', import.meta.url));
const RAPIER = require('@dimforge/rapier3d-compat');
const Jolt: any = await (await import(new URL('../../app/node_modules/jolt-physics/dist/jolt-physics.wasm-compat.js', import.meta.url).href)).default();
await RAPIER.init();

type Ball = { p: () => number[]; v: () => number[]; remove: () => void };
type Sim = { ball(p: number[], v: number[], r: number, e: number): Ball; step(): void; free(): void };
const DESK = { half: [0.6, 0.005, 0.4], pos: [0, -0.005, 0] }; // 1 cm thick slab, top at y=0

function rapier(dt: number, mesh: boolean): Sim {
  const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  w.timestep = dt; w.integrationParameters.lengthUnit = 0.05;
  const fixed = w.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const d = mesh
    ? RAPIER.ColliderDesc.trimesh(new Float32Array([-0.6, 0, -0.4, 0.6, 0, -0.4, 0.6, 0, 0.4, -0.6, 0, 0.4]), new Uint32Array([0, 2, 1, 0, 3, 2]))
    : RAPIER.ColliderDesc.cuboid(...DESK.half).setTranslation(...DESK.pos);
  w.createCollider(d.setRestitution(1).setFriction(0.5), fixed);
  return {
    ball(p, v, r, e) {
      const b = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p[0], p[1], p[2]).setLinvel(v[0], v[1], v[2]).setCcdEnabled(true));
      w.createCollider(RAPIER.ColliderDesc.ball(r).setDensity(1000).setRestitution(e).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Multiply), b);
      return { p: () => { const t = b.translation(); return [t.x, t.y, t.z]; }, v: () => { const t = b.linvel(); return [t.x, t.y, t.z]; }, remove: () => w.removeRigidBody(b) };
    },
    step() { w.step(); }, free() { w.free(); },
  };
}
function jolt(dt: number, mesh: boolean): Sim {
  const s = new Jolt.JoltSettings();
  const of = new Jolt.ObjectLayerPairFilterTable(2); of.EnableCollision(0, 1); of.EnableCollision(1, 1);
  const bp = new Jolt.BroadPhaseLayerInterfaceTable(2, 2); bp.MapObjectToBroadPhaseLayer(0, new Jolt.BroadPhaseLayer(0)); bp.MapObjectToBroadPhaseLayer(1, new Jolt.BroadPhaseLayer(1));
  s.mObjectLayerPairFilter = of; s.mBroadPhaseLayerInterface = bp;
  s.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(bp, 2, of, 2);
  const j = new Jolt.JoltInterface(s); Jolt.destroy(s);
  const sys = j.GetPhysicsSystem(), bi = sys.GetBodyInterface();
  const ps = sys.GetPhysicsSettings(); ps.mMinVelocityForRestitution = 0.1; ps.mSpeculativeContactDistance = 0.002; ps.mPenetrationSlop = 0.0005; sys.SetPhysicsSettings(ps);
  let shape: any;
  if (mesh) {
    const t = new Jolt.TriangleList(); t.resize(2);
    const V = [[-0.6, 0, -0.4], [0.6, 0, -0.4], [0.6, 0, 0.4], [-0.6, 0, 0.4]];
    [[0, 2, 1], [0, 3, 2]].forEach((f, i) => { const tri = t.at(i); f.forEach((k, n) => { const v = tri.get_mV(n); v.x = V[k][0]; v.y = V[k][1]; v.z = V[k][2]; }); });
    shape = new Jolt.MeshShapeSettings(t, new Jolt.PhysicsMaterialList()).Create().Get();
  } else shape = new Jolt.BoxShape(new Jolt.Vec3(...DESK.half), 0.001);
  const y = mesh ? 0 : DESK.pos[1];
  const cs = new Jolt.BodyCreationSettings(shape, new Jolt.RVec3(0, y, 0), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Static, 0);
  cs.mRestitution = 0; bi.CreateAndAddBody(cs, Jolt.EActivation_DontActivate); // Jolt's rule is max(a, b)
  return {
    ball(p, v, r, e) {
      const c = new Jolt.BodyCreationSettings(new Jolt.SphereShape(r), new Jolt.RVec3(...p), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Dynamic, 1);
      c.mRestitution = e; c.mLinearDamping = 0; c.mMotionQuality = Jolt.EMotionQuality_LinearCast;
      const b = bi.CreateBody(c); bi.AddBody(b.GetID(), Jolt.EActivation_Activate); b.SetLinearVelocity(new Jolt.Vec3(...v)); Jolt.destroy(c);
      return { p: () => { const t = b.GetPosition(); return [t.GetX(), t.GetY(), t.GetZ()]; }, v: () => { const t = b.GetLinearVelocity(); return [t.GetX(), t.GetY(), t.GetZ()]; }, remove: () => { bi.RemoveBody(b.GetID()); bi.DestroyBody(b.GetID()); } };
    },
    step() { j.Step(dt, 1); }, free() { Jolt.destroy(j); },
  };
}
let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
for (const [name, make] of [['rapier', rapier], ['jolt', jolt]] as const) for (const hz of [60, 120, 240]) {
  // bounce: drop 0.7 m, compare rebound height with e^2 h
  let worst = 0;
  for (const e of [0.4, 0.6, 0.75, 0.9]) for (const h of [0.3, 0.7, 1.2]) {
    const s = make(1 / hz, false), r = 0.02, b = s.ball([0, r + h, 0], [0, 0, 0], r, e); let up = 0, bounced = false;
    for (let i = 0; i < hz * 2; i++) { const v0 = b.v()[1]; s.step(); const v = b.v()[1]; if (v0 < 0 && v > 0) bounced = true; if (bounced) { up = Math.max(up, b.p()[1] - r); if (v < 0) break; } }
    worst = Math.max(worst, Math.abs(up / (e * e * h) - 1)); s.free();
  }
  const out: Record<string, number | string> = { engine: name, hz, worstBounceErrPct: +(worst * 100).toFixed(1) };
  for (const mesh of [false, true]) {
    let fell = 0; const s = make(1 / hz, mesh);
    for (let n = 0; n < 300; n++) {
      const r = 0.006 + rnd() * 0.014, sp = 5 + rnd() * 25, a = rnd() * 6.283, tilt = rnd() * 1.2;
      const d = [Math.sin(tilt) * Math.cos(a), -Math.cos(tilt), Math.sin(tilt) * Math.sin(a)], hit = [(rnd() - 0.5) * 0.8, r, (rnd() - 0.5) * 0.5], back = 0.2 + rnd() * 0.3;
      const b = s.ball(hit.map((x, i) => x - d[i] * back), d.map((x) => x * sp), r, 0.6);
      for (let i = 0; i < hz * 0.2; i++) { s.step(); const p = b.p(); if (p[1] < 0 && Math.abs(p[0]) < 0.6 && Math.abs(p[2]) < 0.4) { fell++; break; } }
      b.remove();
    }
    out[mesh ? 'tunnelMesh/300' : 'tunnelSlab/300'] = fell; s.free();
  }
  const s = make(1 / hz, false); for (let i = 0; i < 60; i++) s.ball([(i % 10) * 0.06 - 0.3, 0.1 + Math.floor(i / 10) * 0.06, (i % 3) * 0.06], [0, 0, 0], 0.02, 0.6);
  const t = performance.now(); for (let i = 0; i < hz; i++) s.step(); out['60balls ms/simulated s'] = +(performance.now() - t).toFixed(1);
  console.log(JSON.stringify(out)); s.free();
}
process.exit(0);
