import type { Difficulty, DifficultyConfig, VisualTheme } from './types';

export const DEFAULT_THEME: VisualTheme = 'realistic';

/** Regulation-inspired table dimensions in meters (Y-up, table top at y = 0). */
export const TABLE_WIDTH = 1.525;
export const TABLE_LENGTH = 2.74;
export const TABLE_HALF_W = TABLE_WIDTH / 2;
export const TABLE_HALF_L = TABLE_LENGTH / 2;
export const TABLE_THICKNESS = 0.062;
export const TABLE_HEIGHT_FROM_FLOOR = 0.76;

export const NET_HEIGHT = 0.1525;
export const NET_HALF_W = TABLE_HALF_W + 0.12;
export const NET_THICKNESS = 0.012;

export const BALL_RADIUS = 0.022;

/** Folded playback wall Z plane in Practice Mode (right behind the net). */
export const PRACTICE_WALL_Z = -0.04;
export const PRACTICE_WALL_RESTITUTION = 0.88;

/** Player & bot paddle planes along Z. */
export const PLAYER_Z_BASE = TABLE_HALF_L + 0.08;
export const BOT_Z_BASE = -TABLE_HALF_L - 0.12;

/** Forgiving paddle hit zone (meters). */
export const PADDLE_BLADE_W = 0.165;
export const PADDLE_BLADE_H = 0.185;
export const PADDLE_HIT_RADIUS_X = 0.155;
export const PADDLE_HIT_RADIUS_Y = 0.175;
export const PADDLE_HIT_DEPTH = 0.075;

/** Reach bounds so paddles feel snappy without leaving view. */
export const PLAYER_RANGE_X = TABLE_HALF_W + 0.44;
export const PLAYER_MIN_Y = 0.07;
export const PLAYER_MAX_Y = 0.76;

export const BOT_RANGE_X = TABLE_HALF_W + 0.3;
export const BOT_MIN_Y = 0.08;
export const BOT_MAX_Y = 0.62;

/** Pro serve toss tuning (nice readable apex around eye level). */
export const SERVE_TOSS_Y_START = 0.21;
export const SERVE_TOSS_VY = 2.85;
export const SERVE_TOSS_GRAVITY = -7.6;
export const SERVE_TOSS_MAX_TIME = 1.3;

/** Physics constants (tuned for crisp, readable rallies). */
export const GRAVITY = -9.8;
export const AIR_DRAG = 0.22;
export const MAGNUS_COEFF = 0.055;
export const TABLE_RESTITUTION = 0.86;
export const TABLE_SPIN_FRICTION = 0.14;
export const NET_RESTITUTION = 0.28;
export const SUBSTEPS = 6;
export const FIXED_DT = 1 / 120;
export const OUT_OF_BOUNDS_Y = -0.58;
export const OUT_OF_BOUNDS_X = TABLE_HALF_W + 1.45;
export const OUT_OF_BOUNDS_Z = TABLE_HALF_L + 1.65;

/** Match rules. */
export const WINNING_SCORE = 11;
export const WIN_BY = 2;
export const SERVES_PER_TURN = 2;

export const PRACTICE_BEST_STORAGE_KEY = 'pingpong_practice_best_v1';
export const MACHINE_BEST_STORAGE_KEY = 'pingpong_machine_best_v1';

/** Difficulty presets for the predictive bot. */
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
    label: 'Club Pro',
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
    label: 'Champion',
    shortTag: 'CHAMP',
    maxSpeed: 5.2,
    reactionDelay: 0.04,
    aimErrorX: 0.075,
    minReturnSpeed: 4.4,
    maxReturnSpeed: 6.4,
    smashChance: 0.55,
    spinAmount: 6.2,
  },
};
