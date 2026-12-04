// Haptics for phones.
// - Android/Chrome: navigator.vibrate (works from anywhere after a first tap).
// - iPhone/Safari: no Vibration API. iOS 17.4+ fires a haptic tick when a
//   <input type="checkbox" switch> is toggled by a touch-driven event, so we click a
//   hidden one. iOS only allows this inside a real touch/pointer handler, so calls
//   made from timers/animation frames are queued and played by flushHaptics().

type Pattern = number | number[];

const canVibrate = typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
let label: HTMLLabelElement | null = null;
let queued: number[] | null = null;

function ensure() {
  if (label || typeof document === "undefined") return;
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  input.id = "__haptic_switch";
  label = document.createElement("label");
  label.htmlFor = input.id;
  const style = "position:fixed;left:-100px;top:-100px;width:1px;height:1px;opacity:0;pointer-events:none;";
  input.style.cssText = style;
  label.style.cssText = style;
  document.body.append(input, label);
}

function tick() {
  ensure();
  label?.click();
}

function play(p: number[]) {
  // Odd entries are pauses; every vibrate step becomes one tick.
  let t = 0;
  p.forEach((ms, i) => {
    if (i % 2 === 0) {
      if (t === 0) tick();
      else setTimeout(tick, t);
    }
    t += ms;
  });
}

export function haptic(p: Pattern) {
  const arr = Array.isArray(p) ? p : [p];
  if (canVibrate) navigator.vibrate(arr);
  else queued = arr;
}

/** Call from inside pointer/touch handlers so iOS will play queued haptics. */
export function flushHaptics() {
  if (canVibrate || !queued) return;
  const p = queued;
  queued = null;
  play(p);
}
