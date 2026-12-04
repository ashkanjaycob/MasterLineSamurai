import { clamp, deg, ik2, lerp, P, rand, smooth } from "./math";
import { AttackMove, Key, WEAPONS, Weapon, WeaponId } from "./weapons";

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
  thud = false; // the fall has been heard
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
  // animation state
  t = 0; // own clock (breathing, timers)
  stance = 0; // 0 = walking feet, 1 = planted fighting stance (blended, never snapped)
  air = 0; // 0 = on the ground, 1 = tucked in the air (blended)
  land = 0; // landing dip timer
  combo = 0; // quick follow-up strikes: 0, 1, 2
  lastAtkEnd = -9;
  retreat = 0; // enemies step back after swinging
  deathLean = 0; // lean at the moment of death
  deathFeet: [number, number] = [16, -14]; // foot offsets from x at the moment of death
  dashing = false; // flash-stepping toward an enemy
  dashK = 0; // dash pose, blended
  bowOn = false; // holding the bonus bow
  shotT = 1; // time since the last arrow left the string
  aimAng = 0; // bow aim: 0 = straight ahead, negative = up
  guard: Key | null = null; // a held weapon pose during special moves (degrees)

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
    const k = (this.move?.time ?? 1) * (1 - 0.1 * this.combo); // follow-ups come faster
    return { windup: w.windup * k, strike: w.strike * k, recover: w.recover * k };
  }

  /** How far the bowstring is drawn, 0..1: it snaps forward on release, then is drawn again. */
  get drawK() {
    return smooth(clamp((this.shotT - 0.06) / 0.2, 0, 1));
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
    // a strike right after the last one flows on as a combo
    this.combo = this.team === "player" && this.t - this.lastAtkEnd < 0.32 ? Math.min(2, this.combo + 1) : 0;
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
    this.t += dt;
    this.shotT += dt;
    this.dashK += ((this.dashing ? 1 : 0) - this.dashK) * Math.min(1, dt * 22);
    this.land = Math.max(0, this.land - dt);
    this.retreat = Math.max(0, this.retreat - dt);

    if (this.dead) {
      this.deadT += dt;
      this.vx *= Math.pow(this.grounded ? 0.02 : 0.4, dt);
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
      if (this.atkT >= this.total) {
        this.state = "idle";
        this.lastAtkEnd = this.t;
        if (this.team === "enemy") this.retreat = rand(0.18, 0.42);
      }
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

    const wasGrounded = this.grounded;
    const fallV = this.vy;
    this.physics(dt);
    if (this.grounded && !wasGrounded && fallV > 300) this.land = 0.2; // knees take the landing
    if (this.grounded) this.flip = false;
    else this.airT += dt;
    if (this.state === "attack") this.flip = false;
    const k = Math.min(1, dt * 14);
    this.stance += ((this.attacking || this.state === "hurt" ? 1 : 0) - this.stance) * k;
    this.air += ((this.grounded ? 0 : 1) - this.air) * Math.min(1, dt * (this.grounded ? 18 : 9));

    // pose drivers
    const speedFrac = clamp(Math.abs(this.vx) / this.speed, 0, 1);
    this.walk += ((this.grounded && this.state !== "attack" ? speedFrac : 0) - this.walk) * Math.min(1, dt * 10);
    this.walkPh += this.vx * this.face * dt * 0.05;

    let lean = 0.08;
    if (this.state === "walk") lean = 0.1 + 0.18 * clamp(Math.abs(this.vx) / this.speed, 0, 1);
    if (this.state === "hurt") lean = -0.45;
    if (this.dashing) lean = 0.62; // low and forward
    if (this.bowOn && this.state !== "attack") lean = this.shotT < 0.12 ? -0.08 : 0.03; // upright to shoot, a small recoil on release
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
    if (t === null && this.guard) {
      r = { hx: this.guard.hx, hy: this.guard.hy, phi: deg(this.guard.phi) };
    } else if (t === null) {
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

  /** Called once when the fighter dies: freezes the feet and lean the collapse starts from. */
  die() {
    const p = this.pose();
    this.deathLean = this.lean;
    this.deathFeet = [p.footN.x - this.x, p.footF.x - this.x];
  }

  pose(): Pose {
    if (this.dead) return this.deadPose();
    const face = this.face;
    const G = GROUND;

    // body height: a dip into the wind-up, rising through the cut; a squat on landing; slow breathing at rest
    let crouch = 0;
    if (this.attacking) {
      const ph = this.phase(this.atkT);
      crouch = ph.name === "windup" ? 3 + 6 * smooth(ph.p) : ph.name === "strike" ? lerp(9, 3, ph.p) : 3 * (1 - ph.p);
    }
    const landK = this.land / 0.2;
    crouch += 13 * landK * landK + 12 * this.dashK;
    const rest = (1 - this.walk) * (1 - this.stance) * (1 - this.air);
    const breathe = Math.sin(this.t * 2.3);
    const bob = this.walk * Math.abs(Math.sin(this.walkPh)) * 3;
    const pelvis = { x: this.x, y: this.y + crouch + bob + breathe * 1.2 * rest };

    const lean = this.lean + breathe * 0.02 * rest + landK * 0.25;
    const dx = Math.sin(lean) * face;
    const dy = -Math.cos(lean);
    const neck = { x: pelvis.x + dx * TORSO, y: pelvis.y + dy * TORSO };
    const head = { x: neck.x + dx * (HEAD_R + 4), y: neck.y + dy * (HEAD_R + 4) };
    const shoulder = { x: neck.x - dx * 5, y: neck.y - dy * 5 };

    // legs: walking feet, the planted fighting stance and the airborne tuck, all blended
    const ph = this.walkPh;
    const walkA = { x: lerp(face * 16, face * Math.sin(ph) * 26, this.walk), y: lerp(0, -Math.max(0, Math.cos(ph)) * 14, this.walk) };
    const walkB = { x: lerp(-face * 14, face * Math.sin(ph + Math.PI) * 26, this.walk), y: lerp(0, -Math.max(0, Math.cos(ph + Math.PI)) * 14, this.walk) };
    let lunge = 0; // the front foot steps into the cut
    if (this.attacking) {
      const p2 = this.phase(this.atkT);
      lunge = p2.name === "windup" ? -4 * smooth(p2.p) : p2.name === "strike" ? lerp(-4, 12, smooth(p2.p)) : 12 * (1 - smooth(p2.p));
    }
    const hurt = this.state === "hurt";
    const stA = { x: face * (hurt ? 18 : 24 + lunge + 12 * this.dashK), y: 0 };
    const stB = { x: -face * (hurt ? 28 : 20 + 16 * this.dashK), y: 0 };
    const tuck = this.flip ? 1 : 0.6;
    const airA = { x: face * 14, y: -(STAND - 46 + 18 * tuck) };
    const airB = { x: -face * 6, y: -(STAND - 40 + 22 * tuck) };
    const stance = Math.max(this.stance, this.dashK); // a flash-step lands in a long, low stance
    const foot = (w: P, st: P, ai: P) => {
      const gx = lerp(w.x, st.x, stance);
      const gy = lerp(w.y, st.y, stance);
      return { x: pelvis.x + lerp(gx, ai.x, this.air), y: lerp(G + gy, pelvis.y + STAND + ai.y, this.air) };
    };
    const fa = foot(walkA, stA, airA);
    const fb = foot(walkB, stB, airB);
    const legN = ik2(pelvis.x, pelvis.y + 2, fa.x, fa.y, LEG, LEG, -face);
    const legF = ik2(pelvis.x, pelvis.y + 2, fb.x, fb.y, LEG, LEG, -face);

    if (this.bowOn && !this.attacking) {
      // the bow: the far arm holds it out along the aim, the near hand draws the string to the cheek
      const ca = Math.cos(this.aimAng);
      const sa = Math.sin(this.aimAng);
      const bowHand = { x: shoulder.x + face * ca * 47, y: shoulder.y + 3 + sa * 47 };
      const draw = this.drawK;
      const pull = lerp(6, 42, draw);
      const nock = { x: bowHand.x - face * ca * pull, y: bowHand.y - sa * pull + breathe * 0.5 * rest };
      const armF = ik2(shoulder.x, shoulder.y, bowHand.x, bowHand.y, ARM, ARM, face);
      const armN = ik2(shoulder.x, shoulder.y, nock.x, nock.y, ARM, ARM, -face);
      return {
        pelvis, neck, head, shoulder,
        elbowN: armN.joint, handN: armN.end,
        elbowF: armF.joint, handF: armF.end,
        kneeN: legN.joint, footN: legN.end,
        kneeF: legF.joint, footF: legF.end,
        tip: bowHand, grip: bowHand,
      };
    }

    // arms: the weapon hand follows the technique; the off hand rides the handle
    const lw = this.localWeapon(this.attacking ? this.atkT : null);
    const grip = { x: shoulder.x + lw.hx * face, y: shoulder.y + lw.hy + breathe * 0.8 * rest };
    const tip = { x: grip.x + Math.cos(lw.phi) * face * this.weapon.len, y: grip.y + Math.sin(lw.phi) * this.weapon.len };
    const armN = ik2(shoulder.x, shoulder.y, grip.x, grip.y, ARM, ARM, face);
    const bd = Math.hypot(tip.x - grip.x, tip.y - grip.y) || 1;
    const farT = { x: armN.end.x - ((tip.x - grip.x) / bd) * 16, y: armN.end.y - ((tip.y - grip.y) / bd) * 16 };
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

  /** The fall: knees buckle first, then the body drops away from the blow and the limbs go slack. */
  private deadPose(): Pose {
    const face = this.face;
    const G = GROUND;
    const buckle = smooth(clamp(this.deadT / 0.35, 0, 1));
    const fall = smooth(clamp((this.deadT - 0.08) / 0.55, 0, 1));
    const sprawl = smooth(clamp((this.deadT - 0.25) / 0.5, 0, 1));
    const back = this.fallDir === face ? 1 : -1; // hit from behind falls forward, from the front falls back
    const lean = lerp(this.deathLean, back * 1.42, fall);
    const lx = Math.sin(lean) * face; // torso direction
    const air = this.y < GROUND - STAND - 1;
    const pelvisY = air ? this.y : lerp(this.y, G - 30, buckle) + (G - 9 - (G - 30)) * fall;
    const pelvis = { x: this.x + lx * 10 * fall, y: pelvisY };
    const dy = -Math.cos(lean);
    const neck = { x: pelvis.x + lx * TORSO, y: pelvis.y + dy * TORSO };
    const head = { x: neck.x + lx * (HEAD_R + 4), y: Math.min(G - HEAD_R + 2, neck.y + dy * (HEAD_R + 4)) };
    const shoulder = { x: neck.x - lx * 5, y: neck.y - dy * 5 };

    // feet stay where they stood, then the legs stretch out away from the torso
    const away = -Math.sign(lx || face);
    const footAt = (off: number, reach: number) => ({ x: lerp(this.x + off, pelvis.x + away * reach, sprawl), y: G });
    const fa = footAt(this.deathFeet[0], LEG * 2 - 4);
    const fb = footAt(this.deathFeet[1], LEG * 2 - 14);
    const legN = ik2(pelvis.x, pelvis.y + 2, fa.x, fa.y, LEG, LEG, -face * back);
    const legF = ik2(pelvis.x, pelvis.y + 2, fb.x, fb.y, LEG, LEG, -face * back);

    // arms drop to the ground
    const hand = (spread: number) => ({ x: shoulder.x + lx * spread + face * 6, y: Math.min(G - 2, shoulder.y + 44) });
    const armN = ik2(shoulder.x, shoulder.y, hand(10).x, hand(10).y, ARM, ARM, face);
    const armF = ik2(shoulder.x, shoulder.y, hand(-6).x, hand(-6).y, ARM, ARM, face);
    return {
      pelvis, neck, head, shoulder,
      elbowN: armN.joint, handN: armN.end,
      elbowF: armF.joint, handF: armF.end,
      kneeN: legN.joint, footN: legN.end,
      kneeF: legF.joint, footF: legF.end,
      tip: armN.end, grip: armN.end,
    };
  }
}
