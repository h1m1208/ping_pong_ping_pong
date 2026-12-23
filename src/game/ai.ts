import {
  BOT_MAX_Y,
  BOT_MIN_Y,
  BOT_RANGE_X,
  BOT_Z_BASE,
  DIFFICULTY_PRESETS,
  TABLE_HALF_L,
  TABLE_HALF_W,
} from './constants';
import { clamp, ensureNetClearance, lerp, predictBallCrossingZ, solveBallisticShot } from './physics';
import type { BallState, Difficulty, PaddleState, Vec3 } from './types';

export interface BotReturnResult {
  vel: Vec3;
  spin: Vec3;
  speed: number;
}

/**
 * Predictive arcade ping pong bot.
 * Cleanly decoupled from Three.js so it can be upgraded later (e.g., to a neural policy).
 */
export class BotAI {
  private difficulty: Difficulty = 'medium';
  private reactionTimer = 0;
  private targetX = 0;
  private targetY = 0.28;
  private lastPredictionBallZ = 0;

  public setDifficulty(diff: Difficulty): void {
    this.difficulty = diff;
    this.reset();
  }

  public getDifficulty(): Difficulty {
    return this.difficulty;
  }

  public reset(): void {
    this.reactionTimer = 0;
    this.targetX = 0;
    this.targetY = 0.28;
    this.lastPredictionBallZ = 0;
  }

  /** Called right after the player hits the ball to give the bot natural reaction delay. */
  public onPlayerHit(): void {
    const cfg = DIFFICULTY_PRESETS[this.difficulty];
    this.reactionTimer = cfg.reactionDelay * (0.8 + Math.random() * 0.45);
  }

  public update(ball: BallState, paddle: PaddleState, dt: number): void {
    const cfg = DIFFICULTY_PRESETS[this.difficulty];
    paddle.prevPos.x = paddle.pos.x;
    paddle.prevPos.y = paddle.pos.y;
    paddle.prevPos.z = paddle.pos.z;

    if (this.reactionTimer > 0) {
      this.reactionTimer -= dt;
    }

    const ballIncoming = ball.active && ball.vel.z < -0.25;

    if (ballIncoming && this.reactionTimer <= 0) {
      const pred = predictBallCrossingZ(ball, BOT_Z_BASE, 1.45);
      if (pred) {
        // Add subtle human-like tracking jitter that narrows as ball approaches
        const distFactor = clamp(Math.abs(ball.pos.z - BOT_Z_BASE) / (TABLE_HALF_L * 2), 0, 1);
        const wobble = Math.sin(this.lastPredictionBallZ * 3.1) * cfg.aimErrorX * 0.15 * distFactor;
        this.targetX = clamp(pred.pos.x + wobble, -BOT_RANGE_X, BOT_RANGE_X);
        this.targetY = clamp(pred.pos.y + 0.01, BOT_MIN_Y, BOT_MAX_Y);
        this.lastPredictionBallZ = ball.pos.z;
      } else {
        // Follow ball loosely if predicted short/out
        this.targetX = clamp(ball.pos.x, -BOT_RANGE_X, BOT_RANGE_X);
        this.targetY = clamp(Math.max(ball.pos.y, BOT_MIN_Y), BOT_MIN_Y, BOT_MAX_Y);
      }
    } else if (!ballIncoming) {
      // Drift smoothly back toward ready center position
      this.targetX = lerp(this.targetX, ball.active ? clamp(ball.pos.x * 0.25, -0.35, 0.35) : 0, dt * 3.2);
      this.targetY = lerp(this.targetY, 0.27, dt * 3.0);
    }

    const dx = this.targetX - paddle.pos.x;
    const dy = this.targetY - paddle.pos.y;
    const dist = Math.hypot(dx, dy);
    const maxStep = cfg.maxSpeed * dt;

    if (dist > 1e-4) {
      const step = Math.min(dist, maxStep);
      paddle.pos.x += (dx / dist) * step;
      paddle.pos.y += (dy / dist) * step;
    }

    paddle.pos.z = BOT_Z_BASE;
    paddle.vel.x = (paddle.pos.x - paddle.prevPos.x) / Math.max(dt, 1e-4);
    paddle.vel.y = (paddle.pos.y - paddle.prevPos.y) / Math.max(dt, 1e-4);
    paddle.vel.z = 0;

    // Subtle visual lean matching paddle velocity
    const targetTiltZ = clamp(-paddle.pos.x * 0.28 - paddle.vel.x * 0.06, -0.55, 0.55);
    const targetTiltX = clamp(0.18 + paddle.vel.y * 0.08, -0.25, 0.45);
    paddle.tiltZ = lerp(paddle.tiltZ, targetTiltZ, Math.min(1, dt * 14));
    paddle.tiltX = lerp(paddle.tiltX, targetTiltX, Math.min(1, dt * 14));
  }

  /**
   * Computes the bot's return shot aimed onto the player's side of the table.
   */
  public computeReturnShot(ball: BallState, playerPaddleX: number): BotReturnResult {
    const cfg = DIFFICULTY_PRESETS[this.difficulty];
    const isSmash = ball.pos.y > 0.34 && Math.random() < cfg.smashChance;

    // Aim away from the player on harder difficulties
    const awaySign = playerPaddleX >= 0 ? -1 : 1;
    let aimX: number;
    if (this.difficulty === 'hard') {
      aimX = awaySign * (0.28 + Math.random() * 0.34);
    } else if (this.difficulty === 'medium') {
      aimX = (Math.random() < 0.6 ? awaySign : -awaySign) * (0.15 + Math.random() * 0.4);
    } else {
      aimX = (Math.random() * 2 - 1) * 0.46;
    }
    aimX += (Math.random() * 2 - 1) * cfg.aimErrorX;
    aimX = clamp(aimX, -TABLE_HALF_W + 0.14, TABLE_HALF_W - 0.14);

    // Depth on player's side (0.52m - 1.16m past the net)
    const aimZ = isSmash
      ? 0.68 + Math.random() * 0.38
      : 0.56 + Math.random() * (TABLE_HALF_L - 0.72);

    const baseSpeed = isSmash
      ? cfg.maxReturnSpeed * 1.08
      : lerp(cfg.minReturnSpeed, cfg.maxReturnSpeed, Math.random());

    const flightTime = clamp(Math.abs(aimZ - ball.pos.z) / baseSpeed, 0.38, 0.92);

    // Right-hand rule: topspin flying toward +Z (bot -> player) is positive spin.x
    const spinX = cfg.spinAmount * (isSmash ? 1.45 : 0.75 + Math.random() * 0.5);
    const spinY = (Math.random() * 2 - 1) * cfg.spinAmount * 0.35;

    let vel = solveBallisticShot(ball.pos, { x: aimX, y: 0.023, z: aimZ }, flightTime, spinX);
    vel = ensureNetClearance(ball.pos, vel, isSmash ? 0.06 : 0.1);

    return {
      vel,
      spin: { x: spinX, y: spinY, z: 0 },
      speed: Math.hypot(vel.x, vel.y, vel.z),
    };
  }

  /**
   * Clean readable serve from the bot to the player's side.
   */
  public computeServe(servePos: Vec3): BotReturnResult {
    const cfg = DIFFICULTY_PRESETS[this.difficulty];
    const aimX = (Math.random() * 2 - 1) * (this.difficulty === 'easy' ? 0.25 : 0.42);
    const aimZ = 0.65 + Math.random() * 0.35;
    const speed = lerp(cfg.minReturnSpeed, (cfg.minReturnSpeed + cfg.maxReturnSpeed) * 0.55, 0.5);
    const flightTime = clamp(Math.abs(aimZ - servePos.z) / speed, 0.55, 0.9);
    const spinX = cfg.spinAmount * 0.4;

    let vel = solveBallisticShot(servePos, { x: aimX, y: 0.023, z: aimZ }, flightTime, spinX);
    vel = ensureNetClearance(servePos, vel, 0.13);

    return {
      vel,
      spin: { x: spinX, y: 0, z: 0 },
      speed: Math.hypot(vel.x, vel.y, vel.z),
    };
  }
}
