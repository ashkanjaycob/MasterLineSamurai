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
  private seenX = { left: 0.3, right: 0.7, at: 0 }; // where each hand was last seen (mirrored x)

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
          return { lm, gesture: g?.categoryName ?? "None", score: g?.score ?? 0, side: "right" };
        });
        // Sides come from position, not MediaPipe's handedness label (it assumes a mirrored selfie image,
        // so on a raw webcam it is easy to get backwards). In the mirrored view your left hand is on the left.
        const mx = (h: HandInfo) => 1 - h.lm[9].x;
        const seen = this.seenX;
        if (hands.length >= 2) {
          hands.sort((a, b) => mx(a) - mx(b));
          hands[0].side = "left";
          hands[hands.length - 1].side = "right";
        } else if (hands.length === 1) {
          // one hand in view (the other dropped out for a moment): it is whichever hand was last seen nearest
          const x = mx(hands[0]);
          const recent = now - seen.at < 3000;
          hands[0].side = recent ? (Math.abs(x - seen.left) <= Math.abs(x - seen.right) ? "left" : "right") : x < 0.5 ? "left" : "right";
        }
        for (const h of hands) seen[h.side] = mx(h);
        if (hands.length) seen.at = now;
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

export type Side = -1 | 1; // -1 = the left of the arena, 1 = the right
export type HandSide = "left" | "right";
export interface HandAction {
  a: "strike" | "jump" | "rise" | "special";
  side: Side; // which hand made it
}

const ACTION_OF: Record<string, HandAction["a"]> = {
  Closed_Fist: "strike",
  Pointing_Up: "jump",
  Victory: "special",
  Thumb_Up: "rise",
};

/**
 * Each hand owns its own side of the arena, so there is nothing to steer:
 *  ✊ fist       → cut toward that side. The samurai flash-steps to the nearest enemy there.
 *                   Keep the fist closed to keep cutting (and to run that way when nobody is near).
 *  ☝️ point up  → vault toward that side.
 *  ✌️ V         → special move (either hand).
 *  👍 thumb up  → rise again after falling (either hand).
 * An open or relaxed hand does nothing, so resting is always safe.
 */
export class HandControls {
  held: Record<HandSide, boolean> = { left: false, right: false }; // a fist is closed right now
  gesture: Record<HandSide, string> = { left: "None", right: "None" }; // the settled gesture of each hand
  private cand: Record<HandSide, { g: string; n: number }> = { left: { g: "None", n: 0 }, right: { g: "None", n: 0 } };
  private seenAt: Record<HandSide, number> = { left: 0, right: 0 };
  private lastSeq = -1;

  /** Call every animation frame. Returns the actions that fired on this frame. */
  update(f: HandFrame): HandAction[] {
    const fired: HandAction[] = [];
    const now = performance.now();
    const fresh = f.seq !== this.lastSeq;
    this.lastSeq = f.seq;
    for (const side of ["left", "right"] as const) {
      const h = f[side];
      if (h) this.seenAt[side] = now;
      if (fresh && h) {
        const g = h.score >= 0.5 ? h.gesture : "None";
        const c = this.cand[side];
        if (g === c.g) c.n++;
        else {
          c.g = g;
          c.n = 1;
        }
        // a gesture settles after 2 camera frames in a row, so one blurry frame neither fires nor drops it
        if (c.n >= 2 && this.gesture[side] !== g) {
          this.gesture[side] = g;
          const a = ACTION_OF[g];
          if (a) fired.push({ a, side: side === "left" ? -1 : 1 });
        }
      }
      if (!h && now - this.seenAt[side] > 300) this.gesture[side] = "None"; // the hand left the camera
      this.held[side] = this.gesture[side] === "Closed_Fist";
    }
    return fired;
  }
}
