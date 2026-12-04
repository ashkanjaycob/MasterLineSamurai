# LineSamurai

A dark, minimal site you open with your hands, and a line-man samurai game you play with them.

Everything runs in the browser with [MediaPipe Gesture Recognizer](https://developers.google.com/edge/mediapipe/solutions/vision/gesture_recognizer). No server and no accounts.

## What's inside

### The gate (`/`)
- A black screen with a slowly swaying 3D hand.
- Show the 🤟 **"I love you"** sign to the camera and hold it (about 3.5 s). The ring fills, pauses in red if you drop the sign, and turns green when access is granted.
- **No camera?** Use the **lockpick**: drag a pick around a dark lock and feel for 3 hidden pins. The lock glows and trembles (and the phone vibrates) as you get close.

### The journey
- A guided tour of all 7 gestures the recognizer knows: ✋ ✊ ☝️ 👍 👎 ✌️ 🤟.
- If you came in with the gesture, a **hand mouse** is on: point with your index finger to move a cursor, and pinch to click.

### The arena (`/arena`)
A side-on fight between line men. You are the samurai in the kasa hat.

| Hand | Gesture | Action |
|---|---|---|
| Left | thumb + pointer out, point ◀ / ▶ | walk |
| Right | ✊ fist | strike (a random technique for your weapon) |
| Right | ☝️ point up | vault jump with a somersault, over enemies |
| Right | ✌️ V | special move once charged (3 kills): cuts down everyone in reach |
| Right | 👍 thumb up | rise again after falling |

- A short hand test runs before the first fight.
- Weapons: katana, spear and axe, each with 3–4 attack techniques. Pick up the weapons enemies drop.
- Green spirit orbs restore health, and you slowly recover when you're not being hit.
- Enemies come in growing groups. At most two attack at once.
- Press **B** for the developer anatomy view (joints, hurt zones, blade line).

## Run it

```bash
npm install     # also copies the MediaPipe wasm into public/mediapipe
npm run dev
```

Open http://localhost:3000. Browsers only give camera access on `localhost` or HTTPS. To test on a phone on the same Wi-Fi, serve over HTTPS with a self-signed certificate:

```bash
npx next dev -H 0.0.0.0 --experimental-https
```

## Project map

| Path | What it is |
|---|---|
| `components/GestureGate.tsx` | lock screen, gesture hold loader |
| `components/Hand3D.tsx` | three.js "I love you" hand |
| `components/LockpickLock.tsx` | no-camera fallback |
| `components/GestureJourney.tsx` | gesture tour and hand mouse |
| `components/Arena.tsx` | arena page, hand test, HUD |
| `lib/arena/fighter.ts` | line-man skeleton, IK, poses, physics |
| `lib/arena/weapons.ts` | weapons and attack techniques |
| `lib/arena/game.ts` | combat, AI, blood, special move, rendering |
| `lib/arena/hand.ts` | two-hand tracking and gesture → controls |
| `lib/haptics.ts` | vibration on Android, switch-tick fallback on iOS |

## Note

The gate is a visual experience, not real security. Everything is checked in the browser.
