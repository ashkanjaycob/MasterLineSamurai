export type WeaponId = "katana" | "spear" | "axe";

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

const KATANA: AttackMove[] = [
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
  katana: { id: "katana", name: "katana", kind: "swing", len: 68, dmg: 24, windup: 0.09, strike: 0.07, recover: 0.15, knock: 330, lunge: 190, moves: KATANA },
  spear: { id: "spear", name: "spear", kind: "thrust", len: 124, dmg: 19, windup: 0.13, strike: 0.07, recover: 0.2, knock: 270, lunge: 130, moves: SPEAR },
  axe: { id: "axe", name: "axe", kind: "swing", len: 58, dmg: 38, windup: 0.22, strike: 0.09, recover: 0.25, knock: 500, lunge: 160, moves: AXE },
};
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];

/** Draws a weapon from the hand (hx,hy) to the tip (tx,ty). */
export function drawWeapon(ctx: CanvasRenderingContext2D, id: WeaponId, hx: number, hy: number, tx: number, ty: number, color: string) {
  const len = Math.hypot(tx - hx, ty - hy) || 1;
  const dx = (tx - hx) / len;
  const dy = (ty - hy) / len;
  const nx = -dy;
  const ny = dx;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  if (id === "katana") {
    ctx.lineWidth = 4; // handle
    ctx.beginPath();
    ctx.moveTo(hx - dx * 14, hy - dy * 14);
    ctx.lineTo(hx + dx * 8, hy + dy * 8);
    ctx.stroke();
    ctx.lineWidth = 2; // guard
    ctx.beginPath();
    ctx.moveTo(hx + dx * 8 + nx * 6, hy + dy * 8 + ny * 6);
    ctx.lineTo(hx + dx * 8 - nx * 6, hy + dy * 8 - ny * 6);
    ctx.stroke();
    ctx.lineWidth = 2.5; // blade
    ctx.shadowColor = "#fff";
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(hx + dx * 8, hy + dy * 8);
    ctx.lineTo(tx, ty);
    ctx.stroke();
  } else if (id === "spear") {
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(hx - dx * 34, hy - dy * 34);
    ctx.lineTo(tx - dx * 16, ty - dy * 16);
    ctx.stroke();
    ctx.shadowColor = "#fff";
    ctx.shadowBlur = 8;
    ctx.beginPath(); // head
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx - dx * 18 + nx * 5, ty - dy * 18 + ny * 5);
    ctx.lineTo(tx - dx * 18 - nx * 5, ty - dy * 18 - ny * 5);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(hx - dx * 16, hy - dy * 16);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.shadowColor = "#fff";
    ctx.shadowBlur = 8;
    ctx.beginPath(); // wedge head
    ctx.moveTo(tx + dx * 2, ty + dy * 2);
    ctx.lineTo(tx - dx * 24 + nx * 20, ty - dy * 24 + ny * 20);
    ctx.lineTo(tx - dx * 30, ty - dy * 30);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
