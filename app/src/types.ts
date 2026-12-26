// Contracts between the parts of the live app. The lead owns this file.
import type { Face, Inputs, Lamp, Prop } from '../../engine/engine.ts';
export type { Face, Inputs, Lamp, Prop };
export type V3 = [number, number, number];

/** One understood camera frame. All textures belong to the SAME frame (picture and geometry never drift apart). */
export interface Seen {
  id: number;            // grows by one per new frame; unchanged = nothing new
  time: number;          // ms, performance.now() of the camera frame
  width: number; height: number; fovY: number;
  inputs: Inputs;        // valid until the next call to latest()
  face?: Face;
  person: boolean;       // false when nobody is there
  /** Small CPU copies for the room and the physics. depth in metres, row-major. */
  cpu?: { w: number; h: number; depth: Float32Array; roomDepth: Float32Array; roomKnown: Uint8Array; alpha: Uint8Array };
}
/** app/src/perception/instant.ts exports `createPerception(device): Promise<Perception>` */
export interface Perception {
  start(video: HTMLVideoElement): void;
  latest(): Seen | null; // never blocks
  progress: number;      // 0..1 while models load
  label: string;         // what is loading, plain words
  stats(): Record<string, number>;
  stop(): void;
}
/** app/src/hands/index.ts exports `createHands(): Promise<Hands>`; runs on its own clock. */
export interface HandState {
  side: 'left' | 'right'; visible: boolean; confidence: number;
  joints: V3[];          // 21, camera-space metres, filtered
  pinch: number; fist: number; // 0..1
  grab: V3;              // where a held thing sits
  velocity: V3;
}
export interface Hands { start(video: HTMLVideoElement, fovY: number): void; update(now: number): HandState[]; stop(): void }
/** app/src/physics/index.ts exports `createWorld(): Promise<World>` */
export type BallKind = 'rubber' | 'steel' | 'pingpong' | 'water' | 'glass' | 'filament';
export interface World {
  setRoom(seen: Seen): void; setBody(s: Seen): void;              // called when the room estimate improves
  setOrb(pos: V3): void;                  // the light also takes part: it can be grabbed
  orb(): { pos: V3; held: boolean };
  spawn(kind: BallKind, pos?: V3): number;
  step(dt: number, hands: HandState[]): void;
  props(): Prop[];                        // what to draw
  orbs(): { pos: V3; rgb: V3; radius: number }[]; // filament orbs also give light
  drag(id: 'orb' | number, to: V3 | null): void;  // mouse
  clear(): void;
  planes(): { name: string; point: V3; normal: V3; polygon: V3[] }[];
  on(event: 'hit' | 'break' | 'grab' | 'throw', f: (e: { kind: BallKind; surface: string; speed: number; pos: V3 }) => void): void;
}
