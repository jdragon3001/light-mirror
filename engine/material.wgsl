// material.wgsl: how each part of a person and room answers one spherical lamp.
// Pure functions: no bindings, no entry points. Sources and validation: research/skin.md.
//
// CONVENTIONS
//  - Camera space, metres, +x right, +y up, +z towards the viewer. All light is linear.
//  - Light.rgb is INTENSITY I. A sphere of radius r has surface radiance L = I / (pi r^2), and far
//    away the irradiance is I cos / d^2. Changing the radius never changes the total light.
//  - Shade.diffuse is E/pi BEFORE albedo and WITHOUT cast shadows.
//      lamp_only = albedo * SSS(diffuse * vis + flesh_glow) + specular * vis
//  - flesh_glow is light that came through the body (thick.wgsl). It takes no front-side shadow.
//  - Surface.n is the smooth geometric normal, nDetail is that normal with relief from detail.wgsl.

const PI: f32 = 3.14159265359;

const PART_ROOM: u32 = 0u;
const PART_SKIN: u32 = 1u;
const PART_HAIR: u32 = 2u;
const PART_EYE: u32 = 3u;
const PART_LIPS: u32 = 4u;
const PART_CLOTH: u32 = 5u;
const PART_GLASSES: u32 = 6u;
const PART_TEETH: u32 = 7u;
const PART_HAND: u32 = 8u;

struct Surface {
  pos: vec3f,        // metres
  n: vec3f,          // smooth unit normal
  nDetail: vec3f,    // unit normal with fine relief
  view: vec3f,       // unit, surface -> camera
  albedo: vec3f,     // linear
  part: u32,         // PART_*
  oil: f32,          // 0 dry .. 1 oily; 0.35 is an ordinary cheek. See face_region()
  thickness: f32,    // metres of body (or hair) that lamp light crosses to get here. Large = opaque
  strandDir: vec3f,  // hair fibre direction; its LENGTH 0..1 is how sure we are of it
  roughness: f32,    // GGX alpha is roughness^2. Skin: 0 = use the measured default
  px: f32,           // metres one pixel covers at this depth; anti-aliases the sharp glints
}

struct Light {
  pos: vec3f,
  radius: f32,
  rgb: vec3f,        // intensity
}

struct Shade {
  diffuse: vec3f,    // E/pi, before albedo; goes through sss.wgsl on skin
  specular: vec3f,   // radiance, added as it is
}

// ---------------------------------------------------------------- basics

fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn sq(x: f32) -> f32 { return x * x; }
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

/// Schlick Fresnel.
fn fresnel(f0: f32, c: f32) -> f32 { return f0 + (1.0 - f0) * pow(1.0 - sat(c), 5.0); }

/// Radiance of the lamp's surface.
fn light_radiance(l: Light) -> vec3f { return l.rgb / (PI * l.radius * l.radius); }

/// E/pi from a sphere, exact also when the horizon cuts it (Snyder 1996; Lagarde & de Rousiers 2014).
/// This is the true soft terminator of a big near lamp, so nothing needs a fake wrap for the lamp's size.
fn sphere_irradiance(p: vec3f, n: vec3f, l: Light) -> vec3f {
  let d = l.pos - p;
  let d2 = max(dot(d, d), 1e-8);
  let c = clamp(dot(n, d) / sqrt(d2), -1.0, 1.0);
  let s2 = min(l.radius * l.radius / d2, 0.9999); // sin^2 of the lamp's half angle
  var e: f32;                                     // form factor, 1 = whole hemisphere full of lamp
  if (c * c > s2) {
    e = s2 * sat(c);
  } else {
    let s = sqrt(max(1.0 - c * c, 1e-8));
    let x = sqrt(1.0 / s2 - 1.0);
    let y = clamp(-x * (c / s), -1.0, 1.0);
    let sy = s * sqrt(1.0 - y * y);
    e = max((c * acos(y) - x * sy) * s2 + atan(sy / x), 0.0) / PI;
  }
  return light_radiance(l) * e;
}

/// GGX distribution times height-correlated Smith visibility (G / 4 NL NV included).
fn ggx_dv(nh: f32, nl: f32, nv: f32, a: f32) -> f32 {
  let a2 = a * a;
  let k = nh * nh * (a2 - 1.0) + 1.0;
  let d = a2 / (PI * k * k);
  let v = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1e-5);
  return d * v;
}

/// Specular radiance of a sphere lamp on a rough dielectric (one GGX lobe).
/// The lobe is widened by the lamp's angular size instead of the usual "representative point", whose
/// tails are too bright. Same total energy as a point lamp.
fn sphere_ggx(p: vec3f, n: vec3f, v: vec3f, l: Light, alpha: f32, f0: f32) -> vec3f {
  let d = l.pos - p;
  let dist2 = max(dot(d, d), 1e-8);
  let dist = sqrt(dist2);
  let L = d / dist;
  let sinS = min(l.radius / dist, 0.999);
  let nl0 = dot(n, L);
  // the lamp fades out as it sinks below the horizon
  let above = sat((nl0 + sinS) / max(2.0 * sinS, 1e-4));
  if (above <= 0.0) { return vec3f(0.0); }
  let nl = max(nl0, 0.05 * sinS + 1e-3);
  let nv = max(dot(n, v), 1e-3);
  let h = normalize(L + v);
  // half-vector spread of a disc of half angle S is about S/4 r.m.s. per axis; GGX alpha adds in square
  let a = min(sqrt(alpha * alpha + 0.25 * sinS * sinS), 1.0);
  let f = fresnel(f0, dot(v, h));
  return l.rgb / dist2 * (ggx_dv(sat(dot(n, h)), nl, nv, a) * f * nl * above);
}

/// Mirror image of the lamp in a smooth wet or glass surface: a true disc with its real radiance.
/// `spread` is how many radians the reflected ray turns across one pixel (plus micro-roughness).
fn sphere_mirror(p: vec3f, n: vec3f, v: vec3f, l: Light, f0: f32, spread: f32) -> vec3f {
  let d = l.pos - p;
  let dist = max(length(d), 1e-4);
  let r = reflect(-v, n);
  let ang = acos(clamp(dot(r, d / dist), -1.0, 1.0));
  let size = asin(min(l.radius / dist, 0.999));
  let w = max(spread, 1e-4);
  // a disc blurred by a pixel, scaled so that a lamp smaller than a pixel keeps its energy
  let grown = sqrt(size * size + w * w * 0.25);
  let cover = 1.0 - smoothstep(grown - 0.5 * w, grown + 0.5 * w, ang);
  return light_radiance(l) * (cover * sq(size / grown) * fresnel(f0, dot(n, v)));
}

/// Light caught by a thin layer of fine hairs: velvet on cloth, peach fuzz on skin.
/// Single scattering in a layer of optical depth tau (Koenderink & Pont 2003, "The secret of velvety
/// skin"); g is forward scattering, which makes a backlit cheek edge glow. Returns radiance.
fn fuzz(p: vec3f, n: vec3f, v: vec3f, l: Light, tau: f32, g: f32, tint: vec3f) -> vec3f {
  let d = l.pos - p;
  let dist2 = max(dot(d, d), 1e-8);
  let L = d / sqrt(dist2);
  let sinS = min(l.radius / sqrt(dist2), 0.999);
  let mi = max(dot(n, L), 0.0) + 0.5 * sinS * sat(1.0 - abs(dot(n, L)) / max(sinS, 1e-3));
  if (mi <= 0.0) { return vec3f(0.0); }
  let mo = max(dot(n, v), 0.06); // a pixel at the outline never sees an endless layer
  let ct = -dot(L, v);
  let phase = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * ct, 1.5));
  let clear = sat(mi / 0.25); // low sun: hairs stand in each other's shade
  let layer = clear * mi / (mi + mo) * (1.0 - exp(-tau * (1.0 / mi + 1.0 / mo)));
  return l.rgb / dist2 * tint * (phase * layer);
}

// ---------------------------------------------------------------- skin

struct FaceRegion { oil: f32, roughness: f32 }

/// Shine by place on the face. q is measured in the face's own frame, in units of the distance
/// between the pupils: origin midway between the eyes, +x to image right, +y up.
/// Measured means over 149 people (Weyrich et al. 2006, Fig. 15), read from their plot:
/// nose m .234 rho .304, forehead .270/.272, cheek .271/.234, upper lip .303/.247, chin .289/.228,
/// jaw .281/.204. Their rho .25 equals a plain microfacet lobe, so strength = 4 rho.
fn face_region(q: vec2f) -> FaceRegion {
  let x = abs(q.x);
  let nose = exp(-sq(x / 0.24) - sq((q.y + 0.42) / 0.42));
  let brow = smoothstep(0.28, 0.55, q.y) * (1.0 - smoothstep(0.7, 1.15, x));
  let cheek = exp(-sq((x - 0.62) / 0.34) - sq((q.y + 0.55) / 0.36));
  let ulip = exp(-sq(x / 0.42) - sq((q.y + 0.98) / 0.12));
  let chin = exp(-sq(x / 0.34) - sq((q.y + 1.72) / 0.22));
  let jaw = 0.18;
  let w = nose * 3.0 + brow + cheek + ulip + chin + jaw;
  let m = (nose * 3.0 * 0.234 + brow * 0.270 + cheek * 0.271 + ulip * 0.303 + chin * 0.289 + jaw * 0.281) / w;
  let rho = (nose * 3.0 * 0.304 + brow * 0.272 + cheek * 0.234 + ulip * 0.247 + chin * 0.228 + jaw * 0.204) / w;
  return FaceRegion(sat((4.0 * rho - 0.68) / 0.74), sqrt(m));
}

/// Two-lobe skin shine (radiance). Lobes at 0.75 and 1.3 of alpha, mixed 85/15.
/// oil sets strength (0.68..1.42 of a plain n=1.4 surface) and tightens the lobe.
fn skin_specular(s: Surface, l: Light, nSpec: vec3f) -> vec3f {
  let rough = select(s.roughness, 0.52, s.roughness <= 0.0);
  let a = rough * rough * mix(1.12, 0.78, s.oil);
  let k = 0.68 + 0.74 * s.oil;
  let one = sphere_ggx(s.pos, nSpec, s.view, l, max(a * 0.75, 0.03), 0.028);
  let two = sphere_ggx(s.pos, nSpec, s.view, l, min(a * 1.3, 1.0), 0.028);
  return (one * 0.85 + two * 0.15) * k;
}

const FLESH_GAIN = 1.6; // albedo multiplies later, but the transmittance already absorbed
/// Share of light that crosses a slab of flesh of thickness d (metres), per channel.
/// Diffusion theory with extrapolated boundaries and the skin1 coefficients of Jensen et al. 2001.
fn flesh_transmittance(d: f32) -> vec3f {
  let sa = vec3f(0.032, 0.17, 0.48);  // absorption, 1/mm
  let ss = vec3f(0.74, 0.88, 1.01);   // reduced scattering, 1/mm
  let mm = max(d * 1000.0, 0.3);
  let st = sa + ss;
  let D = 1.0 / (3.0 * st);
  let mu = sqrt(sa / D);
  let zb = 2.0 * D * 2.44;            // boundary term for n = 1.3..1.4
  let z0 = min(1.0 / st, vec3f(mm));
  let depth = min(mu * (mm + 2.0 * zb), vec3f(40.0));
  let t = sinh(mu * (z0 + zb)) * sinh(mu * zb) / (sinh(depth) * mu * zb) * (zb / (2.0 * 2.44 * D));
  return clamp(t, vec3f(0.0), vec3f(1.0));
}

/// Light that entered on the lamp's side and glows through `path` metres of flesh: ears, nostrils,
/// fingers. E/pi before albedo.
fn flesh_glow(p: vec3f, n: vec3f, path: f32, l: Light) -> vec3f {
  let d = l.pos - p; let d2 = max(dot(d, d), 1e-6); let c = dot(n, d) / sqrt(d2);
  // The far side is unseen: part of it always faces the lamp. In front of the terminator the skin's own
  // diffusion already carries this light.
  let enter = (0.45 + 0.55 * sat(-c)) * smoothstep(0.1, -0.15, c);
  return l.rgb / (PI * d2) * enter * flesh_transmittance(path) * FLESH_GAIN;
}

/// Skin diffuse WITHOUT the sss pass, for the cheap path only: per-channel wrap by curvature
/// (after Penner 2011). curvature in 1/m (cheek about 15, nose tip about 80).
/// Never use together with sss.wgsl: the scattering would be counted twice.
fn skin_diffuse_wrapped(s: Surface, l: Light, curvature: f32) -> vec3f {
  let w = clamp(vec3f(0.00367, 0.00137, 0.00068) * curvature, vec3f(0.0), vec3f(0.6));
  let d = l.pos - s.pos;
  let d2 = max(dot(d, d), 1e-8);
  let c = dot(s.nDetail, d / sqrt(d2));
  let wrapped = max((vec3f(c) + w) / ((1.0 + w) * (1.0 + w)), vec3f(0.0));
  return max(l.rgb / (PI * d2) * wrapped, sphere_irradiance(s.pos, s.nDetail, l));
}

fn shade_skin(s: Surface, l: Light) -> Shade {
  var o: Shade;
  let nv = sat(dot(s.n, s.view));
  o.diffuse = sphere_irradiance(s.pos, s.nDetail, l) * (1.0 - fresnel(0.028, nv) * 0.5);
  o.specular = skin_specular(s, l, normalize(mix(s.n, s.nDetail, 0.25)))
             + fuzz(s.pos, s.n, s.view, l, 0.012, 0.35, mix(vec3f(1.0), s.albedo / max(lum(s.albedo), 1e-3), 0.4));
  return o;
}

/// Lips: wetter and tighter than skin (measured m .285 but with a moist film on top).
fn shade_lips(s: Surface, l: Light) -> Shade {
  var o: Shade;
  o.diffuse = sphere_irradiance(s.pos, s.nDetail, l);
  let nShine = normalize(mix(s.n, s.nDetail, 0.25)); /* a webcam blurs lip wrinkles and wet dots into one soft smear */ let film = sphere_ggx(s.pos, nShine, s.view, l, 0.17, 0.022) * (0.15 + 0.35 * s.oil);
  o.specular = sphere_ggx(s.pos, nShine, s.view, l, 0.28, 0.028) + film;
  return o;
}

// ---------------------------------------------------------------- hair

fn hair_g(b: f32, t: f32) -> f32 { return exp(-0.5 * t * t / (b * b)) / (2.5066283 * b); }

/// One fibre's answer to light from L seen from V (Marschner 2003 lobes R, TT, TRT, in the fitted
/// form of Karis 2016). Includes its own cosine: multiply by plain intensity/d^2.
/// `through` 0..1 is how freely light crosses the hair behind (1 at wispy edges); it gates TT.
fn hair_fibre(T: vec3f, L: vec3f, V: vec3f, color: vec3f, rough: f32, area: f32, through: f32) -> vec3f {
  let sl = clamp(dot(T, L), -1.0, 1.0);
  let sv = clamp(dot(T, V), -1.0, 1.0);
  let cd = max(cos(0.5 * abs(asin(sv) - asin(sl))), 0.05);
  let lp = L - sl * T;
  let vp = V - sv * T;
  let cphi = dot(lp, vp) * inverseSqrt(dot(lp, lp) * dot(vp, vp) + 1e-4);
  let ch = sqrt(sat(0.5 + 0.5 * cphi));
  let n1 = 1.19 / cd + 0.36 * cd;
  let shift = 0.035;
  let r2 = rough * rough;
  let c = clamp(color, vec3f(0.002), vec3f(0.99));
  var o = vec3f(0.0);
  { // R: white glint off the outside
    let sa = sin(-2.0 * shift); let ca = cos(-2.0 * shift);
    let sh = 2.0 * sa * (ca * ch * sqrt(1.0 - sv * sv) + sa * sv);
    let m = hair_g(max((area + r2) * 1.41421 * ch, 0.01), sl + sv - sh);
    o += vec3f(m * 0.25 * ch * fresnel(0.0465, sqrt(sat(0.5 + 0.5 * dot(L, V)))));
  }
  { // TT: straight through, the glow of a backlit edge
    let m = hair_g(area + r2 * 0.5, sl + sv - shift);
    let a = 1.0 / n1;
    let h = ch * (1.0 + a * (0.6 - 0.8 * cphi));
    let f = fresnel(0.0465, cd * sqrt(sat(1.0 - h * h)));
    let t = pow(c, vec3f(0.5 * sqrt(max(1.0 - sq(h * a), 0.0)) / cd));
    o += t * (m * exp(-3.65 * cphi - 3.98) * sq(1.0 - f) * through);
  }
  { // TRT: coloured second glint
    let m = hair_g(area + r2 * 2.0, sl + sv - 4.0 * shift);
    let f = fresnel(0.0465, cd * 0.5);
    let t = pow(c, vec3f(0.8 / cd));
    o += t * (m * exp(17.0 * cphi - 16.78) * sq(1.0 - f) * f);
  }
  return o;
}

/// Hair. All of it is in `specular` (never blurred by skin scattering) except the soft many-bounce
/// part, which is in `diffuse` so that the picture's own strands texture it.
fn shade_hair(s: Surface, l: Light) -> Shade {
  var o: Shade;
  let d = l.pos - s.pos;
  let d2 = max(dot(d, d), 1e-8);
  let dist = sqrt(d2);
  let L = d / dist;
  let sure = sat(length(s.strandDir));
  // unknown direction: fall back to "down the head", which is right more often than not
  var T = select(vec3f(0.0, -1.0, 0.0), s.strandDir / max(sure, 1e-4), sure > 0.02);
  T = normalize(T - s.n * dot(T, s.n) + vec3f(1e-5));
  let rough = select(s.roughness, 0.42, s.roughness <= 0.0);
  let area = 0.5 * min(l.radius / dist, 0.5) + 0.12 * (1.0 - sure);
  let through = exp(-s.thickness / 0.012); // half gone after about 8 mm of hair
  let nl = dot(s.n, L);
  let facing = sat((nl + 0.35) / 0.7);
  let e = l.rgb / d2;
  let f = hair_fibre(T, L, s.view, s.albedo, rough, area, through);
  o.specular = e * f * max(facing, through);
  // many bounces between strands
  let nk = normalize(s.view - T * dot(s.view, T));
  let kajiya = sat((dot(normalize(nk + s.n), L) + 1.0) * 0.25);
  o.diffuse = e / PI * (kajiya * max(facing, 0.6 * through));
  return o;
}

// ---------------------------------------------------------------- eyes

struct EyePoint { pos: vec3f, n: vec3f, cornea: f32 }

/// Where the view ray through this pixel really meets the eye, and the surface direction there.
/// iris: centre of the iris ring (limbus) in metres; gaze: unit direction the eye looks (towards
/// the viewer it is about +z). Adult anatomy: limbus radius 5.9 mm, corneal sphere 7.8 mm, eyeball
/// 12 mm. The bulging cornea is what puts the glint in the right place and makes it move correctly.
fn eye_point(s: Surface, iris: vec3f, gaze: vec3f) -> EyePoint {
  let rL = 0.0059; let rC = 0.0078; let rE = 0.0120;
  let cc = iris - gaze * sqrt(rC * rC - rL * rL);
  let ce = iris - gaze * sqrt(rE * rE - rL * rL);
  let dir = -s.view;
  let org = s.pos - dir * 0.05;
  var o = EyePoint(s.pos, s.n, 0.0);
  let oc = org - ce;
  let b = dot(oc, dir);
  let h = b * b - dot(oc, oc) + rE * rE;
  if (h > 0.0) {
    o.pos = org + dir * (-b - sqrt(h));
    o.n = normalize(o.pos - ce);
  }
  let ok = org - cc;
  let bk = dot(ok, dir);
  let hk = bk * bk - dot(ok, ok) + rC * rC;
  if (hk > 0.0) {
    let p = org + dir * (-bk - sqrt(hk));
    let ahead = dot(p - iris, gaze);
    let k = smoothstep(-0.0004, 0.0004, ahead);
    o.pos = mix(o.pos, p, k);
    o.n = normalize(mix(o.n, normalize(p - cc), k)); // soft limbus, as in a real eye
    o.cornea = k;
  }
  return o;
}

/// Wet eye. Call eye_point first when the iris is known; otherwise pass EyePoint(s.pos, s.n, 0).
fn shade_eye(s: Surface, l: Light, e: EyePoint) -> Shade {
  var o: Shade;
  // sclera: white, strongly scattering, shaded by the lids at its corners
  let nd = normalize(mix(e.n, s.view, 0.35));
  let scl = sphere_irradiance(e.pos, nd, l);
  // iris: a shallow bowl behind the cornea, lit most on the side AWAY from the lamp (caustic)
  let L = normalize(l.pos - e.pos);
  let across = dot(normalize(e.n - s.view * dot(e.n, s.view) + vec3f(1e-5)), L);
  let ir = sphere_irradiance(e.pos, s.view, l) * (1.0 - 0.45 * across);
  o.diffuse = mix(scl, ir, e.cornea) * 0.85;
  let R = mix(0.012, 0.0078, e.cornea);
  let spread = 3.5 * max(s.px, 5e-5) / R + mix(0.10, 0.015, e.cornea); // tear film; sclera is bumpier
  o.specular = sphere_mirror(e.pos, e.n, s.view, l, 0.021, spread) * mix(0.15, 1.0, smoothstep(0.85, 1.0, e.cornea)); // the soft limbus sweeps through the mirror angle once more and drew a second dot
  return o;
}

// ---------------------------------------------------------------- glasses, teeth, cloth, room

/// Normal of a spectacle lens at p: a slice of a big sphere (front radius about 0.13 m).
fn lens_normal(p: vec3f, lensCentre: vec3f, axis: vec3f) -> vec3f {
  let R = 0.13;
  return normalize(p - (lensCentre - axis * R));
}

/// Lens: two mirror images of the lamp, front and back face, tinted by the anti-glare coat.
/// coat 0 = bare plastic, 1 = modern coating (about a quarter of the reflection, green-violet).
fn shade_lens(s: Surface, l: Light, nLens: vec3f, coat: f32) -> Shade {
  var o: Shade;
  let spread = 2.0 * max(s.px, 5e-5) / 0.13 + 0.004;
  let tint = mix(vec3f(1.0), vec3f(0.20, 0.32, 0.27), coat);
  let front = sphere_mirror(s.pos, nLens, s.view, l, 0.04, spread);
  let nBack = normalize(nLens + (nLens - s.view * dot(nLens, s.view)) * 0.12);
  let back = sphere_mirror(s.pos, nBack, s.view, l, 0.036, spread);
  o.specular = (front + back) * tint;
  return o;
}

/// Frame: glossy plastic or metal read from how dark the picture shows it.
fn shade_frame(s: Surface, l: Light) -> Shade {
  var o: Shade;
  let r = select(s.roughness, 0.35, s.roughness <= 0.0);
  o.diffuse = sphere_irradiance(s.pos, s.nDetail, l);
  o.specular = sphere_ggx(s.pos, s.nDetail, s.view, l, r * r, 0.05);
  return o;
}

fn shade_teeth(s: Surface, l: Light) -> Shade {
  var o: Shade;
  o.diffuse = sphere_irradiance(s.pos, normalize(mix(s.nDetail, s.view, 0.25)), l) * 0.8;
  o.specular = sphere_ggx(s.pos, normalize(mix(s.n, s.nDetail, 0.25)), s.view, l, 0.2, 0.05) * 0.6;
  return o;
}

/// Cloth: matt body, almost no mirror shine, a soft velvet edge in the cloth's own colour.
fn shade_cloth(s: Surface, l: Light) -> Shade {
  var o: Shade;
  o.diffuse = sphere_irradiance(s.pos, s.nDetail, l);
  let tint = mix(sqrt(max(s.albedo, vec3f(0.0))), vec3f(0.6), 0.25);
  o.specular = fuzz(s.pos, s.nDetail, s.view, l, 0.025, 0.1, tint)
             + sphere_ggx(s.pos, s.nDetail, s.view, l, 0.55, 0.03) * 0.2; // knit and cotton in the exact pictures shine far less than velvet
  return o;
}

/// Walls, desk, chairs: a plain dielectric. roughness 0 means "unknown", read as painted wall.
fn shade_room(s: Surface, l: Light) -> Shade {
  var o: Shade;
  let r = select(s.roughness, 0.75, s.roughness <= 0.0);
  o.diffuse = sphere_irradiance(s.pos, s.nDetail, l);
  o.specular = sphere_ggx(s.pos, s.nDetail, s.view, l, max(r * r, 0.02), 0.04);
  return o;
}

/// One lamp on one surface. Eyes and lenses use the plain normal here; when iris or lens position is
/// known, call shade_eye(s, l, eye_point(...)) or shade_lens(...) instead.
fn shade(s: Surface, l: Light) -> Shade {
  switch (s.part) {
    case 1u, 8u: { return shade_skin(s, l); }
    case 2u: { return shade_hair(s, l); }
    case 3u: { return shade_eye(s, l, EyePoint(s.pos, s.n, 0.0)); }
    case 4u: { return shade_lips(s, l); }
    case 5u: { return shade_cloth(s, l); }
    case 6u: { return shade_frame(s, l); }
    case 7u: { return shade_teeth(s, l); }
    default: { return shade_room(s, l); }
  }
}
