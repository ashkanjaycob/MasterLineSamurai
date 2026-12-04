export type WeaponId = "sword" | "spear" | "axe";

/** Hand position relative to the shoulder (x forward, y down) and blade angle in degrees (0 = forward, negative = up). */
export interface Key { hx: number; hy: number; phi: number }

/** One attack technique. Each attack picks one of its weapon's moves at random. */
export interface AttackMove {
  name: string;
  raise: Key; // end of the wind-up
  end: Key; // end of the strike
  time: number; // timing multiplier (windup/strike/recover)
  dmg: number; // damage multiplier
  knock: number; // knockback multiplier
  lift: number; // upward knock (rising cuts pop the target)
  lean: [number, number]; // body lean at end of wind-up, end of strike
}

export interface Weapon {
  id: WeaponId;
  name: string;
  kind: "swing" | "thrust";
  len: number; // blade/shaft reach from the hand
  dmg: number;
  windup: number; // seconds
  strike: number;
  recover: number;
  knock: number;
  lunge: number;
  moves: AttackMove[];
}

const m = (name: string, raise: Key, end: Key, o: Partial<AttackMove> = {}): AttackMove => ({
  name, raise, end, time: 1, dmg: 1, knock: 1, lift: 0, lean: [-0.25, 0.5], ...o,
});

const SWORD: AttackMove[] = [
  m("overhead cut", { hx: -4, hy: -36, phi: -150 }, { hx: 38, hy: 30, phi: 40 }, { dmg: 1.15, time: 1.1 }),
  m("rising cut", { hx: 22, hy: 34, phi: 70 }, { hx: 10, hy: -40, phi: -115 }, { lift: 420, lean: [0.3, -0.2] }),
  m("thrust", { hx: 0, hy: 14, phi: -4 }, { hx: 50, hy: 10, phi: -2 }, { time: 0.8, dmg: 0.85, knock: 1.3, lean: [-0.1, 0.45] }),
  m("low sweep", { hx: -8, hy: 20, phi: 165 }, { hx: 42, hy: 26, phi: 20 }, { time: 0.95, knock: 0.8, lean: [-0.15, 0.35] }),
];
const SPEAR: AttackMove[] = [
  m("thrust", { hx: 2, hy: 20, phi: -8 }, { hx: 50, hy: 18, phi: -6 }, { lean: [-0.1, 0.45] }),
  m("high thrust", { hx: 2, hy: 8, phi: -28 }, { hx: 46, hy: -12, phi: -24 }, { time: 0.9, lift: 220, lean: [-0.15, 0.3] }),
  m("shaft sweep", { hx: 8, hy: 14, phi: -75 }, { hx: 40, hy: 26, phi: 30 }, { time: 1.15, dmg: 0.9, knock: 1.4, lean: [-0.2, 0.4] }),
];
const AXE: AttackMove[] = [
  m("chop", { hx: -4, hy: -36, phi: -150 }, { hx: 38, hy: 30, phi: 40 }, { dmg: 1.1 }),
  m("uppercut", { hx: 20, hy: 34, phi: 75 }, { hx: 8, hy: -38, phi: -110 }, { time: 1.1, lift: 520, lean: [0.3, -0.2] }),
  m("wide sweep", { hx: -10, hy: 18, phi: 165 }, { hx: 42, hy: 22, phi: 15 }, { knock: 1.3, lean: [-0.2, 0.35] }),
];

export const WEAPONS: Record<WeaponId, Weapon> = {
  sword: { id: "sword", name: "sword", kind: "swing", len: 68, dmg: 24, windup: 0.09, strike: 0.07, recover: 0.15, knock: 330, lunge: 190, moves: SWORD },
  spear: { id: "spear", name: "spear", kind: "thrust", len: 124, dmg: 19, windup: 0.13, strike: 0.07, recover: 0.2, knock: 270, lunge: 130, moves: SPEAR },
  axe: { id: "axe", name: "axe", kind: "swing", len: 58, dmg: 38, windup: 0.22, strike: 0.09, recover: 0.25, knock: 500, lunge: 160, moves: AXE },
};
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];


const DARK = "#0b0b0e";

/** Fill dark, outline in the fighter's colour: the line-art look of every weapon. */
function ink(ctx: CanvasRenderingContext2D, glow = false) {
  ctx.fill();
  if (glow) ctx.shadowBlur = 8;
  ctx.stroke();
  ctx.shadowBlur = 0;
}

function rect(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  ctx.beginPath();
  ctx.rect(x0, y0, x1 - x0, y1 - y0);
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

/**
 * Draws a weapon held at (hx,hy) and pointing to (tx,ty).
 * `edge` (+1/-1) picks the side the axe's blade faces, so it always leads the swing.
 * Drawn in the weapon's own frame: +x runs from the hand to the tip, +y is the edge side.
 */
export function drawWeapon(ctx: CanvasRenderingContext2D, id: WeaponId, hx: number, hy: number, tx: number, ty: number, color: string, edge = 1) {
  const L = Math.hypot(tx - hx, ty - hy) || 1;
  ctx.save();
  ctx.translate(hx, hy);
  ctx.rotate(Math.atan2(ty - hy, tx - hx));
  ctx.scale(1, edge);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.fillStyle = DARK;
  ctx.shadowColor = "#fff";
  ctx.shadowBlur = 0;
  ctx.lineWidth = 1.6;

  if (id === "sword") {
    // straight double-edged blade with a fuller, bar guard, wrapped grip, round pommel
    ctx.beginPath();
    ctx.moveTo(9.5, -3.2);
    ctx.lineTo(L - 10, -3.2);
    ctx.lineTo(L, 0);
    ctx.lineTo(L - 10, 3.2);
    ctx.lineTo(9.5, 3.2);
    ctx.closePath();
    ink(ctx, true);
    ctx.lineWidth = 0.9;
    line(ctx, 13, 0, L - 13, 0); // fuller
    ctx.lineWidth = 1.6;
    rect(ctx, -14, -2.4, 6, 2.4); // grip
    ink(ctx);
    ctx.lineWidth = 0.8;
    for (let x = -12.5; x < 4; x += 3.6) line(ctx, x, -2.4, x + 2.6, 2.4); // wrap
    ctx.lineWidth = 1.6;
    ctx.beginPath(); // crossguard
    ctx.roundRect(5.5, -9.5, 4.2, 19, 1.6);
    ink(ctx);
    ctx.beginPath(); // pommel
    ctx.arc(-17, 0, 3.3, 0, Math.PI * 2);
    ink(ctx);
  } else if (id === "spear") {
    // long shaft, wrapped collar, leaf-shaped head with an inner ridge
    rect(ctx, -34, -1.9, L - 34, 1.9); // shaft
    ink(ctx);
    rect(ctx, -38, -2.5, -34, 2.5); // butt cap
    ink(ctx);
    ctx.beginPath(); // socket neck
    ctx.moveTo(L - 29, -3);
    ctx.lineTo(L - 25, -1.6);
    ctx.lineTo(L - 25, 1.6);
    ctx.lineTo(L - 29, 3);
    ctx.closePath();
    ink(ctx);
    rect(ctx, L - 39, -3, L - 29, 3); // collar
    ink(ctx);
    ctx.lineWidth = 0.8;
    for (const x of [L - 36.5, L - 34, L - 31.5]) line(ctx, x, -3, x, 3);
    ctx.lineWidth = 1.6;
    ctx.beginPath(); // leaf head
    ctx.moveTo(L - 26, 0);
    ctx.bezierCurveTo(L - 24, -7.5, L - 12, -7, L, 0);
    ctx.bezierCurveTo(L - 12, 7, L - 24, 7.5, L - 26, 0);
    ctx.closePath();
    ink(ctx, true);
    ctx.lineWidth = 0.8;
    ctx.beginPath(); // inner ridge
    ctx.moveTo(L - 22, 0);
    ctx.bezierCurveTo(L - 20, -3.4, L - 11, -3.2, L - 4, 0);
    ctx.bezierCurveTo(L - 11, 3.2, L - 20, 3.4, L - 22, 0);
    ctx.stroke();
    line(ctx, L - 24, 0, L - 2, 0);
  } else {
    // bearded axe: crescent blade, small back poll, socket band, collar rings, hatched handle flared at the end
    ctx.beginPath(); // handle
    ctx.moveTo(-21, -3.8);
    ctx.quadraticCurveTo(-15, -2.3, -11, -2.3);
    ctx.lineTo(L + 1, -2.3);
    ctx.lineTo(L + 1, 2.3);
    ctx.lineTo(-11, 2.3);
    ctx.quadraticCurveTo(-15, 2.3, -21, 3.8);
    ctx.closePath();
    ink(ctx);
    ctx.lineWidth = 0.7;
    ctx.globalAlpha *= 0.75;
    for (let x = -11; x < L - 26; x += 4.5) {
      line(ctx, x, -2.3, x + 3.5, 2.3);
      line(ctx, x, 2.3, x + 3.5, -2.3);
    }
    ctx.globalAlpha /= 0.75;
    ctx.lineWidth = 1.6;
    for (const x of [L - 23, L - 19.5]) {
      rect(ctx, x, -3, x + 2.4, 3); // collar rings
      ink(ctx);
    }
    ctx.beginPath(); // poll on the back
    ctx.moveTo(L - 13, -3.8);
    ctx.lineTo(L - 14.5, -10);
    ctx.lineTo(L - 1.5, -10);
    ctx.lineTo(L - 3, -3.8);
    ctx.closePath();
    ink(ctx);
    ctx.beginPath(); // bearded crescent blade
    ctx.moveTo(L - 1, 3.8);
    ctx.quadraticCurveTo(L + 2, 12, L + 6, 21);
    ctx.quadraticCurveTo(L - 9, 31, L - 31, 23);
    ctx.quadraticCurveTo(L - 21, 14, L - 15, 3.8);
    ctx.closePath();
    ink(ctx, true);
    ctx.lineWidth = 0.8;
    ctx.beginPath(); // bevel along the edge
    ctx.moveTo(L + 2.5, 16.5);
    ctx.quadraticCurveTo(L - 9, 25, L - 26, 19.5);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    rect(ctx, L - 16, -3.8, L + 1, 3.8); // socket band
    ink(ctx);
    ctx.lineWidth = 0.8;
    line(ctx, L - 16, 0, L + 1, 0);
  }
  ctx.restore();
}

/**
 * A recurve bow held at `grip`, aimed along angle `aim` (0 = straight ahead), facing `face`.
 * The string runs through `nock` (the drawing hand); `draw` 0..1 shows a nocked arrow.
 */
export function drawBow(ctx: CanvasRenderingContext2D, grip: { x: number; y: number }, nock: { x: number; y: number }, face: number, aim: number, draw: number, color: string) {
  const d = { x: Math.cos(aim) * face, y: Math.sin(aim) }; // forward
  const u = { x: Math.sin(aim) * face, y: -Math.cos(aim) }; // up along the bow
  const at = (f: number, up: number) => ({ x: grip.x + d.x * f + u.x * up, y: grip.y + d.y * f + u.y * up });
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const top = at(-7, 36);
  const bot = at(-7, -36);
  // string
  ctx.strokeStyle = color;
  ctx.globalAlpha *= 0.8;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(top.x, top.y);
  ctx.lineTo(nock.x, nock.y);
  ctx.lineTo(bot.x, bot.y);
  ctx.stroke();
  ctx.globalAlpha /= 0.8;
  // limbs: an outline stroke with a dark core, recurved at the tips
  const limbs = () => {
    ctx.beginPath();
    for (const s of [1, -1]) {
      const c1 = at(9, 12 * s);
      const c2 = at(6, 30 * s);
      const tip = at(-7, 36 * s);
      const hook = at(-3, 40 * s);
      ctx.moveTo(grip.x, grip.y);
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, tip.x, tip.y);
      ctx.quadraticCurveTo(at(-9, 39 * s).x, at(-9, 39 * s).y, hook.x, hook.y);
    }
  };
  ctx.strokeStyle = color;
  ctx.lineWidth = 4.6;
  ctx.shadowColor = "#fff";
  ctx.shadowBlur = 6;
  limbs();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = DARK;
  ctx.lineWidth = 1.8;
  limbs();
  ctx.stroke();
  // wrapped grip
  ctx.strokeStyle = color;
  ctx.lineWidth = 5.5;
  const g0 = at(1, 6);
  const g1 = at(1, -6);
  ctx.beginPath();
  ctx.moveTo(g0.x, g0.y);
  ctx.lineTo(g1.x, g1.y);
  ctx.stroke();
  // the nocked arrow
  if (draw > 0.25) drawArrow(ctx, nock.x, nock.y, Math.atan2(grip.y + d.y * 16 - nock.y, grip.x + d.x * 16 - nock.x), Math.hypot(grip.x + d.x * 16 - nock.x, grip.y + d.y * 16 - nock.y), color);
  ctx.restore();
}

/** An arrow from its nock (x,y) along angle `ang`, `len` long: fletching, shaft and a broad head. */
export function drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, len: number, color: string, head = true) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.fillStyle = DARK;
  ctx.lineWidth = 1.5;
  line(ctx, 0, 0, len - (head ? 6 : 0), 0); // shaft
  ctx.lineWidth = 1;
  for (const s of [1, -1]) {
    ctx.beginPath(); // fletching
    ctx.moveTo(1, 0);
    ctx.lineTo(3, 4 * s);
    ctx.lineTo(10, 4 * s);
    ctx.lineTo(9, 0);
    ctx.stroke();
  }
  if (head) {
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(len + 3, 0);
    ctx.lineTo(len - 6, -3.6);
    ctx.lineTo(len - 4, 0);
    ctx.lineTo(len - 6, 3.6);
    ctx.closePath();
    ctx.fill();
    ctx.shadowColor = "#fff";
    ctx.shadowBlur = 6;
    ctx.stroke();
  }
  ctx.restore();
}
