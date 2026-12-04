import { clamp, deg, ik2, lerp, P, smooth } from "./math";
import { AttackMove, WEAPONS, Weapon, WeaponId } from "./weapons";

export const GROUND = 940;
export const STAND = 68; // pelvis height above the ground
// The world is wide so the line men read small, distant and quiet on screen.
export const W = 2160;
export const H = 1215;

// body proportions (the "anatomy")
export const LEG = 36;
export const TORSO = 48;
export const ARM = 26;
export const HEAD_R = 11;

export type State = "idle" | "walk" | "attack" | "hurt" | "dead";
export type Team = "player" | "enemy";

export interface Pose {
  pelvis: P;
  neck: P;
  head: P;
  shoulder: P;
  elbowN: P; // near arm = weapon arm
  handN: P;
  elbowF: P;
  handF: P;
  kneeN: P;
  footN: P;
  kneeF: P;
  footF: P;
  tip: P; // weapon tip
  grip: P;
}

export interface Ctrl {
  move: number; // -1..1
  jump: boolean;
  jumpDir?: number; // vault direction when jumping without walking
}

export const JUMP_V = 1050; // tall enough to vault over a line man

export class Fighter {
  x: number;
  y = GROUND - STAND;
  vx = 0;
  vy = 0;
  face: 1 | -1 = 1;
  team: Team;
  hp: number;
  maxHp: number;
  weaponId: WeaponId;
  state: State = "idle";
  atkT = 0;
  prevAtkT = 0;
  hit = new Set<Fighter>();
  hurtT = 0;
  invT = 0;
  flash = 0;
  lean = 0.08;
  walkPh = 0;
  walk = 0;
  grounded = true;
  dead = false;
  deadT = 0;
  fallDir: 1 | -1 = 1;
  poolT = 0;
  speed: number;
  cool = 1;
  trail: { x: number; y: number; t: number }[] = [];
  move: AttackMove | null = null;
  lastMove = "";
  frozen = false; // held still during a special move
  flip = false; // somersault while vaulting
  airT = 0;
  lastSide = 0; // which side the player was on (enemies need a moment to turn)
  lastHurt = -99;

  constructor(x: number, team: Team, weaponId: WeaponId, hp: number, speed: number) {
    this.x = x;
    this.team = team;
    this.weaponId = weaponId;
    this.hp = this.maxHp = hp;
    this.speed = speed;
  }

  get weapon(): Weapon {
    return WEAPONS[this.weaponId];
  }
  get attacking() {
    return this.state === "attack";
  }
  get total() {
    const t = this.timing;
    return t.windup + t.strike + t.recover;
  }

  /** Phase durations of the current attack (weapon timing × the chosen move's speed). */
  get timing() {
    const w = this.weapon;
    const k = this.move?.time ?? 1;
    return { windup: w.windup * k, strike: w.strike * k, recover: w.recover * k };
  }

  phase(t: number) {
    const w = this.timing;
    if (t < w.windup) return { name: "windup" as const, p: t / w.windup };
    if (t < w.windup + w.strike) return { name: "strike" as const, p: (t - w.windup) / w.strike };
    return { name: "recover" as const, p: clamp((t - w.windup - w.strike) / w.recover, 0, 1) };
  }

  canAct() {
    return !this.dead && this.state !== "attack" && this.hurtT <= 0;
  }

  startAttack() {
    if (!this.canAct()) return false;
    this.state = "attack";
    this.atkT = 0;
    this.prevAtkT = 0;
    this.hit.clear();
    // pick a random technique, never the same one twice in a row
    const options = this.weapon.moves.filter((mv) => mv.name !== this.lastMove);
    this.move = options[Math.floor(Math.random() * options.length)];
    this.lastMove = this.move.name;
    this.vx += this.face * this.weapon.lunge * 0.4;
    return true;
  }

  step(dt: number, ctrl: Ctrl) {
    this.flash = Math.max(0, this.flash - dt);
    this.invT = Math.max(0, this.invT - dt);
    this.trail = this.trail.filter((p) => (p.t -= dt) > 0);
    if (this.frozen) return;

    if (this.dead) {
      this.deadT += dt;
      this.vx *= Math.pow(0.02, dt);
      this.physics(dt);
      return;
    }

    this.hurtT = Math.max(0, this.hurtT - dt);
    this.cool -= dt;

    if (this.state === "attack") {
      this.prevAtkT = this.atkT;
      this.atkT += dt;
      const ph = this.phase(this.atkT);
      if (ph.name === "strike" && this.grounded) this.vx += this.face * this.weapon.lunge * dt * 6;
      if (this.atkT >= this.total) this.state = "idle";
    } else if (this.hurtT > 0) {
      this.state = "hurt";
    } else if (this.state === "hurt") {
      this.state = "idle";
    }

    if (this.state === "idle" || this.state === "walk") {
      const target = ctrl.move * this.speed;
      // on the ground you steer freely; in the air you keep your momentum unless you steer
      if (this.grounded || Math.abs(ctrl.move) > 0.05) this.vx += (target - this.vx) * Math.min(1, dt * (this.grounded ? 16 : 5));
      this.state = Math.abs(ctrl.move) > 0.05 ? "walk" : "idle";
      if (ctrl.jump && this.grounded) {
        this.vy = -JUMP_V;
        this.grounded = false;
        this.flip = true;
        this.airT = 0;
        const dir = Math.abs(ctrl.move) > 0.05 ? Math.sign(ctrl.move) : ctrl.jumpDir ?? 0;
        if (dir) this.vx = dir * this.speed * 1.3;
      }
    } else if (!this.grounded && this.state === "attack") {
      this.vx *= Math.pow(0.4, dt); // keep flying through an aerial strike
    } else {
      this.vx *= Math.pow(0.004, dt); // slide to a stop while attacking / hurt
    }

    this.physics(dt);
    if (this.grounded) this.flip = false;
    else this.airT += dt;
    if (this.state === "attack") this.flip = false;

    // pose drivers
    const speedFrac = clamp(Math.abs(this.vx) / this.speed, 0, 1);
    this.walk += ((this.grounded && this.state !== "attack" ? speedFrac : 0) - this.walk) * Math.min(1, dt * 10);
    this.walkPh += this.vx * this.face * dt * 0.05;

    let lean = 0.08;
    if (this.state === "walk") lean = 0.1 + 0.18 * clamp(Math.abs(this.vx) / this.speed, 0, 1);
    if (this.state === "hurt") lean = -0.45;
    if (this.state === "attack" && this.move) {
      const ph = this.phase(this.atkT);
      const [a, b] = this.move.lean;
      lean = ph.name === "windup" ? lerp(0.08, a, smooth(ph.p)) : ph.name === "strike" ? lerp(a, b, smooth(ph.p)) : lerp(b, 0.08, smooth(ph.p));
    }
    this.lean += (lean - this.lean) * Math.min(1, dt * 28);
  }

  private physics(dt: number) {
    this.vy += 2500 * dt;
    this.x = clamp(this.x + this.vx * dt, 60, W - 60);
    this.y += this.vy * dt;
    const floor = GROUND - STAND;
    if (this.y >= floor) {
      this.y = floor;
      this.vy = 0;
      this.grounded = true;
    } else this.grounded = false;
  }

  /** Where the weapon hand sits relative to the shoulder (x forward, y down) and the blade angle. */
  localWeapon(t: number | null) {
    const w = this.weapon;
    const guard = w.kind === "swing" ? { hx: 26, hy: 20, phi: deg(-55) } : { hx: 30, hy: 22, phi: deg(-8) };
    let r = guard;
    if (t === null) {
      r = { hx: guard.hx + Math.sin(this.walkPh * 2) * 3 * this.walk, hy: guard.hy + Math.sin(this.walkPh * 2 + 1) * 4 * this.walk, phi: guard.phi };
    } else {
      const mv = this.move ?? w.moves[0];
      const raise = { hx: mv.raise.hx, hy: mv.raise.hy, phi: deg(mv.raise.phi) };
      const end = { hx: mv.end.hx, hy: mv.end.hy, phi: deg(mv.end.phi) };
      const ph = this.phase(t);
      const mix = (a: typeof guard, b: typeof guard, k: number) => ({ hx: lerp(a.hx, b.hx, k), hy: lerp(a.hy, b.hy, k), phi: lerp(a.phi, b.phi, k) });
      if (ph.name === "windup") r = mix(guard, raise, smooth(ph.p));
      else if (ph.name === "strike") r = mix(raise, end, 1 - Math.pow(1 - ph.p, 2.2));
      else r = mix(end, guard, smooth(ph.p));
    }
    const d = Math.hypot(r.hx, r.hy);
    if (d > 50) r = { ...r, hx: (r.hx / d) * 50, hy: (r.hy / d) * 50 };
    return r;
  }

  /** Blade segment (grip → tip) at attack time t, using the current shoulder position. */
  bladeAt(t: number, shoulder: P) {
    const lw = this.localWeapon(t);
    const grip = { x: shoulder.x + lw.hx * this.face, y: shoulder.y + lw.hy };
    const tip = { x: grip.x + Math.cos(lw.phi) * this.face * this.weapon.len, y: grip.y + Math.sin(lw.phi) * this.weapon.len };
    return { grip, tip };
  }

  pose(): Pose {
    const face = this.face;
    const crouch = this.attacking ? 4 : 0;
    const bob = this.walk * Math.abs(Math.sin(this.walkPh)) * 3;
    const pelvis = { x: this.x, y: this.y + crouch + bob };
    const dx = Math.sin(this.lean) * face;
    const dy = -Math.cos(this.lean);
    const neck = { x: pelvis.x + dx * TORSO, y: pelvis.y + dy * TORSO };
    const head = { x: neck.x + dx * (HEAD_R + 4), y: neck.y + dy * (HEAD_R + 4) };
    const shoulder = { x: neck.x - dx * 5, y: neck.y - dy * 5 };

    // legs
    const G = GROUND;
    let fa: P, fb: P;
    if (!this.grounded) {
      fa = { x: pelvis.x + face * 14, y: pelvis.y + 46 };
      fb = { x: pelvis.x - face * 6, y: pelvis.y + 40 };
    } else if (this.attacking || this.state === "hurt") {
      fa = { x: pelvis.x + face * 24, y: G };
      fb = { x: pelvis.x - face * 20, y: G };
    } else {
      const sa = { x: pelvis.x + face * 16, y: G };
      const sb = { x: pelvis.x - face * 14, y: G };
      const ph = this.walkPh;
      const wa = { x: pelvis.x + face * Math.sin(ph) * 26, y: G - Math.max(0, Math.cos(ph)) * 14 };
      const wb = { x: pelvis.x + face * Math.sin(ph + Math.PI) * 26, y: G - Math.max(0, Math.cos(ph + Math.PI)) * 14 };
      fa = { x: lerp(sa.x, wa.x, this.walk), y: lerp(sa.y, wa.y, this.walk) };
      fb = { x: lerp(sb.x, wb.x, this.walk), y: lerp(sb.y, wb.y, this.walk) };
    }
    const legN = ik2(pelvis.x, pelvis.y + 2, fa.x, fa.y, LEG, LEG, -face);
    const legF = ik2(pelvis.x, pelvis.y + 2, fb.x, fb.y, LEG, LEG, -face);

    // arms
    let grip: P, tip: P;
    if (this.dead) {
      grip = { x: shoulder.x + face * 8, y: shoulder.y + 48 };
      tip = grip;
    } else {
      const lw = this.localWeapon(this.attacking ? this.atkT : null);
      grip = { x: shoulder.x + lw.hx * face, y: shoulder.y + lw.hy };
      tip = { x: grip.x + Math.cos(lw.phi) * face * this.weapon.len, y: grip.y + Math.sin(lw.phi) * this.weapon.len };
    }
    const armN = ik2(shoulder.x, shoulder.y, grip.x, grip.y, ARM, ARM, face);
    const bd = Math.hypot(tip.x - grip.x, tip.y - grip.y) || 1;
    const farT = this.dead
      ? { x: shoulder.x - face * 6, y: shoulder.y + 46 }
      : { x: armN.end.x - ((tip.x - grip.x) / bd) * 16, y: armN.end.y - ((tip.y - grip.y) / bd) * 16 };
    const armF = ik2(shoulder.x, shoulder.y, farT.x, farT.y, ARM, ARM, face);

    return {
      pelvis, neck, head, shoulder,
      elbowN: armN.joint, handN: armN.end,
      elbowF: armF.joint, handF: armF.end,
      kneeN: legN.joint, footN: legN.end,
      kneeF: legF.joint, footF: legF.end,
      tip, grip: armN.end,
    };
  }
}
