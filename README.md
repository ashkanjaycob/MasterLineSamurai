<div align="center">

# 🤟 LineSamurai

**A line-man samurai you fight with your bare hands.**
No keyboard and no controller: just your webcam and two hands. Each hand cuts its own side of the arena.

<a href="https://masterlinesamurai.vercel.app"><b>▶ Play it live</b></a> ·
<a href="#-how-to-play">How to play</a> ·
<a href="#-run-it-locally">Run it locally</a>

<br />

![Next.js](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-20232a?logo=react&logoColor=61dafb)
![MediaPipe](https://img.shields.io/badge/MediaPipe-hand_gestures-0097a7?logo=google&logoColor=white)
![three.js](https://img.shields.io/badge/three.js-3D_hand-000?logo=threedotjs&logoColor=white)
![Web Audio](https://img.shields.io/badge/Web_Audio-synthesized_sound-8a2be2)
![Vercel](https://img.shields.io/badge/deployed_on-Vercel-000?logo=vercel&logoColor=white)

<br />

<img src="docs/screenshots/special.png" alt="Heaven's fall: pillars of light strike every enemy as the samurai slams down" width="100%" />

<sub><i>Heaven's fall, one of three special moves: three kills charge it, a ✌️ releases it, and everyone within reach falls.</i></sub>

</div>

---

## ✦ What's waiting for you

<table>
<tr>
<td width="50%" valign="top">

### 1 · The gate

A black screen and a slowly swaying 3D hand. Show the 🤟 **"I love you"** sign to your camera and **hold it**. The ring fills, freezes in red if you drop the sign, and turns green when you're let in.

No camera? Pick the **lockpick**: drag a pick around a dark lock and feel for three hidden pins. It trembles, glows and buzzes your phone as you get close.

</td>
<td width="50%">
<img src="docs/screenshots/gate.png" alt="The gate: a dark 3D hand making the I love you sign" />
</td>
</tr>
<tr>
<td width="50%">
<img src="docs/screenshots/hand-test.png" alt="The hand test before the first fight" />
</td>
<td width="50%" valign="top">

### 2 · The hand test

Before the first fight, a five-step test checks that the camera reads **both hands**: a left fist cuts left, a right fist cuts right, then point up and V. Each step chimes when you pass it.

</td>
</tr>
<tr>
<td colspan="2">

### 3 · The arena

You are the samurai in the kasa hat. Line men come at you from both sides, more of them as you get better. Cut them down, earn the bow, pick up the weapons they drop, and stay alive.

<img src="docs/screenshots/fight.png" alt="The samurai fighting a group of line men, blood on the ground" width="100%" />

</td>
</tr>
</table>

## ✋ How to play

**Each hand owns its side of the arena.** There's no walking to steer: make a fist with the hand on the side you want to cut, and the samurai flash-steps to the nearest enemy there and strikes.

| Gesture | Left hand | Right hand |
|---|---|---|
| ✊ fist | **cut left**: flash-step to the nearest enemy on the left and strike | **cut right** |
| ✊ keep it closed | keep cutting; with nobody near, run left | keep cutting, or run right |
| ☝️ point up | vault left with a somersault, over an enemy | vault right |
| ✌️ V | special move, once 3 kills have charged it | the same |
| 👍 thumb up | rise again after you fall | the same |

An open or relaxed hand does nothing, so resting is always safe. With nobody near, the samurai drifts back to the middle so both sides stay in view. The strip at the bottom lights up the gesture the camera sees on each hand, and the game pauses on its own when your hands leave the camera.

> **Tip:** stand back so both hands fit in the frame, in even light. On a phone, turn it sideways: the arena plays in landscape.

## ⚔️ Inside the fight

- **Flash-step.** A fist closes the gap in a blur of afterimages; the cut lands about 0.2 s after the camera sees your fist. The dash itself slips past blades.
- **Three weapons, ten techniques.** A straight double-edged sword (fast), a leaf-bladed spear (long reach) and a bearded axe (slow and heavy) each have 3–4 attacks: overhead cuts, rising cuts, thrusts and sweeps. Enemies drop them; you take one up as you pass over it.

<img src="docs/screenshots/weapons.png" alt="The sword, spear and axe, drawn as light line art" width="100%" />

- **The bow (bonus).** Every 10 kills earns a bow for 12 seconds, and a rush of enemies to use it on. A fist shoots toward that hand's side: each arrow flies straight at the nearest enemy there and kills in one shot, and arrows stay in the bodies. Keep the fist closed to keep shooting, one arrow per enemy.

<img src="docs/screenshots/bow.png" alt="The samurai with the bonus bow, an arrow flying at an enemy" width="100%" />

- **Three special moves.** A ✌️ releases one of three, at random and never the same twice in a row, with its name in large type:
  - **居合 Iaido flash**: the samurai vanishes and reappears past the crowd, every enemy within reach cut in one stroke.
  - **旋風 Whirlwind**: a spinning cut whose ring sweeps outward and throws everyone off their feet.
  - **天落 Heaven's fall**: a leap into the dark, then pillars of light strike every target as the samurai slams down.

<img src="docs/screenshots/specials.png" alt="The three special moves: iaido flash, whirlwind and heaven's fall" width="100%" />

- **Real sword physics.** Every limb is a two-bone IK skeleton, and the blade's path is swept between frames, so fast cuts never pass through a body.
- **Steel meets steel.** Blades that cross clash with sparks and bounce both fighters back. Catch an enemy's blade while it is still being raised and you **parry**: the enemy staggers, open to a counter.
- **Read the tell.** A glint flashes on an enemy's blade during the wind-up. After a swing, enemies step back out of reach, so fights have a rhythm.
- **Combos.** Strike again right as a cut finishes and the next one flows on faster. The third lands hardest.
- **Animation that breathes.** Stances blend instead of snapping, the body dips into each wind-up, the knees take every landing, and the dying buckle and collapse away from the blow.
- **It feels like a hit.** Hitstop, slow motion and a camera punch-in on kills, screen shake, and light red blood that sprays, mists and stays on the ground.
- **Fair crowds.** At most two enemies attack at once, the rest wait their turn. Vault over them and they need a moment to turn around.
- **Healing.** Green spirit orbs drift to you when you're hurt, and you slowly recover when you're not being hit.

<img src="docs/screenshots/arena.png" alt="The full arena screen: health, weapon, bow meter, special charge, kills, sound toggles and the gesture strip for each hand" width="100%" />

## 🔊 Sound

Every sound is **synthesized live** with the Web Audio API. The game ships no audio files.

- **Effects for everything:** each weapon's swing, flash-steps, blade clashes and parries, hits and kills, blood spray, jumps, landings, footsteps, bodies falling, enemies arriving, pickups, the bowstring, arrows landing, the bow's arrival, each special move's draw and release (the iaido cut, the whirlwind's circling rush, heaven's fall's crack of light and slam), the hand test chimes and falling in battle.
- **Generative music** in the Japanese *in* scale: koto plucks (Karplus–Strong strings), taiko drums that build as the crowd grows, a low drone and a shakuhachi-like breath. It muffles when you pause and sinks into the drone when you fall.
- Toggle **music** and **sfx** in the top right, or press **M** for music. Browsers keep sound asleep until your first tap or key press, so tap **"tap for sound"** if you see it.

## 🚀 Run it locally

```bash
git clone https://github.com/ashkanjaycob/MasterLineSamurai.git
cd MasterLineSamurai
npm install     # also copies the MediaPipe wasm into public/mediapipe
npm run dev
```

Open **http://localhost:3000**. Browsers only allow the camera on `localhost` or HTTPS. To play on a phone on the same Wi-Fi, serve over HTTPS:

```bash
npx next dev -H 0.0.0.0 --experimental-https
```

Then open `https://<your-computer's-ip>:3000` on the phone and accept the self-signed certificate.

**Developer keys:** `B` toggles the anatomy view (joints, hurt zones, blade line).

## 🧭 How it works

```
webcam ─▶ MediaPipe Gesture Recognizer (2 hands, in the browser, on the GPU)
            │
            ├─ left hand gesture   ─▶ ✊ cut left  / ☝️ vault left  / ✌️ special / 👍 rise
            └─ right hand gesture  ─▶ ✊ cut right / ☝️ vault right / ✌️ special / 👍 rise
                                         │
              fixed 60 Hz game loop (flash-steps, IK skeletons, swept blades, arrows, AI)
                                         │
                  canvas renderer ◀──────┴──────▶ sound events ─▶ Web Audio synth
```

Everything runs on your device. No video leaves your browser, and there's no server, account or tracking.

| Path | What it is |
|---|---|
| `components/GestureGate.tsx` | the gate: gesture hold loader, opens into the arena |
| `components/Hand3D.tsx` | the three.js "I love you" hand |
| `components/LockpickLock.tsx` | the no-camera way in |
| `components/Arena.tsx` | arena page, hand test, HUD, sound toggles |
| `lib/arena/fighter.ts` | line-man skeleton, IK, poses, physics |
| `lib/arena/weapons.ts` | weapons, attack techniques, and the line-art sword, spear, axe, bow and arrow |
| `lib/arena/game.ts` | flash-steps, combat, enemy AI, the bow, the three special moves, blood, rendering |
| `lib/arena/hand.ts` | two-hand tracking and gesture → controls (each hand acts on its own side) |
| `lib/arena/audio.ts` | synthesized sound effects and generative music |
| `lib/haptics.ts` | vibration on Android, switch-tick fallback on iOS |

## Note

The gate is an experience, not real security. Everything is checked in the browser.

<div align="center">
<br />
<sub>Built with Next.js, MediaPipe, three.js and the Web Audio API · Show 🤟 to enter</sub>
</div>
