// Where spectacle lenses sit, from the pose of the face.
const EYE_TO_LENS = 0.018; // iris to the middle of the lens: 3 mm of eye, 14 of air, 1 of lens
struct LensPlane { on: bool, o: vec3f, n: vec3f, x: vec3f, y: vec3f }
fn lensPlane(F: Frame) -> LensPlane {
  if (F.faceO.w <= 0.0 || F.iris[0].w < 0.5 || F.iris[1].w < 0.5) { return LensPlane(false, vec3f(0), vec3f(0, 0, 1), vec3f(1, 0, 0), vec3f(0, 1, 0)); }
  let x = normalize(F.faceX.xyz); let up = normalize(F.faceY.xyz - x * dot(F.faceY.xyz, x)); let f = cross(x, up);
  let n = normalize(f - 0.12 * up); // lenses lean in at the bottom by about 7 degrees
  return LensPlane(true, 0.5 * (F.iris[0].xyz + F.iris[1].xyz) + f * EYE_TO_LENS, n, x, cross(n, x));
}
