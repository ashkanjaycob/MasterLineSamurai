import { FilesetResolver, GestureRecognizer, type NormalizedLandmark } from "@mediapipe/tasks-vision";

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";

export interface HandInfo {
  lm: NormalizedLandmark[];
  gesture: string;
  score: number;
}

export interface HandFrame {
  left: HandInfo | null; // the player's own left hand
  right: HandInfo | null;
  seq: number; // increments on every new camera result
  lastSeen: number; // last time any hand was visible
}

/** Runs the camera + MediaPipe recognizer (two hands) and keeps the latest reading. */
export class HandTracker {
  frame: HandFrame = { left: null, right: null, seq: 0, lastSeen: 0 };
  private stream: MediaStream | null = null;
  private recognizer: GestureRecognizer | null = null;
  private video: HTMLVideoElement | null = null;
  private raf = 0;
  private stopped = false;

  async start(): Promise<"ok" | "denied" | "error"> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 640, height: 480 } });
    } catch {
      return "denied";
    }
    if (this.stopped) return this.cleanup("error");
    const v = document.createElement("video");
    v.playsInline = true;
    v.muted = true;
    v.srcObject = this.stream;
    await v.play().catch(() => {});
    this.video = v;
    try {
      const fileset = await FilesetResolver.forVisionTasks("/mediapipe");
      this.recognizer = await GestureRecognizer.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
        runningMode: "VIDEO",
        numHands: 2,
      });
    } catch {
      return this.cleanup("error");
    }
    if (this.stopped) return this.cleanup("error");

    let lastTime = -1;
    const loop = () => {
      if (this.stopped || !this.recognizer || !this.video) return;
      const vid = this.video;
      if (vid.readyState >= 2 && vid.currentTime !== lastTime) {
        lastTime = vid.currentTime;
        const now = performance.now();
        const res = this.recognizer.recognizeForVideo(vid, now);
        const hands: (HandInfo & { side: "left" | "right" })[] = res.landmarks.map((lm, i) => {
          const g = res.gestures[i]?.[0];
          const label = res.handedness[i]?.[0]?.categoryName; // the subject's own hand for a non-mirrored camera image
          return { lm, gesture: g?.categoryName ?? "None", score: g?.score ?? 0, side: label === "Left" ? "left" : "right" };
        });
        // Two hands: trust position (your left hand is on the left of the mirrored view). One hand: trust the label.
        if (hands.length === 2) {
          const mx = (h: HandInfo) => 1 - h.lm[9].x;
          hands.sort((a, b) => mx(a) - mx(b));
          hands[0].side = "left";
          hands[1].side = "right";
        }
        const f = this.frame;
        f.seq++;
        f.left = hands.find((h) => h.side === "left") ?? null;
        f.right = hands.find((h) => h.side === "right") ?? null;
        if (hands.length) f.lastSeen = now;
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    return "ok";
  }

  private cleanup<T>(r: T): T {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.recognizer?.close();
    this.stream = null;
    this.recognizer = null;
    return r;
  }

  stop() {
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    this.cleanup(null);
  }
}

export type HandAction = "strike" | "jump" | "rise" | "special";

const dist = (a: NormalizedLandmark, b: NormalizedLandmark) => Math.hypot(a.x - b.x, a.y - b.y);
const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Two-hand controls:
 *  LEFT hand  — make a "stick": thumb + pointer finger out, point it left or right → walk that way.
 *               Point straight, or curl the finger, and you stand still.
 *  RIGHT hand — ✊ fist → strike (open again to re-arm), ☝️ point up → jump, ✌️ V → special move, 👍 thumb up → rise after falling.
 */
export class HandControls {
  move = 0;
  aim = 0; // raw left-hand pointing direction, -1..1 (for the on-screen indicator)
  private lastSeq = -1;
  private hold: Record<HandAction, number> = { strike: 0, jump: 0, rise: 0, special: 0 };
  private armed: Record<HandAction, boolean> = { strike: true, jump: true, rise: true, special: true };
  private gestureOf: Record<HandAction, string> = { strike: "Closed_Fist", jump: "Pointing_Up", rise: "Thumb_Up", special: "Victory" };

  /** Direction the left hand's pointer finger points: -1 (left) … 1 (right), 0 when not pointing sideways. */
  static pointing(h: HandInfo | null) {
    if (!h) return 0;
    const lm = h.lm;
    const size = dist(lm[0], lm[9]) || 1;
    if (dist(lm[5], lm[8]) / size < 0.5) return 0; // pointer finger curled
    const dx = -(lm[8].x - lm[5].x); // mirrored: pointing to your right reads as +x
    const dy = lm[8].y - lm[5].y;
    const len = Math.hypot(dx, dy) || 1;
    const horiz = Math.abs(dx) / len; // 1 = perfectly sideways, 0 = straight up/down
    return Math.sign(dx) * smoothstep(0.55, 0.85, horiz);
  }

  /** Call every animation frame. Returns actions that fired on this frame. */
  update(f: HandFrame): HandAction[] {
    const fired: HandAction[] = [];
    this.aim += (HandControls.pointing(f.left) - this.aim) * 0.5;
    this.move = Math.abs(this.aim) < 0.12 ? 0 : this.aim;

    if (f.seq === this.lastSeq) return fired;
    this.lastSeq = f.seq;
    const r = f.right;
    for (const a of Object.keys(this.hold) as HandAction[]) {
      const on = !!r && r.gesture === this.gestureOf[a] && r.score >= 0.55;
      if (on) {
        this.hold[a]++;
        if (this.armed[a] && this.hold[a] >= 2) {
          this.armed[a] = false;
          fired.push(a);
        }
      } else {
        this.hold[a] = 0;
        this.armed[a] = true;
      }
    }
    return fired;
  }
}
