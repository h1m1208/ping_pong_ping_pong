import * as THREE from 'three';
import {
  PLAYER_MAX_Y,
  PLAYER_MIN_Y,
  PLAYER_RANGE_X,
  PLAYER_Z_BASE,
  TABLE_HALF_W,
} from './constants';
import { clamp, lerp } from './physics';
import type { BallState, PaddleState } from './types';

/**
 * Maps mouse & touch pointer coordinates smoothly onto the player's paddle plane
 * with realistic arm-anchored left/right leaning and swing velocity tracking.
 */
export class PlayerInput {
  private targetX = 0;
  private targetY = 0.28;
  private rawNormX = 0;
  private rawNormY = 0;
  private swingTimer = 0;
  private readonly pointer = new THREE.Vector2();
  private readonly pointerWorld = new THREE.Vector3();
  private readonly paddlePlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -PLAYER_Z_BASE);
  private readonly raycaster = new THREE.Raycaster();
  private readonly element: HTMLElement;
  private readonly camera: THREE.Camera;
  private readonly onPrimaryAction: () => void;

  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerDownBound: (e: PointerEvent) => void;

  constructor(element: HTMLElement, camera: THREE.Camera, onPrimaryAction: () => void) {
    this.element = element;
    this.camera = camera;
    this.onPrimaryAction = onPrimaryAction;

    this.handlePointerMoveBound = (e: PointerEvent) => this.handlePointerMove(e);
    this.handlePointerDownBound = (e: PointerEvent) => this.handlePointerDown(e);

    this.element.addEventListener('pointermove', this.handlePointerMoveBound, { passive: true });
    this.element.addEventListener('pointerdown', this.handlePointerDownBound);
  }

  public dispose(): void {
    this.element.removeEventListener('pointermove', this.handlePointerMoveBound);
    this.element.removeEventListener('pointerdown', this.handlePointerDownBound);
  }

  public updatePaddle(paddle: PaddleState, ball: BallState, dt: number): void {
    paddle.prevPos.x = paddle.pos.x;
    paddle.prevPos.y = paddle.pos.y;
    paddle.prevPos.z = paddle.pos.z;

    this.updateTarget(paddle.pos.z);

    const smoothing = 1 - Math.exp(-26 * dt);
    paddle.pos.x = lerp(paddle.pos.x, this.targetX, smoothing);
    paddle.pos.y = lerp(paddle.pos.y, this.targetY, smoothing);

    // Slight natural reach depth: pushing higher reaches slightly closer to the table
    const depthOffset = clamp((this.targetY - 0.3) * 0.14, -0.04, 0.09);
    // Forward punch on hit follow-through
    paddle.swingFollow = Math.max(0, paddle.swingFollow - dt * 5.6);
    const followZ = paddle.swingFollow * 0.14;
    const baseZ = PLAYER_Z_BASE - depthOffset - followZ;
    const ballDistance = Math.abs(ball.pos.z - baseZ);
    const autoReach =
      ball.active && ball.vel.z > 0.4 ? clamp(1 - ballDistance / 1.6, 0, 1) * 0.12 : 0;
    const swingDuration = 0.3;
    const swingProgress = 1 - this.swingTimer / swingDuration;
    const swingReachNorm =
      this.swingTimer > 0
        ? swingProgress < 0.38
          ? swingProgress / 0.38
          : (1 - swingProgress) / 0.62
        : 0;
    const clickReach = clamp(swingReachNorm, 0, 1) * 0.24;
    this.swingTimer = Math.max(0, this.swingTimer - dt);
    paddle.pos.z = lerp(paddle.pos.z, baseZ - autoReach - clickReach, smoothing * 0.85);

    const invDt = 1 / Math.max(dt, 1e-4);
    const instantVx = (paddle.pos.x - paddle.prevPos.x) * invDt;
    const instantVy = (paddle.pos.y - paddle.prevPos.y) * invDt;

    paddle.vel.x = lerp(paddle.vel.x, clamp(instantVx, -12, 12), Math.min(1, dt * 18));
    paddle.vel.y = lerp(paddle.vel.y, clamp(instantVy, -12, 12), Math.min(1, dt * 18));
    paddle.vel.z = (paddle.pos.z - paddle.prevPos.z) * invDt;

    // Realistic arm-anchored lean:
    // Moving right -> top of blade leans RIGHT (negative Z rotation), handle angles back toward body.
    // Moving left  -> top of blade leans LEFT  (positive Z rotation), handle angles back toward body.
    const normX = clamp(paddle.pos.x / TABLE_HALF_W, -1.35, 1.35);
    const targetTiltZ = clamp(-normX * 0.68 - paddle.vel.x * 0.055, -1.02, 1.02);
    // Yaw face gently inward toward the center of the court so depth & wood edge read naturally
    const targetTiltY = clamp(-normX * 0.28 - paddle.vel.x * 0.025, -0.45, 0.45);
    // Slight topspin forward pitch + snappy follow-through dip after impact
    const targetTiltX = clamp(-0.24 + paddle.vel.y * 0.065 - paddle.swingFollow * 0.36, -0.78, 0.32);

    const rotSmooth = Math.min(1, dt * 16);
    paddle.tiltZ = lerp(paddle.tiltZ, targetTiltZ, rotSmooth);
    paddle.tiltY = lerp(paddle.tiltY, targetTiltY, rotSmooth);
    paddle.tiltX = lerp(paddle.tiltX, targetTiltX, rotSmooth);
  }

  public getRawNorm(): { x: number; y: number } {
    return { x: this.rawNormX, y: this.rawNormY };
  }

  public triggerSwing(): void {
    this.swingTimer = 0.3;
  }

  public consumeClickSwing(): boolean {
    const didSwing = this.swingTimer > 0;
    this.swingTimer = 0;
    return didSwing;
  }

  private handlePointerMove(e: PointerEvent): void {
    const rect = this.element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const nx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    const ny = clamp(1 - ((e.clientY - rect.top) / rect.height) * 2, -1, 1);
    this.pointer.set(nx, ny);
    this.rawNormX = nx;
    this.rawNormY = ny;
  }

  private handlePointerDown(e: PointerEvent): void {
    this.handlePointerMove(e);
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.onPrimaryAction();
  }

  private updateTarget(paddleZ: number): void {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.paddlePlane.constant = -paddleZ;
    const intersection = this.raycaster.ray.intersectPlane(this.paddlePlane, this.pointerWorld);
    if (!intersection) return;

    this.targetX = clamp(intersection.x, -PLAYER_RANGE_X, PLAYER_RANGE_X);
    this.targetY = clamp(intersection.y, PLAYER_MIN_Y, PLAYER_MAX_Y);
  }
}
