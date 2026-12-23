import { PLAYER_MAX_Y, PLAYER_MIN_Y, PLAYER_RANGE_X, PLAYER_Z_BASE } from './constants';
import { clamp, lerp } from './physics';
import type { PaddleState } from './types';

/**
 * Maps mouse & touch pointer coordinates smoothly onto the player's paddle plane
 * and estimates swing velocity for power, direction, and spin.
 */
export class PlayerInput {
  private targetX = 0;
  private targetY = 0.28;
  private rawNormX = 0;
  private rawNormY = 0;
  private element: HTMLElement;
  private onServeTrigger: () => void;

  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerDownBound: (e: PointerEvent) => void;

  constructor(element: HTMLElement, onServeTrigger: () => void) {
    this.element = element;
    this.onServeTrigger = onServeTrigger;

    this.handlePointerMoveBound = (e: PointerEvent) => this.handlePointerMove(e);
    this.handlePointerDownBound = (e: PointerEvent) => this.handlePointerDown(e);

    this.element.addEventListener('pointermove', this.handlePointerMoveBound, { passive: true });
    this.element.addEventListener('pointerdown', this.handlePointerDownBound);
  }

  public dispose(): void {
    this.element.removeEventListener('pointermove', this.handlePointerMoveBound);
    this.element.removeEventListener('pointerdown', this.handlePointerDownBound);
  }

  public updatePaddle(paddle: PaddleState, dt: number): void {
    paddle.prevPos.x = paddle.pos.x;
    paddle.prevPos.y = paddle.pos.y;
    paddle.prevPos.z = paddle.pos.z;

    const smoothing = 1 - Math.exp(-26 * dt);
    paddle.pos.x = lerp(paddle.pos.x, this.targetX, smoothing);
    paddle.pos.y = lerp(paddle.pos.y, this.targetY, smoothing);

    // Slight natural reach depth: pushing higher reaches slightly closer to the table
    const depthOffset = clamp((this.targetY - 0.3) * 0.14, -0.04, 0.08);
    paddle.pos.z = lerp(paddle.pos.z, PLAYER_Z_BASE - depthOffset, smoothing * 0.8);

    const invDt = 1 / Math.max(dt, 1e-4);
    const instantVx = (paddle.pos.x - paddle.prevPos.x) * invDt;
    const instantVy = (paddle.pos.y - paddle.prevPos.y) * invDt;

    // Smooth velocity slightly so micro-jitters don't cause erratic shots
    paddle.vel.x = lerp(paddle.vel.x, clamp(instantVx, -12, 12), Math.min(1, dt * 18));
    paddle.vel.y = lerp(paddle.vel.y, clamp(instantVy, -12, 12), Math.min(1, dt * 18));
    paddle.vel.z = 0;

    // Forehand / backhand wrist tilt for tactile first-person feel
    const targetTiltZ = clamp(-paddle.pos.x * 0.32 - paddle.vel.x * 0.055, -0.62, 0.62);
    const targetTiltX = clamp(-0.2 + paddle.vel.y * 0.075, -0.5, 0.3);
    paddle.tiltZ = lerp(paddle.tiltZ, targetTiltZ, Math.min(1, dt * 16));
    paddle.tiltX = lerp(paddle.tiltX, targetTiltX, Math.min(1, dt * 16));
  }

  public getRawNorm(): { x: number; y: number } {
    return { x: this.rawNormX, y: this.rawNormY };
  }

  private handlePointerMove(e: PointerEvent): void {
    const rect = this.element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const nx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    const ny = clamp(1 - ((e.clientY - rect.top) / rect.height) * 2, -1, 1);
    this.rawNormX = nx;
    this.rawNormY = ny;

    // Slight non-linear curve feels snappy near center and reaches corners easily
    this.targetX = clamp(nx * PLAYER_RANGE_X * 1.06, -PLAYER_RANGE_X, PLAYER_RANGE_X);
    const yNorm = clamp((ny + 0.72) / 1.48, 0, 1);
    this.targetY = lerp(PLAYER_MIN_Y, PLAYER_MAX_Y, yNorm);
  }

  private handlePointerDown(e: PointerEvent): void {
    // Also update position immediately for touch taps
    this.handlePointerMove(e);
    this.onServeTrigger();
  }
}
