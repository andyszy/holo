/**
 * The island's ambience, synthesised with the Web Audio API: surf, wind,
 * leaves under the monkeypod, footsteps, the world heard from under water, and
 * crickets after dusk. There are no audio files. Every sound is filtered noise
 * or a plain oscillator, built once in `start()` and steered from `update()`
 * with AudioParam automation.
 *
 * The noise comes from a few buffers filled once from a seeded PRNG. Surf
 * breaks and gusts are functions of world time and position, the same ones the
 * renderer uses (the swash in water.ts, gustAtCpu in objects/wind.ts), so two
 * people standing together hear the same wave break and the same gust, and
 * both match what they see.
 *
 * The level maths lives in pure exported functions so it can be tested without
 * audio. Nothing here reads the wall clock or unseeded randomness.
 */
import { swashPhase } from "./ocean/swash";
import { mulberry32 } from "./prng";

export interface SoundFrame {
  /** World time, seconds. */
  time: number;
  /** Fraction of the day, 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. */
  dayPhase: number;
  /** Eye position, metres. Sea level is y = 0. */
  x: number;
  y: number;
  z: number;
  /** Heading, radians, as Walker.yaw (forward is (-sin yaw, -cos yaw) in x,z). */
  yaw: number;
  /** Ground height under the walker (negative under the sea). */
  ground: number;
  swimming: boolean;
  /** Feet on the ground (false in the air and when swimming). */
  grounded: boolean;
  /** 0 above the surface .. 1 fully under it. */
  underwater: number;
}

/** The sound's four sliders, each 0 to 1. `all` scales the other three. */
export interface SoundLevels {
  all: number;
  /** The sea, the wind, leaves, crickets and the water over your head. */
  ambience: number;
  footsteps: number;
  /** The interface's own small sounds. */
  interface: number;
}

/** The interface's sounds: chrome opening, the drawer sliding, a build landing. */
export type InterfaceSound = "tick" | "slide" | "chime";

/** Peak gains of the interface's sounds, before the master's headroom. Faint on purpose. */
const UI_GAIN = { tick: 0.1, slide: 0.12, chime: 0.16 };

export interface SoundOptions {
  groundHeight: (x: number, z: number) => number;
  seed: number;
  /** For tests: build on this context instead of making an AudioContext. */
  context?: BaseAudioContext;
}

// Mirrors of world constants, kept here so this module needs nothing from three.
/** The monkeypod's trunk (island.ts MONKEYPOD_SITE). */
const TREE_X = 8;
const TREE_Z = 37;
/** Leaves overhead out to the canopy's edge, fading out by about 26 m. */
const CANOPY_FULL = 17;
const CANOPY_GONE = 26;
/** The wind's heading and gust front speed (objects/wind.ts). */
const WIND_HEADING_X = -0.924;
const WIND_HEADING_Z = 0.383;
const GUST_SPEED = 5.5;
/** Roughly the island's summit height above the sea, metres. */
const SUMMIT = 14;
/** Grass grows from about here up (grass.ts plants from 0.84 m, thickening by 1.5 m). */
const GRASS_LINE = 1.5;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Gust strength in [0.35, 1.25], the same formula as gustAtCpu in objects/wind.ts. */
export function gustAt(x: number, z: number, t: number): number {
  const along = x * WIND_HEADING_X + z * WIND_HEADING_Z;
  const across = -x * WIND_HEADING_Z + z * WIND_HEADING_X;
  const s = t - along / GUST_SPEED;
  const g =
    Math.sin(s * 0.31 + across * 0.021) * 0.5 +
    Math.sin(s * 0.83 + across * 0.057 + 1.7) * 0.3 +
    Math.sin(s * 2.1 + across * 0.13 + 4.1) * 0.2;
  return g * 0.45 + 0.8;
}

/**
 * Phase of the shore swash at (x, z), radians in [0, 2pi): the renderer's own
 * wave (ocean/swash.ts), an eight-second cycle whose crest sweeps along the
 * coast. The water's edge is lowest at pi and highest at 0; it rushes up the
 * sand on (pi, 2pi), quickly, and drains on (0, pi), slowly.
 */
export { swashPhase };

export interface BreakShape {
  /** 0..1, the wave tumbling over (the renderer's breaker, strongest near pi). */
  crash: number;
  /** 0..1, the run-up rushing up the sand as the edge rises (pi to 2pi). */
  rush: number;
  /** 0..1, the backwash drawing down the sand as the edge falls (0 to pi). */
  draw: number;
}

/** How one break sounds at a given swash phase. */
export function breakShape(phase: number, out: BreakShape): BreakShape {
  const c = -Math.cos(phase - 0.35);
  out.crash = c > 0 ? c * c * c : 0;
  const s = Math.sin(phase);
  out.rush = s < 0 ? s * s : 0;
  out.draw = s > 0 ? Math.pow(s, 3) * smooth(0.2, 1.2, phase) : 0;
  return out;
}

export type Ground = "sand" | "grass" | "wet" | "swim";

/** What the feet are on, from the ground height (grass is planted from about 1.5 m). */
export function groundAt(ground: number, swimming: boolean): Ground {
  if (swimming) return "swim";
  if (ground < 0.05) return "wet";
  if (ground < GRASS_LINE) return "sand";
  return "grass";
}

/** Stride length for footsteps at a horizontal speed, metres. Swimming strokes are longer. */
export function strideFor(speed: number, swimming: boolean): number {
  if (swimming) return 1.5;
  return 0.75 + 0.4 * smooth(2.2, 4.5, speed);
}

export interface Levels {
  /** The continuous low wash of the surf. */
  surfBed: number;
  /** The individual breaks. */
  surfBreak: number;
  /** How bright the surf is: high near the edge, dull from far away. */
  surfBright: number;
  /** The wind's low rush. */
  windRush: number;
  /** The wind's high hiss. */
  windHiss: number;
  /** Leaves moving overhead under the monkeypod. */
  leaves: number;
  /** Crickets inland at night. */
  crickets: number;
  /** The muffled roar under water. */
  roar: number;
  /** How open the world above the water sounds, 1 in air, 0 under water. */
  air: number;
}

export function emptyLevels(): Levels {
  return { surfBed: 0, surfBreak: 0, surfBright: 0, windRush: 0, windHiss: 0, leaves: 0, crickets: 0, roar: 0, air: 1 };
}

/** 1 at night, 0 by day, easing through dusk and dawn. */
export function nightness(dayPhase: number): number {
  const p = dayPhase - Math.floor(dayPhase);
  return 1 - smooth(0.2, 0.27, p) * (1 - smooth(0.76, 0.82, p));
}

/**
 * How loud each layer is (0..1) for a frame, given the distance to the nearest
 * shoreline in metres and the gust at the listener. Writes into `out`.
 */
export function layerLevels(f: SoundFrame, shoreDistance: number, gust: number, out: Levels): Levels {
  const under = clamp01(f.underwater);
  const air = 1 - under;
  const elev = clamp01(Math.max(f.ground, 0) / SUMMIT);
  const shore = Math.max(0, shoreDistance);
  const g = clamp01((gust - 0.35) / 0.9);

  // Surf: a bed that carries far, breaks that belong to the water's edge.
  out.surfBed = clamp01((0.18 + 0.82 * Math.exp(-shore / 28)) * (1 - 0.5 * elev));
  out.surfBreak = clamp01(Math.exp(-Math.max(0, shore - 3) / 14) * (1 - 0.6 * elev));
  out.surfBright = clamp01(Math.exp(-shore / 22) * (1 - 0.7 * elev) * air);

  // Wind: a soft, gusty hiss low down, a steadier and fuller rush up high.
  const steady = smooth(0.25, 1, elev);
  const felt = g * (1 - 0.75 * steady) + 0.6 * 0.75 * steady;
  out.windRush = clamp01((0.12 + 0.88 * smooth(0.05, 0.95, elev)) * (0.5 + 0.5 * felt)) * (1 - 0.5 * under);
  out.windHiss = clamp01((0.3 + 0.7 * smooth(0, 1, elev)) * (0.35 + 0.65 * felt)) * air;

  // Leaves overhead under the monkeypod, stirring with the gusts.
  const d = Math.hypot(f.x - TREE_X, f.z - TREE_Z);
  const canopy = 1 - smooth(CANOPY_FULL, CANOPY_GONE, d);
  out.leaves = clamp01(canopy * (0.3 + 0.7 * g)) * air;

  // Crickets: only after dusk, only inland, never out at sea.
  const inland = smooth(GRASS_LINE + 0.3, 3.2, f.ground) * (f.swimming ? 0 : 1);
  out.crickets = clamp01(nightness(f.dayPhase) * inland) * air;

  out.roar = under;
  out.air = air;
  return out;
}

// ---------------------------------------------------------------------------
// Noise buffers

/** Fill `data` with white noise, then scale it to the given RMS. */
function normalise(data: Float32Array, rms: number) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i]! * data[i]!;
  const k = rms / Math.sqrt(sum / data.length || 1);
  for (let i = 0; i < data.length; i++) data[i]! *= k;
}

type Fill = (data: Float32Array, rand: () => number, rate: number) => void;

const white: Fill = (data, rand) => {
  for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;
};

/** Pink noise (Paul Kellet's filter): even energy per octave, like surf and wind. */
const pink: Fill = (data, rand) => {
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < data.length; i++) {
    const w = rand() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    data[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
  }
};

/** Brown noise: a leaky random walk, deep and rumbling. */
const brown: Fill = (data, rand) => {
  let v = 0;
  for (let i = 0; i < data.length; i++) {
    v = v * 0.996 + (rand() * 2 - 1) * 0.06;
    data[i] = v;
  }
};

/** Gritty noise: white noise chopped into tiny random grains, like sand underfoot. */
const grit: Fill = (data, rand, rate) => {
  let amp = 0;
  let left = 0;
  for (let i = 0; i < data.length; i++) {
    if (left-- <= 0) {
      left = Math.floor(rate * (0.0008 + rand() * 0.004));
      const r = rand();
      amp = r * r * r * r;
    }
    data[i] = (rand() * 2 - 1) * amp;
  }
};

/** A slow random control signal in about [-1, 1], for leaves and gust flutter. */
const flutter: Fill = (data, rand, rate) => {
  const k = 1 - Math.exp((-2 * Math.PI * 7) / rate);
  let a = 0, b = 0;
  for (let i = 0; i < data.length; i++) {
    a += ((rand() * 2 - 1) - a) * k;
    b += (a - b) * k;
    data[i] = b;
  }
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]!));
  for (let i = 0; i < data.length; i++) data[i]! /= peak || 1;
};

/** A cricket's song as a gain envelope: bursts of three to five pulses with rests. */
const chirps: Fill = (data, rand, rate) => {
  data.fill(0);
  let t = rand() * 0.3;
  const length = data.length / rate;
  while (t < length - 0.4) {
    const pulses = 3 + Math.floor(rand() * 3);
    for (let p = 0; p < pulses; p++) {
      const start = Math.floor((t + p * 0.034) * rate);
      const n = Math.floor(0.022 * rate);
      for (let i = 0; i < n && start + i < data.length; i++) {
        data[start + i] = Math.sin((Math.PI * i) / n) ** 2;
      }
    }
    t += pulses * 0.034 + 0.25 + rand() * 0.5;
  }
};

function makeBuffer(ctx: BaseAudioContext, seconds: number, channels: number, fill: Fill, rand: () => number, rms: number | null) {
  const buffer = ctx.createBuffer(channels, Math.floor(seconds * ctx.sampleRate), ctx.sampleRate);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    fill(data, rand, ctx.sampleRate);
    if (rms !== null) normalise(data, rms);
  }
  return buffer;
}

// ---------------------------------------------------------------------------
// The graph

/** Overall headroom: the sum of every layer at full stays well under clipping. */
const MASTER = 0.45;
/** Each layer's gain at level 1, tuned with scripts/sound-check.mjs. */
const GAIN = {
  surfBed: 0.55,
  surfBreak: 1.0,
  reef: 0.35,
  windRush: 0.9,
  windHiss: 0.12,
  leaves: 0.5,
  crickets: 0.07,
  roar: 0.4,
  splash: 0.7,
  step: 0.8,
  thud: 1.0,
} as const;

/** Offsets of the three break voices around the nearest shore, radians. */
const VOICE_ANGLES = [0, -0.9, 0.9] as const;
const VOICE_WEIGHTS = [1, 0.55, 0.55] as const;
/** Ring radii for finding the shore, metres; one ring is sampled per refresh. */
const RING_RADII = [2, 4, 8, 14, 24, 40, 64, 96] as const;
const RING_DIRECTIONS = 16;
/** Param updates and ring samples run at this rate, not every frame. */
const STEER_INTERVAL = 1 / 30;
const RING_INTERVAL = 1 / 32;

interface Voice {
  filter: BiquadFilterNode;
  gain: GainNode;
  pan: StereoPannerNode;
}

interface StepChain {
  filter: BiquadFilterNode;
  gain: GainNode;
}

export const dialogueVolume = { muted: false, level: 1 };

export class IslandSound {
  private readonly options: SoundOptions;
  private ctx: BaseAudioContext | null = null;
  private ownsContext = false;
  private built = false;
  private muted = false;
  private disposed = false;

  private master!: GainNode;
  private fade!: GainNode;
  private airFilter!: BiquadFilterNode;
  private airGain!: GainNode;
  private sources: AudioScheduledSourceNode[] = [];

  private bedFilter!: BiquadFilterNode;
  private bedGain!: GainNode;
  private bedPan!: StereoPannerNode;
  private voices: Voice[] = [];
  private reefGain!: GainNode;
  private windRushGain!: GainNode;
  private windRushFilter!: BiquadFilterNode;
  private windHissGain!: GainNode;
  private windHissFilter!: BiquadFilterNode;
  private windPan!: StereoPannerNode;
  private leavesGain!: GainNode;
  private cricketGain!: GainNode;
  private roarGain!: GainNode;
  private splashGain!: GainNode;
  private splashFilter!: BiquadFilterNode;
  private grit!: StepChain;
  private soft!: StepChain;
  private thud!: GainNode;
  private ambience!: GainNode;
  /** The roar and the splash, which are heard through the water and skip the air filter. */
  private ambienceWet!: GainNode;
  private steps!: GainNode;
  private ui!: GainNode;
  private noise: AudioBuffer | null = null;
  /** The sliders' levels, kept from before the graph is built. */
  private readonly wanted: SoundLevels = { all: 1, ambience: 1, footsteps: 1, interface: 1 };

  private readonly levels = emptyLevels();
  private readonly shape: BreakShape = { crash: 0, rush: 0, draw: 0 };
  private readonly stepRand: () => number;

  // Shore finding: for each direction, the nearest ring radius where the
  // ground crosses the waterline (land to sea or sea to land).
  private readonly crossing = new Float32Array(RING_DIRECTIONS).fill(Infinity);
  private readonly pending = new Float32Array(RING_DIRECTIONS).fill(Infinity);
  private ring = 0;
  private ringClock = 0;
  private shoreDistance = 200;
  private shoreDirX = 0;
  private shoreDirZ = 1;

  private steerClock = 0;
  private lastX = NaN;
  private lastZ = NaN;
  private speed = 0;
  private strideLeft = 0.4;
  private airTime = 0;
  private wasGrounded = true;
  private wasUnder = false;

  constructor(options: SoundOptions) {
    this.options = options;
    this.stepRand = mulberry32(options.seed ^ 0x5e1f);
  }

  /** True once the context is running. */
  get running(): boolean {
    return this.ctx !== null && this.ctx.state === "running";
  }

  /** Start or resume audio. Call from inside a click or key press. Safe to call repeatedly. */
  start(): void {
    if (this.disposed) return;
    if (!this.ctx) {
      if (this.options.context) {
        this.ctx = this.options.context;
      } else {
        const Ctor = typeof AudioContext !== "undefined" ? AudioContext : null;
        if (!Ctor) return;
        this.ctx = new Ctor({ latencyHint: "playback" });
        this.ownsContext = true;
      }
    }
    if (!this.built) this.build(this.ctx);
    const ctx = this.ctx;
    if (typeof AudioContext !== "undefined" && ctx instanceof AudioContext && ctx.state === "suspended") void ctx.resume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    dialogueVolume.muted = muted;
    if (!this.built || !this.ctx) return;
    this.fade.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.075);
  }

  /** Set the four sliders, each 0 to 1. `all` scales the other three. */
  setLevels(levels: SoundLevels): void {
    const unit = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1);
    this.wanted.all = unit(levels.all);
    dialogueVolume.level = this.wanted.all;
    this.wanted.ambience = unit(levels.ambience);
    this.wanted.footsteps = unit(levels.footsteps);
    this.wanted.interface = unit(levels.interface);
    if (!this.built || !this.ctx) return;
    const now = this.ctx.currentTime;
    // A slider is linear under the hand; squaring it makes the middle sound like half.
    const ease = (v: number) => v * v;
    this.master.gain.setTargetAtTime(MASTER * ease(this.wanted.all), now, 0.05);
    this.ambience.gain.setTargetAtTime(ease(this.wanted.ambience), now, 0.05);
    this.ambienceWet.gain.setTargetAtTime(ease(this.wanted.ambience), now, 0.05);
    this.steps.gain.setTargetAtTime(ease(this.wanted.footsteps), now, 0.05);
    this.ui.gain.setTargetAtTime(ease(this.wanted.interface), now, 0.05);
  }

  /**
   * One of the interface's sounds, kept faint: a short glassy tick when chrome
   * opens, a soft slide for the drawer, one warm chime when a build lands.
   * Silent until sound is running.
   */
  play(sound: InterfaceSound): void {
    const ctx = this.ctx;
    if (!this.built || !ctx || !this.running) return;
    const t = ctx.currentTime + 0.005;
    const tone = (frequency: number, peak: number, seconds: number, glideTo?: number) => {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(frequency, t);
      if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t + seconds);
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
      osc.connect(env).connect(this.ui);
      osc.start(t);
      osc.stop(t + seconds + 0.05);
      osc.onended = () => env.disconnect();
    };
    if (sound === "tick") {
      tone(2350, UI_GAIN.tick, 0.07, 1900);
      tone(4700, UI_GAIN.tick * 0.35, 0.04);
    } else if (sound === "chime") {
      // A fifth and its octave over the root, each a little later and quieter.
      tone(523.25, UI_GAIN.chime, 1.6);
      tone(783.99, UI_GAIN.chime * 0.6, 1.3);
      tone(1046.5, UI_GAIN.chime * 0.35, 1.0);
    } else if (this.noise) {
      // The slide: a breath of noise whose pitch rises as the drawer comes out.
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const band = ctx.createBiquadFilter();
      band.type = "bandpass";
      band.Q.value = 1.2;
      band.frequency.setValueAtTime(500, t);
      band.frequency.exponentialRampToValueAtTime(1700, t + 0.2);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(UI_GAIN.slide, t + 0.05);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      src.connect(band).connect(env).connect(this.ui);
      src.start(t, 0.3);
      src.stop(t + 0.3);
      src.onended = () => env.disconnect();
    }
  }

  /**
   * Pause while the page is out of sight and carry on when it is back. A hidden
   * tab draws no frames, so nothing would steer the sound and it would hold
   * one moment of surf for as long as the tab stayed open.
   */
  setAway(away: boolean): void {
    const ctx = this.ctx;
    if (!this.built || !ctx || typeof AudioContext === "undefined" || !(ctx instanceof AudioContext)) return;
    if (away && ctx.state === "running") void ctx.suspend();
    else if (!away && ctx.state === "suspended") void ctx.resume();
  }

  /** Steer every layer from this frame's state. dt in seconds. */
  update(frame: SoundFrame, dt: number): void {
    if (!this.built || !this.ctx) return;
    const now = this.ctx.currentTime;
    const step = Math.max(0, Math.min(dt, 0.25));

    this.findShore(frame, step);
    this.footsteps(frame, step, now);
    this.surface(frame, now);

    this.steerClock -= step;
    if (this.steerClock > 0) return;
    this.steerClock = STEER_INTERVAL;
    this.steer(frame, now);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // Already stopped.
      }
      s.disconnect();
    }
    this.sources = [];
    if (this.built) this.master.disconnect();
    if (this.ownsContext && this.ctx) void (this.ctx as AudioContext).close();
    this.ctx = null;
  }

  // -------------------------------------------------------------------------

  private build(ctx: BaseAudioContext) {
    const rand = mulberry32(this.options.seed ^ 0xa0d10);
    const pinkBuf = makeBuffer(ctx, 4.3, 2, pink, rand, 0.2);
    const brownBuf = makeBuffer(ctx, 5.1, 2, brown, rand, 0.2);
    const whiteBuf = makeBuffer(ctx, 3.7, 2, white, rand, 0.2);
    const gritBuf = makeBuffer(ctx, 2.9, 1, grit, rand, 0.2);
    const flutterBuf = makeBuffer(ctx, 6.7, 1, flutter, rand, null);
    const chirpA = makeBuffer(ctx, 3.1, 1, chirps, rand, null);
    const chirpB = makeBuffer(ctx, 4.3, 1, chirps, rand, null);
    const t0 = ctx.currentTime;

    const loop = (buffer: AudioBuffer, offset: number, rate = 1) => {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      s.playbackRate.value = rate;
      s.start(t0, offset % buffer.duration);
      this.sources.push(s);
      return s;
    };
    const filter = (type: BiquadFilterType, frequency: number, q = 0.707) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = frequency;
      f.Q.value = q;
      return f;
    };
    const gain = (value: number) => {
      const g = ctx.createGain();
      g.gain.value = value;
      return g;
    };
    const pan = () => ctx.createStereoPanner();

    // Master: a fade for start and mute, then a gentle limiter.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.25;
    this.master = gain(MASTER);
    this.fade = gain(0);
    this.master.connect(this.fade).connect(limiter).connect(ctx.destination);
    this.fade.gain.setValueAtTime(0, t0);
    this.fade.gain.setTargetAtTime(this.muted ? 0 : 1, t0, 0.5);

    // Everything heard through the air passes this filter, which closes under water.
    this.airFilter = filter("lowpass", 20000, 0.5);
    this.airGain = gain(1);
    this.airFilter.connect(this.airGain).connect(this.master);
    // The sliders: the island's own sounds on one bus, footsteps on another,
    // and the interface's on a third that skips the air and the water.
    this.ambience = gain(1);
    this.ambienceWet = gain(1);
    this.steps = gain(1);
    this.ui = gain(1);
    this.ambience.connect(this.airFilter);
    this.ambienceWet.connect(this.master);
    this.steps.connect(this.airFilter);
    this.ui.connect(this.master);
    this.noise = whiteBuf;
    const air = this.ambience;
    const feet = this.steps;

    // Surf bed: brown noise, low and continuous, panned toward the shore.
    this.bedFilter = filter("lowpass", 420, 0.5);
    this.bedGain = gain(0);
    this.bedPan = pan();
    loop(brownBuf, 0.7).connect(this.bedFilter).connect(this.bedGain).connect(this.bedPan).connect(air);

    // Three breaks along the nearest stretch of shore, each phased to the swash where it is.
    for (let i = 0; i < VOICE_ANGLES.length; i++) {
      const v: Voice = { filter: filter("lowpass", 600, 0.6), gain: gain(0), pan: pan() };
      loop(pinkBuf, 0.9 + i * 1.37).connect(v.filter).connect(v.gain).connect(v.pan).connect(air);
      this.voices.push(v);
    }

    // A distant reef rumble on its own slow swell, under everything.
    this.reefGain = gain(0);
    loop(brownBuf, 2.9, 0.8).connect(filter("lowpass", 160, 0.5)).connect(this.reefGain).connect(air);

    // Wind: a low rush and a high hiss, both stirred by a slow flutter.
    this.windPan = pan();
    this.windPan.connect(air);
    this.windRushFilter = filter("bandpass", 500, 0.5);
    this.windRushGain = gain(0);
    loop(pinkBuf, 2.2, 0.93).connect(this.windRushFilter).connect(this.windRushGain).connect(this.windPan);
    this.windHissFilter = filter("bandpass", 2600, 0.6);
    this.windHissGain = gain(0);
    const hissFlutter = gain(1);
    loop(whiteBuf, 0.3).connect(this.windHissFilter).connect(hissFlutter).connect(this.windHissGain).connect(this.windPan);
    const windDepth = gain(0.3);
    loop(flutterBuf, 0.1, 0.35).connect(windDepth).connect(hissFlutter.gain);

    // Leaves: bright noise in quick, uneven flurries.
    const leafFlutter = gain(0.55);
    this.leavesGain = gain(0);
    loop(whiteBuf, 1.9)
      .connect(filter("highpass", 2200, 0.5))
      .connect(filter("peaking", 5200, 0.8))
      .connect(leafFlutter)
      .connect(this.leavesGain)
      .connect(air);
    const leafDepth = gain(0.45);
    loop(flutterBuf, 3.3, 2.6).connect(leafDepth).connect(leafFlutter.gain);

    // Crickets: two sine chirpers at slightly different pitches, left and right.
    this.cricketGain = gain(0);
    this.cricketGain.connect(air);
    const cricket = (freq: number, song: AudioBuffer, side: number, rate: number) => {
      const osc = ctx.createOscillator();
      osc.frequency.value = freq;
      osc.start(t0);
      this.sources.push(osc);
      const env = gain(0);
      loop(song, 0, rate).connect(env.gain);
      const p = pan();
      p.pan.value = side;
      osc.connect(env).connect(p).connect(this.cricketGain);
    };
    cricket(4400, chirpA, -0.5, 1);
    cricket(4750, chirpB, 0.45, 0.93);

    // Under water: a low muffled roar, outside the air filter.
    this.roarGain = gain(0);
    loop(brownBuf, 3.7, 0.6).connect(filter("lowpass", 220, 0.5)).connect(this.roarGain).connect(this.ambienceWet);

    // The splash at the surface, also outside the air filter.
    this.splashFilter = filter("bandpass", 1500, 0.8);
    this.splashGain = gain(0);
    loop(whiteBuf, 2.5).connect(this.splashFilter).connect(this.splashGain).connect(this.ambienceWet);

    // Footsteps: a gritty chain and a smooth one, each a filter and an envelope.
    this.grit = { filter: filter("bandpass", 1800, 0.7), gain: gain(0) };
    loop(gritBuf, 0).connect(this.grit.filter).connect(this.grit.gain).connect(feet);
    this.soft = { filter: filter("bandpass", 3000, 0.7), gain: gain(0) };
    loop(whiteBuf, 0.8).connect(this.soft.filter).connect(this.soft.gain).connect(feet);
    this.thud = gain(0);
    loop(brownBuf, 4.4).connect(filter("lowpass", 140, 0.7)).connect(this.thud).connect(feet);

    this.built = true;
    this.setLevels(this.wanted);
  }

  /** Sample one ring of ground heights and update the nearest shore. */
  private findShore(f: SoundFrame, dt: number) {
    this.ringClock -= dt;
    if (this.ringClock > 0) return;
    this.ringClock = RING_INTERVAL;
    const wet = f.ground < 0;
    const r = RING_RADII[this.ring]!;
    for (let i = 0; i < RING_DIRECTIONS; i++) {
      if (this.pending[i]! < Infinity) continue;
      const a = (i / RING_DIRECTIONS) * Math.PI * 2;
      const h = this.options.groundHeight(f.x + Math.cos(a) * r, f.z + Math.sin(a) * r);
      if (h < 0 !== wet) this.pending[i] = r;
    }
    this.ring++;
    if (this.ring < RING_RADII.length) return;
    this.ring = 0;
    // A full sweep is done: the shore is the nearest crossing, the direction
    // a blend of the nearest few, weighted by closeness.
    let best = Infinity;
    let sx = 0;
    let sz = 0;
    for (let i = 0; i < RING_DIRECTIONS; i++) {
      const d = this.pending[i]!;
      this.crossing[i] = d;
      this.pending[i] = Infinity;
      if (d < best) best = d;
    }
    for (let i = 0; i < RING_DIRECTIONS; i++) {
      const d = this.crossing[i]!;
      if (d === Infinity) continue;
      const w = 1 / (d * d);
      const a = (i / RING_DIRECTIONS) * Math.PI * 2;
      sx += Math.cos(a) * w;
      sz += Math.sin(a) * w;
    }
    // The waterline itself is about half a ring step closer than the ring that found it.
    this.shoreDistance = best === Infinity ? 150 : best * 0.7;
    if (Math.abs(f.ground) < 0.15) this.shoreDistance = 0.5;
    const len = Math.hypot(sx, sz);
    if (len > 0) {
      this.shoreDirX = sx / len;
      this.shoreDirZ = sz / len;
    }
  }

  /** Pan for a world direction relative to the listener's heading, -1 left to 1 right. */
  private panFor(dx: number, dz: number, yaw: number) {
    return dx * Math.cos(yaw) - dz * Math.sin(yaw);
  }

  /** Move every layer toward its level for this frame. */
  private steer(f: SoundFrame, now: number) {
    const gust = gustAt(f.x, f.z, f.time);
    const L = layerLevels(f, this.shoreDistance, gust, this.levels);
    const tc = 0.08;
    const set = (p: AudioParam, v: number, k = tc) => p.setTargetAtTime(v, now, k);

    // Under water: close the air filter and bring in the roar.
    const u = clamp01(f.underwater);
    set(this.airFilter.frequency, 20000 * Math.pow(380 / 20000, u), 0.05);
    set(this.airGain.gain, 1 - 0.55 * u, 0.05);
    set(this.roarGain.gain, L.roar * GAIN.roar, 0.06);

    // Surf.
    const toShoreX = this.shoreDirX;
    const toShoreZ = this.shoreDirZ;
    const near = clamp01(1 - this.shoreDistance / 6);
    const width = 0.75 * (1 - 0.7 * near);
    const bright = L.surfBright;
    let surge = 0;
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i]!;
      const a = VOICE_ANGLES[i]!;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const dx = toShoreX * c - toShoreZ * s;
      const dz = toShoreX * s + toShoreZ * c;
      const reach = Math.max(this.shoreDistance, 3);
      const phase = swashPhase(f.x + dx * reach, f.z + dz * reach, f.time);
      const b = breakShape(phase, this.shape);
      if (i === 0) surge = b.rush;
      const amp = (0.12 + 0.75 * b.crash + 0.45 * b.rush + 0.25 * b.draw) * VOICE_WEIGHTS[i]!;
      const cutoff = 260 + (500 + 4200 * bright) * (0.25 + 0.75 * b.crash) + 2600 * bright * b.draw;
      set(v.gain.gain, amp * L.surfBreak * GAIN.surfBreak, 0.12);
      set(v.filter.frequency, cutoff, 0.12);
      set(v.pan.pan, this.panFor(dx, dz, f.yaw) * width, 0.2);
    }
    set(this.bedGain.gain, L.surfBed * (0.8 + 0.2 * surge) * GAIN.surfBed, 0.2);
    set(this.bedFilter.frequency, 260 + 400 * bright, 0.2);
    set(this.bedPan.pan, this.panFor(toShoreX, toShoreZ, f.yaw) * width * 0.6, 0.3);
    const swell = 0.5 + 0.3 * Math.sin(f.time * 0.57) + 0.2 * Math.sin(f.time * 0.37 + 1.3);
    set(this.reefGain.gain, swell * L.surfBed * GAIN.reef, 0.3);

    // Wind, a little toward the side it blows from.
    set(this.windRushGain.gain, L.windRush * GAIN.windRush, 0.15);
    set(this.windHissGain.gain, L.windHiss * GAIN.windHiss, 0.15);
    const elev = clamp01(Math.max(f.ground, 0) / SUMMIT);
    set(this.windRushFilter.frequency, 380 + 520 * elev + 200 * (gust - 0.8), 0.2);
    set(this.windHissFilter.frequency, 2000 + 1400 * elev + 900 * (gust - 0.8), 0.2);
    set(this.windPan.pan, this.panFor(-WIND_HEADING_X, -WIND_HEADING_Z, f.yaw) * 0.35, 0.3);

    set(this.leavesGain.gain, L.leaves * GAIN.leaves, 0.12);
    set(this.cricketGain.gain, L.crickets * GAIN.crickets, 0.5);
  }

  /** Splash when the ears cross the surface either way. */
  private surface(f: SoundFrame, now: number) {
    const under = this.wasUnder ? f.underwater > 0.35 : f.underwater > 0.65;
    if (under === this.wasUnder) return;
    this.wasUnder = under;
    const g = this.splashGain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0, now);
    g.linearRampToValueAtTime(GAIN.splash, now + 0.012);
    g.setTargetAtTime(0, now + 0.03, 0.12);
    const fr = this.splashFilter.frequency;
    fr.cancelScheduledValues(now);
    fr.setValueAtTime(under ? 1400 : 2600, now);
    fr.setTargetAtTime(under ? 500 : 900, now + 0.02, 0.15);
  }

  /** Footsteps paced to real horizontal speed, and a thud on landing. */
  private footsteps(f: SoundFrame, dt: number, now: number) {
    if (Number.isNaN(this.lastX) || dt <= 0) {
      this.lastX = f.x;
      this.lastZ = f.z;
      this.wasGrounded = f.grounded;
      return;
    }
    const moved = Math.hypot(f.x - this.lastX, f.z - this.lastZ);
    this.lastX = f.x;
    this.lastZ = f.z;
    // Ignore teleports.
    const v = moved / dt > 15 ? 0 : moved / dt;
    this.speed += (v - this.speed) * Math.min(1, dt * 8);

    if (!f.grounded && !f.swimming) this.airTime += dt;
    if (f.grounded && !this.wasGrounded && this.airTime > 0.25) {
      const g = this.thud.gain;
      const peak = GAIN.thud * Math.min(1, 0.5 + this.airTime);
      g.cancelScheduledValues(now);
      g.setValueAtTime(0, now);
      g.linearRampToValueAtTime(peak, now + 0.008);
      g.setTargetAtTime(0, now + 0.01, 0.06);
      this.strideLeft = strideFor(this.speed, false) * 0.5;
      this.step(groundAt(f.ground, false), 0.8, now);
    }
    if (f.grounded || f.swimming) this.airTime = 0;
    this.wasGrounded = f.grounded;

    if (!(f.grounded || f.swimming) || moved / dt > 15) return;
    this.strideLeft -= moved;
    if (this.strideLeft > 0) return;
    const stride = strideFor(this.speed, f.swimming);
    this.strideLeft += stride;
    if (this.strideLeft < 0) this.strideLeft = stride * 0.5;
    // Heavier steps when running.
    const effort = 0.55 + 0.45 * smooth(1, 5, this.speed);
    this.step(groundAt(f.ground, f.swimming), effort, now);
  }

  private envelope(chain: StepChain, peak: number, attack: number, decay: number, now: number) {
    const g = chain.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0, now);
    g.linearRampToValueAtTime(peak, now + attack);
    g.setTargetAtTime(0, now + attack, decay);
  }

  private step(kind: Ground, effort: number, now: number) {
    const r = this.stepRand();
    const loud = GAIN.step * effort * (0.8 + 0.4 * r);
    const tune = 0.85 + 0.3 * this.stepRand();
    const set = (f: BiquadFilterNode, type: BiquadFilterType, freq: number, q: number) => {
      f.type = type;
      f.frequency.setValueAtTime(freq * tune, now);
      f.Q.setValueAtTime(q, now);
    };
    switch (kind) {
      case "sand":
        // A soft crunch: grains, mostly low-mid, a slow heel-to-toe roll.
        set(this.grit.filter, "bandpass", 1900, 0.6);
        this.envelope(this.grit, loud * 2.2, 0.025, 0.07, now);
        set(this.soft.filter, "lowpass", 700, 0.5);
        this.envelope(this.soft, loud * 0.25, 0.02, 0.05, now);
        break;
      case "grass":
        // A dry brush: airy, a little grain, quick.
        set(this.soft.filter, "bandpass", 3600, 0.7);
        this.envelope(this.soft, loud * 0.45, 0.03, 0.06, now);
        set(this.grit.filter, "highpass", 2400, 0.5);
        this.envelope(this.grit, loud * 0.35, 0.02, 0.05, now);
        break;
      case "wet":
        // A wet slap: a quick low-mid smack with a little spray.
        set(this.soft.filter, "bandpass", 750, 1.4);
        this.envelope(this.soft, loud * 1.3, 0.004, 0.045, now);
        set(this.grit.filter, "bandpass", 2800, 0.8);
        this.envelope(this.grit, loud * 0.6, 0.01, 0.12, now);
        break;
      case "swim":
        // A stroke: a slow push of water and a trickle as the arm comes over.
        set(this.soft.filter, "bandpass", 900, 0.6);
        this.envelope(this.soft, loud * 0.9, 0.18, 0.22, now);
        set(this.grit.filter, "bandpass", 3200, 0.9);
        this.envelope(this.grit, loud * 0.5, 0.35, 0.25, now);
        break;
    }
  }
}

