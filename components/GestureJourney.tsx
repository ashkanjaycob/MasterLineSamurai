"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { FilesetResolver, GestureRecognizer } from "@mediapipe/tasks-vision";
import { haptic } from "@/lib/haptics";
import { createHandCursor } from "@/lib/handCursor";
import { EntryContext } from "@/lib/entry";
import styles from "./GestureJourney.module.css";

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";
const HOLD_MS = 1100;
const GRACE_MS = 250;
const MIN_SCORE = 0.6;
const TICKS = 48;

// Every gesture the MediaPipe recognizer knows (besides "None").
const STEPS = [
  { key: "Open_Palm", label: "open palm", emoji: "✋", hint: "show your palm, fingers spread" },
  { key: "Closed_Fist", label: "closed fist", emoji: "✊", hint: "close your hand into a fist" },
  { key: "Pointing_Up", label: "pointing up", emoji: "☝️", hint: "raise one finger" },
  { key: "Thumb_Up", label: "thumb up", emoji: "👍", hint: "fist with the thumb up" },
  { key: "Thumb_Down", label: "thumb down", emoji: "👎", hint: "fist with the thumb down" },
  { key: "Victory", label: "victory", emoji: "✌️", hint: "index and middle finger in a V" },
  { key: "ILoveYou", label: "i love you", emoji: "🤟", hint: "index, pinky and thumb out" },
] as const;

type Phase = "loading" | "intro" | "run" | "denied" | "error" | "done";
type Result = "done" | "skipped";

export default function GestureJourney() {
  const entry = useContext(EntryContext);
  const handMouse = entry === "camera"; // came in with a gesture → the hand mouse is on
  const videoRef = useRef<HTMLVideoElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const [phase, setPhaseState] = useState<Phase>(handMouse ? "loading" : "intro");
  const [camReady, setCamReady] = useState(false);
  const [idx, setIdx] = useState(0);
  const [results, setResults] = useState<Result[]>([]);
  const [progress, setProgress] = useState(0);
  const [flash, setFlash] = useState(false);

  const phaseRef = useRef<Phase>(phase);
  const idxRef = useRef(0);
  const held = useRef(0);
  const pauseUntil = useRef(0);
  const camera = useRef<Promise<boolean> | null>(null);
  const stopRef = useRef<() => void>(() => {});
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);

  const advance = useCallback(
    (r: Result) => {
      setResults((prev) => [...prev, r]);
      idxRef.current += 1;
      held.current = 0;
      setProgress(0);
      if (r === "done") {
        haptic([40, 30, 80]);
        setFlash(true);
        pauseUntil.current = performance.now() + 900;
        timers.current.push(setTimeout(() => setFlash(false), 900));
      }
      setIdx(idxRef.current);
      if (idxRef.current >= STEPS.length) {
        timers.current.push(setTimeout(() => setPhase("done"), r === "done" ? 900 : 0));
      }
    },
    [setPhase],
  );

  // Opens camera + recognizer once; one loop drives both the hand mouse and the journey.
  const openCamera = useCallback((): Promise<boolean> => {
    if (camera.current) return camera.current;
    camera.current = (async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 640, height: 480 } });
      } catch {
        setPhase("denied");
        camera.current = null;
        return false;
      }
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play().catch(() => {});

      let recognizer: GestureRecognizer;
      try {
        const fileset = await FilesetResolver.forVisionTasks("/mediapipe");
        recognizer = await GestureRecognizer.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
          runningMode: "VIDEO",
          numHands: 1,
        });
      } catch {
        stream.getTracks().forEach((t) => t.stop());
        setPhase("error");
        camera.current = null;
        return false;
      }

      const cursor = cursorRef.current ? createHandCursor(cursorRef.current) : null;
      let raf = 0;
      let stopped = false;
      let lastTime = -1;
      let lastFrame = performance.now();
      let lastGood = 0;
      let lastBuzz = 0;

      const loop = () => {
        if (stopped) return;
        if (video.readyState >= 2 && video.currentTime !== lastTime) {
          lastTime = video.currentTime;
          const now = performance.now();
          const dt = Math.min(now - lastFrame, 100);
          lastFrame = now;
          const res = recognizer.recognizeForVideo(video, now);
          const top = res.gestures[0]?.[0];
          const ph = phaseRef.current;

          // hand mouse works on the intro and the final screen; while learning signs it stays off
          cursor?.update(res.landmarks[0], now, ph === "intro" || ph === "done");

          const target = STEPS[idxRef.current]?.key;
          if (ph === "run" && now > pauseUntil.current && target) {
            if (top?.categoryName === target && top.score >= MIN_SCORE) lastGood = now;
            if (now - lastGood < GRACE_MS) {
              held.current = Math.min(held.current + dt, HOLD_MS);
              const p = held.current / HOLD_MS;
              setProgress(p);
              if (now - lastBuzz > 420 - p * 330) {
                lastBuzz = now;
                haptic(Math.round(8 + p * 28));
              }
              if (held.current >= HOLD_MS) advance("done");
            } else if (held.current > 0) {
              held.current = Math.max(0, held.current - dt * 1.5);
              setProgress(held.current / HOLD_MS);
            }
          }
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);

      stopRef.current = () => {
        stopped = true;
        cancelAnimationFrame(raf);
        cursor?.dispose();
        stream.getTracks().forEach((t) => t.stop());
        recognizer.close();
      };
      setCamReady(true);
      if (phaseRef.current === "loading") setPhase("intro");
      return true;
    })();
    return camera.current;
  }, [advance, setPhase]);

  const startRun = useCallback(() => {
    idxRef.current = 0;
    held.current = 0;
    pauseUntil.current = 0;
    setIdx(0);
    setResults([]);
    setProgress(0);
    setPhase("run");
  }, [setPhase]);

  const begin = useCallback(async () => {
    if (!camReady) {
      setPhase("loading");
      if (!(await openCamera())) return;
    }
    startRun();
  }, [camReady, openCamera, setPhase, startRun]);

  const retry = useCallback(async () => {
    setPhase("loading");
    if (await openCamera()) {
      if (handMouse) setPhase("intro");
      else startRun();
    }
  }, [handMouse, openCamera, setPhase, startRun]);

  useEffect(() => {
    const list = timers.current;
    const t = handMouse ? setTimeout(openCamera, 0) : undefined;
    return () => {
      clearTimeout(t);
      list.forEach(clearTimeout);
      stopRef.current();
    };
  }, [handMouse, openCamera]);

  const step = STEPS[Math.min(idx, STEPS.length - 1)];
  const lit = Math.round(progress * TICKS);
  const learned = results.filter((r) => r === "done").length;

  return (
    <main className={styles.stage}>
      <video ref={videoRef} className={styles.cam} playsInline muted />

      {phase === "intro" && handMouse && (
        <div className={styles.center}>
          <p className={styles.title}>hand mouse</p>
          <div className={styles.how}>
            <div>
              <span className={styles.emojiHow}>☝️</span>
              <p className={styles.text}>point to move</p>
            </div>
            <div>
              <span className={styles.emojiHow}>🤏</span>
              <p className={styles.text}>pinch to click</p>
            </div>
          </div>
          <p className={styles.text}>move the ring onto begin, then pinch</p>
          <button className={styles.btn} data-hand onClick={begin}>
            begin
          </button>
          <a className={styles.link} href="/arena">
            enter the arena
          </a>
        </div>
      )}

      {phase === "intro" && !handMouse && (
        <div className={styles.center}>
          <p className={styles.title}>the signs</p>
          <p className={styles.text}>
            {STEPS.length} gestures. show each one to the camera,
            <br />
            one at a time.
          </p>
          <button className={styles.btn} data-hand onClick={begin}>
            begin
          </button>
        </div>
      )}

      {phase === "loading" && <p className={styles.text}>waking the camera</p>}

      {(phase === "denied" || phase === "error") && (
        <div className={styles.center}>
          <p className={`${styles.text} ${styles.red}`}>
            {phase === "denied" ? "camera access required" : "model unavailable"}
          </p>
          <button className={styles.btn} onClick={retry}>
            retry
          </button>
        </div>
      )}

      {phase === "run" && (
        <div className={styles.center}>
          <p className={styles.counter}>
            {String(Math.min(idx + 1, STEPS.length)).padStart(2, "0")} / {String(STEPS.length).padStart(2, "0")}
          </p>
          <div className={`${styles.ring} ${flash ? styles.green : ""}`}>
            {Array.from({ length: TICKS }, (_, i) => (
              <span
                key={i}
                className={`${styles.tick} ${i < lit || flash ? styles.on : ""}`}
                style={{ ["--i" as string]: i }}
              />
            ))}
            <span key={step.key} className={styles.emoji}>
              {step.emoji}
            </span>
          </div>
          <p className={`${styles.label} ${flash ? styles.greenText : ""}`}>{flash ? "learned" : step.label}</p>
          <p className={styles.text}>{flash ? " " : step.hint}</p>

          <div className={styles.dots}>
            {STEPS.map((s, i) => (
              <span
                key={s.key}
                className={
                  results[i] === "done" ? styles.dotDone : results[i] === "skipped" ? styles.dotSkip : i === idx ? styles.dotNow : ""
                }
              />
            ))}
          </div>
          <button className={styles.link} onClick={() => advance("skipped")}>
            skip
          </button>
        </div>
      )}

      {phase === "done" && (
        <div className={styles.center}>
          <p className={`${styles.title} ${styles.greenText}`}>
            {learned === STEPS.length ? "all signs learned" : "journey complete"}
          </p>
          <p className={styles.text}>
            {learned} of {STEPS.length} gestures
          </p>
          <ul className={styles.list}>
            {STEPS.map((s, i) => (
              <li key={s.key} className={results[i] === "done" ? styles.ok : ""}>
                <span className={styles.emojiSm}>{s.emoji}</span>
                {s.label}
              </li>
            ))}
          </ul>
          <button className={styles.btn} data-hand onClick={begin}>
            again
          </button>
          <a className={styles.link} href="/arena">
            enter the arena
          </a>
        </div>
      )}

      <div ref={cursorRef} className={styles.cursor} data-show="0" data-pinch="0">
        <span />
      </div>
    </main>
  );
}
