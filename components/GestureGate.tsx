"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FilesetResolver, GestureRecognizer } from "@mediapipe/tasks-vision";
import Hand3D from "./Hand3D";
import LockpickLock from "./LockpickLock";
import { haptic } from "@/lib/haptics";
import { EntryContext } from "@/lib/entry";
import styles from "./GestureGate.module.css";

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";
const TARGET = "ILoveYou";
const MIN_SCORE = 0.6;
const HOLD_MS = 3500; // total time the gesture must be held (accumulated)
const GRACE_MS = 250; // tolerate brief detection flicker
const TICKS = 48;

type Phase = "loading" | "ready" | "scanning" | "paused" | "denied" | "error" | "pattern" | "unlocking" | "unlocked";

export default function GestureGate({ children }: { children: React.ReactNode }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [progress, setProgress] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [entry, setEntry] = useState<"camera" | "pattern" | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const cleanupRef = useRef<() => void>(() => {});

  const start = useCallback(async () => {
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: 640, height: 480 },
      });
    } catch {
      setPhase("denied");
      return;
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
      return;
    }

    setPhase("ready");
    let raf = 0;
    let stopped = false;
    let lastTime = -1;
    let lastFrame = performance.now();
    let lastGood = 0;
    let held = 0; // ms of accumulated correct gesture
    let started = false;
    let lastBuzz = 0;
    let current: Phase = "ready";
    const go = (p: Phase) => {
      if (p !== current) {
        current = p;
        setPhase(p);
      }
    };

    const loop = () => {
      if (stopped) return;
      if (video.readyState >= 2 && video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        const now = performance.now();
        const dt = Math.min(now - lastFrame, 100);
        lastFrame = now;

        const res = recognizer.recognizeForVideo(video, now);
        const top = res.gestures[0]?.[0];
        if (top?.categoryName === TARGET && top.score >= MIN_SCORE) lastGood = now;

        if (now - lastGood < GRACE_MS) {
          started = true;
          held = Math.min(held + dt, HOLD_MS);
          const prog = held / HOLD_MS;
          setProgress(prog);
          go("scanning");
          // Haptics: pulses get faster and stronger as the scan fills.
          if (now - lastBuzz > 420 - prog * 330) {
            lastBuzz = now;
            haptic(Math.round(8 + prog * 28));
          }
          if (held >= HOLD_MS) {
            stopped = true;
            stream!.getTracks().forEach((t) => t.stop());
            recognizer.close();
            setEntry("camera");
            go("unlocking");
            haptic([40, 30, 40, 30, 140]);
            timers.current.push(setTimeout(() => setPhase("unlocked"), 1500));
            return;
          }
        } else if (started) {
          if (current !== "paused") haptic([70, 50, 70]);
          go("paused"); // loader freezes here and resumes when the gesture returns
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    let closed = false;
    cleanupRef.current = () => {
      if (closed) return;
      closed = true;
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      if (current !== "unlocking") recognizer.close();
    };
  }, []);

  useEffect(() => {
    const list = timers.current;
    const t = setTimeout(start, 0);
    return () => {
      clearTimeout(t);
      list.forEach(clearTimeout);
      cleanupRef.current();
    };
  }, [start]);

  const usePattern = () => {
    cleanupRef.current();
    setPhase("pattern");
  };

  if (phase === "pattern") {
    return (
      <main className={`${styles.stage} ${leaving ? styles.leave : ""}`}>
        <LockpickLock
          onSolve={() => {
            setEntry("pattern");
            setLeaving(true);
            timers.current.push(setTimeout(() => setPhase("unlocked"), 1000));
          }}
        />
        <button
          className={styles.link}
          onClick={() => {
            setPhase("loading");
            start();
          }}
        >
          use camera instead
        </button>
      </main>
    );
  }

  if (phase === "unlocked")
    return (
      <EntryContext.Provider value={entry}>
        <div className={styles.reveal}>{children}</div>
      </EntryContext.Provider>
    );

  const lit = Math.round(progress * TICKS);
  const tone =
    phase === "unlocking" ? styles.green : phase === "paused" || phase === "denied" || phase === "error" ? styles.red : "";
  const toneHex = phase === "unlocking" ? "#86f0ae" : tone === styles.red ? "#ff8f8f" : "#ffffff";
  const cls = [styles.stage, tone, phase === "scanning" ? styles.scanning : "", phase === "unlocking" ? styles.granted : ""].join(" ");

  return (
    <main className={cls}>
      <video ref={videoRef} className={styles.cam} playsInline muted />

      <div className={styles.center}>
        <div className={styles.iconWrap}>
          {Array.from({ length: TICKS }, (_, i) => (
            <span
              key={i}
              className={`${styles.tick} ${i < lit ? styles.on : ""}`}
              style={{ ["--i" as string]: i }}
            />
          ))}
          <div className={styles.hand}>
            <Hand3D tone={toneHex} energy={phase === "scanning" || phase === "unlocking" ? 1 : 0} />
          </div>
        </div>

        <p className={styles.text}>
          {phase === "loading" && "initializing"}
          {phase === "ready" && "show the sign to enter"}
          {phase === "scanning" && "authenticating"}
          {phase === "paused" && "gesture lost · hold the sign"}
          {phase === "denied" && "camera access required"}
          {phase === "error" && "model unavailable"}
          {phase === "unlocking" && "access granted"}
        </p>

        {(phase === "ready" || phase === "denied" || phase === "error") && (
          <button className={styles.link} onClick={usePattern}>
            {phase === "ready" ? "no camera? use another way" : "use another way"}
          </button>
        )}
        {(phase === "denied" || phase === "error") && (
          <button
            className={styles.btn}
            onClick={() => {
              setPhase("loading");
              start();
            }}
          >
            retry
          </button>
        )}
      </div>
    </main>
  );
}
