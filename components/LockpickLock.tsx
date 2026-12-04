"use client";

import { useEffect, useRef, useState } from "react";
import { flushHaptics, haptic } from "@/lib/haptics";
import styles from "./LockpickLock.module.css";

// Secret pin positions in degrees (0 = top, clockwise). Set in order. Change to taste.
const PINS = [72, 205, 318];
const TOL = 7; // degrees: how close the pick must be to catch a pin
const NEAR = 55; // degrees: range in which the lock "feels" closer
const HOLD_MS = 900; // how long to keep the pick on the sweet spot
const TICKS = 60;

const norm = (a: number) => ((a % 360) + 360) % 360;
const diffDeg = (a: number, b: number) => {
  const d = Math.abs(norm(a) - norm(b));
  return d > 180 ? 360 - d : d;
};

export default function LockpickLock({ onSolve }: { onSolve: () => void }) {
  const lockRef = useRef<SVGSVGElement>(null);
  const pickRef = useRef<SVGGElement>(null);
  const bodyRef = useRef<SVGGElement>(null);
  const angle = useRef(0);
  const active = useRef(false);
  const setCount = useRef(0);
  const hold = useRef(0);
  const timer = useRef<{ id?: ReturnType<typeof setTimeout> }>({});
  const [done, setDone] = useState(0);

  useEffect(() => {
    const t = timer.current;
    let raf = 0;
    let last = performance.now();
    let lastBuzz = 0;
    const loop = (now: number) => {
      const dt = Math.min(now - last, 60);
      last = now;
      const n = setCount.current;
      if (n < PINS.length) {
        const d = diffDeg(angle.current, PINS[n]);
        const c = active.current ? Math.max(0, 1 - d / NEAR) ** 2 : 0;
        if (active.current && d < TOL) hold.current += dt;
        else hold.current = Math.max(0, hold.current - dt * 2);

        const body = bodyRef.current;
        if (body) {
          const j = c > 0.45 ? c * 1.6 : 0;
          body.setAttribute("transform", `translate(${(Math.random() - 0.5) * j} ${(Math.random() - 0.5) * j})`);
        }
        // Haptics: the closer the pick, the faster and stronger the buzz.
        if (c > 0.12 && now - lastBuzz > 380 - c * 330) {
          lastBuzz = now;
          haptic(Math.round(6 + c * 30));
        }
        lockRef.current?.style.setProperty("--c", String(c));
        lockRef.current?.style.setProperty("--h", String(Math.min(hold.current / HOLD_MS, 1)));

        if (hold.current >= HOLD_MS) {
          hold.current = 0;
          setCount.current = n + 1;
          setDone(n + 1);
          haptic([40, 30, 80]);
          if (n + 1 === PINS.length) t.id = setTimeout(onSolve, 900);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t.id);
    };
  }, [onSolve]);

  const aim = (e: React.PointerEvent) => {
    flushHaptics();
    const r = lockRef.current!.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < 8) return;
    angle.current = norm((Math.atan2(dx, -dy) * 180) / Math.PI);
    pickRef.current?.setAttribute("transform", `rotate(${angle.current} 100 100)`);
  };

  const solved = done === PINS.length;

  return (
    <div
      className={`${styles.field} ${solved ? styles.green : ""}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        active.current = true;
        aim(e);
      }}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" || active.current) {
          if (e.pointerType === "mouse") active.current = true;
          aim(e);
        }
      }}
      onPointerUp={(e) => {
        if (e.pointerType !== "mouse") active.current = false;
      }}
      onPointerCancel={() => (active.current = false)}
    >
      <div className={styles.center}>
        <svg ref={lockRef} className={styles.lock} viewBox="0 0 200 200" width="300" height="300">
          <g ref={bodyRef}>
            <circle className={styles.face} cx="100" cy="100" r="78" />
            {Array.from({ length: TICKS }, (_, i) => (
              <line key={i} className={styles.tick} x1="100" y1="14" x2="100" y2={i % 5 === 0 ? 22 : 19} transform={`rotate(${(i * 360) / TICKS} 100 100)`} />
            ))}
            {PINS.slice(0, done).map((a) => (
              <line key={a} className={styles.set} x1="100" y1="10" x2="100" y2="26" transform={`rotate(${a} 100 100)`} />
            ))}
            <path className={styles.keyhole} d="M100 92a7 7 0 1 1 0 .01zM97 98h6l3 20h-12z" />
            <g ref={pickRef} transform="rotate(0 100 100)">
              <line className={styles.pick} x1="100" y1="100" x2="100" y2="30" />
              <circle className={styles.tip} cx="100" cy="28" r="2.5" />
            </g>
          </g>
        </svg>

        <div className={styles.dots}>
          {PINS.map((_, i) => (
            <span key={i} className={i < done ? styles.dotOn : ""} />
          ))}
        </div>
        <p className={styles.hint}>{solved ? "unlocked" : done === 0 ? "feel for the pins" : "again"}</p>
      </div>
    </div>
  );
}
