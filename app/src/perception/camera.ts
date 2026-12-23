// Watches the camera feed. Under heavy load two things have been seen: the browser stops calling back although pictures still come
// (ask again), and the feed itself dies although its track says "live": its count of pictures stands still. Only then is the camera
// opened again, and only while the person still has it switched on. In every other case it stays off until they click.
export interface Keeper { /** Call it for every picture that arrives. */ heard(): void; stop(): void; restarts: number; reopened: number }
const TRIES = 3;
export function keepCamera(v: HTMLVideoElement, listen: () => void, ask: (again: () => void) => void): Keeper {
  let feed = v.srcObject as MediaStream | null, may = !document.hidden, over = false, asked = false, busy = false, tries = 0, last = performance.now(), count = -1;
  const me: Keeper = { heard: () => { last = performance.now(); }, stop() { over = true; clearInterval(timer); removeEventListener('pagehide', hid); document.removeEventListener('visibilitychange', hid); }, restarts: 0, reopened: 0 };
  // Hiding the page takes the permission to reopen away for good: only a click gives it back.
  const hid = () => { if (document.hidden) may = false; last = performance.now(); }; document.addEventListener('visibilitychange', hid); addEventListener('pagehide', hid);
  // "ended" comes only from outside (unplugged, or permission withdrawn), never from our own stop(). The page has its own words for it.
  const follow = (s: MediaStream | null) => s?.getVideoTracks()[0]?.addEventListener('ended', () => { if (s === feed) me.stop(); }); follow(feed);
  const mine = () => !over && v.srcObject === feed; // another picture source was chosen: hands off
  function halt() { if (!mine() || asked) return; asked = true; feed?.getTracks().forEach(t => t.stop()); ask(() => { if (busy || !mine()) return; asked = false; tries = 0; may = !document.hidden; open(true); }); }
  async function open(clicked = false) {
    const was = feed?.getVideoTracks()[0]; if (!was || busy) return; busy = true; tries++;
    try {
      if (!clicked && (await navigator.permissions.query({ name: 'camera' as PermissionName })).state !== 'granted') may = false;
      if (!mine()) return; if (!may) return halt();
      was.stop(); const now = await navigator.mediaDevices.getUserMedia({ video: was.getConstraints(), audio: false });
      if (!mine() || !may) { now.getTracks().forEach(t => t.stop()); return halt(); }
      now.getVideoTracks()[0].onended = was.onended; if ((globalThis as any).camera === feed) (globalThis as any).camera = now; feed = now; follow(now); v.srcObject = now; await v.play(); me.reopened++; listen();
    } catch (e: any) { console.warn('camera', e?.name, e?.message); if (['NotAllowedError', 'NotFoundError', 'SecurityError'].includes(e?.name)) halt(); }
    finally { busy = false; count = -1; last = performance.now(); }
  }
  const timer = setInterval(() => {
    if (!mine()) return me.stop(); if (document.hidden || asked || busy || performance.now() - last < 1500) return; last = performance.now(); me.restarts++;
    const n = v.getVideoPlaybackQuality().totalVideoFrames, still = n === count; count = n; console.warn(`camera pictures stopped: at ${v.currentTime.toFixed(1)} s, ready ${v.readyState}, ${n} pictures${still ? ', the feed stands still' : ''}`);
    if (!still) { if (v.paused) v.play().catch(() => {}); listen(); } else if (!may || tries >= TRIES) halt(); else open();
  }, 500);
  return me;
}
