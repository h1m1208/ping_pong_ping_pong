# Neon Pong FPS

First-person arcade player-vs-bot ping pong game built with **Vite + TypeScript + Three.js**, ready to deploy directly to **GitHub Pages**.

## Features
- **First-person 3D arcade court** with crisp table lines, translucent mesh net, neon lighting, glowing floor grid, and an animated bot opponent.
- **Depth-perception cues** designed for browser FPS play: ball drop shadow, expanding bounce rings, speed-colored motion trail, and an incoming target reticle.
- **Custom sub-stepped physics** (`src/game/physics.ts`) with gravity, air drag, Magnus spin, table bounce friction, net cord clips, and swept paddle collision to prevent tunneling.
- **3-tier predictive AI bot** (`Rookie`, `Arcade Pro`, `Cyber Ace`) with reaction delay, trajectory prediction, placement variance, and smashes.
- **Procedural Web Audio SFX** (zero external sound files required).
- **Table tennis scoring**: first to 11, win by 2, alternating serves every 2 points (1 at deuce).

## Controls
- **Move Mouse / Touch**: Control paddle position and tilt
- **Swing Faster**: Add power, depth, and spin to your shot
- **Click / Tap / `Space`**: Serve
- **`P` / `Esc`**: Pause
- **`M`**: Mute / unmute SFX
- **`R`**: Restart match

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
1. Push this repository to GitHub (default branch `main`).
2. Open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. The included workflow (`.github/workflows/deploy.yml`) automatically builds `dist/` and publishes your game.

`vite.config.ts` uses `base: './'`, so it works cleanly under any repository name without extra path configuration.

## Project Structure
```text
src/
├── main.ts            # App bootstrap
├── styles.css         # Arcade UI styling
├── game/
│   ├── constants.ts   # Table, ball, physics & difficulty tuning
│   ├── types.ts       # Shared TypeScript interfaces
│   ├── physics.ts     # Pure sub-stepped physics & trajectory solver
│   ├── ai.ts          # Predictive opponent AI
│   ├── audio.ts       # Procedural Web Audio synthesizer
│   ├── input.ts       # Mouse/touch paddle mapping
│   ├── scene.ts       # Three.js 3D arena & VFX
│   └── Game.ts        # Fixed-timestep loop & match rules
└── ui/
    └── hud.ts         # Scoreboard & overlay controller
```
