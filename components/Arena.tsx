"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CHARGE_MAX, Game } from "@/lib/arena/game";
import { GROUND, H, W } from "@/lib/arena/fighter";
import { HandControls, HandTracker } from "@/lib/arena/hand";
import { haptic } from "@/lib/haptics";
import styles from "./Arena.module.css";

type Cam = "loading" | "ready" | "denied" | "error";
type Hud = { hp: number; kills: number; weapon: string; over: boolean; mode: Game["mode"]; left: boolean; right: boolean; charge: number; ready: boolean; noTarget: boolean };

const TEST = [
  { icon: "🙌", hand: "both hands", text: "show both hands" },
  { icon: "👈", hand: "left hand", text: "thumb + finger out, point left" },
  { icon: "👉", hand: "left hand", text: "now point right" },
  { icon: "✊", hand: "right hand", text: "make a fist to strike" },
  { icon: "☝️", hand: "right hand", text: "point up to jump" },
  { icon: "✌️", hand: "right hand", text: "a V is your special move" },
] as const;

export default function Arena() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  const trackerRef = useRef<HandTracker | null>(null);
  const [cam, setCam] = useState<Cam>("loading");
  const [step, setStep] = useState(0); // hand test step; TEST.length = passed
  const [stepProg, setStepProg] = useState(0);
  const [hud, setHud] = useState<Hud>({ hp: 1, kills: 0, weapon: "katana", over: false, mode: "test", left: false, right: false, charge: 0, ready: false, noTarget: false });

  const startCamera = useCallback(async () => {
    setCam("loading");
    trackerRef.current?.stop();
    const t = new HandTracker();
    trackerRef.current = t;
    const r = await t.start();
    if (trackerRef.current === t) setCam(r === "ok" ? "ready" : r);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const game = new Game();
    game.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const controls = new HandControls();
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __arena: game, __hand: () => trackerRef.current }); // dev inspection
    let scale = 1, ox = 0, oy = 0, dpr = 1;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      // always fill the width (the whole arena stays in view); centre vertically but keep the ground on screen
      scale = w / W;
      ox = 0;
      oy = Math.min((h - H * scale) / 2, h - 60 - GROUND * scale);
    };
    resize();
    window.addEventListener("resize", resize);

    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "b") game.debug = !game.debug; // developer anatomy view
    };
    window.addEventListener("keydown", onKey);

    const startT = setTimeout(startCamera, 0);

    // hand test state
    let testStep = 0;
    let held = 0;
    let readyAt = 0;

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let hudT = 0;
    const STEP = 1 / 60;

    const loop = (now: number) => {
      const frameDt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const hand = trackerRef.current?.frame;

      // ── hand → controls ──
      if (hand) {
        const fired = controls.update(hand);
        game.input.move = controls.move;
        for (const a of fired) {
          if (a === "strike") game.pressAttack();
          if (a === "jump") game.pressJump();
          if (a === "special" && game.trySpecial()) haptic([20, 40, 20, 40, 160]);
          if (a === "rise" && game.over) {
            game.reset();
            game.mode = "fight";
          }
        }

        // ── hand test before the fight ──
        if (game.mode === "test" && testStep < TEST.length) {
          let passed = false;
          if (testStep === 0) {
            if (hand.left && hand.right) held += frameDt;
            else held = Math.max(0, held - frameDt);
            passed = held >= 0.8;
          } else if (testStep === 1 || testStep === 2) {
            const want = testStep === 1 ? -1 : 1;
            if (controls.move * want > 0.6) held += frameDt;
            else held = Math.max(0, held - frameDt);
            passed = held >= 0.35;
          } else if (testStep === 3) passed = fired.includes("strike");
          else if (testStep === 4) passed = fired.includes("jump");
          else if (testStep === 5) passed = fired.includes("special");

          const need = testStep === 0 ? 0.8 : testStep <= 2 ? 0.35 : 1;
          setStepProg(passed ? 1 : Math.min(1, held / need));
          if (passed) {
            haptic([30, 20, 60]);
            testStep++;
            held = 0;
            setStep(testStep);
            setStepProg(0);
            if (testStep === TEST.length) readyAt = now + 1300;
          }
        }
        if (game.mode === "test" && testStep === TEST.length && now >= readyAt) game.mode = "fight";

        // ── pause when the hand leaves ──
        const anyHand = !!(hand.left || hand.right);
        if (game.mode === "fight" && !game.over && !anyHand && now - hand.lastSeen > 1000) game.mode = "paused";
        else if (game.mode === "paused" && anyHand) game.mode = "fight";

        if (dotRef.current) {
          dotRef.current.style.transform = `translateX(${controls.move * 100}px)`;
          dotRef.current.dataset.on = hand.left ? "1" : "0";
        }
      }

      // ── simulate at a fixed 60 Hz ──
      acc += frameDt;
      while (acc >= STEP) {
        game.update(STEP);
        acc -= STEP;
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
      game.render(ctx);

      hudT -= frameDt;
      if (hudT <= 0) {
        hudT = 0.1;
        const p = game.player;
        setHud({ hp: p.hp / p.maxHp, kills: game.kills, weapon: p.weapon.name, over: game.over, mode: game.mode, left: !!hand?.left, right: !!hand?.right, charge: game.charge, ready: game.specialReady, noTarget: game.noTarget > 0 });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      clearTimeout(startT);
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", onKey);
      trackerRef.current?.stop();
      trackerRef.current = null;
    };
  }, [startCamera]);

  const testing = cam === "ready" && hud.mode === "test";
  const current = TEST[Math.min(step, TEST.length - 1)];

  return (
    <div className={styles.wrap}>
      <canvas ref={canvasRef} className={styles.canvas} role="img" aria-label="Arena: your line man fights other line men" />

      {/* top HUD */}
      <header className={styles.top}>
        <div className={styles.vitals}>
          <div className={styles.bar} role="progressbar" aria-label="Health" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hud.hp * 100)}>
            <span style={{ transform: `scaleX(${hud.hp})` }} />
          </div>
          <span className={styles.label}>{hud.weapon}</span>
          <div className={styles.charge} data-ready={hud.ready ? "1" : "0"} aria-label={hud.ready ? "Special move ready" : `Special move charge ${hud.charge} of ${CHARGE_MAX}`}>
            {Array.from({ length: CHARGE_MAX }, (_, i) => (
              <i key={i} data-on={i < hud.charge ? "1" : "0"} />
            ))}
            <span>{hud.ready ? "✌️ special ready" : "special"}</span>
          </div>
        </div>
        <span className={styles.label}>
          <b className={styles.num}>{String(hud.kills).padStart(2, "0")}</b> kills
        </span>
      </header>

      {/* centre overlays */}
      <div className={styles.center} aria-live="polite">
        {cam === "loading" && <p className={styles.label}>waking the camera</p>}
        {(cam === "denied" || cam === "error") && (
          <div className={styles.card}>
            <p className={`${styles.title} ${styles.red}`}>{cam === "denied" ? "camera needed" : "model unavailable"}</p>
            <p className={styles.label}>this arena is played with your hand</p>
            <button className={styles.btn} onClick={startCamera}>
              try again
            </button>
          </div>
        )}

        {testing && (
          <div className={styles.card}>
            <p className={styles.title}>{step < TEST.length ? "hand test" : "ready"}</p>
            {step < TEST.length ? (
              <>
                <span key={step} className={styles.big} aria-hidden>
                  {current.icon}
                </span>
                <p className={styles.hand}>{current.hand}</p>
                <p className={styles.prompt}>{current.text}</p>
                <div className={styles.prog}>
                  <span style={{ transform: `scaleX(${stepProg})` }} />
                </div>
              </>
            ) : (
              <p className={`${styles.prompt} ${styles.green}`}>fight</p>
            )}
            <ol className={styles.steps}>
              {TEST.map((t, i) => (
                <li key={t.text} data-state={i < step ? "done" : i === step ? "now" : "todo"} aria-label={t.text} />
              ))}
            </ol>
          </div>
        )}

        {hud.noTarget && hud.mode === "fight" && <p className={styles.label}>no one within reach</p>}

        {cam === "ready" && hud.mode === "paused" && (
          <div className={styles.card}>
            <p className={styles.title}>hand lost</p>
            <p className={styles.label}>show your hands to continue</p>
          </div>
        )}

        {hud.over && (
          <div className={styles.card}>
            <p className={`${styles.title} ${styles.red}`}>you fell</p>
            <span className={styles.big} aria-hidden>
              👍
            </span>
            <p className={styles.label}>right hand thumb up to rise again</p>
          </div>
        )}
      </div>

      {/* hand control strip */}
      {cam === "ready" && (
        <footer className={styles.bottom}>
          <div className={styles.side} data-on={hud.left ? "1" : "0"}>
            <span className={styles.hand}>left hand</span>
            <div className={styles.track} aria-hidden>
              <i className={styles.zone} />
              <span ref={dotRef} className={styles.dot} data-on="0" />
            </div>
            <span className={styles.legend}>point ◀ ▶ to walk</span>
          </div>
          <div className={styles.side} data-on={hud.right ? "1" : "0"}>
            <span className={styles.hand}>right hand</span>
            <span className={styles.legend}>
              ✊ strike · ☝️ jump · <b className={hud.ready ? styles.readyTxt : undefined}>✌️ special</b>
            </span>
          </div>
        </footer>
      )}

      <div className={styles.rotate}>
        <p className={styles.title}>turn your phone</p>
        <p className={styles.label}>the arena plays in landscape</p>
      </div>
    </div>
  );
}
