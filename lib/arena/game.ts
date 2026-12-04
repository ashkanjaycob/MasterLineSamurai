import { Fighter, GROUND, H, HEAD_R, Pose, STAND, W } from "./fighter";
import { clamp, lerp, P, rand, segClosest, smooth } from "./math";
import { WEAPONS, WEAPON_IDS, WeaponId, drawArrow, drawBow, drawWeapon } from "./weapons";
import type { Side } from "./hand";

export const BLOOD = ["#ff8f8f", "#ff7b7b", "#ffa3a3", "#ff6f6f"]; // light red
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

interface Particle {
  kind: "drop" | "mist" | "spark" | "dust";
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number; color: string; gy: number;
}
type Pickup = { x: number; t: number } & ({ kind: "weapon"; weaponId: WeaponId } | { kind: "heal" });
interface Slash { x1: number; y1: number; x2: number; y2: number; t: number; max: number; w: number }
interface Arrow { x: number; y: number; vx: number; vy: number; target: Fighter | null; life: number }
interface Stuck { f: Fighter; u: number; rel: number } // an arrow in a body: where along the torso, its angle to the torso
interface Ghost { pose: Pose; dx: number; a: number } // an afterimage of a flash-step
interface Ring { x: number; t: number; max: number; reach: number } // a shockwave along the ground
interface Pillar { x: number; t: number; max: number } // a beam of light from the sky

export const CHARGE_MAX = 3; // kills needed to unlock the special move
export const SPECIAL_RANGE = 640; // how far the special reaches
export const BOW_EVERY = 10; // kills that earn the bow
export const BOW_TIME = 12; // seconds the bow lasts
const BOW_COOL = 0.24; // seconds between arrows
const ARROW_V = 2900;
const DASH_RANGE = 560; // a cut flash-steps to an enemy this far away
const DASH_V = 3000;
const HOLD_GAP = 0.06; // a held fist cuts again this soon after the last cut
const HEAL = 25;
const PICKUP_LIFE = 14; // seconds a dropped weapon or orb waits before it fades away
export const GREEN = "#86f0ae";

export type SpecialStyle = "iaido" | "whirlwind" | "heaven";
/** The three special moves. One is picked at random each time, never the same twice in a row. */
export const SPECIALS: Record<SpecialStyle, { name: string; kanji: string; release: number; end: number }> = {
  iaido: { name: "iaido flash", kanji: "居合", release: 0.5, end: 1.0 },
  whirlwind: { name: "whirlwind", kanji: "旋風", release: 0.5, end: 1.15 },
  heaven: { name: "heaven's fall", kanji: "天落", release: 0.78, end: 1.4 },
};
const STYLES = Object.keys(SPECIALS) as SpecialStyle[];

export interface Input { move: number } // -1..1, a direct walk (tests and debugging; the hands don't use it)
export type Mode = "test" | "fight" | "paused";

/** Things that happened this frame, for the sound engine. x is the world position (for stereo). */
export type Sfx =
  | { k: "swing"; x: number; weapon: WeaponId; me: boolean } // me: the player swung
  | { k: "hit" | "kill"; x: number; me: boolean; special: boolean } // me: the player was cut
  | { k: "jump" | "land" | "step" | "fall" | "spawn" | "heal" | "weapon" | "dash" | "shoot" | "arrow" | "slam"; x: number }
  | { k: "clash"; x: number; parry: boolean }
  | { k: "draw"; style: SpecialStyle }
  | { k: "release"; style: SpecialStyle; x: number }
  | { k: "ready" | "noTarget" | "bow" | "bowEnd" };

export class Game {
  player!: Fighter;
  enemies: Fighter[] = [];
  particles: Particle[] = [];
  pickups: Pickup[] = [];
  input: Input = { move: 0 };
  hold = { left: false, right: false }; // fists held right now
  attackLatch = 0;
  attackSide: Side = 1;
  jumpLatch = 0;
  jumpSide: Side = 1;
  mode: Mode = "test";
  reducedMotion = false;
  debug = false;
  kills = 0;
  time = 0;
  hitstop = 0;
  timeScale = 1;
  shake = 0;
  spawnIn = 0.8;
  charge = 0;
  special: { style: SpecialStyle; t: number; dir: Side; targets: Fighter[]; hit: Set<Fighter>; fromX: number; toX: number; done: boolean } | null = null;
  lastStyle: SpecialStyle | null = null;
  slashes: Slash[] = [];
  rings: Ring[] = [];
  pillars: Pillar[] = [];
  ghosts: Ghost[] = [];
  dash: { target: Fighter | null; to: number; side: Side; t: number } | null = null;
  bow = 0; // seconds of bow left
  bowMeter = 0; // kills toward the next bow
  bowPending = false;
  bowCool = 0;
  arrows: Arrow[] = [];
  stuck: Stuck[] = [];
  banner: { big: string; small: string; t: number; max: number; color: string } | null = null;
  whiteout = 0;
  noTarget = 0; // shows "no one in reach" briefly
  cam = { kick: 0, x: W / 2, y: GROUND - 60 }; // a short punch-in on kills
  over = false;
  sfx: Sfx[] = [];
  private wasGrounded = true;
  private stepPh = 0;
  stains: HTMLCanvasElement;
  sctx: CanvasRenderingContext2D;

  constructor() {
    this.stains = document.createElement("canvas");
    this.stains.width = W;
    this.stains.height = H;
    this.sctx = this.stains.getContext("2d")!;
    this.reset();
  }

  reset() {
    this.player = new Fighter(W / 2, "player", "sword", 100, 360);
    this.enemies = [];
    this.particles = [];
    this.pickups = [];
    this.slashes = [];
    this.rings = [];
    this.pillars = [];
    this.ghosts = [];
    this.arrows = [];
    this.stuck = [];
    this.special = null;
    this.dash = null;
    this.banner = null;
    this.charge = 0;
    this.bow = 0;
    this.bowMeter = 0;
    this.bowPending = false;
    this.bowCool = 0;
    this.attackLatch = 0;
    this.jumpLatch = 0;
    this.sctx.clearRect(0, 0, W, H);
    this.kills = 0;
    this.over = false;
    this.spawnIn = 1;
    this.timeScale = 1;
    this.hitstop = 0;
    this.time = 0;
    this.sfx = [];
    this.wasGrounded = true;
  }

  private emit(e: Sfx) {
    if (this.sfx.length < 32) this.sfx.push(e);
  }

  setWeapon(id: WeaponId) {
    if (!this.player.dead) this.player.weaponId = id;
  }
  /** A fist toward a side: cut (or shoot) that way. */
  pressAttack(side: Side = this.player.face) {
    this.attackLatch = 0.2;
    this.attackSide = side;
  }
  pressJump(side: Side = this.player.face) {
    this.jumpLatch = 0.15;
    this.jumpSide = side;
  }

  get specialReady() {
    return this.charge >= CHARGE_MAX && !this.player.dead && !this.special;
  }

  /** The nearest living enemy on one side of the player, within range (optionally skipping some). */
  nearestOn(side: Side, range: number, skip?: Set<Fighter | null>) {
    const p = this.player;
    let best: Fighter | null = null;
    for (const e of this.enemies) {
      if (e.dead || skip?.has(e)) continue;
      const dx = (e.x - p.x) * side;
      if (dx < -10 || dx > range) continue;
      if (!best || Math.abs(e.x - p.x) < Math.abs(best.x - p.x)) best = e;
    }
    return best;
  }

  chest(f: Fighter): P {
    const pose = f.pose();
    return { x: lerp(pose.pelvis.x, pose.neck.x, 0.6), y: lerp(pose.pelvis.y, pose.neck.y, 0.6) };
  }

  // ───────── special moves ─────────
  trySpecial() {
    if (!this.specialReady || this.mode !== "fight") return false;
    const p = this.player;
    const targets = this.enemies.filter((e) => !e.dead && Math.abs(e.x - p.x) <= SPECIAL_RANGE);
    if (!targets.length) {
      this.noTarget = 1.4;
      this.emit({ k: "noTarget" });
      return false;
    }
    const style = pick(STYLES.filter((s) => s !== this.lastStyle));
    this.lastStyle = style;
    const sum = targets.reduce((s, e) => s + (e.x - p.x), 0);
    const dir: Side = sum > 0 ? 1 : sum < 0 ? -1 : p.face;
    const far = targets.reduce((best, e) => ((e.x - p.x) * dir > (best - p.x) * dir ? e.x : best), p.x);
    this.charge = 0;
    this.dash = null;
    p.dashing = false;
    p.face = dir;
    p.state = "idle";
    p.vx = 0;
    p.invT = 2;
    for (const f of [p, ...this.enemies]) f.frozen = true;
    this.special = { style, t: 0, dir, targets, hit: new Set(), fromX: p.x, toX: style === "iaido" ? clamp(far + dir * 90, 70, W - 70) : p.x, done: false };
    const info = SPECIALS[style];
    this.banner = { big: info.kanji, small: info.name, t: info.end + 0.5, max: info.end + 0.5, color: "#ffffff" };
    this.emit({ k: "draw", style });
    return true;
  }

  /** Cuts one target of a special move down. */
  private specialKill(e: Fighter, motion: P) {
    const sp = this.special!;
    if (sp.hit.has(e)) return;
    sp.hit.add(e);
    const pose = e.pose();
    const c = { x: (pose.pelvis.x + pose.neck.x) / 2, y: (pose.pelvis.y + pose.neck.y) / 2 };
    for (let k = 0; k < 2; k++) {
      const ang = rand(-0.9, 0.9) + (k ? Math.PI / 2 : 0);
      this.slashes.push({ x1: c.x - Math.cos(ang) * 90, y1: c.y - Math.sin(ang) * 90, x2: c.x + Math.cos(ang) * 90, y2: c.y + Math.sin(ang) * 90, t: 0.7, max: 0.7, w: 2 });
    }
    e.frozen = false;
    this.applyHit(this.player, e, pose.neck, motion, "special");
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + 5);
  }

  private updateSpecial(rawDt: number) {
    const sp = this.special!;
    const p = this.player;
    const info = SPECIALS[sp.style];
    const t0 = sp.t;
    sp.t += rawDt;
    const t = sp.t;
    const at = (x: number) => t0 < x && t >= x;
    const floor = GROUND - STAND;
    const release = () => {
      sp.done = true;
      for (const f of this.enemies) f.frozen = false;
      this.emit({ k: "release", style: sp.style, x: p.x });
      this.hitstop = 0.1;
      this.timeScale = this.reducedMotion ? 1 : 0.3;
      this.shake = this.reducedMotion ? 0 : 20;
    };

    if (sp.style === "iaido") {
      // crouched, hand on the hilt; then one flash straight through the crowd
      p.lean += (-0.3 - p.lean) * Math.min(1, rawDt * 10);
      p.guard = t < info.release ? { hx: -4, hy: 30, phi: 168 } : { hx: 46, hy: 12, phi: 8 };
      if (at(info.release)) {
        release();
        p.frozen = false;
        const y = p.y - 30;
        this.slashes.push({ x1: sp.fromX, y1: y, x2: sp.toX, y2: y, t: 0.5, max: 0.5, w: 3 });
        p.x = sp.toX;
        p.trail = [];
        const pose = p.pose();
        for (let i = 1; i <= 7; i++) this.ghosts.push({ pose, dx: lerp(sp.fromX, sp.toX, i / 8) - sp.toX, a: 0.08 + 0.3 * (i / 8) });
        this.whiteout = 0.18;
        for (const e of sp.targets) this.specialKill(e, { x: sp.dir, y: -0.3 });
      }
    } else if (sp.style === "whirlwind") {
      // wound up low, then a spinning cut whose ring throws everyone outward
      const spin = t >= info.release && t < info.release + 0.45;
      if (t < info.release) {
        p.lean += (-0.25 - p.lean) * Math.min(1, rawDt * 10);
        p.guard = { hx: -10, hy: 26, phi: 165 };
      } else if (spin) {
        p.face = Math.floor((t - info.release) / 0.05) % 2 === 0 ? sp.dir : (-sp.dir as Side);
        p.guard = { hx: 44, hy: 4, phi: -2 };
        p.lean = 0.1;
      } else {
        p.face = sp.dir;
        p.guard = null;
      }
      if (at(info.release)) {
        release();
        p.frozen = false;
        this.rings.push({ x: sp.fromX, t: 0.55, max: 0.55, reach: SPECIAL_RANGE });
        this.whiteout = 0.12;
        this.dust(p.x, 16);
      }
      if (t >= info.release) {
        const r = SPECIAL_RANGE * smooth((t - info.release) / 0.32) + 20;
        for (const e of sp.targets) {
          if (sp.hit.has(e) || Math.abs(e.x - sp.fromX) > r) continue;
          const side = e.x >= sp.fromX ? 1 : -1;
          this.specialKill(e, { x: side, y: -0.4 });
          e.vx = side * rand(800, 1050); // flung outward
          e.vy = -rand(550, 760);
          e.fallDir = side;
        }
      }
    } else {
      // heaven's fall: a leap into the dark, then light falls on every target as the samurai slams down
      const top = floor - 300;
      if (t < 0.45) {
        p.lean += (-0.35 - p.lean) * Math.min(1, rawDt * 10);
        p.guard = { hx: -4, hy: 30, phi: 160 };
      } else if (t < info.release) {
        p.y = lerp(floor, top, 1 - Math.pow(1 - clamp((t - 0.45) / 0.26, 0, 1), 3));
        p.air = 1;
        p.lean = 0.05;
        p.guard = { hx: 0, hy: -46, phi: -95 };
        if (at(0.46)) this.dust(p.x, 10);
      } else if (t < info.release + 0.1) {
        p.y = lerp(top, floor, Math.pow(clamp((t - info.release) / 0.1, 0, 1), 2));
        p.guard = { hx: 40, hy: 34, phi: 70 };
      }
      if (at(info.release)) {
        release();
        this.whiteout = 0.22;
        for (const e of sp.targets) {
          this.pillars.push({ x: e.x, t: 0.55, max: 0.55 });
          this.specialKill(e, { x: rand(-0.3, 0.3), y: 1 });
          e.vx = rand(-120, 120);
        }
      }
      if (at(info.release + 0.1)) {
        // touchdown
        p.frozen = false;
        p.y = floor;
        p.vy = 0;
        p.grounded = true;
        p.air = 0;
        p.land = 0.2;
        this.rings.push({ x: p.x, t: 0.6, max: 0.6, reach: 520 });
        this.dust(p.x, 24);
        this.emit({ k: "slam", x: p.x });
        this.shake = this.reducedMotion ? 0 : 26;
      }
      if (t >= info.release + 0.1) p.guard = t < info.end - 0.2 ? { hx: 40, hy: 34, phi: 70 } : null;
    }

    if (t >= info.end) {
      p.guard = null;
      p.frozen = false;
      p.face = sp.dir;
      for (const f of this.enemies) f.frozen = false;
      this.special = null;
    }
  }

  // ───────── the bow ─────────
  private grantBow() {
    const p = this.player;
    this.bowPending = false;
    this.bowMeter = 0;
    this.bow = BOW_TIME;
    this.bowCool = 0.3;
    this.banner = { big: "弓", small: "bow · one arrow, one kill", t: 2.4, max: 2.4, color: GREEN };
    this.burst(p.x, p.y - 30, "spark", 22, 380, GREEN);
    this.emit({ k: "bow" });
  }

  private shoot(side: Side) {
    const p = this.player;
    p.face = side;
    // aim at the nearest enemy on that side that no arrow is already flying at
    const target = this.nearestOn(side, W, new Set(this.arrows.map((a) => a.target))) ?? this.nearestOn(side, W);
    const sh = p.pose().shoulder;
    const aim = target ? this.chest(target) : { x: sh.x + side * 600, y: sh.y + 3 };
    p.aimAng = clamp(Math.atan2(aim.y - sh.y - 3, Math.abs(aim.x - sh.x)), -0.6, 0.6);
    const from = p.pose().tip; // the bow hand
    const dx = aim.x - from.x;
    const dy = aim.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    p.shotT = 0;
    this.arrows.push({ x: from.x, y: from.y, vx: (dx / len) * ARROW_V, vy: (dy / len) * ARROW_V, target, life: 1.4 });
    this.bowCool = BOW_COOL;
    this.emit({ k: "shoot", x: p.x });
  }

  private updateArrows(dt: number) {
    for (const a of this.arrows) {
      a.life -= dt;
      if (!a.target || a.target.dead) a.target = this.ahead(a); // its target already fell: on to the next one
      if (a.target && !a.target.dead) {
        // flies straight at its target, wherever it moves
        const c = this.chest(a.target);
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        const l = Math.hypot(dx, dy) || 1;
        a.vx = (dx / l) * ARROW_V;
        a.vy = (dy / l) * ARROW_V;
      } else a.vy += 400 * dt;
      const from = { x: a.x, y: a.y };
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      hit: for (const e of this.enemies) {
        if (e.dead) continue;
        const pose = e.pose();
        for (const seg of this.hurtSegs(e, pose)) {
          const c = segClosest(from, a, seg.a, seg.b);
          if (c.dist >= seg.r + 3) continue;
          a.life = 0;
          const tx = pose.neck.x - pose.pelvis.x;
          const ty = pose.neck.y - pose.pelvis.y;
          const tl2 = tx * tx + ty * ty || 1;
          const u = clamp(((c.point.x - pose.pelvis.x) * tx + (c.point.y - pose.pelvis.y) * ty) / tl2, 0.2, 0.9);
          this.stuck.push({ f: e, u, rel: Math.atan2(a.vy, a.vx) - Math.atan2(ty, tx) });
          this.emit({ k: "arrow", x: e.x });
          this.applyHit(this.player, e, c.point, { x: a.vx, y: a.vy }, "arrow");
          break hit;
        }
      }
      if (a.x < -60 || a.x > W + 60 || a.y > GROUND + 10) a.life = 0;
    }
    this.arrows = this.arrows.filter((a) => a.life > 0);
  }

  /** The nearest living enemy in front of an arrow. */
  private ahead(a: Arrow) {
    const dir = Math.sign(a.vx) || 1;
    let best: Fighter | null = null;
    for (const e of this.enemies) {
      if (e.dead || (e.x - a.x) * dir < 0) continue;
      if (!best || Math.abs(e.x - a.x) < Math.abs(best.x - a.x)) best = e;
    }
    return best;
  }

  // ───────── the player's moves ─────────
  /** Which side a fist asks for: a fresh press first, then a held fist (both held: the nearer enemy). */
  private wantSide(): { side: Side | 0; pressed: boolean } {
    if (this.attackLatch > 0) return { side: this.attackSide, pressed: true };
    const { left, right } = this.hold;
    if (left && right) {
      const p = this.player;
      const a = this.nearestOn(-1, W);
      const b = this.nearestOn(1, W);
      return { side: !a ? 1 : !b ? -1 : Math.abs(a.x - p.x) <= Math.abs(b.x - p.x) ? -1 : 1, pressed: false };
    }
    if (left || right) return { side: left ? -1 : 1, pressed: false };
    return { side: 0, pressed: false };
  }

  /** A cut toward a side: flash-step to the nearest enemy there and strike. Returns a run speed for a held fist. */
  private strikeToward(side: Side, pressed: boolean) {
    const p = this.player;
    if (!pressed && p.t - p.lastAtkEnd < HOLD_GAP) return 0; // a held fist waits a beat between cuts
    p.face = side;
    if (!p.grounded) {
      if (pressed && p.startAttack()) this.attackLatch = 0; // an aerial cut
      return 0;
    }
    const target = this.nearestOn(side, DASH_RANGE);
    if (target) {
      this.attackLatch = 0;
      if (Math.abs(target.x - p.x) - (p.weapon.len + 28) > 26) this.startDash(target, side);
      else p.startAttack();
      return 0;
    }
    if (pressed) {
      // nobody on that side: a short flash-step and a cut at the air, so every fist moves you
      this.attackLatch = 0;
      this.startDash(null, side);
      return 0;
    }
    return side * 1.3; // keep the fist closed and you run that way until someone is in reach
  }

  private startDash(target: Fighter | null, side: Side) {
    const p = this.player;
    const to = target ? target.x - side * (p.weapon.len + 28) : p.x + side * 160;
    this.dash = { target, to: clamp(to, 60, W - 60), side, t: 0 };
    p.dashing = true;
    p.face = side;
    p.vx = 0;
    p.invT = Math.max(p.invT, 0.2);
    this.emit({ k: "dash", x: p.x });
  }

  private updateDash(dt: number) {
    const d = this.dash!;
    const p = this.player;
    d.t += dt;
    if (d.target && !d.target.dead) d.to = clamp(d.target.x - d.side * (p.weapon.len + 28), 60, W - 60);
    this.ghosts.push({ pose: p.pose(), dx: 0, a: 0.3 });
    p.invT = Math.max(p.invT, 0.1);
    const rem = d.to - p.x;
    const step = DASH_V * dt;
    if (Math.abs(rem) <= step || rem * d.side < 0 || d.t > 0.3) {
      if (Math.abs(rem) <= step) p.x = d.to;
      this.dash = null;
      p.dashing = false;
      p.face = d.side;
      p.vx = d.side * 220;
      p.startAttack();
    } else p.x += Math.sign(rem) * step;
  }

  // ───────── update ─────────
  update(rawDt: number) {
    this.shake = Math.max(0, this.shake - rawDt * 60);
    this.cam.kick = Math.max(0, this.cam.kick - rawDt * 2.2);
    if (this.mode === "paused") return;
    this.whiteout = Math.max(0, this.whiteout - rawDt);
    this.noTarget = Math.max(0, this.noTarget - rawDt);
    for (const sl of this.slashes) sl.t -= rawDt;
    this.slashes = this.slashes.filter((sl) => sl.t > 0);
    for (const g of this.ghosts) g.a -= rawDt * 1.6;
    this.ghosts = this.ghosts.filter((g) => g.a > 0);
    for (const r of this.rings) r.t -= rawDt;
    this.rings = this.rings.filter((r) => r.t > 0);
    for (const pl of this.pillars) pl.t -= rawDt;
    this.pillars = this.pillars.filter((pl) => pl.t > 0);
    if (this.banner && (this.banner.t -= rawDt) <= 0) this.banner = null;
    if (this.special) {
      this.updateSpecial(rawDt);
      if (this.special && !this.special.done) return; // the world holds its breath
    }
    if (this.hitstop > 0) {
      this.hitstop -= rawDt;
      return;
    }
    this.timeScale += (1 - this.timeScale) * Math.min(1, rawDt * 4);
    const dt = rawDt * this.timeScale;
    this.time += dt;
    this.attackLatch = Math.max(0, this.attackLatch - rawDt);
    this.jumpLatch = Math.max(0, this.jumpLatch - rawDt);
    this.bowCool = Math.max(0, this.bowCool - dt);

    const p = this.player;
    // the bow: earned every BOW_EVERY kills, gone after BOW_TIME seconds
    if (this.bowPending && !this.special && !p.dead) this.grantBow();
    if (this.bow > 0) {
      this.bow -= dt;
      if (this.bow <= 0 || p.dead) {
        this.bow = 0;
        this.emit({ k: "bowEnd" });
      }
    }
    p.bowOn = this.bow > 0 && !this.special;
    if (p.shotT > 0.6) p.aimAng *= Math.pow(0.05, dt);

    // player control: each hand cuts toward its own side
    const x0 = p.x;
    let move = this.input.move;
    let jump = false;
    let jumpDir = 0;
    if (!p.dead && !this.special) {
      if (this.dash) this.updateDash(dt);
      else if (p.canAct()) {
        const want = this.wantSide();
        if (want.side && p.bowOn) {
          // a held fist only looses arrows at enemies no arrow is flying at yet; a fresh fist always shoots
          const open = want.pressed || this.nearestOn(want.side, W, new Set(this.arrows.map((a) => a.target)));
          if (this.bowCool <= 0 && open) this.shoot(want.side);
          this.attackLatch = 0;
        } else if (want.side) move = this.strikeToward(want.side, want.pressed) || move;
      }
      if (!this.dash && p.canAct()) {
        const holding = this.hold.left || this.hold.right;
        const n = this.nearest();
        if (Math.abs(move) > 0.05) {
          if (p.grounded) p.face = move > 0 ? 1 : -1;
        } else if (p.grounded && !holding && !(p.bowOn && p.shotT < 0.5)) {
          if (n) p.face = n.x >= p.x ? 1 : -1;
          // nobody near: drift back toward the middle, so both sides stay in view
          const calm = !n || Math.abs(n.x - p.x) > 560;
          if (calm && this.mode === "fight" && Math.abs(W / 2 - p.x) > 240) {
            move = Math.sign(W / 2 - p.x) * 0.45;
            p.face = move > 0 ? 1 : -1;
          }
        }
        if (this.jumpLatch > 0 && p.grounded) {
          this.jumpLatch = 0;
          jump = true;
          jumpDir = this.jumpSide;
          p.face = this.jumpSide;
          p.invT = Math.max(p.invT, 0.5); // the vault itself dodges blades
          this.emit({ k: "jump", x: p.x });
        }
      }
    }
    p.step(dt, { move: p.canAct() && !this.dash && !jump ? move : 0, jump, jumpDir });
    if (p.grounded && !this.wasGrounded && !p.dead) {
      this.emit({ k: "land", x: p.x });
      this.dust(p.x, 10);
    }
    this.wasGrounded = p.grounded;
    // footsteps: one per half stride
    const ph = Math.floor(p.walkPh / Math.PI);
    if (ph !== this.stepPh) {
      this.stepPh = ph;
      if (p.grounded && p.walk > 0.35 && !p.dead) this.emit({ k: "step", x: p.x });
    }

    // enemies
    const attackers = this.enemies.filter((o) => !o.dead && o.attacking).length;
    for (const e of this.enemies) {
      let m = 0;
      if (!e.dead && !p.dead) {
        const dx = p.x - e.x;
        const dist = Math.abs(dx);
        const side = Math.sign(dx);
        if (e.lastSide && side !== e.lastSide) e.cool = Math.max(e.cool, 0.45); // you got behind them: they need to turn
        e.lastSide = side;
        if (e.canAct()) e.face = dx >= 0 ? 1 : -1;
        const engage = e.weapon.len + 34;
        if (e.canAct()) {
          if (dist > engage) m = e.face * (dist < engage + 150 ? 0.5 : 0.9) + Math.sin(this.time * 3 + e.x) * 0.12; // stalk the last few steps
          if (e.retreat > 0) m = -e.face * 0.6; // step back out of range after a swing
          // don't stack: wait behind a comrade who is already closer
          const blocked = this.enemies.some((o) => o !== e && !o.dead && Math.sign(p.x - o.x) === e.face && Math.abs(p.x - o.x) < dist && dist - Math.abs(p.x - o.x) < 70);
          if (blocked && m * e.face > 0) m *= 0.1;
          else if (dist < 46) m = -e.face * 0.7;
          const pa = p.attacking && p.phase(p.atkT).name !== "recover";
          if (pa && dist < engage + 60 && Math.random() < 0.05) m = -e.face; // reads your swing, backs off
          // at most two blades come at you at once; the rest wait their turn
          if (dist < engage && e.cool <= 0 && attackers < 2 && p.grounded && !p.dashing) {
            e.startAttack();
            e.cool = rand(0.45, 1.15);
          }
        }
      }
      e.step(dt, { move: m, jump: false });
    }

    this.combat(p);
    for (const e of this.enemies) this.combat(e);
    this.updateArrows(dt);

    // pickups: healing orbs drift to you when you need them; weapons are taken as you pass over them (a dash counts)
    const passLo = Math.min(x0, p.x) - 38;
    const passHi = Math.max(x0, p.x) + 38;
    for (const k of this.pickups) {
      k.t += dt;
      const dx = p.x - k.x;
      if (!p.dead && k.kind === "heal" && p.hp < p.maxHp && k.t > 0.4 && Math.abs(dx) < 320) k.x += Math.sign(dx) * Math.min(Math.abs(dx), 460 * dt);
      if (!p.dead && k.x > passLo && k.x < passHi && p.grounded) {
        if (k.kind === "weapon") {
          p.weaponId = k.weaponId;
          this.emit({ k: "weapon", x: k.x });
          this.burst(k.x, GROUND - 20, "spark", 14, 260);
        } else {
          if (p.hp >= p.maxHp) continue; // leave it for later
          p.hp = Math.min(p.maxHp, p.hp + HEAL);
          this.emit({ k: "heal", x: k.x });
          this.burst(k.x, GROUND - 22, "spark", 18, 300, GREEN);
        }
        k.t = -1;
      }
    }
    this.pickups = this.pickups.filter((k) => k.t >= 0 && k.t < PICKUP_LIFE);

    // slow recovery when you have not been hit for a while
    if (!p.dead && this.time - p.lastHurt > 4) p.hp = Math.min(p.maxHp, p.hp + 6 * dt);

    // corpses leaking
    for (const f of [p, ...this.enemies]) {
      if (f.dead && !f.thud && f.deadT > 0.5) {
        f.thud = true; // the body hits the ground
        this.emit({ k: "fall", x: f.x });
        this.dust(f.x, 8);
      }
      if (f.dead && f.deadT < 2.2) {
        f.poolT -= dt;
        if (f.poolT <= 0) {
          f.poolT = 0.12;
          this.stamp(f.x + f.fallDir * rand(10, 60), GROUND + rand(2, 26), rand(10, 20) * (1 - f.deadT / 3), 0.55);
        }
      }
    }
    this.enemies = this.enemies.filter((e) => !(e.dead && e.deadT > 7));
    this.stuck = this.stuck.filter((s) => this.enemies.includes(s.f));

    // spawning; nobody spawns during the hand test. The bow brings a rush of them.
    const alive = this.enemies.filter((e) => !e.dead).length;
    const maxAlive = Math.min(1 + Math.floor(this.kills / 3), 4) + (this.bow > 0 ? 2 : 0); // more at once as you get better
    if (this.mode === "fight" && !p.dead && alive < maxAlive) {
      this.spawnIn -= dt;
      if (this.spawnIn <= 0) this.spawn();
    }
    if (p.dead && !this.over && p.deadT > 1) this.over = true;

    this.updateParticles(dt);
  }

  nearest() {
    let best: Fighter | null = null;
    for (const e of this.enemies) if (!e.dead && (!best || Math.abs(e.x - this.player.x) < Math.abs(best.x - this.player.x))) best = e;
    return best;
  }

  spawn() {
    const side = Math.random() < 0.5 ? 1 : -1;
    const id = pick(WEAPON_IDS);
    const e = new Fighter(side > 0 ? W - 80 : 80, "enemy", id, 60, id === "spear" ? 250 : id === "axe" ? 260 : 300);
    e.cool = rand(0.6, 1.1);
    this.enemies.push(e);
    this.spawnIn = this.bow > 0 ? 0.45 : 1.3;
    this.emit({ k: "spawn", x: e.x });
  }

  // ───────── combat ─────────
  hurtSegs(f: Fighter, pose: Pose): { a: P; b: P; r: number }[] {
    return [
      { a: pose.head, b: pose.head, r: HEAD_R + 3 },
      { a: pose.pelvis, b: pose.neck, r: 9 },
      { a: pose.pelvis, b: pose.kneeN, r: 6 },
      { a: pose.kneeN, b: pose.footN, r: 5 },
      { a: pose.pelvis, b: pose.kneeF, r: 6 },
      { a: pose.kneeF, b: pose.footF, r: 5 },
    ];
  }

  combat(a: Fighter) {
    if (a.dead || !a.attacking) return;
    const t0 = a.prevAtkT;
    const t1 = a.atkT;
    const tm = a.timing;
    const s0 = tm.windup;
    const s1 = tm.windup + tm.strike;
    if (t0 < s0 && t1 >= s0) this.emit({ k: "swing", x: a.x, weapon: a.weaponId, me: a.team === "player" });
    if (t1 < s0 || t0 > s1) return;
    const pose = a.pose();
    const from = clamp(t0, s0, s1);
    const to = clamp(t1, s0, s1);
    let prevTip: P | null = null;
    const targets = a.team === "player" ? this.enemies : [this.player];
    for (let i = 0; i <= 4; i++) {
      const t = lerp(from, to, i / 4);
      const { grip, tip } = a.bladeAt(t, pose.shoulder);
      a.trail.push({ x: tip.x, y: tip.y, t: 0.16 });
      const base = { x: lerp(grip.x, tip.x, 0.18), y: lerp(grip.y, tip.y, 0.18) };
      // steel on steel: two blades crossing knock each other aside
      for (const d of targets) {
        if (d.dead || !d.attacking || a.hit.has(d)) continue;
        const dph = d.phase(d.atkT);
        if (dph.name === "recover" || (dph.name === "windup" && dph.p < 0.45)) continue;
        const db = d.bladeAt(d.atkT, d.pose().shoulder);
        const c = segClosest(base, tip, db.grip, db.tip);
        if (c.dist < 7) this.clash(a, d, c.point, dph.name === "windup" && d.team === "enemy"); // only you can parry
      }
      if (a.state !== "attack") return; // knocked out of the swing
      for (const d of targets) {
        if (d.dead || d.invT > 0 || a.hit.has(d)) continue;
        const dp = d.pose();
        for (const seg of this.hurtSegs(d, dp)) {
          const c = segClosest(base, tip, seg.a, seg.b);
          if (c.dist < seg.r + 2) {
            a.hit.add(d);
            const motion = prevTip ? { x: tip.x - prevTip.x, y: tip.y - prevTip.y } : { x: a.face, y: 0.2 };
            this.applyHit(a, d, c.point, motion);
            break;
          }
        }
      }
      prevTip = tip;
    }
  }

  /** Blades meet. Catching a swing as it is raised (a parry) staggers that fighter; meeting mid-cut bounces both. */
  clash(a: Fighter, d: Fighter, at: P, parry: boolean) {
    a.hit.add(d);
    d.hit.add(a);
    this.burst(at.x, at.y, "spark", 16, 520, "#fff6d8");
    this.emit({ k: "clash", x: at.x, parry });
    this.hitstop = 0.07;
    this.shake = this.reducedMotion ? 0 : 7;
    if (parry) {
      d.state = "hurt";
      d.hurtT = 0.4;
      d.vx = a.face * 240;
      d.cool = Math.max(d.cool, 0.6);
    } else {
      for (const f of [a, d]) {
        const tm = f.timing;
        f.atkT = f.prevAtkT = tm.windup + tm.strike; // straight into the recovery
        f.vx = -f.face * 230;
      }
    }
  }

  dust(x: number, n: number) {
    for (let i = 0; i < n; i++) {
      const dir = i % 2 ? 1 : -1;
      this.particles.push({ kind: "dust", x: x + dir * rand(4, 18), y: GROUND - 2, vx: dir * rand(60, 200), vy: -rand(10, 60), life: rand(0.35, 0.6), max: 0.6, size: rand(5, 11), color: "#3a3a42", gy: 0 });
    }
  }

  /** kind: a blade ("melee"), a special move or an arrow. Specials and arrows kill in one. */
  applyHit(a: Fighter, d: Fighter, at: P, motion: P, kind: "melee" | "special" | "arrow" = "melee") {
    const w = a.weapon;
    const mv = a.move;
    const special = kind === "special";
    const melee = kind === "melee";
    const comboK = melee && a.combo === 2 ? 1.3 : 1; // the third strike of a combo lands hardest
    const dmg = !melee ? 9999 : (a.team === "player" ? w.dmg : w.dmg * 0.42) * (mv?.dmg ?? 1) * comboK;
    const dir = kind === "arrow" ? Math.sign(motion.x) || a.face : a.face;
    d.hp -= dmg;
    d.lastHurt = this.time;
    d.flash = 0.12;
    d.invT = d.team === "player" ? 0.45 : 0.22; // a moment to recover so a crowd can't chain-kill you
    d.hurtT = 0.22;
    d.state = "hurt";
    d.vx = kind === "arrow" ? dir * 260 : a.face * w.knock * (mv?.knock ?? 1) * comboK;
    if (mv?.lift && melee) d.vy = -mv.lift;
    const len = Math.hypot(motion.x, motion.y) || 1;
    const dirX = (motion.x / len) * 0.7 + dir * 0.5;
    const dirY = (motion.y / len) * 0.5;
    this.burst(at.x, at.y, "spark", 6, 320);
    const killed = d.hp <= 0;
    this.emit({ k: killed ? "kill" : "hit", x: d.x, me: d.team === "player", special });
    if (killed) {
      d.hp = 0;
      d.die();
      d.dead = true;
      d.deadT = 0;
      d.fallDir = dir > 0 ? 1 : -1;
      d.vy = -260;
      d.state = "dead";
      this.bleed(at.x, at.y, dirX, dirY - 0.2, 70, 640);
      this.bleed(at.x, at.y, dirX * 0.4, -1, 24, 380);
      const arrow = kind === "arrow"; // arrows come fast: a lighter beat, so the rhythm keeps going
      this.hitstop = arrow ? 0.035 : 0.09;
      this.timeScale = this.reducedMotion ? 1 : arrow ? 0.65 : 0.35;
      this.shake = this.reducedMotion ? 0 : arrow ? 7 : 14;
      if (!this.reducedMotion && melee) this.cam = { kick: 1, x: at.x, y: at.y };
      if (d.team === "enemy") {
        this.kills++;
        if (!special && this.charge < CHARGE_MAX) {
          this.charge++;
          if (this.charge === CHARGE_MAX) this.emit({ k: "ready" });
        }
        if (this.bow <= 0 && !this.bowPending && ++this.bowMeter >= BOW_EVERY) this.bowPending = true;
        const x = clamp(d.x + dir * 90, 80, W - 80);
        const r = Math.random();
        if (r < 0.35) this.pickups.push({ kind: "heal", x, t: 0 });
        else if (r < 0.75) this.pickups.push({ kind: "weapon", x, weaponId: d.weaponId, t: 0 });
      }
    } else {
      this.bleed(at.x, at.y, dirX, dirY, 22, 460);
      this.hitstop = 0.04;
      this.shake = this.reducedMotion ? 0 : 6;
    }
  }

  // ───────── blood & particles ─────────
  bleed(x: number, y: number, dx: number, dy: number, n: number, power: number) {
    const base = Math.atan2(dy, dx);
    for (let i = 0; i < n; i++) {
      const ang = base + (Math.random() - 0.5) * 1.5;
      const sp = power * (0.25 + Math.random() * 0.85);
      this.particles.push({
        kind: "drop", x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - rand(0, 160),
        life: 1.6, max: 1.6, size: rand(1.5, 4.2), color: pick(BLOOD), gy: GROUND + rand(0, 46),
      });
    }
    for (let i = 0; i < Math.ceil(n / 4); i++) {
      const a = base + rand(-0.6, 0.6);
      this.particles.push({
        kind: "mist", x: x + rand(-4, 4), y: y + rand(-4, 4), vx: Math.cos(a) * rand(40, 200), vy: Math.sin(a) * rand(30, 140) - 30,
        life: rand(0.2, 0.45), max: 0.45, size: rand(4, 11), color: pick(BLOOD), gy: 0,
      });
    }
  }

  burst(x: number, y: number, kind: "spark", n: number, power: number, color = "#fff") {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2);
      const sp = rand(0.3, 1) * power;
      this.particles.push({ kind, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.08, 0.2), max: 0.2, size: rand(5, 12), color, gy: 0 });
    }
  }

  stamp(x: number, y: number, r: number, alpha: number) {
    const c = this.sctx;
    c.globalAlpha = alpha;
    c.fillStyle = pick(BLOOD);
    c.beginPath();
    c.ellipse(x, y, Math.max(2, r), Math.max(1, r * 0.3), 0, 0, Math.PI * 2);
    c.fill();
    c.globalAlpha = 1;
  }

  updateParticles(dt: number) {
    for (const q of this.particles) {
      q.life -= dt;
      if (q.kind === "drop") {
        q.vy += 2200 * dt;
        q.x += q.vx * dt;
        q.y += q.vy * dt;
        if (q.y >= q.gy) {
          this.stamp(q.x, q.gy, q.size * rand(1.2, 2.6), 0.55);
          q.life = 0;
        }
      } else {
        q.x += q.vx * dt;
        q.y += q.vy * dt;
        q.vx *= Math.pow(0.05, dt);
        q.vy *= Math.pow(0.05, dt);
      }
    }
    this.particles = this.particles.filter((q) => q.life > 0);
  }

  // ───────── render ─────────
  render(ctx: CanvasRenderingContext2D) {
    ctx.save();
    if (this.shake > 0) ctx.translate(rand(-this.shake, this.shake) * 0.5, rand(-this.shake, this.shake) * 0.5);
    // camera: punch in on a kill, lean in while the samurai draws for the special
    const sp0 = this.special && !this.special.done ? smooth(this.special.t / 0.45) : 0;
    const kick = Math.sin(Math.min(1, this.cam.kick) * Math.PI * 0.5);
    const zoom = 1 + 0.06 * kick + 0.08 * sp0;
    if (zoom > 1.0005) {
      const fx = sp0 > kick ? this.player.x : this.cam.x;
      const fy = sp0 > kick ? this.player.y : this.cam.y;
      ctx.translate(fx, fy);
      ctx.scale(zoom, zoom);
      ctx.translate(-fx, -fy);
    }

    // background
    const bg = ctx.createRadialGradient(W / 2, GROUND - 220, 40, W / 2, GROUND - 220, 1250);
    bg.addColorStop(0, "#0f0f13");
    bg.addColorStop(1, "#020203");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#050506";
    ctx.fillRect(0, GROUND, W, H - GROUND);
    ctx.strokeStyle = "#1b1b20";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, GROUND);
    ctx.lineTo(W, GROUND);
    ctx.stroke();
    ctx.drawImage(this.stains, 0, 0);

    // pickups
    for (const k of this.pickups) {
      ctx.save();
      ctx.globalAlpha = clamp((PICKUP_LIFE - k.t) / 2, 0, 1); // fades in its last two seconds
      if (k.kind === "weapon") {
        const y = GROUND - 10 + Math.sin(k.t * 3) * 3;
        const len = WEAPONS[k.weaponId].len;
        drawWeapon(ctx, k.weaponId, k.x - len * 0.4, y, k.x + len * 0.6, y - 4, "#cfcfcf", -1);
      } else {
        // spirit orb: restores health
        const y = GROUND - 26 + Math.sin(k.t * 2.4) * 5;
        const pulse = 0.6 + 0.4 * Math.sin(k.t * 4);
        ctx.shadowColor = GREEN;
        ctx.shadowBlur = 18 * pulse + 6;
        ctx.fillStyle = GREEN;
        ctx.globalAlpha *= 0.85;
        ctx.beginPath();
        ctx.arc(k.x, y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha *= (0.3 * pulse) / 0.85;
        ctx.strokeStyle = GREEN;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(k.x, y, 12 + pulse * 4, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // special: the world goes dark while the samurai draws
    const sp = this.special;
    if (sp && !sp.done) {
      const k = smooth(sp.t / 0.35);
      ctx.fillStyle = `rgba(0,0,0,${0.7 * k})`;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = `rgba(255,255,255,${0.25 * k})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 10]);
      ctx.beginPath();
      ctx.ellipse(sp.fromX, GROUND + 6, SPECIAL_RANGE * k, 14 * k, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      if (sp.style === "heaven") {
        // the marked: a thread of light over every target
        for (const e of sp.targets) {
          const pose = e.pose();
          const g = ctx.createLinearGradient(0, 0, 0, pose.head.y);
          g.addColorStop(0, "rgba(255,255,255,0)");
          g.addColorStop(1, `rgba(255,255,255,${0.55 * k})`);
          ctx.strokeStyle = g;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(e.x, 0);
          ctx.lineTo(e.x, pose.head.y - 20);
          ctx.stroke();
        }
      }
    }

    // pillars of light (heaven's fall)
    for (const pl of this.pillars) {
      const k = pl.t / pl.max;
      const w = 34 * k + 4;
      const g = ctx.createLinearGradient(pl.x - w, 0, pl.x + w, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, `rgba(255,255,255,${0.75 * k})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(pl.x - w, 0, w * 2, GROUND + 4);
      ctx.fillStyle = `rgba(255,255,255,${k})`;
      ctx.fillRect(pl.x - 1.5, 0, 3, GROUND + 4);
    }

    // shockwaves along the ground
    for (const r of this.rings) {
      const k = r.t / r.max;
      const e = 1 - Math.pow(k, 2);
      ctx.save();
      ctx.strokeStyle = `rgba(255,255,255,${0.7 * k})`;
      ctx.shadowColor = "#fff";
      ctx.shadowBlur = 12;
      ctx.lineWidth = 3 * k + 0.5;
      ctx.beginPath();
      ctx.ellipse(r.x, GROUND + 4, 30 + r.reach * e, 6 + 18 * e, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // afterimages of a flash-step
    for (const g of this.ghosts) this.drawGhost(ctx, g);

    for (const e of this.enemies) this.drawFighter(ctx, e);
    this.drawFighter(ctx, this.player);

    // the whirlwind's blade circling the samurai
    if (sp && sp.style === "whirlwind" && sp.done && sp.t < SPECIALS.whirlwind.release + 0.5) {
      const p = this.player;
      const k = 1 - (sp.t - SPECIALS.whirlwind.release) / 0.5;
      ctx.save();
      ctx.strokeStyle = `rgba(255,255,255,${0.85 * k})`;
      ctx.shadowColor = "#fff";
      ctx.shadowBlur = 14;
      ctx.lineCap = "round";
      for (let i = 0; i < 3; i++) {
        const a0 = sp.t * 38 + i * 2.1;
        ctx.lineWidth = 3 - i * 0.8;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y - 34 + i * 10, 84 + i * 14, 24 + i * 4, 0, a0, a0 + 2.4);
        ctx.stroke();
      }
      ctx.restore();
    }

    // arrows: in flight, and stuck where they landed
    for (const a of this.arrows) {
      const ang = Math.atan2(a.vy, a.vx);
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.x - c * 34, a.y - s * 34);
      ctx.lineTo(a.x - c * 110, a.y - s * 110);
      ctx.stroke();
      drawArrow(ctx, a.x - c * 34, a.y - s * 34, ang, 34, "#f0f0f2");
    }
    for (const st of this.stuck) {
      const f = st.f;
      const pose = f.pose();
      const torso = Math.atan2(pose.neck.y - pose.pelvis.y, pose.neck.x - pose.pelvis.x);
      const ang = torso + st.rel;
      const at = { x: lerp(pose.pelvis.x, pose.neck.x, st.u), y: lerp(pose.pelvis.y, pose.neck.y, st.u) };
      ctx.save();
      ctx.globalAlpha = f.dead ? clamp(1 - (f.deadT - 5) / 2, 0, 1) : 1;
      drawArrow(ctx, at.x - Math.cos(ang) * 30, at.y - Math.sin(ang) * 30, ang, 30, "#cfcfd2", false);
      ctx.restore();
    }

    // special slashes
    for (const sl of this.slashes) {
      const k = sl.t / sl.max;
      ctx.save();
      ctx.strokeStyle = `rgba(255,255,255,${k})`;
      ctx.shadowColor = "#fff";
      ctx.shadowBlur = 12;
      ctx.lineWidth = sl.w * (0.4 + k);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(sl.x1, sl.y1);
      ctx.lineTo(sl.x2, sl.y2);
      ctx.stroke();
      ctx.restore();
    }

    // slash trails
    for (const f of [this.player, ...this.enemies]) {
      const tr = f.trail;
      for (let i = 1; i < tr.length; i++) {
        const a = tr[i - 1];
        const b = tr[i];
        if (Math.hypot(a.x - b.x, a.y - b.y) > 90) continue;
        ctx.strokeStyle = `rgba(255,255,255,${Math.max(0, b.t / 0.16) * 0.55})`;
        ctx.lineWidth = 3 * (b.t / 0.16) + 0.5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // particles
    for (const q of this.particles) {
      const k = clamp(q.life / q.max, 0, 1);
      if (q.kind === "mist" || q.kind === "dust") {
        const r = q.size * (1.6 - k * 0.6);
        const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, r);
        g.addColorStop(0, q.color);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.globalAlpha = k * (q.kind === "mist" ? 0.32 : 0.5);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (q.kind === "drop") {
        ctx.globalAlpha = Math.min(1, k * 3);
        ctx.strokeStyle = q.color;
        ctx.shadowColor = q.color;
        ctx.shadowBlur = 6;
        ctx.lineWidth = q.size;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(q.x, q.y);
        ctx.lineTo(q.x - q.vx * 0.018, q.y - q.vy * 0.018);
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else {
        ctx.globalAlpha = k;
        ctx.strokeStyle = q.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(q.x, q.y);
        ctx.lineTo(q.x + q.vx * 0.04, q.y + q.vy * 0.04);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    if (this.whiteout > 0) {
      ctx.fillStyle = `rgba(255,255,255,${(this.whiteout / 0.18) * 0.25})`;
      ctx.fillRect(0, 0, W, H);
    }

    ctx.restore();
    ctx.save();
    // ground fog + vignette (screen space: they don't zoom)
    const fog = ctx.createLinearGradient(0, GROUND - 120, 0, GROUND + 40);
    fog.addColorStop(0, "rgba(20,20,26,0)");
    fog.addColorStop(1, "rgba(20,20,26,0.35)");
    ctx.fillStyle = fog;
    ctx.fillRect(0, GROUND - 120, W, 160);
    const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.62);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(0,0,0,0.85)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
    if (this.banner) this.drawBanner(ctx, this.banner);
    ctx.restore();
  }

  /** The name of a special move (or the bow) in large brush-like type, fading in and out. */
  drawBanner(ctx: CanvasRenderingContext2D, b: NonNullable<Game["banner"]>) {
    const age = b.max - b.t;
    const a = Math.min(1, age / 0.15) * Math.min(1, b.t / 0.45);
    const y = 300 - (1 - smooth(age / 0.35)) * 14;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = b.color;
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 26;
    ctx.font = `300 118px "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif`;
    ctx.fillText(b.big, W / 2, y);
    ctx.shadowBlur = 0;
    const spaced = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    spaced.letterSpacing = "12px";
    ctx.font = `500 24px ui-monospace, "SF Mono", Menlo, monospace`;
    ctx.globalAlpha = a * 0.8;
    ctx.fillStyle = "#e4e4e6";
    ctx.fillText(b.small.toUpperCase(), W / 2, y + 100);
    spaced.letterSpacing = "0px";
    ctx.restore();
  }

  /** A fading afterimage: just the lines of the body and blade. */
  drawGhost(ctx: CanvasRenderingContext2D, g: Ghost) {
    const pose = g.pose;
    ctx.save();
    ctx.translate(g.dx, 0);
    ctx.globalAlpha = Math.min(1, g.a);
    ctx.strokeStyle = "#e4e4e6";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    this.drawLimb(ctx, pose.pelvis, pose.kneeF, pose.footF);
    this.drawLimb(ctx, pose.pelvis, pose.kneeN, pose.footN);
    this.drawLimb(ctx, pose.shoulder, pose.elbowN, pose.handN);
    this.drawLimb(ctx, pose.shoulder, pose.elbowF, pose.handF);
    ctx.beginPath();
    ctx.moveTo(pose.pelvis.x, pose.pelvis.y);
    ctx.lineTo(pose.neck.x, pose.neck.y);
    ctx.moveTo(pose.handN.x, pose.handN.y);
    ctx.lineTo(pose.tip.x, pose.tip.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pose.head.x, pose.head.y, HEAD_R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  drawLimb(ctx: CanvasRenderingContext2D, a: P, b: P, c: P) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.stroke();
  }

  drawFighter(ctx: CanvasRenderingContext2D, f: Fighter) {
    const pose = f.pose();
    const isP = f.team === "player";
    const col = f.flash > 0 ? "#ffffff" : isP ? "#e4e4e6" : "#66666c";
    const fade = f.dead ? clamp(1 - (f.deadT - 5) / 2, 0, 1) : 1;
    ctx.save();
    ctx.globalAlpha = fade;

    // ground shadow
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.beginPath();
    ctx.ellipse(f.x, GROUND + 4, 34, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    if (f.flip && !f.grounded && !f.dead) {
      const spin = clamp(f.airT / 0.75, 0, 1) * Math.PI * 2 * f.face;
      ctx.translate(pose.pelvis.x, pose.pelvis.y - 20);
      ctx.rotate(spin);
      ctx.translate(-pose.pelvis.x, -(pose.pelvis.y - 20));
    }

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = isP ? 7 : 0;
    ctx.lineWidth = f.flash > 0 ? 5 : 4;

    this.drawLimb(ctx, pose.shoulder, pose.elbowF, pose.handF); // far arm
    this.drawLimb(ctx, pose.pelvis, pose.kneeF, pose.footF); // far leg
    ctx.beginPath(); // torso
    ctx.moveTo(pose.pelvis.x, pose.pelvis.y);
    ctx.lineTo(pose.neck.x, pose.neck.y);
    ctx.stroke();
    this.drawLimb(ctx, pose.pelvis, pose.kneeN, pose.footN); // near leg

    // head
    ctx.fillStyle = "#050506";
    ctx.beginPath();
    ctx.arc(pose.head.x, pose.head.y, HEAD_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    this.drawLimb(ctx, pose.shoulder, pose.elbowN, pose.handN); // near arm
    if (!f.dead) {
      if (f.bowOn && !f.attacking) drawBow(ctx, pose.handF, pose.handN, f.face, f.aimAng, f.drawK, isP ? "#e4e4e6" : col);
      else drawWeapon(ctx, f.weaponId, pose.handN.x, pose.handN.y, pose.tip.x, pose.tip.y, col, f.face);
    }

    // a glint on an enemy's blade as it is raised: the tell that a cut is coming
    if (!isP && !f.dead && f.attacking) {
      const ph = f.phase(f.atkT);
      if (ph.name === "windup") {
        const k = Math.sin(ph.p * Math.PI);
        const r = 3 + 9 * k;
        ctx.save();
        ctx.globalAlpha = 0.9 * k;
        ctx.strokeStyle = "#fff";
        ctx.shadowColor = "#fff";
        ctx.shadowBlur = 10;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pose.tip.x - r, pose.tip.y);
        ctx.lineTo(pose.tip.x + r, pose.tip.y);
        ctx.moveTo(pose.tip.x, pose.tip.y - r);
        ctx.lineTo(pose.tip.x, pose.tip.y + r);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (isP) this.drawHat(ctx, pose, f, col);

    // enemy hp pip
    if (!isP && !f.dead) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#222";
      ctx.fillRect(f.x - 20, pose.head.y - 36, 40, 3);
      ctx.fillStyle = BLOOD[0];
      ctx.fillRect(f.x - 20, pose.head.y - 36, 40 * (f.hp / f.maxHp), 3);
    }
    ctx.restore();

    if (this.debug) this.drawDebug(ctx, f, pose);
  }

  drawHat(ctx: CanvasRenderingContext2D, pose: Pose, f: Fighter, col: string) {
    const h = pose.head;
    const tilt = f.lean * 0.5 * f.face;
    ctx.save();
    ctx.translate(h.x, h.y - 3);
    ctx.rotate(tilt);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#08080a";
    ctx.strokeStyle = col;
    ctx.lineWidth = 3;
    ctx.beginPath(); // kasa: wide cone
    ctx.moveTo(-30, 0);
    ctx.quadraticCurveTo(-14, -10, 0, -26);
    ctx.quadraticCurveTo(14, -10, 30, 0);
    ctx.quadraticCurveTo(0, 7, -30, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 1.2; // bamboo weave
    ctx.globalAlpha *= 0.55;
    ctx.beginPath();
    ctx.moveTo(-14, -2); ctx.lineTo(-4, -17);
    ctx.moveTo(0, 1); ctx.lineTo(0, -22);
    ctx.moveTo(14, -2); ctx.lineTo(4, -17);
    ctx.stroke();
    ctx.restore();
  }

  drawDebug(ctx: CanvasRenderingContext2D, f: Fighter, pose: Pose) {
    ctx.save();
    ctx.lineWidth = 1;
    if (f.dead) { ctx.restore(); return; }
    ctx.strokeStyle = "rgba(255,143,143,0.8)";
    for (const s of this.hurtSegs(f, pose)) {
      ctx.beginPath();
      ctx.arc(s.a.x, s.a.y, s.r, 0, Math.PI * 2);
      ctx.arc(s.b.x, s.b.y, s.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "#86f0ae";
    for (const j of [pose.pelvis, pose.neck, pose.head, pose.shoulder, pose.elbowN, pose.handN, pose.elbowF, pose.handF, pose.kneeN, pose.footN, pose.kneeF, pose.footF, pose.tip]) {
      ctx.beginPath();
      ctx.arc(j.x, j.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (f.attacking) {
      const ph = f.phase(f.atkT);
      ctx.strokeStyle = ph.name === "strike" ? "#fff" : "#555";
      ctx.lineWidth = ph.name === "strike" ? 3 : 1;
      ctx.beginPath();
      ctx.moveTo(pose.handN.x, pose.handN.y);
      ctx.lineTo(pose.tip.x, pose.tip.y);
      ctx.stroke();
      ctx.fillStyle = "#86f0ae";
      ctx.font = "11px monospace";
      ctx.fillText(ph.name, f.x - 16, f.y - 130);
    }
    ctx.restore();
  }
}
