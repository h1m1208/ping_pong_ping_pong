import { BotAI } from './ai';
import { SoundEngine } from './audio';
import {
  BALL_RADIUS,
  BOT_Z_BASE,
  DEFAULT_THEME,
  FIXED_DT,
  MACHINE_BEST_STORAGE_KEY,
  OUT_OF_BOUNDS_X,
  OUT_OF_BOUNDS_Y,
  OUT_OF_BOUNDS_Z,
  PLAYER_Z_BASE,
  PRACTICE_BEST_STORAGE_KEY,
  PRACTICE_WALL_Z,
  SERVE_TOSS_GRAVITY,
  SERVE_TOSS_MAX_TIME,
  SERVE_TOSS_VY,
  SERVE_TOSS_Y_START,
  SERVES_PER_TURN,
  SUBSTEPS,
  TABLE_HALF_L,
  TABLE_HALF_W,
  WIN_BY,
  WINNING_SCORE,
} from './constants';
import { PlayerInput } from './input';
import {
  checkPaddleHit,
  checkServeTossHit,
  clamp,
  ensureNetClearance,
  integrateBallSubstep,
  lerp,
  predictBallCrossingZ,
  solveBallisticShot,
} from './physics';
import { PongScene } from './scene';
import type {
  BallState,
  Difficulty,
  GameMode,
  GamePhase,
  HudSnapshot,
  PaddleState,
  Side,
  VisualTheme,
} from './types';

function createPaddle(z: number): PaddleState {
  return {
    pos: { x: 0, y: 0.28, z },
    prevPos: { x: 0, y: 0.28, z },
    vel: { x: 0, y: 0, z: 0 },
    tiltX: 0,
    tiltY: 0,
    tiltZ: 0,
    hitFlash: 0,
    swingFollow: 0,
  };
}

function createBall(): BallState {
  return {
    pos: { x: 0, y: SERVE_TOSS_Y_START, z: PLAYER_Z_BASE - 0.14 },
    vel: { x: 0, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
    active: false,
  };
}

function loadBestStreak(key: string): number {
  try {
    const val = Number(localStorage.getItem(key) || '0');
    return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
  } catch {
    return 0;
  }
}

function saveBestStreak(key: string, best: number): void {
  try {
    localStorage.setItem(key, String(best));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

/**
 * Main game orchestrator connecting fixed-timestep physics, AI bot, input, audio,
 * pro serve toss flow, practice drills, dual visual themes, and Three.js renderer.
 */
export class PingPongGame {
  private readonly view: PongScene;
  private readonly ai = new BotAI();
  private readonly audio = new SoundEngine();
  private readonly input: PlayerInput;
  private readonly onHudUpdate: (snapshot: HudSnapshot) => void;

  private readonly ball = createBall();
  private readonly playerPaddle = createPaddle(PLAYER_Z_BASE);
  private readonly botPaddle = createPaddle(BOT_Z_BASE);

  private mode: GameMode = 'match';
  private theme: VisualTheme = DEFAULT_THEME;
  private phase: GamePhase = 'menu';
  private previousPhase: GamePhase = 'menu';
  private difficulty: Difficulty = 'easy';
  private playerScore = 0;
  private botScore = 0;
  private server: Side = 'player';
  private rally = 0;
  private longestRally = 0;
  private practiceStreak = 0;
  private practiceBest = loadBestStreak(PRACTICE_BEST_STORAGE_KEY);
  private machineBest = loadBestStreak(MACHINE_BEST_STORAGE_KEY);
  private lastHitKmh = 0;
  private winner: Side | null = null;
  private banner: HudSnapshot['banner'] = null;

  // Rally & toss tracking
  private lastHitter: Side = 'player';
  private bounceCountPlayer = 0;
  private bounceCountBot = 0;
  private wallHitSincePlayerHit = false;
  private hitCooldown = 0;
  private tossTimer = 0;
  private botTossing = false;
  private botTossTimer = 0;
  private machineX = 0;
  private machineTargetX = -0.58;
  private machineBallReturned = false;

  // Timers & loop
  private phaseTimer = 0;
  private accumulator = 0;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private rafId = 0;
  private disposed = false;

  private readonly handleKeyDownBound: (e: KeyboardEvent) => void;
  private readonly handleResizeBound: () => void;

  constructor(canvas: HTMLCanvasElement, onHudUpdate: (snapshot: HudSnapshot) => void) {
    this.onHudUpdate = onHudUpdate;
    this.view = new PongScene(canvas);
    this.input = new PlayerInput(canvas, this.view.camera, () => this.handlePrimaryAction());
    this.ai.setDifficulty(this.difficulty);
    this.view.setTheme(this.theme);
    this.view.setMode(this.mode);

    this.handleKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.handleResizeBound = () => this.handleResize();
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('resize', this.handleResizeBound);

    this.emitHud();
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame((now) => this.loop(now));
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('resize', this.handleResizeBound);
    this.input.dispose();
  }

  public setDifficulty(diff: Difficulty): void {
    this.difficulty = diff;
    this.ai.setDifficulty(diff);
    this.emitHud();
  }

  public setTheme(theme: VisualTheme): void {
    this.theme = theme;
    this.view.setTheme(theme);
    this.emitHud();
  }

  public toggleTheme(): void {
    this.setTheme(this.theme === 'realistic' ? 'arcade' : 'realistic');
  }

  public startMatch(diff?: Difficulty): void {
    this.audio.unlock();
    this.mode = 'match';
    this.view.setMode('match');
    if (diff) {
      this.difficulty = diff;
      this.ai.setDifficulty(diff);
    }

    this.playerScore = 0;
    this.botScore = 0;
    this.server = 'player';
    this.rally = 0;
    this.longestRally = 0;
    this.lastHitKmh = 0;
    this.winner = null;
    this.banner = null;
    this.view.resetTrail();
    this.enterServeWait();
  }

  public startPractice(): void {
    this.audio.unlock();
    this.mode = 'practice';
    this.view.setMode('practice');
    this.playerScore = 0;
    this.botScore = 0;
    this.server = 'player';
    this.rally = 0;
    this.practiceStreak = 0;
    this.lastHitKmh = 0;
    this.winner = null;
    this.banner = null;
    this.view.resetTrail();
    this.enterServeWait();
  }

  public startMachinePractice(): void {
    this.audio.unlock();
    this.mode = 'machine';
    this.view.setMode('machine');
    this.playerScore = 0;
    this.botScore = 0;
    this.server = 'player';
    this.rally = 0;
    this.practiceStreak = 0;
    this.lastHitKmh = 0;
    this.winner = null;
    this.banner = null;
    this.machineX = -0.58;
    this.machineTargetX = 0.58;
    this.machineBallReturned = false;
    this.view.resetTrail();
    this.enterServeWait();
  }

  public restartCurrent(): void {
    if (this.mode === 'practice') {
      this.startPractice();
    } else if (this.mode === 'machine') {
      this.startMachinePractice();
    } else {
      this.startMatch();
    }
  }

  public togglePause(): void {
    if (this.phase === 'paused') {
      this.phase = this.previousPhase;
      this.lastFrameMs = performance.now();
      this.emitHud();
      return;
    }
    if (
      this.phase === 'serve_wait' ||
      this.phase === 'serve_toss' ||
      this.phase === 'rally' ||
      this.phase === 'point_pause'
    ) {
      this.previousPhase = this.phase;
      this.phase = 'paused';
      this.emitHud();
    }
  }

  public returnToMenu(): void {
    this.phase = 'menu';
    this.mode = 'match';
    this.view.setMode('match');
    this.banner = null;
    this.ball.active = false;
    this.botTossing = false;
    this.view.resetTrail();
    this.emitHud();
  }

  public toggleMute(): void {
    this.audio.unlock();
    this.audio.toggleMute();
    this.emitHud();
  }

  public handlePrimaryAction(): void {
    this.audio.unlock();
    if (this.mode !== 'machine' && this.phase === 'serve_wait' && this.server === 'player') {
      this.startPlayerToss();
    } else if (
      this.phase === 'serve_toss' &&
      this.ball.vel.y < -0.05 &&
      checkServeTossHit(this.ball, this.playerPaddle)
    ) {
      // Serve can only be struck after the toss has begun falling.
      this.strikePlayerServe();
    } else if (this.phase === 'rally') {
      this.input.triggerSwing();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Space') {
      if (this.phase === 'serve_wait' && this.server === 'player') {
        e.preventDefault();
        this.handlePrimaryAction();
      } else if (this.phase === 'serve_toss') {
        e.preventDefault();
        this.handlePrimaryAction();
      } else if (this.phase === 'rally') {
        e.preventDefault();
        this.handlePrimaryAction();
      } else if (this.phase === 'gameover') {
        e.preventDefault();
        this.startMatch();
      }
    } else if (e.code === 'KeyP' || e.code === 'Escape') {
      if (this.phase !== 'menu' && this.phase !== 'gameover') {
        this.togglePause();
      }
    } else if (e.code === 'KeyM') {
      this.toggleMute();
    } else if (e.code === 'KeyR') {
      if (this.phase !== 'menu') {
        this.restartCurrent();
      }
    } else if (e.code === 'KeyT') {
      this.toggleTheme();
    }
  }

  private handleResize(): void {
    const parent = this.view.renderer.domElement.parentElement;
    const w = parent ? parent.clientWidth : window.innerWidth;
    const h = parent ? parent.clientHeight : window.innerHeight;
    this.view.resize(w, h);
  }

  private enterServeWait(customBanner?: HudSnapshot['banner']): void {
    this.phase = 'serve_wait';
    this.phaseTimer =
      this.mode === 'machine' ? 1.1 : this.mode === 'match' && this.server === 'bot' ? 0.65 : 0;
    this.botTossing = false;
    this.botTossTimer = 0;
    this.tossTimer = 0;
    this.rally = 0;
    this.bounceCountPlayer = 0;
    this.bounceCountBot = 0;
    this.wallHitSincePlayerHit = false;
    this.hitCooldown = 0;
    this.machineBallReturned = false;
    this.ball.active = false;
    this.ball.vel = { x: 0, y: 0, z: 0 };
    this.ball.spin = { x: 0, y: 0, z: 0 };
    if (this.mode === 'machine') {
      this.ball.pos = { ...this.view.getBallMachineLaunchPosition() };
    }
    this.ai.reset();
    this.view.resetTrail();

    if (customBanner !== undefined) {
      this.banner = customBanner;
    } else if (this.mode === 'match') {
      if (this.playerScore >= WINNING_SCORE - 1 && this.playerScore === this.botScore) {
        this.banner = { main: 'DEUCE', sub: 'WIN BY 2', tone: 'gold' };
      } else if (this.playerScore >= WINNING_SCORE - 1 && this.playerScore > this.botScore) {
        this.banner = { main: 'MATCH POINT', sub: 'SERVE IT HOME', tone: 'player' };
      } else if (this.botScore >= WINNING_SCORE - 1 && this.botScore > this.playerScore) {
        this.banner = { main: 'BOT MATCH POINT', sub: 'STAY SHARP', tone: 'bot' };
      } else {
        this.banner = null;
      }
    } else {
      this.banner = null;
    }

    this.emitHud();
  }

  /** Pro serve Step 1: toss the ball straight up so the player can strike it cleanly. */
  private startPlayerToss(): void {
    const startX = clamp(this.playerPaddle.pos.x * 0.72, -TABLE_HALF_W + 0.18, TABLE_HALF_W - 0.18);
    const startZ = TABLE_HALF_L - 0.08;
    this.ball.pos = { x: startX, y: SERVE_TOSS_Y_START, z: startZ };
    this.ball.vel = { x: 0, y: SERVE_TOSS_VY, z: 0 };
    this.ball.spin = { x: 2.2, y: 0, z: 0 };
    this.ball.active = false;
    this.tossTimer = 0;
    this.phase = 'serve_toss';
    this.banner = null;

    this.audio.playToss();
    this.emitHud();
  }

  /** Pro serve Step 2: paddle strikes the tossed ball across the table (or into the folded wall). */
  private strikePlayerServe(): void {
    const swingVx = this.playerPaddle.vel.x;
    const swingVy = this.playerPaddle.vel.y;
    const swingSpeed = Math.hypot(swingVx, swingVy);
    const powerNorm = clamp(swingSpeed / 6.5, 0, 1);

    const isPractice = this.mode === 'practice';
    const normOffset = this.ball.pos.x / TABLE_HALF_W;
    const aimX = clamp(
      -normOffset * 0.18 + swingVx * 0.14 + (Math.random() - 0.5) * 0.03,
      -TABLE_HALF_W + 0.16,
      TABLE_HALF_W - 0.16,
    );

    const targetZ = isPractice ? PRACTICE_WALL_Z : -0.68 - Math.random() * 0.34 - powerNorm * 0.22;
    const targetY = isPractice ? clamp(0.28 + powerNorm * 0.14, 0.24, 0.52) : BALL_RADIUS;
    const shotSpeed = isPractice ? lerp(3.4, 4.6, powerNorm) : lerp(3.9, 5.2, powerNorm);
    const flightTime = clamp(Math.abs(targetZ - this.ball.pos.z) / shotSpeed, 0.32, 0.78);

    // Right-hand rule: topspin flying toward -Z (player -> bot) is negative spin.x
    const spinX = -clamp(swingVy * 0.5 + 1.8, 0.8, 6.2);
    const spinY = clamp(-swingVx * 0.5, -4.0, 4.0);

    let vel = solveBallisticShot(this.ball.pos, { x: aimX, y: targetY, z: targetZ }, flightTime, spinX);
    if (!isPractice) {
      vel = ensureNetClearance(this.ball.pos, vel, 0.1);
    }

    this.ball.vel = vel;
    this.ball.spin = { x: spinX, y: spinY, z: 0 };
    this.ball.active = true;
    this.lastHitter = 'player';
    this.bounceCountPlayer = 0;
    this.bounceCountBot = 0;
    this.wallHitSincePlayerHit = false;
    this.hitCooldown = 0.16;
    this.playerPaddle.hitFlash = 1;
    this.playerPaddle.swingFollow = 1;
    this.banner = null;

    const speedMs = Math.hypot(vel.x, vel.y, vel.z);
    this.lastHitKmh = Math.round(speedMs * 9.5);

    if (!isPractice) {
      this.ai.onPlayerHit();
    }
    this.audio.playServe();
    this.audio.playPaddleHit(0.65 + powerNorm * 0.45, true);
    this.view.spawnHitSparks(this.ball.pos, '#ff3b72', 8);

    this.phase = 'rally';
    this.emitHud();
  }

  private startBotToss(): void {
    const startX = (Math.random() * 2 - 1) * 0.32;
    this.ball.pos = { x: startX, y: 0.24, z: -TABLE_HALF_L + 0.08 };
    this.ball.vel = { x: 0, y: 2.35, z: 0 };
    this.ball.active = false;
    this.botTossing = true;
    this.botTossTimer = 0;
    this.botPaddle.pos.x = startX;
    this.botPaddle.pos.y = 0.26;
    this.audio.playToss();
  }

  private launchBotServe(): void {
    const shot = this.ai.computeServe(this.ball.pos);
    this.ball.vel = shot.vel;
    this.ball.spin = shot.spin;
    this.ball.active = true;
    this.botTossing = false;
    this.lastHitter = 'bot';
    this.bounceCountPlayer = 0;
    this.bounceCountBot = 0;
    this.hitCooldown = 0.16;
    this.botPaddle.hitFlash = 1;
    this.botPaddle.swingFollow = 1;
    this.banner = null;

    this.audio.playServe();
    this.audio.playPaddleHit(0.65, false);
    this.view.spawnHitSparks(this.ball.pos, '#00e5ff', 8);

    this.phase = 'rally';
    this.emitHud();
  }

  private launchMachineBall(): void {
    const start = this.view.getBallMachineLaunchPosition();
    const target = {
      x: clamp(
        (Math.random() * 2 - 1) * TABLE_HALF_W * 0.6,
        -TABLE_HALF_W + 0.1,
        TABLE_HALF_W - 0.1,
      ),
      y: BALL_RADIUS,
      z: 0.28 + Math.random() * 0.68,
    };
    const fastShot = Math.random() < 0.35;
    const flightTime = fastShot
      ? 0.5 + Math.random() * 0.12
      : 0.62 + Math.random() * 0.14;
    const spinX = (Math.random() * 2 - 1) * 1.2;

    this.ball.pos = { ...start };
    let vel = solveBallisticShot(start, target, flightTime, spinX);
    vel = ensureNetClearance(start, vel, 0.09);
    this.ball.vel = vel;
    this.ball.spin = { x: spinX, y: (Math.random() * 2 - 1) * 1.8, z: 0 };
    this.ball.active = true;
    this.machineBallReturned = false;
    this.lastHitter = 'bot';
    this.hitCooldown = 0.08;
    this.phase = 'rally';
    this.audio.playPaddleHit(0.5, false);
    this.view.spawnHitSparks(this.ball.pos, '#00e5ff', 5);
  }

  private handlePlayerReturn(): void {
    const clickSwing = this.input.consumeClickSwing();
    const swingVx = this.playerPaddle.vel.x;
    const swingVy = this.playerPaddle.vel.y;
    const swingSpeed = Math.hypot(swingVx, swingVy);
    const powerNorm = clamp(swingSpeed / 6.5 + (clickSwing ? 0.35 : 0), 0, 1);
    const isPractice = this.mode === 'practice';
    const isMachine = this.mode === 'machine';

    const normOffset = this.playerPaddle.pos.x / TABLE_HALF_W;
    const aimX = isMachine
      ? clamp(this.machineX + (Math.random() - 0.5) * 0.2, -TABLE_HALF_W + 0.12, TABLE_HALF_W - 0.12)
      : clamp(
          -normOffset * 0.16 + swingVx * 0.16 + (Math.random() - 0.5) * 0.04,
          -TABLE_HALF_W + 0.12,
          TABLE_HALF_W - 0.12,
        );

    const isSmash =
      clickSwing || (!isPractice && !isMachine && this.ball.pos.y > 0.3 && swingSpeed > 2.2);
    const aimZ = isPractice
      ? PRACTICE_WALL_Z
      : isMachine
        ? -TABLE_HALF_L + 0.12
        : isSmash
          ? -0.62 - powerNorm * 0.52
          : -0.58 - powerNorm * 0.56 - Math.random() * 0.14;
    const aimY = isPractice ? clamp(0.22 + powerNorm * 0.22, 0.2, 0.56) : BALL_RADIUS;

    const shotSpeed = isPractice
      ? lerp(3.45, 5.15, powerNorm)
      : isMachine
        ? lerp(3.8, 5.6, powerNorm)
        : isSmash
          ? lerp(5.4, 7.1, powerNorm)
          : lerp(3.85, 5.75, powerNorm);
    const flightTime = clamp(
      Math.abs(aimZ - this.ball.pos.z) / (shotSpeed * (clickSwing ? 1.18 : 1)),
      0.28,
      1.1,
    );

    const spinX = -clamp(swingVy * 0.75 + (isSmash ? 4.8 : 2.1), -2.5, 8.5);
    const spinY = clamp(-swingVx * 0.65, -5.0, 5.0);

    let vel = solveBallisticShot(this.ball.pos, { x: aimX, y: aimY, z: aimZ }, flightTime, spinX);
    if (!isPractice) {
      vel = ensureNetClearance(this.ball.pos, vel, isSmash ? 0.055 : 0.095);
    }

    this.ball.vel = vel;
    this.ball.spin = { x: spinX, y: spinY, z: 0 };
    this.lastHitter = 'player';
    this.machineBallReturned = isMachine;
    this.bounceCountBot = 0;
    this.bounceCountPlayer = 0;
    this.wallHitSincePlayerHit = false;
    this.hitCooldown = 0.14;
    this.playerPaddle.hitFlash = 1;
    this.playerPaddle.swingFollow = 1;

    const speedMs = Math.hypot(vel.x, vel.y, vel.z);
    this.lastHitKmh = Math.round(speedMs * 9.5);

    this.rally += 1;
    if (this.rally > this.longestRally) this.longestRally = this.rally;

    if (this.mode !== 'match') {
      this.practiceStreak += 1;
      if (this.mode === 'machine' && this.practiceStreak > this.machineBest) {
        this.machineBest = this.practiceStreak;
        saveBestStreak(MACHINE_BEST_STORAGE_KEY, this.machineBest);
      } else if (this.mode === 'practice' && this.practiceStreak > this.practiceBest) {
        this.practiceBest = this.practiceStreak;
        saveBestStreak(PRACTICE_BEST_STORAGE_KEY, this.practiceBest);
      }
    } else {
      this.ai.onPlayerHit();
    }

    this.audio.playPaddleHit(0.55 + powerNorm * 0.55, true);
    this.view.spawnHitSparks(this.ball.pos, isSmash ? '#ffd166' : '#ff3b72', isSmash ? 14 : 8);
    if (clickSwing) {
      this.view.triggerCameraShake(0.035);
    } else if (isSmash) {
      this.view.triggerCameraShake(0.02);
    }
    this.emitHud();
  }

  private handleBotReturn(): void {
    const shot = this.ai.computeReturnShot(this.ball, this.playerPaddle.pos.x);
    this.ball.vel = shot.vel;
    this.ball.spin = shot.spin;
    this.lastHitter = 'bot';
    this.bounceCountPlayer = 0;
    this.bounceCountBot = 0;
    this.hitCooldown = 0.14;
    this.botPaddle.hitFlash = 1;
    this.botPaddle.swingFollow = 1;

    this.rally += 1;
    if (this.rally > this.longestRally) this.longestRally = this.rally;

    this.audio.playPaddleHit(clamp(shot.speed / 6.2, 0.45, 1.0), false);
    this.view.spawnHitSparks(this.ball.pos, '#00e5ff', 8);
    this.emitHud();
  }

  private handlePracticeMiss(reason: string): void {
    if (this.phase !== 'rally') return;
    this.ball.active = false;
    this.practiceStreak = 0;
    if (this.mode === 'machine') {
      this.enterServeWait();
      return;
    }
    this.phase = 'point_pause';
    this.phaseTimer = 0.8;
    this.banner = {
      main: 'RESET',
      sub: reason,
      tone: 'gold',
    };
    this.audio.playPoint(false);
    this.emitHud();
  }

  private awardPoint(pointWinner: Side, reason: string): void {
    if (this.phase !== 'rally') return;
    if (this.mode !== 'match') {
      this.handlePracticeMiss(reason);
      return;
    }

    if (pointWinner === 'player') {
      this.playerScore += 1;
    } else {
      this.botScore += 1;
    }

    this.ball.active = false;
    this.view.triggerScorePulse(pointWinner);

    const maxScore = Math.max(this.playerScore, this.botScore);
    const diff = Math.abs(this.playerScore - this.botScore);
    if (maxScore >= WINNING_SCORE && diff >= WIN_BY) {
      this.winner = pointWinner;
      this.phase = 'gameover';
      this.banner = null;
      this.audio.playMatchOver(pointWinner === 'player');
      this.emitHud();
      return;
    }

    const totalPoints = this.playerScore + this.botScore;
    if (this.playerScore >= WINNING_SCORE - 1 && this.botScore >= WINNING_SCORE - 1) {
      this.server = this.server === 'player' ? 'bot' : 'player';
    } else if (totalPoints % SERVES_PER_TURN === 0) {
      this.server = this.server === 'player' ? 'bot' : 'player';
    }

    this.phase = 'point_pause';
    this.phaseTimer = 1.15;
    this.banner = {
      main: pointWinner === 'player' ? 'POINT YOU!' : 'BOT POINT',
      sub: reason,
      tone: pointWinner === 'player' ? 'player' : 'bot',
    };
    this.audio.playPoint(pointWinner === 'player');
    this.emitHud();
  }

  private stepSimulation(dt: number): void {
    this.elapsedSec += dt;

    if (this.phase === 'menu') {
      this.ball.active = false;
      this.ball.pos.x = Math.sin(this.elapsedSec * 1.4) * 0.45;
      this.ball.pos.y = 0.28 + Math.abs(Math.sin(this.elapsedSec * 2.8)) * 0.16;
      this.ball.pos.z = Math.sin(this.elapsedSec * 0.9) * 0.85;
      this.playerPaddle.pos.x = Math.sin(this.elapsedSec * 1.15) * 0.45;
      this.playerPaddle.pos.y = 0.26;
      this.playerPaddle.tiltZ = -this.playerPaddle.pos.x * 0.65;
      this.playerPaddle.tiltY = -this.playerPaddle.pos.x * 0.22;
      this.botPaddle.pos.x = -Math.sin(this.elapsedSec * 1.1) * 0.4;
      this.botPaddle.pos.y = 0.28;
      this.botPaddle.tiltZ = this.botPaddle.pos.x * 0.6;
      return;
    }

    if (this.phase === 'paused' || this.phase === 'gameover') {
      return;
    }

    this.input.updatePaddle(this.playerPaddle, this.ball, dt);
    if (this.mode === 'machine') {
      const step = dt * 0.42;
      const dx = this.machineTargetX - this.machineX;
      if (Math.abs(dx) <= step) {
        this.machineX = this.machineTargetX;
        this.machineTargetX = -this.machineTargetX;
      } else {
        this.machineX += Math.sign(dx) * step;
      }
    }
    if (this.mode === 'match') {
      this.ai.update(this.ball, this.botPaddle, dt);
    }

    if (this.phase === 'serve_wait') {
      if (this.mode === 'machine') {
        this.ball.pos = { ...this.view.getBallMachineLaunchPosition() };
        this.phaseTimer -= dt;
        if (this.phaseTimer <= 0) this.launchMachineBall();
        return;
      }
      if (this.server === 'player' || this.mode === 'practice') {
        this.ball.pos.x = lerp(this.ball.pos.x, clamp(this.playerPaddle.pos.x * 0.72, -0.58, 0.58), Math.min(1, dt * 16));
        this.ball.pos.y = lerp(this.ball.pos.y, SERVE_TOSS_Y_START + Math.sin(this.elapsedSec * 4.5) * 0.015, Math.min(1, dt * 12));
        this.ball.pos.z = TABLE_HALF_L - 0.08;
      } else {
        if (!this.botTossing) {
          this.ball.pos.x = 0;
          this.ball.pos.y = 0.26;
          this.ball.pos.z = -TABLE_HALF_L + 0.08;
          this.phaseTimer -= dt;
          if (this.phaseTimer <= 0) {
            this.startBotToss();
          }
        } else {
          // Animated professional bot ball toss
          this.botTossTimer += dt;
          this.ball.vel.y += SERVE_TOSS_GRAVITY * dt;
          this.ball.pos.y += this.ball.vel.y * dt;
          if (this.botTossTimer >= 0.44 && this.ball.vel.y < 0.2) {
            this.launchBotServe();
          }
        }
      }
      return;
    }

    if (this.phase === 'serve_toss') {
      this.tossTimer += dt;
      this.ball.vel.y += SERVE_TOSS_GRAVITY * dt;
      this.ball.pos.y += this.ball.vel.y * dt;
      this.ball.pos.z = TABLE_HALF_L - 0.08;

      // Player hits the tossed ball directly with their paddle!
      if (checkServeTossHit(this.ball, this.playerPaddle)) {
        this.strikePlayerServe();
        return;
      }

      // Missed toss -> friendly zero-penalty re-toss
      if (this.ball.pos.y < -0.1 || this.tossTimer > SERVE_TOSS_MAX_TIME) {
        this.enterServeWait({ main: 'RE-TOSS', sub: 'PRESS SPACE & SWING', tone: 'gold' });
      }
      return;
    }

    if (this.phase === 'point_pause') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.enterServeWait();
      }
      return;
    }

    // Active rally physics (sub-stepped for zero tunneling)
    if (this.hitCooldown > 0) this.hitCooldown -= dt;
    const isPractice = this.mode === 'practice';
    const subDt = dt / SUBSTEPS;

    for (let i = 0; i < SUBSTEPS; i++) {
      const prevPos = { ...this.ball.pos };
      const events = integrateBallSubstep(this.ball, subDt, isPractice);

      for (const ev of events) {
        if (ev.type === 'wall_bounce') {
          this.audio.playWallBounce(ev.speed);
          this.view.spawnWallRipple(ev.pos);
          this.wallHitSincePlayerHit = true;
          this.bounceCountPlayer = 0;
        } else if (ev.type === 'table_bounce' && ev.side) {
          this.audio.playTableBounce(ev.speed);
          this.view.spawnBounceRing(ev.pos, this.theme === 'arcade' ? (ev.side === 'player' ? '#ff3b72' : '#00e5ff') : undefined);

          if (this.mode === 'machine') {
            if (!this.machineBallReturned && ev.side === 'player') {
              this.bounceCountPlayer += 1;
              if (this.bounceCountPlayer >= 2) {
                this.handlePracticeMiss('DOUBLE BOUNCE');
                return;
              }
            }
          } else if (isPractice) {
            if (!this.wallHitSincePlayerHit) {
              // Allow a smooth single skip bounce off player's side? Or gentle reset if missed
              this.bounceCountPlayer += 1;
              if (this.bounceCountPlayer >= 2) {
                this.handlePracticeMiss('TRY HIGHER');
                return;
              }
            } else {
              this.bounceCountPlayer += 1;
              if (this.bounceCountPlayer >= 2) {
                this.handlePracticeMiss('DOUBLE BOUNCE');
                return;
              }
            }
          } else if (ev.side === 'player') {
            this.bounceCountPlayer += 1;
            if (this.lastHitter === 'player') {
              this.awardPoint('bot', 'OWN TABLE');
              return;
            }
            if (this.bounceCountPlayer >= 2) {
              this.awardPoint('bot', this.rally >= 5 ? 'WINNER!' : 'DOUBLE BOUNCE');
              return;
            }
          } else {
            this.bounceCountBot += 1;
            if (this.lastHitter === 'bot') {
              this.awardPoint('player', 'BOT FAULT');
              return;
            }
            if (this.bounceCountBot >= 2) {
              this.awardPoint('player', this.rally >= 5 ? 'NICE WINNER!' : 'DOUBLE BOUNCE');
              return;
            }
          }
        } else if (ev.type === 'net_hit') {
          this.audio.playNetHit(false);
          this.view.triggerNetFlash();
          this.awardPoint(this.lastHitter === 'player' ? 'bot' : 'player', 'NET');
          return;
        } else if (ev.type === 'net_clip') {
          this.audio.playNetHit(true);
          this.view.triggerNetFlash();
        }
      }

      if (this.hitCooldown <= 0) {
        if (checkPaddleHit(prevPos, this.ball, this.playerPaddle, 'player')) {
          this.handlePlayerReturn();
          break;
        }
        if (this.mode === 'match' && checkPaddleHit(prevPos, this.ball, this.botPaddle, 'bot')) {
          this.handleBotReturn();
          break;
        }
      }

    }

    // Out of bounds resolution
    if (
      this.ball.pos.y < OUT_OF_BOUNDS_Y ||
      Math.abs(this.ball.pos.x) > OUT_OF_BOUNDS_X ||
      Math.abs(this.ball.pos.z) > OUT_OF_BOUNDS_Z
    ) {
      if (this.mode === 'machine') {
        if (!this.machineBallReturned) this.practiceStreak = 0;
        this.enterServeWait();
      } else if (this.mode !== 'match') {
        this.handlePracticeMiss('OUT OF BOUNDS');
      } else if (this.lastHitter === 'player') {
        if (this.bounceCountBot >= 1) {
          this.awardPoint('player', this.rally >= 5 ? 'CRISP WINNER!' : 'ACE RETURN');
        } else {
          this.awardPoint('bot', 'OUT');
        }
      } else {
        if (this.bounceCountPlayer >= 1) {
          this.awardPoint('bot', 'PAST YOU');
        } else {
          this.awardPoint('player', 'BOT OUT');
        }
      }
    }
  }

  private loop(nowMs: number): void {
    if (this.disposed) return;

    const frameDt = Math.min(0.05, Math.max(0, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.accumulator += frameDt;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 8) {
      this.stepSimulation(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps += 1;
    }

    let incomingTarget = null;
    if (this.phase === 'rally' && this.ball.active && this.ball.vel.z > 0.4) {
      const pred = predictBallCrossingZ(this.ball, this.playerPaddle.pos.z, 1.25, this.mode === 'practice');
      if (pred) incomingTarget = pred.pos;
    }

    this.view.update(
      this.ball,
      this.playerPaddle,
      this.botPaddle,
      incomingTarget,
      this.phase,
      frameDt,
      this.elapsedSec,
      this.machineX,
    );

    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private emitHud(): void {
    this.onHudUpdate({
      mode: this.mode,
      theme: this.theme,
      phase: this.phase,
      previousPhase: this.previousPhase,
      difficulty: this.difficulty,
      playerScore: this.playerScore,
      botScore: this.botScore,
      server: this.server,
      rally: this.rally,
      longestRally: this.longestRally,
      practiceStreak: this.practiceStreak,
      practiceBest: this.mode === 'machine' ? this.machineBest : this.practiceBest,
      lastHitKmh: this.lastHitKmh,
      muted: this.audio.isMuted(),
      winner: this.winner,
      banner: this.banner,
    });
  }
}
