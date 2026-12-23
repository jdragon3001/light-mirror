struct Surface { pos: vec3f, n: vec3f, nDetail: vec3f, view: vec3f, albedo: vec3f, thickness: f32, parts0: vec4f, parts1: vec4f, strandDir: vec3f, strandAmt: f32 }
struct Light { pos: vec3f, radius: f32, rgb: vec3f }
fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32, sr: f32, f0: f32) -> f32 {
  let h = normalize(v + l); let a0 = rough * rough; let a = clamp(a0 + sr * 0.5, 0.0, 1.0);
  let nh = max(dot(n, h), 0.0); let nl = max(dot(n, l), 0.0); let nv = max(dot(n, v), 0.05); let k = a0 * 0.5;
  let den = nh * nh * (a * a - 1.0) + 1.0; let D = a0 * a0 / (PI * den * den) * (a0*a0/(a*a)) / (a0*a0/(a0*a0));
  let G = 1.0 / ((nv * (1.0 - k) + k) * (nl * (1.0 - k) + k)); let Fr = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return D * G * Fr * 0.25 * nl * PI; // *PI: our lamp unit folds 1/pi into intensity
}
fn lampSpecular(s: Surface, l: Light, vis: f32) -> vec3f {
  let d = l.pos - s.pos; let r = max(length(d), l.radius); let w = d / r;
  let rough = 0.45 * s.parts0.x + 0.4 * s.parts0.y + 0.15 * s.parts0.z + 0.35 * s.parts0.w + 0.7 * s.parts1.x + 0.15 * s.parts1.y + 0.5 * s.parts1.w;
  let sum = dot(s.parts0, vec4f(1)) + dot(s.parts1, vec4f(1));
  return l.rgb / (r * r) * vis * ggx(s.nDetail, s.view, w, select(0.6, rough / max(sum, 1e-3), sum > 0.1), l.radius / r, 0.035);
}
