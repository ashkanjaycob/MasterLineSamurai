import { Fighter, GROUND, H, HEAD_R, Pose, W } from "./fighter";
import { clamp, lerp, P, rand, segClosest, smooth } from "./math";
import { WEAPON_IDS, WeaponId, drawWeapon } from "./weapons";

export const BLOOD = ["#ff8f8f", "#ff7b7b", "#ffa3a3", "#ff6f6f"]; // light red
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

interface Particle {
  kind: "drop" | "mist" | "spark";
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number; color: string; gy: number;
}
type Pickup = { x: number; t: number } & ({ kind: "weapon"; weaponId: WeaponId } | { kind: "heal" });
interface Slash { x1: number; y1: number; x2: number; y2: number; t: number; max: number; w: number }

export const CHARGE_MAX = 3; // kills needed to unlock the special move
export const SPECIAL_RANGE = 640; // how far the special reaches
const HEAL = 25;
export const GREEN = "#86f0ae";

export interface Input { move: number } // -1..1, analog, from the hand
export type Mode = "test" | "fight" | "paused";

export class Game {
  player!: Fighter;
  enemies: Fighter[] = [];
  particles: Particle[] = [];
  pickups: Pickup[] = [];
  input: Input = { move: 0 };
  attackLatch = 0;
  jumpLatch = 0;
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
  special: { t: number; targets: Fighter[]; fromX: number; toX: number; done: boolean } | null = null;
  slashes: Slash[] = [];
  whiteout = 0;
  noTarget = 0; // shows "no one in reach" briefly
  over = false;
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
    this.player = new Fighter(W / 2, "player", "katana", 100, 360);
    this.enemies = [];
    this.particles = [];
    this.pickups = [];
    this.slashes = [];
    this.special = null;
    this.charge = 0;
    this.sctx.clearRect(0, 0, W, H);
    this.kills = 0;
    this.over = false;
    this.spawnIn = 1;
    this.timeScale = 1;
    this.hitstop = 0;
    this.time = 0;
  }

  setWeapon(id: WeaponId) {
    if (!this.player.dead) this.player.weaponId = id;
  }
  pressAttack() {
    this.attackLatch = 0.2;
  }
  pressJump() {
    this.jumpLatch = 0.15;
  }

  get specialReady() {
    return this.charge >= CHARGE_MAX && !this.player.dead && !this.special;
  }

  /** Iaido flash: the samurai vanishes and cuts down every enemy within reach. */
  trySpecial() {
    if (!this.specialReady || this.mode !== "fight") return false;
    const p = this.player;
    const targets = this.enemies.filter((e) => !e.dead && Math.abs(e.x - p.x) <= SPECIAL_RANGE);
    if (!targets.length) {
      this.noTarget = 1.4;
      return false;
    }
    const dir = Math.sign(targets.reduce((s, e) => s + (e.x - p.x), 0)) || p.face;
    const far = targets.reduce((best, e) => ((e.x - p.x) * dir > (best - p.x) * dir ? e.x : best), p.x);
    this.charge = 0;
    p.face = dir > 0 ? 1 : -1;
    p.state = "idle";
    p.vx = 0;
    for (const f of [p, ...this.enemies]) f.frozen = true;
    this.special = { t: 0, targets, fromX: p.x, toX: clamp(far + dir * 90, 70, W - 70), done: false };
    return true;
  }

  private updateSpecial(rawDt: number) {
    const sp = this.special!;
    const p = this.player;
    sp.t += rawDt;
    p.lean += (-0.3 - p.lean) * Math.min(1, rawDt * 10); // crouched, hand on the hilt
    if (sp.t >= 0.5 && !sp.done) {
      sp.done = true;
      for (const f of [p, ...this.enemies]) f.frozen = false;
      const y = p.y - 30;
      this.slashes.push({ x1: sp.fromX, y1: y, x2: sp.toX, y2: y, t: 0.5, max: 0.5, w: 3 });
      p.x = sp.toX;
      p.trail = [];
      this.whiteout = 0.18;
      for (const e of sp.targets) {
        const pose = e.pose();
        for (let k = 0; k < 2; k++) {
          const ang = rand(-0.9, 0.9) + (k ? Math.PI / 2 : 0);
          const c = { x: (pose.pelvis.x + pose.neck.x) / 2, y: (pose.pelvis.y + pose.neck.y) / 2 };
          this.slashes.push({ x1: c.x - Math.cos(ang) * 90, y1: c.y - Math.sin(ang) * 90, x2: c.x + Math.cos(ang) * 90, y2: c.y + Math.sin(ang) * 90, t: 0.7, max: 0.7, w: 2 });
        }
        this.applyHit(p, e, pose.neck, { x: p.face, y: -0.3 }, true);
      }
      p.hp = Math.min(p.maxHp, p.hp + 5 * sp.targets.length);
      this.hitstop = 0.12;
      this.timeScale = this.reducedMotion ? 1 : 0.25;
      this.shake = this.reducedMotion ? 0 : 20;
    }
    if (sp.t >= 1) this.special = null;
  }

  // ───────── update ─────────
  update(rawDt: number) {
    this.shake = Math.max(0, this.shake - rawDt * 60);
    if (this.mode === "paused") return;
    this.whiteout = Math.max(0, this.whiteout - rawDt);
    this.noTarget = Math.max(0, this.noTarget - rawDt);
    for (const sl of this.slashes) sl.t -= rawDt;
    this.slashes = this.slashes.filter((sl) => sl.t > 0);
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

    const p = this.player;
    // player control
    const move = this.input.move;
    if (!p.dead && p.canAct()) {
      if (Math.abs(move) > 0.05 && p.grounded) p.face = move > 0 ? 1 : -1;
      else if (p.grounded) {
        const n = this.nearest();
        if (n) p.face = n.x >= p.x ? 1 : -1;
      }
      if (this.attackLatch > 0 && p.startAttack()) this.attackLatch = 0;
    }
    const jump = this.jumpLatch > 0 && p.canAct() && p.grounded;
    let jumpDir = 0;
    if (jump) {
      this.jumpLatch = 0;
      p.invT = Math.max(p.invT, 0.5); // the vault itself dodges blades
      // standing still? vault over the closest enemy to land behind them
      const n = this.nearest();
      if (n && Math.abs(n.x - p.x) < 320) jumpDir = n.x >= p.x ? 1 : -1;
    }
    p.step(dt, { move: p.canAct() ? move : 0, jump, jumpDir });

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
          if (dist > engage) m = e.face * 0.9 + Math.sin(this.time * 3 + e.x) * 0.12;
          // don't stack: wait behind a comrade who is already closer
          const blocked = this.enemies.some((o) => o !== e && !o.dead && Math.sign(p.x - o.x) === e.face && Math.abs(p.x - o.x) < dist && dist - Math.abs(p.x - o.x) < 70);
          if (blocked && m * e.face > 0) m *= 0.1;
          else if (dist < 46) m = -e.face * 0.7;
          const pa = p.attacking && p.phase(p.atkT).name !== "recover";
          if (pa && dist < engage + 60 && Math.random() < 0.05) m = -e.face; // reads your swing, backs off
          // at most two blades come at you at once; the rest wait their turn
          if (dist < engage && e.cool <= 0 && attackers < 2 && p.grounded) {
            e.startAttack();
            e.cool = rand(0.45, 1.15);
          }
        }
      }
      e.step(dt, { move: m, jump: false });
    }

    this.combat(p);
    for (const e of this.enemies) this.combat(e);

    // pickups
    for (const k of this.pickups) {
      k.t += dt;
      if (!p.dead && Math.abs(k.x - p.x) < 38 && p.grounded) {
        if (k.kind === "weapon") {
          p.weaponId = k.weaponId;
          this.burst(k.x, GROUND - 20, "spark", 14, 260);
        } else {
          if (p.hp >= p.maxHp) continue; // leave it for later
          p.hp = Math.min(p.maxHp, p.hp + HEAL);
          this.burst(k.x, GROUND - 22, "spark", 18, 300, GREEN);
        }
        k.t = -1;
      }
    }
    this.pickups = this.pickups.filter((k) => k.t >= 0);

    // slow recovery when you have not been hit for a while
    if (!p.dead && this.time - p.lastHurt > 4) p.hp = Math.min(p.maxHp, p.hp + 6 * dt);

    // corpses leaking
    for (const f of [p, ...this.enemies]) {
      if (f.dead && f.deadT < 2.2) {
        f.poolT -= dt;
        if (f.poolT <= 0) {
          f.poolT = 0.12;
          this.stamp(f.x + f.fallDir * rand(10, 60), GROUND + rand(2, 26), rand(10, 20) * (1 - f.deadT / 3), 0.55);
        }
      }
    }
    this.enemies = this.enemies.filter((e) => !(e.dead && e.deadT > 7));

    // spawning (training loop – waves come later); nobody spawns during the hand test
    const alive = this.enemies.filter((e) => !e.dead).length;
    const maxAlive = Math.min(1 + Math.floor(this.kills / 3), 4); // more at once as you get better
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
    this.spawnIn = 1.3;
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

  applyHit(a: Fighter, d: Fighter, at: P, motion: P, special = false) {
    const w = a.weapon;
    const mv = a.move;
    const dmg = special ? 9999 : (a.team === "player" ? w.dmg : w.dmg * 0.42) * (mv?.dmg ?? 1);
    d.hp -= dmg;
    d.lastHurt = this.time;
    d.flash = 0.12;
    d.invT = d.team === "player" ? 0.45 : 0.22; // a moment to recover so a crowd can't chain-kill you
    d.hurtT = 0.22;
    d.state = "hurt";
    d.vx = a.face * w.knock * (mv?.knock ?? 1);
    if (mv?.lift && !special) d.vy = -mv.lift;
    const len = Math.hypot(motion.x, motion.y) || 1;
    const dirX = (motion.x / len) * 0.7 + a.face * 0.5;
    const dirY = (motion.y / len) * 0.5;
    this.burst(at.x, at.y, "spark", 6, 320);
    const killed = d.hp <= 0;
    if (killed) {
      d.hp = 0;
      d.dead = true;
      d.deadT = 0;
      d.fallDir = a.face;
      d.vy = -260;
      d.state = "dead";
      this.bleed(at.x, at.y, dirX, dirY - 0.2, 70, 640);
      this.bleed(at.x, at.y, dirX * 0.4, -1, 24, 380);
      this.hitstop = 0.09;
      this.timeScale = this.reducedMotion ? 1 : 0.35;
      this.shake = this.reducedMotion ? 0 : 14;
      if (d.team === "enemy") {
        this.kills++;
        if (!special) this.charge = Math.min(CHARGE_MAX, this.charge + 1);
        const x = clamp(d.x + a.face * 90, 80, W - 80);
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
    for (let i = 0; i < Math.ceil(n / 5); i++) {
      this.particles.push({
        kind: "mist", x: x + rand(-6, 6), y: y + rand(-6, 6), vx: Math.cos(base) * rand(20, 120), vy: Math.sin(base) * rand(20, 100) - 20,
        life: rand(0.25, 0.5), max: 0.5, size: rand(8, 22), color: pick(BLOOD), gy: 0,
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
      if (k.kind === "weapon") {
        const y = GROUND - 8 + Math.sin(k.t * 3) * 3;
        ctx.shadowColor = "#fff";
        ctx.shadowBlur = 14;
        drawWeapon(ctx, k.weaponId, k.x - 22, y, k.x + 22, y, "#cfcfcf");
      } else {
        // spirit orb: restores health
        const y = GROUND - 26 + Math.sin(k.t * 2.4) * 5;
        const pulse = 0.6 + 0.4 * Math.sin(k.t * 4);
        ctx.shadowColor = GREEN;
        ctx.shadowBlur = 18 * pulse + 6;
        ctx.fillStyle = GREEN;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.arc(k.x, y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.3 * pulse;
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
    }

    for (const e of this.enemies) this.drawFighter(ctx, e);
    this.drawFighter(ctx, this.player);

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
      if (q.kind === "mist") {
        ctx.globalAlpha = k * 0.22;
        ctx.fillStyle = q.color;
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.size * (1.4 - k * 0.4), 0, Math.PI * 2);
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

    // ground fog + vignette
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
    if (f.dead) {
      const ang = smooth(f.deadT / 0.55) * (Math.PI / 2) * f.fallDir;
      ctx.translate(f.x, GROUND - 4);
      ctx.rotate(ang);
      ctx.translate(-f.x, -(GROUND - 4));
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
    if (!f.dead) drawWeapon(ctx, f.weaponId, pose.handN.x, pose.handN.y, pose.tip.x, pose.tip.y, col);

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
