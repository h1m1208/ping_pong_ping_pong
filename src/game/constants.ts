import type { Difficulty, DifficultyConfig } from './types';

/** Regulation-inspired table dimensions in meters (Y-up, table top at y = 0). */
export const TABLE_WIDTH = 1.525;
export const TABLE_LENGTH = 2.74;
export const TABLE_HALF_W = TABLE_WIDTH / 2;
export const TABLE_HALF_L = TABLE_LENGTH / 2;
export const TABLE_THICKNESS = 0.065;
export const TABLE_HEIGHT_FROM_FLOOR = 0.76;

export const NET_HEIGHT = 0.1525;
export const NET_HALF_W = TABLE_HALF_W + 0.12;
export const NET_THICKNESS = 0.012;

export const BALL_RADIUS = 0.023;

/** Player & bot paddle planes along Z. */
export const PLAYER_Z_BASE = TABLE_HALF_L + 0.08;
export const BOT_Z_BASE = -TABLE_HALF_L - 0.12;

/** Forgiving arcade paddle hit zone (meters). */
export const PADDLE_BLADE_W = 0.19;
export const PADDLE_BLADE_H = 0.21;
export const PADDLE_HIT_RADIUS_X = 0.155;
export const PADDLE_HIT_RADIUS_Y = 0.17;
export const PADDLE_HIT_DEPTH = 0.065;

/** Reach bounds so paddles feel snappy without leaving view. */
export const PLAYER_RANGE_X = TABLE_HALF_W + 0.42;
export const PLAYER_MIN_Y = 0.07;
export const PLAYER_MAX_Y = 0.72;

export const BOT_RANGE_X = TABLE_HALF_W + 0.3;
export const BOT_MIN_Y = 0.08;
export const BOT_MAX_Y = 0.62;

/** Physics constants (tuned for crisp, readable arcade rallies). */
export const GRAVITY = -9.8;
export const AIR_DRAG = 0.22;
export const MAGNUS_COEFF = 0.055;
export const TABLE_RESTITUTION = 0.86;
export const TABLE_SPIN_FRICTION = 0.14;
export const NET_RESTITUTION = 0.28;
export const SUBSTEPS = 6;
export const FIXED_DT = 1 / 120;
export const OUT_OF_BOUNDS_Y = -0.58;
export const OUT_OF_BOUNDS_X = TABLE_HALF_W + 1.4;
export const OUT_OF_BOUNDS_Z = TABLE_HALF_L + 1.55;

/** Match rules. */
export const WINNING_SCORE = 11;
export const WIN_BY = 2;
export const SERVES_PER_TURN = 2;

/** Difficulty presets for the predictive arcade bot. */
export const DIFFICULTY_PRESETS: Record<Difficulty, DifficultyConfig> = {
  easy: {
    id: 'easy',
    label: 'Rookie',
    shortTag: 'ROOKIE',
    maxSpeed: 2.35,
    reactionDelay: 0.22,
    aimErrorX: 0.28,
    minReturnSpeed: 3.1,
    maxReturnSpeed: 4.1,
    smashChance: 0.05,
    spinAmount: 1.5,
  },
  medium: {
    id: 'medium',
    label: 'Arcade Pro',
    shortTag: 'PRO',
    maxSpeed: 3.7,
    reactionDelay: 0.11,
    aimErrorX: 0.15,
    minReturnSpeed: 3.7,
    maxReturnSpeed: 5.2,
    smashChance: 0.25,
    spinAmount: 3.8,
  },
  hard: {
    id: 'hard',
    label: 'Cyber Ace',
    shortTag: 'ACE',
    maxSpeed: 5.2,
    reactionDelay: 0.04,
    aimErrorX: 0.075,
    minReturnSpeed: 4.4,
    maxReturnSpeed: 6.4,
    smashChance: 0.55,
    spinAmount: 6.2,
  },
};
