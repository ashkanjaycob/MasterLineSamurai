export type P = { x: number; y: number };

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const deg = (d: number) => (d * Math.PI) / 180;

/** Two-bone inverse kinematics. `bend` (+1/-1) picks which side the joint bends to. */
export function ik2(ax: number, ay: number, tx: number, ty: number, l1: number, l2: number, bend: number) {
  let dx = tx - ax;
  let dy = ty - ay;
  let d = Math.hypot(dx, dy) || 0.0001;
  const max = l1 + l2 - 0.01;
  if (d > max) {
    dx *= max / d;
    dy *= max / d;
    d = max;
  }
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const ux = dx / d;
  const uy = dy / d;
  return {
    joint: { x: ax + ux * a - uy * h * bend, y: ay + uy * a + ux * h * bend } as P,
    end: { x: ax + dx, y: ay + dy } as P,
  };
}

/** Closest points between segments a1-a2 and b1-b2. Returns distance and the point on segment a. */
export function segClosest(a1: P, a2: P, b1: P, b2: P) {
  const d1x = a2.x - a1.x, d1y = a2.y - a1.y;
  const d2x = b2.x - b1.x, d2y = b2.y - b1.y;
  const rx = a1.x - b1.x, ry = a1.y - b1.y;
  const a = d1x * d1x + d1y * d1y;
  const e = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;
  let s = 0, t = 0;
  const eps = 1e-6;
  if (a <= eps && e <= eps) {
    s = t = 0;
  } else if (a <= eps) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry;
    if (e <= eps) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y;
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  const p1 = { x: a1.x + d1x * s, y: a1.y + d1y * s };
  const p2 = { x: b1.x + d2x * t, y: b1.y + d2y * t };
  return { dist: Math.hypot(p1.x - p2.x, p1.y - p2.y), point: p1 };
}
