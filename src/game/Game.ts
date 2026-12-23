import { BotAI } from './ai';
import { SoundEngine } from './audio';
import {
  BALL_RADIUS,
  BOT_Z_BASE,
  FIXED_DT,
  OUT_OF_BOUNDS_X,
  OUT_OF_BOUNDS_Y,
  OUT_OF_BOUNDS_Z,
  PLAYER_Z_BASE,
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
  clamp,
  ensureNetClearance,
  integrateBallSubstep,
  lerp,
  predictBallCrossingZ,
  solveBallisticShot,
} from './physics';
import { PongScene } from './scene';
import type { BallState, Difficulty, GamePhase, HudSnapshot, PaddleState, Side } from './types';

function createPaddle(z: number): PaddleState {
  return {
    pos: { x: 0, y: 0.28, z },
    prevPos: { x: 0, y: 0.28, z },
    vel: { x: 0, y: 0, z: 0 },
    tiltX: 0,
    tiltZ: 0,
    hitFlash: 0,
  };
}

function createBall(): BallState {
  return {
    pos: { x: 0, y: 0.28, z: PLAYER_Z_BASE - 0.14 },
    vel: { x: 0, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
    active: false,
  };
}

/**
 * Main game orchestrator connecting fixed-timestep physics, AI bot, input, audio, and Three.js scene.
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

  private phase: GamePhase = 'menu';
  private previousPhase: GamePhase = 'menu';
  private difficulty: Difficulty = 'medium';
  private playerScore = 0;
  private botScore = 0;
  private server: Side = 'player';
  private rally = 0;
  private longestRally = 0;
  private winner: Side | null = null;
  private banner: HudSnapshot['banner'] = null;

  // Rally tracking
  private lastHitter: Side = 'player';
  private bounceCountPlayer = 0;
  private bounceCountBot = 0;
  private hitCooldown = 0;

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
    this.input = new PlayerInput(canvas, () => this.handlePrimaryAction());
    this.ai.setDifficulty(this.difficulty);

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

  public startMatch(diff?: Difficulty): void {
    this.audio.unlock();
    if (diff) {
      this.difficulty = diff;
      this.ai.setDifficulty(diff);
    }

    this.playerScore = 0;
    this.botScore = 0;
    this.server = 'player';
    this.rally = 0;
    this.longestRally = 0;
    this.winner = null;
    this.banner = null;
    this.view.resetTrail();
    this.enterServeWait();
  }

  public togglePause(): void {
    if (this.phase === 'paused') {
      this.phase = this.previousPhase;
      this.lastFrameMs = performance.now();
      this.emitHud();
      return;
    }
    if (this.phase === 'serve_wait' || this.phase === 'rally' || this.phase === 'point_pause') {
      this.previousPhase = this.phase;
      this.phase = 'paused';
      this.emitHud();
    }
  }

  public returnToMenu(): void {
    this.phase = 'menu';
    this.banner = null;
    this.ball.active = false;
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
    if (this.phase === 'serve_wait' && this.server === 'player') {
      this.launchPlayerServe();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Space') {
      if (this.phase === 'serve_wait' && this.server === 'player') {
        e.preventDefault();
        this.audio.unlock();
        this.launchPlayerServe();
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
        this.startMatch();
      }
    }
  }

  private handleResize(): void {
    const parent = this.view.renderer.domElement.parentElement;
    const w = parent ? parent.clientWidth : window.innerWidth;
    const h = parent ? parent.clientHeight : window.innerHeight;
    this.view.resize(w, h);
  }

  private enterServeWait(): void {
    this.phase = 'serve_wait';
    this.phaseTimer = this.server === 'bot' ? 0.9 : 0;
    this.rally = 0;
    this.bounceCountPlayer = 0;
    this.bounceCountBot = 0;
    this.hitCooldown = 0;
    this.ball.active = false;
    this.ball.vel = { x: 0, y: 0, z: 0 };
    this.ball.spin = { x: 0, y: 0, z: 0 };
    this.ai.reset();
    this.view.resetTrail();

    // Announce special score states on serve
    if (this.playerScore >= WINNING_SCORE - 1 && this.playerScore === this.botScore) {
      this.banner = { main: 'DEUCE', sub: 'WIN BY 2', tone: 'gold' };
    } else if (
      this.playerScore >= WINNING_SCORE - 1 &&
      this.playerScore > this.botScore
    ) {
      this.banner = { main: 'MATCH POINT', sub: 'SERVE IT HOME', tone: 'player' };
    } else if (this.botScore >= WINNING_SCORE - 1 && this.botScore > this.playerScore) {
      this.banner = { main: 'BOT MATCH POINT', sub: 'STAY SHARP', tone: 'bot' };
    } else {
      this.banner = null;
    }

    this.emitHud();
  }

  private launchPlayerServe(): void {
    const startX = clamp(this.playerPaddle.pos.x * 0.72, -TABLE_HALF_W + 0.16, TABLE_HALF_W - 0.16);
    const startY = clamp(Math.max(this.playerPaddle.pos.y, 0.25), 0.24, 0.44);
    const startZ = TABLE_HALF_L - 0.08;

    this.ball.pos = { x: startX, y: startY, z: startZ };
    // Aim intuitively with paddle lateral offset & swing velocity
    const aimX = clamp(-startX * 0.28 + this.playerPaddle.vel.x * 0.14, -TABLE_HALF_W + 0.16, TABLE_HALF_W - 0.16);
    const aimZ = -0.68 - Math.random() * 0.28;
    const speed = clamp(3.9 + Math.abs(this.playerPaddle.vel.y) * 0.15, 3.7, 4.9);
    const flightTime = clamp(Math.abs(aimZ - startZ) / speed, 0.5, 0.78);
    // Right-hand rule: topspin flying toward -Z (player -> bot) is negative spin.x
    const spinX = -clamp(this.playerPaddle.vel.y * 0.45 + 1.8, 0.8, 5.5);

    let vel = solveBallisticShot(this.ball.pos, { x: aimX, y: BALL_RADIUS, z: aimZ }, flightTime, spinX);
    vel = ensureNetClearance(this.ball.pos, vel, 0.12);

    this.ball.vel = vel;
    this.ball.spin = { x: spinX, y: clamp(this.playerPaddle.vel.x * 0.35, -3.5, 3.5), z: 0 };
    this.ball.active = true;
    this.lastHitter = 'player';
    this.bounceCountPlayer = 0;
    this.bounceCountBot = 0;
    this.hitCooldown = 0.16;
    this.playerPaddle.hitFlash = 1;
    this.banner = null;

    this.ai.onPlayerHit();
    this.audio.playServe();
    this.audio.playPaddleHit(0.75, true);
    this.view.spawnHitSparks(this.ball.pos, '#ff3b72', 8);

    this.phase = 'rally';
    this.emitHud();
  }

  private launchBotServe(): void {
    const startX = (Math.random() * 2 - 1) * 0.34;
    const startY = 0.3;
    const startZ = -TABLE_HALF_L + 0.08;
    this.ball.pos = { x: startX, y: startY, z: startZ };

    const shot = this.ai.computeServe(this.ball.pos);
    this.ball.vel = shot.vel;
    this.ball.spin = shot.spin;
    this.ball.active = true;
    this.lastHitter = 'bot';
    this.bounceCountPlayer = 0;
    this.bounceCountBot = 0;
    this.hitCooldown = 0.16;
    this.botPaddle.hitFlash = 1;
    this.botPaddle.pos.x = startX;
    this.botPaddle.pos.y = startY;
    this.banner = null;

    this.audio.playServe();
    this.audio.playPaddleHit(0.65, false);
    this.view.spawnHitSparks(this.ball.pos, '#00e5ff', 8);

    this.phase = 'rally';
    this.emitHud();
  }

  private handlePlayerReturn(): void {
    const swingVx = this.playerPaddle.vel.x;
    const swingVy = this.playerPaddle.vel.y;
    const swingSpeed = Math.hypot(swingVx, swingVy);

    // Intuitive aiming: paddle X offset + horizontal swing direct the shot across the table
    const normOffset = this.playerPaddle.pos.x / TABLE_HALF_W;
    const aimX = clamp(
      -normOffset * 0.16 + swingVx * 0.16 + (Math.random() - 0.5) * 0.04,
      -TABLE_HALF_W + 0.12,
      TABLE_HALF_W - 0.12,
    );

    // Deeper shots when swinging faster; shorter drop shots when steady & low
    const powerNorm = clamp(swingSpeed / 6.5, 0, 1);
    const isSmash = this.ball.pos.y > 0.3 && swingSpeed > 2.2;
    const aimZ = isSmash
      ? -0.62 - powerNorm * 0.52
      : -0.58 - powerNorm * 0.56 - Math.random() * 0.14;

    const shotSpeed = isSmash
      ? lerp(5.4, 7.1, powerNorm)
      : lerp(3.85, 5.75, powerNorm);
    const flightTime = clamp(Math.abs(aimZ - this.ball.pos.z) / shotSpeed, 0.34, 0.85);

    // Right-hand rule: topspin flying toward -Z (player -> bot) is negative spin.x
    const spinX = -clamp(swingVy * 0.75 + (isSmash ? 4.8 : 2.1), -2.5, 8.5);
    const spinY = clamp(-swingVx * 0.65, -5.0, 5.0);

    let vel = solveBallisticShot(this.ball.pos, { x: aimX, y: BALL_RADIUS, z: aimZ }, flightTime, spinX);
    vel = ensureNetClearance(this.ball.pos, vel, isSmash ? 0.055 : 0.095);

    this.ball.vel = vel;
    this.ball.spin = { x: spinX, y: spinY, z: 0 };
    this.lastHitter = 'player';
    this.bounceCountBot = 0;
    this.bounceCountPlayer = 0;
    this.hitCooldown = 0.14;
    this.playerPaddle.hitFlash = 1;

    this.rally += 1;
    if (this.rally > this.longestRally) this.longestRally = this.rally;

    this.ai.onPlayerHit();
    this.audio.playPaddleHit(0.55 + powerNorm * 0.55, true);
    this.view.spawnHitSparks(this.ball.pos, isSmash ? '#ffd166' : '#ff3b72', isSmash ? 15 : 9);
    if (isSmash) {
      this.view.triggerCameraShake(0.022);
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

    this.rally += 1;
    if (this.rally > this.longestRally) this.longestRally = this.rally;

    this.audio.playPaddleHit(clamp(shot.speed / 6.2, 0.45, 1.0), false);
    this.view.spawnHitSparks(this.ball.pos, '#00e5ff', 9);
    this.emitHud();
  }

  private awardPoint(pointWinner: Side, reason: string): void {
    if (this.phase !== 'rally') return;

    if (pointWinner === 'player') {
      this.playerScore += 1;
    } else {
      this.botScore += 1;
    }

    this.ball.active = false;
    this.view.triggerScorePulse(pointWinner);

    // Check match victory (first to 11, win by 2)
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

    // Rotate serve every 2 points (or every 1 point at deuce 10-10+)
    const totalPoints = this.playerScore + this.botScore;
    if (this.playerScore >= WINNING_SCORE - 1 && this.botScore >= WINNING_SCORE - 1) {
      this.server = this.server === 'player' ? 'bot' : 'player';
    } else if (totalPoints % SERVES_PER_TURN === 0) {
      this.server = this.server === 'player' ? 'bot' : 'player';
    }

    this.phase = 'point_pause';
    this.phaseTimer = 1.18;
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
      // Gentle attract motion behind the title overlay
      this.ball.active = false;
      this.ball.pos.x = Math.sin(this.elapsedSec * 1.4) * 0.45;
      this.ball.pos.y = 0.28 + Math.abs(Math.sin(this.elapsedSec * 2.8)) * 0.16;
      this.ball.pos.z = Math.sin(this.elapsedSec * 0.9) * 0.85;
      this.playerPaddle.pos.x = Math.sin(this.elapsedSec * 1.2) * 0.35;
      this.playerPaddle.pos.y = 0.26;
      this.botPaddle.pos.x = -Math.sin(this.elapsedSec * 1.15) * 0.32;
      this.botPaddle.pos.y = 0.28;
      return;
    }

    if (this.phase === 'paused' || this.phase === 'gameover') {
      return;
    }

    this.input.updatePaddle(this.playerPaddle, dt);
    this.ai.update(this.ball, this.botPaddle, dt);

    if (this.phase === 'serve_wait') {
      if (this.server === 'player') {
        // Hover ball gently in front of player's paddle until served
        this.ball.pos.x = lerp(this.ball.pos.x, clamp(this.playerPaddle.pos.x * 0.72, -0.58, 0.58), Math.min(1, dt * 16));
        this.ball.pos.y = lerp(this.ball.pos.y, 0.29 + Math.sin(this.elapsedSec * 5) * 0.025, Math.min(1, dt * 12));
        this.ball.pos.z = TABLE_HALF_L - 0.08;
      } else {
        this.ball.pos.x = 0;
        this.ball.pos.y = 0.3 + Math.sin(this.elapsedSec * 6) * 0.025;
        this.ball.pos.z = -TABLE_HALF_L + 0.08;
        this.phaseTimer -= dt;
        if (this.phaseTimer <= 0) {
          this.launchBotServe();
        }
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
    const subDt = dt / SUBSTEPS;

    for (let i = 0; i < SUBSTEPS; i++) {
      const prevPos = { ...this.ball.pos };
      const events = integrateBallSubstep(this.ball, subDt);

      for (const ev of events) {
        if (ev.type === 'table_bounce' && ev.side) {
          this.audio.playTableBounce(ev.speed);
          this.view.spawnBounceRing(ev.pos, ev.side === 'player' ? '#ff3b72' : '#00e5ff');

          if (ev.side === 'player') {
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

      // Swept paddle checks
      if (this.hitCooldown <= 0) {
        if (checkPaddleHit(prevPos, this.ball, this.playerPaddle, 'player')) {
          this.handlePlayerReturn();
          break;
        }
        if (checkPaddleHit(prevPos, this.ball, this.botPaddle, 'bot')) {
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
      if (this.lastHitter === 'player') {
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

    // Compute subtle target ring when ball is heading toward the player
    let incomingTarget = null;
    if (this.phase === 'rally' && this.ball.active && this.ball.vel.z > 0.4) {
      const pred = predictBallCrossingZ(this.ball, PLAYER_Z_BASE, 1.25);
      if (pred) {
        incomingTarget = pred.pos;
      }
    }

    this.view.update(
      this.ball,
      this.playerPaddle,
      this.botPaddle,
      incomingTarget,
      frameDt,
      this.elapsedSec,
    );

    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private emitHud(): void {
    this.onHudUpdate({
      phase: this.phase,
      previousPhase: this.previousPhase,
      difficulty: this.difficulty,
      playerScore: this.playerScore,
      botScore: this.botScore,
      server: this.server,
      rally: this.rally,
      longestRally: this.longestRally,
      muted: this.audio.isMuted(),
      winner: this.winner,
      banner: this.banner,
    });
  }
}
