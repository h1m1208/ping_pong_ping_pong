# Spin Club 3D — First-Person Table Tennis

First-person browser table tennis game built with **Vite + TypeScript + Three.js**, deployable straight to **GitHub Pages**.

## What's Inside
- **Two Switchable Visual Themes** (`T` key or menu/HUD toggle):
  - **Realistic Club Room (default):** wood parquet sports floor, matte slate-green club walls with wood wainscoting, overhead LED panels, surround barriers, banner, club table with cross-braced metal legs, wood/red-black rubber paddles, and a spinning star-stamped ball.
  - **Arcade Neon:** dark synth grid court with glowing paddles, trail, and floating cyber-visor bot head.
- **Realistic Paddle Lean & Swing:** rackets dynamically lean left/right with arm angle across the table, yaw subtly inward, and snap forward with follow-through on impact.
- **Pro Serve Toss:** press `Space` (or click) to toss the ball upward into a sweet-spot timing ring, then swing your paddle to strike (or click/`Space` again for a quick hit). Bot serves also feature a real toss animation.
- **Practice Wall Mode:** folds the far half of the table vertically upright into classic playback position for solo drills, complete with calibrated rebounds, hit speed readout (`KM/H`), current streak, and saved `BEST` streak (`localStorage`).
- **Ball Machine Practice:** return a continuous stream of balls as a moving machine varies its position, shot angles, and spin; each shot bounces on your half of the table before reaching you. Choose it from the `Practice` submenu.
- **3-Tier Predictive AI Bot:** `Rookie` is the beginner-friendly default; switch to `Club Pro` or `Champion` for faster play, trickier placement, topspin/sidespin, and smashes. The player's contact area is slightly forgiving to help keep rallies going.
- **Procedural Web Audio SFX:** synthesized paddle hits, MDF table bounces, wooden wall rebounds, toss whoosh, and net clips (zero external audio files).

## Controls
- **Move Mouse / Touch:** Aim the pointer at the center of the paddle blade to control its position and left/right arm lean; the paddle automatically reaches forward as an incoming ball approaches
- **Left Click During a Rally:** Swing forward for extra reach, power, and a stronger smash effect. Hits still work without clicking.
- **Swing Faster:** Add power, depth, and spin
- **`Space` / Click:** Toss ball up on serve, then wait for it to begin falling before swinging or clicking to quick-hit
- **`T`:** Toggle Realistic Room / Arcade Neon style
- **`P` / `Esc`:** Pause
- **`M`:** Mute / unmute SFX
- **`R`:** Restart current match or practice drill

## Local Development
```bash
npm install
npm run dev
```

Build and typecheck for production:
```bash
npm run build
npm run preview
```

## Deploy to GitHub Pages
1. Push to GitHub on branch `main`.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Pushing to `main` runs `.github/workflows/deploy.yml` and publishes `dist/`.
