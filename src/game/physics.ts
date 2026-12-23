import {
  AIR_DRAG,
  BALL_RADIUS,
  GRAVITY,
  MAGNUS_COEFF,
  NET_HALF_W,
  NET_HEIGHT,
  NET_RESTITUTION,
  PADDLE_HIT_DEPTH,
  PADDLE_HIT_RADIUS_X,
  PADDLE_HIT_RADIUS_Y,
  TABLE_HALF_L,
  TABLE_HALF_W,
  TABLE_RESTITUTION,
  TABLE_SPIN_FRICTION,
} from './constants';
import type { BallState, PaddleState, PhysicsStepEvent, Side, Vec3 } from './types';

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function vecLength(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

/**
 * Computes a clean ballistic velocity from `start` to `target` over flight time `flightTime`,
 * compensating roughly for gravity, air drag, and Magnus topspin dip.
 */
export function solveBallisticShot(
  start: Vec3,
  target: Vec3,
  flightTime: number,
  spinX: number,
): Vec3 {
  const t = Math.max(0.22, flightTime);
  // Effective average drag factor so the ball actually reaches the target depth.
  const dragComp = 1 + AIR_DRAG * t * 0.52;
  const vx = ((target.x - start.x) / t) * dragComp;
  const vz = ((target.z - start.z) / t) * dragComp;
  // Match integrateBallSubstep cross product: magY = -spin.x * vel.z * MAGNUS_COEFF
  const avgSpinX = spinX * 0.85;
  const avgVz = vz * 0.88;
  const magnusY = -avgSpinX * avgVz * MAGNUS_COEFF;
  const effectiveG = GRAVITY + magnusY;
  const vy = (target.y - start.y - 0.5 * effectiveG * t * t) / t;

  return { x: vx, y: vy, z: vz };
}

/**
 * Verifies the peak arc clears the net at z = 0; boosts vy slightly if needed.
 */
export function ensureNetClearance(
  start: Vec3,
  vel: Vec3,
  targetClearance = 0.085,
): Vec3 {
  if (Math.sign(start.z) === Math.sign(vel.z) || Math.abs(vel.z) < 0.05) {
    return vel;
  }
  const tNet = -start.z / vel.z;
  if (tNet <= 0 || tNet > 1.2) return vel;

  const dragAvg = 1 - AIR_DRAG * tNet * 0.35;
  const tAdj = tNet / Math.max(0.65, dragAvg);
  const yAtNet = start.y + vel.y * tAdj + 0.5 * GRAVITY * tAdj * tAdj;
  const minNetY = NET_HEIGHT + BALL_RADIUS + targetClearance;

  if (yAtNet < minNetY) {
    const boost = (minNetY - yAtNet) / Math.max(0.12, tAdj);
    return { x: vel.x, y: vel.y + boost, z: vel.z };
  }
  return vel;
}

/**
 * Advances ball physics by one small substep (no paddle checks here).
 * Emits table bounce and net events.
 */
export function integrateBallSubstep(ball: BallState, dt: number): PhysicsStepEvent[] {
  const events: PhysicsStepEvent[] = [];
  if (!ball.active) return events;

  const prevX = ball.pos.x;
  const prevY = ball.pos.y;
  const prevZ = ball.pos.z;

  // Magnus acceleration = coeff * (spin x vel)
  const magX = MAGNUS_COEFF * (ball.spin.y * ball.vel.z - ball.spin.z * ball.vel.y);
  const magY = MAGNUS_COEFF * (ball.spin.z * ball.vel.x - ball.spin.x * ball.vel.z);
  const magZ = MAGNUS_COEFF * (ball.spin.x * ball.vel.y - ball.spin.y * ball.vel.x);

  const ax = magX - AIR_DRAG * ball.vel.x;
  const ay = GRAVITY + magY - AIR_DRAG * ball.vel.y;
  const az = magZ - AIR_DRAG * ball.vel.z;

  ball.vel.x += ax * dt;
  ball.vel.y += ay * dt;
  ball.vel.z += az * dt;

  // Mild spin decay in air
  const spinDecay = Math.exp(-0.35 * dt);
  ball.spin.x *= spinDecay;
  ball.spin.y *= spinDecay;
  ball.spin.z *= spinDecay;

  ball.pos.x += ball.vel.x * dt;
  ball.pos.y += ball.vel.y * dt;
  ball.pos.z += ball.vel.z * dt;

  // 1) Table surface collision (top at y = 0, ball bottom touches at y = BALL_RADIUS)
  if (prevY >= BALL_RADIUS && ball.pos.y < BALL_RADIUS && ball.vel.y < 0) {
    const t = clamp((prevY - BALL_RADIUS) / (prevY - ball.pos.y), 0, 1);
    const ix = lerp(prevX, ball.pos.x, t);
    const iz = lerp(prevZ, ball.pos.z, t);

    if (Math.abs(ix) <= TABLE_HALF_W + BALL_RADIUS * 0.45 && Math.abs(iz) <= TABLE_HALF_L + BALL_RADIUS * 0.45) {
      ball.pos.y = BALL_RADIUS + (BALL_RADIUS - ball.pos.y) * 0.12;
      const impactSpeed = Math.abs(ball.vel.y);
      ball.vel.y = Math.max(impactSpeed * TABLE_RESTITUTION, 0.42);

      // Spin interaction with table friction (topspin kicks forward along travel direction)
      ball.vel.z += ball.spin.x * TABLE_SPIN_FRICTION * 0.22;
      ball.vel.x += ball.spin.y * TABLE_SPIN_FRICTION * 0.22;
      ball.spin.x *= 0.8;
      ball.spin.y *= 0.8;

      const side: Side = iz >= 0 ? 'player' : 'bot';
      events.push({
        type: 'table_bounce',
        side,
        pos: { x: ix, y: 0.002, z: iz },
        speed: vecLength(ball.vel),
      });
    }
  }

  // 2) Net collision (plane at z = 0)
  const crossedNet = (prevZ > 0 && ball.pos.z <= 0) || (prevZ < 0 && ball.pos.z >= 0);
  if (crossedNet) {
    const t = clamp(Math.abs(prevZ) / Math.max(1e-6, Math.abs(ball.pos.z - prevZ)), 0, 1);
    const ix = lerp(prevX, ball.pos.x, t);
    const iy = lerp(prevY, ball.pos.y, t);

    if (Math.abs(ix) <= NET_HALF_W + BALL_RADIUS) {
      const topTape = NET_HEIGHT + BALL_RADIUS;
      if (iy < topTape - 0.022) {
        // Hard net hit: deflect back softly
        ball.pos.z = prevZ > 0 ? BALL_RADIUS * 0.7 : -BALL_RADIUS * 0.7;
        ball.vel.z = -ball.vel.z * NET_RESTITUTION;
        ball.vel.x *= 0.55;
        ball.vel.y *= 0.45;
        events.push({
          type: 'net_hit',
          pos: { x: ix, y: Math.max(0.02, iy), z: 0 },
          speed: vecLength(ball.vel),
        });
      } else if (iy <= topTape + 0.006) {
        // Exciting net cord clip — slows slightly and pops upward
        ball.vel.z *= 0.78;
        ball.vel.y = Math.max(ball.vel.y * 0.65 + 0.85, 0.9);
        events.push({
          type: 'net_clip',
          pos: { x: ix, y: NET_HEIGHT, z: 0 },
          speed: vecLength(ball.vel),
        });
      }
    }
  }

  return events;
}

/**
 * Checks whether the ball segment crossed the paddle plane (swept check to prevent tunneling).
 */
export function checkPaddleHit(
  prevPos: Vec3,
  ball: BallState,
  paddle: PaddleState,
  side: Side,
): boolean {
  // Only collide when ball is moving toward this paddle
  if (side === 'player' && ball.vel.z <= 0.15) return false;
  if (side === 'bot' && ball.vel.z >= -0.15) return false;

  const planeZ = paddle.pos.z;
  const nearPrev = prevPos.z - planeZ;
  const nearCurr = ball.pos.z - planeZ;

  const crossedPlane =
    (side === 'player' && nearPrev <= PADDLE_HIT_DEPTH && nearCurr >= -PADDLE_HIT_DEPTH * 0.35) ||
    (side === 'bot' && nearPrev >= -PADDLE_HIT_DEPTH && nearCurr <= PADDLE_HIT_DEPTH * 0.35);

  if (!crossedPlane) return false;

  const dz = ball.pos.z - prevPos.z;
  const t = Math.abs(dz) > 1e-5 ? clamp((planeZ - prevPos.z) / dz, 0, 1) : 0.5;
  const ix = lerp(prevPos.x, ball.pos.x, t);
  const iy = lerp(prevPos.y, ball.pos.y, t);

  // Account for rapid paddle motion between frames using midpoint between prevPos and pos
  const midX = (paddle.prevPos.x + paddle.pos.x) * 0.5;
  const midY = (paddle.prevPos.y + paddle.pos.y) * 0.5;

  const dx1 = (ix - paddle.pos.x) / PADDLE_HIT_RADIUS_X;
  const dy1 = (iy - paddle.pos.y) / PADDLE_HIT_RADIUS_Y;
  const dx2 = (ix - midX) / PADDLE_HIT_RADIUS_X;
  const dy2 = (iy - midY) / PADDLE_HIT_RADIUS_Y;

  return dx1 * dx1 + dy1 * dy1 <= 1.0 || dx2 * dx2 + dy2 * dy2 <= 1.0;
}

/**
 * Predicts where the ball will cross a target Z plane (used by the AI bot and player target ring).
 * Returns null if the ball is moving away or never reaches targetZ within maxTime.
 */
export function predictBallCrossingZ(
  ball: BallState,
  targetZ: number,
  maxTime = 1.6,
): { pos: Vec3; vel: Vec3; time: number; bouncedOnTargetSide: boolean } | null {
  if (!ball.active) return null;
  if (targetZ < 0 && ball.vel.z >= -0.2) return null;
  if (targetZ > 0 && ball.vel.z <= 0.2) return null;

  const sim: BallState = {
    pos: { ...ball.pos },
    vel: { ...ball.vel },
    spin: { ...ball.spin },
    active: true,
  };

  const dt = 1 / 90;
  let elapsed = 0;
  let bouncedOnTargetSide = false;
  const targetSign = Math.sign(targetZ);

  while (elapsed < maxTime) {
    const prevZ = sim.pos.z;
    const events = integrateBallSubstep(sim, dt);
    elapsed += dt;

    for (const ev of events) {
      if (ev.type === 'table_bounce') {
        if ((targetSign < 0 && ev.side === 'bot') || (targetSign > 0 && ev.side === 'player')) {
          bouncedOnTargetSide = true;
        }
      } else if (ev.type === 'net_hit') {
        return null;
      }
    }

    const reached =
      (targetZ < 0 && prevZ > targetZ && sim.pos.z <= targetZ) ||
      (targetZ > 0 && prevZ < targetZ && sim.pos.z >= targetZ);

    if (reached) {
      return { pos: { ...sim.pos }, vel: { ...sim.vel }, time: elapsed, bouncedOnTargetSide };
    }

    if (sim.pos.y < -0.5) return null;
  }

  return null;
}
