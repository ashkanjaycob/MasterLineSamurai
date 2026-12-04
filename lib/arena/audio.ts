import { W } from "./fighter";
import type { Mode, Sfx } from "./game";
import type { WeaponId } from "./weapons";

/**
 * Every sound in the arena is synthesized with the Web Audio API: no audio files.
 * Sound effects follow game events; the music is a generative piece in the Japanese
 * "in" scale (koto plucks, taiko, a low drone and a shakuhachi-like breath).
 */

const D3 = 146.83;
const IN_SCALE = [0, 1, 5, 7, 8]; // in-sen: 1 ♭2 4 5 ♭6
const BPM = 88;
const STEP = 60 / BPM / 4; // a 16th note

const semis = (n: number) => Math.pow(2, n / 12);
const inNote = (deg: number, root = D3) => {
  const oct = Math.floor(deg / IN_SCALE.length);
  const i = ((deg % IN_SCALE.length) + IN_SCALE.length) % IN_SCALE.length;
  return root * semis(IN_SCALE[i] + 12 * oct);
};
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

type Out = { pan?: number; wet?: number; bus?: "sfx" | "music" };
export type UiSound = "step" | "fight" | "pause" | "resume" | "rise";
export interface Scene { mode: Mode; alive: number; over: boolean }

const PREF_KEY = "linesamurai-sound";
const MUSIC_VOL = 0.42; // music sits under the effects

export class ArenaAudio {
  ctx: AudioContext | null = null;
  music = true;
  sfx = true;
  onState: (running: boolean) => void = () => {};

  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private musicDuck!: GainNode;
  private musicTone!: BiquadFilterNode;
  private reverb!: ConvolverNode;
  private noise!: AudioBuffer;
  private plucks = new Map<number, AudioBuffer>();
  private last = new Map<string, number>();
  private droneGain: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextT = 0;
  private step = 0;
  private bar = 0;
  private melody = 5;
  private scene: Scene = { mode: "test", alive: 0, over: false };

  constructor() {
    try {
      const pref = JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}");
      if (typeof pref.music === "boolean") this.music = pref.music;
      if (typeof pref.sfx === "boolean") this.sfx = pref.sfx;
    } catch {}
  }

  /** Builds the audio graph. The context may start suspended until the first tap or key. */
  init() {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC || this.ctx) return;
    const ctx = new AC({ latencyHint: "interactive" });
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(comp);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.sfx ? 1 : 0;
    this.sfxBus.connect(this.master);

    this.musicTone = ctx.createBiquadFilter();
    this.musicTone.type = "lowpass";
    this.musicTone.frequency.value = 16000;
    this.musicDuck = ctx.createGain();
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.music ? MUSIC_VOL : 0;
    this.musicTone.connect(this.musicDuck).connect(this.musicBus).connect(this.master);

    // a dark hall: a generated impulse response
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(3.2);
    const rvOut = ctx.createGain();
    rvOut.gain.value = 0.55;
    this.reverb.connect(rvOut).connect(this.master);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    ctx.onstatechange = () => this.onState(ctx.state === "running");
    this.startMusic();
  }

  get running() {
    return this.ctx?.state === "running";
  }

  /** Call from a user gesture (tap, click or key). */
  unlock() {
    const ctx = this.ctx;
    if (!ctx || ctx.state === "running") return;
    ctx.resume().catch(() => {});
    // iOS: an empty buffer played inside the gesture wakes the output
    const src = ctx.createBufferSource();
    src.buffer = ctx.createBuffer(1, 1, 22050);
    src.connect(ctx.destination);
    src.start();
  }

  setMusic(on: boolean) {
    this.music = on;
    this.ramp(this.musicBus?.gain, on ? MUSIC_VOL : 0, 0.4);
    this.save();
  }

  setSfx(on: boolean) {
    this.sfx = on;
    this.ramp(this.sfxBus?.gain, on ? 1 : 0, 0.1);
    this.save();
  }

  setScene(s: Scene) {
    const prev = this.scene;
    this.scene = s;
    if (!this.ctx) return;
    if (prev.mode !== s.mode) this.ramp(this.musicTone.frequency, s.mode === "paused" ? 420 : 16000, 0.6);
    if (prev.over !== s.over && this.droneGain) this.ramp(this.droneGain.gain, s.over ? 0.09 : 0.05, 1.5);
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  // ───────────────────────── sound effects ─────────────────────────

  play(e: Sfx) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running" || !this.sfx) return;
    const t = ctx.currentTime + 0.005;
    const pan = "x" in e ? Math.max(-0.8, Math.min(0.8, (e.x / W) * 2 - 1)) : 0;

    switch (e.k) {
      case "swing":
        return this.swing(t, e.weapon, e.me, pan);

      case "hit":
        if (!this.gate("hit", 0.03)) return;
        this.impact(t, pan, e.me ? 0.9 : 1);
        if (e.me) this.grunt(t, pan);
        return;

      case "kill":
        if (e.me) return this.death(t);
        if (!this.gate("kill", 0.05)) return;
        this.impact(t, pan, 1.25);
        this.spray(t + 0.03, pan, e.special ? 0.6 : 1);
        if (!e.special) this.tone(t, "sine", 75, 32, 0.55, 0.55, 0.004, { pan, wet: 0.35 });
        return;

      case "jump":
        this.sweep(t, "bandpass", 380, 1900, 0.24, 0.3, 1.1, { pan, wet: 0.1 });
        this.tone(t, "triangle", 260, 520, 0.12, 0.04, 0.01, { pan });
        return;

      case "land":
        this.tone(t, "sine", 120, 42, 0.16, 0.45, 0.002, { pan });
        this.sweep(t, "lowpass", 600, 180, 0.12, 0.3, 0.7, { pan });
        return;

      case "step":
        if (!this.gate("step", 0.08)) return;
        this.sweep(t, "lowpass", rnd(420, 620), 160, 0.05, 0.09, 0.7, { pan });
        return;

      case "fall":
        this.tone(t, "sine", 85, 38, 0.3, 0.42, 0.003, { pan, wet: 0.25 });
        this.sweep(t, "lowpass", 420, 120, 0.22, 0.32, 0.7, { pan, wet: 0.2 });
        return;

      case "spawn":
        // a distant taiko: someone new steps into the arena
        this.taiko(t, 0.28, pan * 1.2, 0.6);
        this.sweep(t + 0.18, "lowpass", 300, 100, 0.25, 0.1, 0.7, { pan, wet: 0.6 });
        return;

      case "heal":
        [880, 1174.66, 1760].forEach((f, i) => this.bell(t + i * 0.07, f, 0.13, 0.9, pan));
        this.sweep(t, "highpass", 3000, 9000, 0.5, 0.05, 0.7, { pan, wet: 0.5 });
        return;

      case "weapon":
        this.metal(t, 1250, 0.16, 0.5, pan);
        this.sweep(t, "highpass", 5000, 3000, 0.03, 0.2, 0.7, { pan });
        return;

      case "ready":
        [0, 2, 3, 5].forEach((deg, i) => this.pluckAt(t + i * 0.08, inNote(deg + 5), 0.26, pan));
        this.metal(t + 0.3, 2600, 0.06, 1.6, 0, 0.6);
        return;

      case "draw":
        // the blade leaves the sheath; the world holds its breath
        this.duck(0.15, 1.6);
        this.sweep(t, "highpass", 1800, 9000, 0.5, 0.16, 0.7, { wet: 0.4 });
        this.metal(t + 0.05, 2400, 0.09, 1.4, 0, 0.5);
        this.tone(t, "sawtooth", 55, 52, 0.5, 0.08, 0.3, { wet: 0.3 }, 300);
        if (e.style === "heaven") {
          // the leap: air rushing past on the way up
          this.sweep(t + 0.45, "bandpass", 300, 2600, 0.32, 0.4, 1.2, { wet: 0.4 });
          this.tone(t + 0.45, "sine", 180, 520, 0.3, 0.06, 0.05, { wet: 0.5 });
        }
        return;

      case "release":
        if (e.style === "iaido") {
          this.sweep(t, "bandpass", 300, 5200, 0.35, 0.75, 0.8, { pan, wet: 0.3 });
          this.tone(t, "sine", 64, 28, 0.9, 0.8, 0.003, { wet: 0.4 });
          this.metal(t + 0.02, 1900, 0.12, 2.2, pan, 0.6);
          this.taiko(t, 0.7, 0, 0.3);
        } else if (e.style === "whirlwind") {
          // five rising whooshes circling the room, then a ring of steel
          for (let i = 0; i < 5; i++) this.sweep(t + i * 0.08, "bandpass", 500 + i * 180, 3400 + i * 300, 0.16, 0.5, 1.6, { pan: i % 2 ? 0.6 : -0.6, wet: 0.2 });
          this.tone(t, "sine", 70, 30, 0.8, 0.6, 0.003, { wet: 0.4 });
          this.metal(t + 0.4, 2200, 0.1, 1.8, 0, 0.6);
          this.taiko(t, 0.6, 0, 0.3);
        } else {
          // light falling: a bright crack from above
          this.sweep(t, "highpass", 9000, 2000, 0.4, 0.4, 0.7, { wet: 0.5 });
          this.metal(t, 3100, 0.1, 2.4, 0, 0.7);
          this.bell(t + 0.02, 1318.5, 0.12, 2, 0);
        }
        return;

      case "slam":
        // the samurai lands: a boom and a crash of earth
        this.tone(t, "sine", 62, 24, 1.3, 0.95, 0.002, { wet: 0.5 });
        this.sweep(t, "lowpass", 3200, 160, 0.8, 0.55, 0.7, { pan, wet: 0.4 });
        this.taiko(t, 1, 0, 0.4);
        this.taiko(t + 0.12, 0.6, 0, 0.4);
        return;

      case "dash":
        // a flash-step: a short tear of air
        if (!this.gate("dash", 0.06)) return;
        this.sweep(t, "bandpass", 700, 3600, 0.13, 0.42, 1.4, { pan, wet: 0.06 });
        this.sweep(t, "highpass", 5000, 8000, 0.08, 0.1, 0.7, { pan });
        return;

      case "shoot":
        // the bowstring: a low twang, then the arrow hissing away
        this.pluckAt(t, 98, 0.5, pan, { wet: 0.12 });
        this.tone(t, "triangle", 210, 120, 0.09, 0.22, 0.002, { pan });
        this.sweep(t + 0.015, "highpass", 3800, 7000, 0.2, 0.2, 0.9, { pan: pan * 1.4, wet: 0.1 });
        return;

      case "arrow":
        // the arrow lands: a dull wooden thunk
        if (!this.gate("arrow", 0.03)) return;
        this.tone(t, "sine", 240, 70, 0.09, 0.55, 0.001, { pan });
        this.sweep(t, "bandpass", 1900, 1300, 0.04, 0.4, 5, { pan });
        return;

      case "bow":
        // a bonus: a bright run up the scale and a ring
        [0, 2, 3, 5, 7].forEach((deg, i) => this.pluckAt(t + i * 0.06, inNote(deg + 7), 0.26, 0));
        this.bell(t + 0.32, 1760, 0.14, 1.5, 0);
        this.taiko(t, 0.7, 0, 0.3);
        return;

      case "bowEnd":
        this.pluckAt(t, inNote(8), 0.22, 0);
        this.pluckAt(t + 0.1, inNote(5), 0.22, 0);
        return;

      case "clash":
        // steel on steel: a bright ring over a hard click
        if (!this.gate("clash", 0.05)) return;
        this.metal(t, e.parry ? 2900 : 2300, 0.2, e.parry ? 1.3 : 0.9, pan, 0.45);
        this.sweep(t, "highpass", 5200, 3200, 0.06, 0.45, 0.8, { pan, wet: 0.2 });
        this.tone(t, "triangle", 1400, 700, 0.07, 0.12, 0.001, { pan });
        if (e.parry) this.tone(t + 0.02, "sine", 180, 90, 0.18, 0.25, 0.003, { pan });
        return;

      case "noTarget":
        this.tone(t, "sine", 330, 330, 0.09, 0.08, 0.005, {});
        this.tone(t + 0.1, "sine", 247, 247, 0.14, 0.08, 0.005, {});
        return;
    }
  }

  /** Feedback outside the fight itself: the hand test, pausing, rising again. */
  ui(kind: UiSound) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running" || !this.sfx) return;
    const t = ctx.currentTime + 0.005;
    if (kind === "step") {
      this.pluckAt(t, inNote(5), 0.3, 0);
      this.pluckAt(t + 0.07, inNote(8), 0.24, 0);
    } else if (kind === "fight") {
      this.taiko(t, 0.9, 0, 0.35);
      this.taiko(t + 0.32, 1, 0, 0.35);
      this.metal(t + 0.32, 420, 0.12, 3.5, 0, 0.7);
    } else if (kind === "pause") {
      this.tone(t, "sine", 196, 147, 0.5, 0.1, 0.02, { wet: 0.4 });
    } else if (kind === "resume") {
      this.pluckAt(t, inNote(5), 0.22, 0);
    } else if (kind === "rise") {
      [0, 3, 5, 8].forEach((deg, i) => this.pluckAt(t + i * 0.09, inNote(deg + 3), 0.28, 0));
      this.taiko(t + 0.36, 0.8, 0, 0.3);
    }
  }

  private swing(t: number, w: WeaponId, me: boolean, pan: number) {
    const g = me ? 0.62 : 0.36;
    const k = me ? 1 : 0.85; // enemies sound a little lower
    if (w === "sword") {
      this.sweep(t, "bandpass", 900 * k, 4400 * k, 0.17, g, 1.4, { pan, wet: 0.08 });
      this.tone(t + 0.03, "sine", 5200 * k, 4700 * k, 0.12, 0.018 * (me ? 1 : 0.6), 0.01, { pan });
    } else if (w === "spear") {
      this.sweep(t, "bandpass", 700 * k, 2700 * k, 0.12, g * 0.9, 2, { pan, wet: 0.06 });
      this.tone(t, "triangle", 230 * k, 140 * k, 0.08, 0.08, 0.002, { pan });
    } else {
      this.sweep(t, "bandpass", 280 * k, 1300 * k, 0.28, g * 1.1, 1, { pan, wet: 0.1 });
      this.tone(t, "sine", 95 * k, 52 * k, 0.22, 0.25, 0.01, { pan });
    }
  }

  /** a blade meeting a body */
  private impact(t: number, pan: number, size: number) {
    this.tone(t, "sine", 190, 55, 0.12 * size, 0.5 * size, 0.002, { pan });
    this.sweep(t, "lowpass", 2600, 600, 0.1 * size, 0.42 * size, 0.7, { pan, wet: 0.1 });
    this.sweep(t + 0.01, "bandpass", 1100, 650, 0.08, 0.3 * size, 5, { pan });
  }

  /** blood spray hiss */
  private spray(t: number, pan: number, g: number) {
    this.sweep(t, "highpass", 1600, 4200, 0.45, 0.16 * g, 0.7, { pan, wet: 0.15 }, 0.02);
  }

  private grunt(t: number, pan: number) {
    this.tone(t, "sawtooth", 160, 96, 0.17, 0.12, 0.008, { pan }, 700);
    this.tone(t, "sine", 70, 40, 0.25, 0.3, 0.003, { pan });
  }

  private death(t: number) {
    this.duck(0.2, 2.5);
    this.impact(t, 0, 1.3);
    this.tone(t, "sine", 55, 41, 3.2, 0.5, 0.01, { wet: 0.5 });
    this.tone(t + 0.05, "sawtooth", 110, 55, 2.5, 0.08, 0.05, { wet: 0.5 }, 500);
    this.metal(t + 0.1, 330, 0.12, 4, 0, 0.8);
  }

  // ───────────────────────── music ─────────────────────────

  private startMusic() {
    const ctx = this.ctx!;
    // drone: D and A, slightly detuned, under a slowly breathing filter
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 280;
    lp.Q.value = 3;
    const lfo = ctx.createOscillator();
    const lfoAmt = ctx.createGain();
    lfo.frequency.value = 0.07;
    lfoAmt.gain.value = 120;
    lfo.connect(lfoAmt).connect(lp.frequency);
    lfo.start();
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.05;
    for (const [f, det] of [[73.42, -6], [73.42, 5], [110, 3], [36.71, 0]] as const) {
      const o = ctx.createOscillator();
      o.type = f < 40 ? "sine" : "sawtooth";
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(lp);
      o.start();
    }
    lp.connect(this.droneGain).connect(this.musicTone);
    const send = ctx.createGain();
    send.gain.value = 0.4;
    this.droneGain.connect(send).connect(this.reverb);

    this.nextT = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 30);
  }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    if (this.nextT < ctx.currentTime - 0.2) this.nextT = ctx.currentTime + 0.05; // resumed after a pause
    while (this.nextT < ctx.currentTime + 0.15) {
      this.musicStep(this.step, this.nextT);
      this.nextT += STEP;
      this.step = (this.step + 1) % 16;
      if (this.step === 0) this.bar++;
    }
  }

  private musicStep(s: number, t: number) {
    const { mode, alive, over } = this.scene;
    const fight = mode === "fight" && !over;
    const bar = this.bar;
    const m: Out = { bus: "music" };

    // taiko: only while blades are out
    if (fight) {
      const fill = bar % 4 === 3;
      const main = [0, 6, 8, 14];
      if (main.includes(s) || (fill && s >= 12)) this.taiko(t, s === 0 ? 0.55 : fill && s >= 12 ? 0.25 + (s - 12) * 0.08 : 0.32, rnd(-0.15, 0.15), 0.25, "music");
      if (alive >= 2 && (s === 3 || s === 11)) this.ka(t, 0.07);
      if (alive >= 3 && s % 2 === 1 && Math.random() < 0.5) this.ka(t, 0.035);
    }

    // bass koto on the bar: D D ♭B A
    if (s === 0 && !over) this.pluckAt(t, [73.42, 73.42, 58.27, 55][bar % 4], 0.32, -0.1, m);

    // koto melody: a slow random walk on the in scale
    if (s % 2 === 0) {
      const p = over ? 0.12 : mode === "test" ? 0.28 : 0.4 + Math.min(alive, 4) * 0.04;
      if (Math.random() < p) {
        this.melody = Math.max(2, Math.min(12, this.melody + Math.round(rnd(-2.4, 2.4))));
        const f = inNote(this.melody);
        const pan = rnd(-0.4, 0.4);
        this.pluckAt(t, f, 0.16, pan, { bus: "music", wet: 0.35 });
        if (Math.random() < 0.18) this.pluckAt(t + STEP, inNote(this.melody - 2), 0.1, pan, { bus: "music", wet: 0.35 });
      }
    }

    // a shakuhachi breath every few bars
    if (s === 0 && bar % 4 === 2 && Math.random() < 0.6) this.flute(t, inNote(Math.random() < 0.5 ? 7 : 5), STEP * 14);
  }

  // ───────────────────────── instruments ─────────────────────────

  private out(node: AudioNode, o: Out) {
    const ctx = this.ctx!;
    let n = node;
    if (o.pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = o.pan;
      n.connect(p);
      n = p;
    }
    n.connect(o.bus === "music" ? this.musicTone : this.sfxBus);
    if (o.wet) {
      const w = ctx.createGain();
      w.gain.value = o.wet;
      n.connect(w).connect(this.reverb);
    }
  }

  private env(g: AudioParam, t: number, attack: number, peak: number, dur: number) {
    g.setValueAtTime(0.0001, t);
    g.linearRampToValueAtTime(peak, t + attack);
    g.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.01, dur));
  }

  private tone(t: number, type: OscillatorType, f0: number, f1: number, dur: number, gain: number, attack: number, o: Out, lowpass?: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain();
    this.env(g.gain, t, attack, gain, dur);
    let n: AudioNode = osc.connect(g);
    if (lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = lowpass;
      n = n.connect(f);
    }
    this.out(n, o);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /** filtered noise whose filter sweeps from f0 to f1 */
  private sweep(t: number, type: BiquadFilterType, f0: number, f1: number, dur: number, gain: number, q: number, o: Out, attack = 0.004) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.7);
    const g = ctx.createGain();
    this.env(g.gain, t, attack, gain, dur);
    this.out(src.connect(f).connect(g), o);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  /** inharmonic partials: steel, bells, gongs */
  private metal(t: number, base: number, gain: number, dur: number, pan: number, wet = 0.3) {
    [1, 1.32, 1.94, 2.46, 3.13].forEach((r, i) => this.tone(t, "sine", base * r, base * r * 0.998, dur / (1 + i * 0.4), gain / (1 + i * 0.6), 0.002, { pan, wet }));
  }

  private bell(t: number, f: number, gain: number, dur: number, pan: number) {
    this.tone(t, "sine", f, f, dur, gain, 0.005, { pan, wet: 0.5 });
    this.tone(t, "sine", f * 2.01, f * 2.01, dur * 0.4, gain * 0.25, 0.005, { pan, wet: 0.5 });
  }

  private taiko(t: number, gain: number, pan: number, wet: number, bus: "sfx" | "music" = "sfx") {
    this.tone(t, "sine", 92, 46, 0.45, gain, 0.003, { pan, wet, bus });
    this.sweep(t, "lowpass", 900, 140, 0.09, gain * 0.5, 0.8, { pan, wet, bus });
  }

  private ka(t: number, gain: number) {
    this.sweep(t, "bandpass", 3200, 2600, 0.035, gain, 3, { pan: rnd(-0.3, 0.3), wet: 0.2, bus: "music" });
  }

  private flute(t: number, f: number, dur: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(f * 0.97, t);
    osc.frequency.linearRampToValueAtTime(f, t + 0.25); // the meri bend into the note
    const vib = ctx.createOscillator();
    const vibAmt = ctx.createGain();
    vib.frequency.value = 5;
    vibAmt.gain.setValueAtTime(0, t);
    vibAmt.gain.linearRampToValueAtTime(f * 0.012, t + dur * 0.6);
    vib.connect(vibAmt).connect(osc.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.045, t + 0.35);
    g.gain.setValueAtTime(0.045, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    this.out(osc.connect(g), { bus: "music", wet: 0.7, pan: 0.2 });
    this.sweep(t, "bandpass", f * 2, f * 2.2, dur * 0.6, 0.025, 1.5, { bus: "music", wet: 0.7, pan: 0.2 }, 0.3); // breath
    osc.start(t);
    vib.start(t);
    osc.stop(t + dur + 0.05);
    vib.stop(t + dur + 0.05);
  }

  private pluckAt(t: number, f: number, gain: number, pan: number, o: Out = {}) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.pluckBuffer(f);
    const g = ctx.createGain();
    g.gain.value = gain;
    this.out(src.connect(g), { wet: 0.3, ...o, pan });
    src.start(t);
  }

  /** Karplus–Strong string: a koto-like pluck, cached per pitch */
  private pluckBuffer(f: number) {
    const key = Math.round(f * 10);
    const hit = this.plucks.get(key);
    if (hit) return hit;
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2.4);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const n = Math.max(2, Math.round(sr / f));
    const ring = new Float32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      prev = prev * 0.5 + (Math.random() * 2 - 1) * 0.5; // a softer pick
      ring[i] = prev;
    }
    const decay = f < 100 ? 0.998 : 0.996;
    let idx = 0;
    for (let i = 0; i < len; i++) {
      const a = ring[idx];
      const b = ring[(idx + 1) % n];
      ring[idx] = (a + b) * 0.5 * decay;
      d[i] = a;
      idx = (idx + 1) % n;
    }
    this.plucks.set(key, buf);
    return buf;
  }

  private impulse(sec: number) {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * sec);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const k = 1 - i / len;
        lp = lp * 0.6 + (Math.random() * 2 - 1) * 0.4; // darker tail
        d[i] = lp * k * k * k;
      }
    }
    return buf;
  }

  // ───────────────────────── helpers ─────────────────────────

  private duck(to: number, hold: number) {
    const g = this.musicDuck.gain;
    const t = this.ctx!.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(to, t + 0.08);
    g.setValueAtTime(to, t + hold);
    g.linearRampToValueAtTime(1, t + hold + 1.2);
  }

  private ramp(p: AudioParam | undefined, v: number, sec: number) {
    if (!p || !this.ctx) return;
    const t = this.ctx.currentTime;
    p.cancelScheduledValues(t);
    p.setValueAtTime(p.value, t);
    p.linearRampToValueAtTime(v, t + sec);
  }

  /** rate limit a sound so a crowd doesn't turn into noise */
  private gate(key: string, gap: number) {
    const now = this.ctx!.currentTime;
    if (now - (this.last.get(key) ?? -1) < gap) return false;
    this.last.set(key, now);
    return true;
  }

  private save() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({ music: this.music, sfx: this.sfx }));
    } catch {}
  }
}
