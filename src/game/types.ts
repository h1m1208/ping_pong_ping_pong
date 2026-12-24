export type Side = 'player' | 'bot';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type GameMode = 'match' | 'practice' | 'machine';

export type VisualTheme = 'realistic' | 'arcade';

export type GamePhase =
  | 'menu'
  | 'serve_wait'
  | 'serve_toss'
  | 'rally'
  | 'point_pause'
  | 'paused'
  | 'gameover';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BallState {
  pos: Vec3;
  vel: Vec3;
  /** Angular velocity (rad/s, right-hand rule). Topspin is spin.x < 0 flying -Z, spin.x > 0 flying +Z. */
  spin: Vec3;
  active: boolean;
}

export interface PaddleState {
  pos: Vec3;
  vel: Vec3;
  prevPos: Vec3;
  /** Forearm pitch (forward/backward angle). */
  tiltX: number;
  /** Forearm yaw (inward/outward face angle). */
  tiltY: number;
  /** Forearm roll (leans handle left/right across the table). */
  tiltZ: number;
  hitFlash: number;
  /** Brief forward follow-through impulse after striking the ball (0..1). */
  swingFollow: number;
}

export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  shortTag: string;
  /** Max paddle speed (m/s). */
  maxSpeed: number;
  /** Reaction delay after player hits the ball (seconds). */
  reactionDelay: number;
  /** Lateral aim error spread when returning (meters). */
  aimErrorX: number;
  /** Return Z speed range (m/s). */
  minReturnSpeed: number;
  maxReturnSpeed: number;
  /** Chance to smash high balls. */
  smashChance: number;
  /** Base topspin/sidespin intensity (rad/s scaled). */
  spinAmount: number;
}

export interface PhysicsStepEvent {
  type: 'table_bounce' | 'net_hit' | 'net_clip' | 'paddle_hit' | 'wall_bounce';
  side?: Side;
  pos: Vec3;
  speed: number;
}

export interface HudSnapshot {
  mode: GameMode;
  theme: VisualTheme;
  phase: GamePhase;
  previousPhase: GamePhase;
  difficulty: Difficulty;
  playerScore: number;
  botScore: number;
  server: Side;
  rally: number;
  longestRally: number;
  practiceStreak: number;
  practiceBest: number;
  lastHitKmh: number;
  muted: boolean;
  winner: Side | null;
  banner: {
    main: string;
    sub: string;
    tone: 'player' | 'bot' | 'gold';
  } | null;
}
