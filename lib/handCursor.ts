import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import { haptic } from "./haptics";

const CLICKABLE = "button, a, [data-hand]";
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Drives an on-page cursor element with the index fingertip; pinch (thumb + index) clicks. */
export function createHandCursor(el: HTMLElement) {
  let sx = window.innerWidth / 2;
  let sy = window.innerHeight / 2;
  let pinched = false;
  let armed = false; // only clicks after the fingers have been apart once
  let lastSeen = 0;
  let hot: HTMLElement | null = null;

  const clearHot = () => {
    hot?.removeAttribute("data-hot");
    hot = null;
  };
  const hide = () => {
    el.dataset.show = "0";
    clearHot();
    pinched = false;
    armed = false;
  };

  return {
    update(lm: NormalizedLandmark[] | undefined, now: number, enabled: boolean) {
      if (!enabled) return hide();
      if (!lm) {
        if (now - lastSeen > 500) hide();
        return;
      }
      lastSeen = now;
      const tip = lm[8];
      // mirror x; stretch the central part of the camera view over the whole screen
      const tx = clamp((1 - tip.x - 0.15) / 0.7) * window.innerWidth;
      const ty = clamp((tip.y - 0.15) / 0.7) * window.innerHeight;
      sx += (tx - sx) * 0.35;
      sy += (ty - sy) * 0.35;

      const size = Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y) || 1;
      const d = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) / size;
      const was = pinched;
      if (!pinched && d < 0.28) pinched = true;
      else if (pinched && d > 0.42) pinched = false;
      if (!pinched && d > 0.42) armed = true;

      el.style.transform = `translate(${sx}px, ${sy}px)`;
      el.dataset.pinch = pinched ? "1" : "0";
      el.dataset.show = "1";

      const target = document.elementFromPoint(sx, sy)?.closest<HTMLElement>(CLICKABLE) ?? null;
      if (target !== hot) {
        clearHot();
        if (target) {
          target.setAttribute("data-hot", "1");
          haptic(8);
        }
        hot = target;
      }
      if (pinched && !was && armed && hot) {
        haptic([30, 20, 50]);
        hot.click();
      }
    },
    dispose: clearHot,
  };
}
