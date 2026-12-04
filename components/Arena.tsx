"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BOW_EVERY, BOW_TIME, CHARGE_MAX, Game } from "@/lib/arena/game";
import { GROUND, H, W } from "@/lib/arena/fighter";
import { HandControls, HandTracker } from "@/lib/arena/hand";
import { ArenaAudio } from "@/lib/arena/audio";
import { haptic } from "@/lib/haptics";
import styles from "./Arena.module.css";

type Cam = "loading" | "ready" | "denied" | "error";
type Hud = {
  hp: number; kills: number; weapon: string; over: boolean; mode: Game["mode"];
  left: boolean; right: boolean; gesture: { left: string; right: string };
  charge: number; ready: boolean; noTarget: boolean; bow: number; bowMeter: number;
};

const TEST = [
  { icon: "🙌", hand: "both hands", text: "show both hands" },
  { icon: "✊", hand: "left hand", text: "a fist cuts to the left" },
  { icon: "✊", hand: "right hand", text: "a fist cuts to the right" },
  { icon: "☝️", hand: "either hand", text: "point up to vault" },
  { icon: "✌️", hand: "either hand", text: "a V is your special move" },
] as const;

// what each hand can do, lit while the camera sees that gesture
const MOVES = [
  { g: "Closed_Fist", icon: "✊", label: "cut" },
  { g: "Pointing_Up", icon: "☝️", label: "vault" },
  { g: "Victory", icon: "✌️", label: "special" },
] as const;

export default function Arena() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackerRef = useRef<HandTracker | null>(null);
  const audioRef = useRef<ArenaAudio | null>(null);
  const [sound, setSound] = useState({ music: true, sfx: true, locked: false });
  const [cam, setCam] = useState<Cam>("loading");
  const [step, setStep] = useState(0); // hand test step; TEST.length = passed
  const [stepProg, setStepProg] = useState(0);
  const [hud, setHud] = useState<Hud>({
    hp: 1, kills: 0, weapon: "sword", over: false, mode: "test", left: false, right: false,
    gesture: { left: "None", right: "None" }, charge: 0, ready: false, noTarget: false, bow: 0, bowMeter: 0,
  });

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
    // sound: browsers keep audio asleep until the first tap or key press
    const audio = new ArenaAudio();
    audioRef.current = audio;
    const syncSound = () => setSound({ music: audio.music, sfx: audio.sfx, locked: !!audio.ctx && !audio.running });
    audio.onState = syncSound;
    audio.init();
    audio.unlock(); // allowed when the page already had a gesture (e.g. the lockpick)
    const wake = () => audio.unlock();
    const wakeEvents = ["pointerdown", "touchend", "keydown"] as const;
    for (const ev of wakeEvents) window.addEventListener(ev, wake, { passive: true });
    const syncT = setTimeout(syncSound, 300);
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __arena: game, __audio: audio, __hand: () => trackerRef.current }); // dev inspection
    let lastMode = game.mode;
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
      const k = e.key.toLowerCase();
      if (k === "b") game.debug = !game.debug; // developer anatomy view
      if (k === "m") {
        audio.setMusic(!audio.music);
        syncSound();
      }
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
        game.hold.left = controls.held.left;
        game.hold.right = controls.held.right;
        for (const { a, side } of fired) {
          if (a === "strike") game.pressAttack(side);
          if (a === "jump") game.pressJump(side);
          if (a === "special" && game.trySpecial()) haptic([20, 40, 20, 40, 160]);
          if (a === "rise" && game.over) {
            game.reset();
            game.mode = "fight";
            audio.ui("rise");
          }
        }

        // ── hand test before the fight ──
        if (game.mode === "test" && testStep < TEST.length) {
          let passed = false;
          if (testStep === 0) {
            if (hand.left && hand.right) held += frameDt;
            else held = Math.max(0, held - frameDt);
            passed = held >= 0.8;
          } else if (testStep === 1) passed = fired.some((f) => f.a === "strike" && f.side === -1);
          else if (testStep === 2) passed = fired.some((f) => f.a === "strike" && f.side === 1);
          else if (testStep === 3) passed = fired.some((f) => f.a === "jump");
          else if (testStep === 4) passed = fired.some((f) => f.a === "special");

          setStepProg(passed ? 1 : testStep === 0 ? Math.min(1, held / 0.8) : 0);
          if (passed) {
            haptic([30, 20, 60]);
            audio.ui("step");
            testStep++;
            held = 0;
            setStep(testStep);
            setStepProg(0);
            if (testStep === TEST.length) readyAt = now + 1300;
          }
        }
        if (game.mode === "test" && testStep === TEST.length && now >= readyAt) {
          game.mode = "fight";
          audio.ui("fight");
        }

        // ── pause when the hand leaves ──
        const anyHand = !!(hand.left || hand.right);
        if (game.mode === "fight" && !game.over && !anyHand && now - hand.lastSeen > 1000) game.mode = "paused";
        else if (game.mode === "paused" && anyHand) game.mode = "fight";
      }

      // ── simulate at a fixed 60 Hz ──
      acc += frameDt;
      while (acc >= STEP) {
        game.update(STEP);
        acc -= STEP;
      }

      // ── sound ──
      for (const e of game.sfx) audio.play(e);
      game.sfx.length = 0;
      if (game.mode !== lastMode) {
        if (game.mode === "paused") audio.ui("pause");
        else if (lastMode === "paused") audio.ui("resume");
        lastMode = game.mode;
      }
      audio.setScene({ mode: game.mode, alive: game.enemies.filter((e) => !e.dead).length, over: game.over });

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
      game.render(ctx);

      hudT -= frameDt;
      if (hudT <= 0) {
        hudT = 0.1;
        const p = game.player;
        setHud({
          hp: p.hp / p.maxHp, kills: game.kills, weapon: p.weapon.name, over: game.over, mode: game.mode,
          left: !!hand?.left, right: !!hand?.right, gesture: { ...controls.gesture },
          charge: game.charge, ready: game.specialReady, noTarget: game.noTarget > 0,
          bow: game.bow, bowMeter: game.bowPending ? BOW_EVERY : game.bowMeter,
        });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      clearTimeout(startT);
      clearTimeout(syncT);
      for (const ev of wakeEvents) window.removeEventListener(ev, wake);
      audio.dispose();
      audioRef.current = null;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", onKey);
      trackerRef.current?.stop();
      trackerRef.current = null;
    };
  }, [startCamera]);

  const toggleSound = (kind: "music" | "sfx") => {
    const a = audioRef.current;
    if (!a) return;
    a.unlock();
    if (kind === "music") a.setMusic(!a.music);
    else a.setSfx(!a.sfx);
    setSound({ music: a.music, sfx: a.sfx, locked: !!a.ctx && !a.running });
  };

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
          <span className={styles.label}>{hud.bow > 0 ? <b className={styles.green}>bow · {Math.ceil(hud.bow)}s</b> : hud.weapon}</span>
          <div className={styles.bowMeter} data-on={hud.bow > 0 ? "1" : "0"} aria-label={hud.bow > 0 ? `Bow: ${Math.ceil(hud.bow)} seconds left` : `Bow: ${hud.bowMeter} of ${BOW_EVERY} kills`}>
            <i>
              <span style={{ transform: `scaleX(${hud.bow > 0 ? hud.bow / BOW_TIME : hud.bowMeter / BOW_EVERY})` }} />
            </i>
            <span>{hud.bow > 0 ? "one arrow, one kill" : `bow ${hud.bowMeter}/${BOW_EVERY}`}</span>
          </div>
          <div className={styles.charge} data-ready={hud.ready ? "1" : "0"} aria-label={hud.ready ? "Special move ready" : `Special move charge ${hud.charge} of ${CHARGE_MAX}`}>
            {Array.from({ length: CHARGE_MAX }, (_, i) => (
              <i key={i} data-on={i < hud.charge ? "1" : "0"} />
            ))}
            <span>{hud.ready ? "✌️ special ready" : "special"}</span>
          </div>
        </div>
        <div className={styles.right}>
          <span className={styles.label}>
            <b className={styles.num}>{String(hud.kills).padStart(2, "0")}</b> kills
          </span>
          <div className={styles.sound}>
            {sound.locked ? (
              <button className={`${styles.chip} ${styles.wake}`} onClick={() => audioRef.current?.unlock()}>
                tap for sound
              </button>
            ) : (
              <>
                <button className={styles.chip} aria-pressed={sound.music} onClick={() => toggleSound("music")}>
                  music
                </button>
                <button className={styles.chip} aria-pressed={sound.sfx} onClick={() => toggleSound("sfx")}>
                  sfx
                </button>
              </>
            )}
          </div>
        </div>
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
          {(["left", "right"] as const).map((side) => (
            <div key={side} className={styles.side} data-on={hud[side] ? "1" : "0"}>
              <span className={styles.hand}>{side} hand</span>
              <div className={styles.moves}>
                {MOVES.map((m) => (
                  <span
                    key={m.g}
                    className={`${styles.move} ${m.g === "Victory" && hud.ready ? styles.readyTxt : ""}`}
                    data-on={hud.gesture[side] === m.g ? "1" : "0"}
                  >
                    {m.icon} {m.g === "Closed_Fist" && hud.bow > 0 ? "shoot" : m.label}
                    {m.g !== "Victory" && <em>{side === "left" ? " ←" : " →"}</em>}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </footer>
      )}

      <div className={styles.rotate}>
        <p className={styles.title}>turn your phone</p>
        <p className={styles.label}>the arena plays in landscape</p>
      </div>
    </div>
  );
}
