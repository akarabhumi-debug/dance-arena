export type GameMode = '2p' | 'solo';
export type GamePhase = 'lobby' | 'countdown' | 'playing' | 'results';
export type BpmOption = 100 | 120 | 140 | 160 | 180;
export type PoseDensity = 'normal' | 'fast' | 'crazy' | 'remix';
export type RemixSection = 'groove' | 'syncopate' | 'breathe' | 'drop' | 'halftime';
export type PlayerId = 1 | 2;
export type HitGrade = 'PERFECT' | 'GOOD' | 'MISS';

export type PoseId =
  | 'hands_up'
  | 't_pose'
  | 'left_dab'
  | 'right_dab'
  | 'squat'
  | 'disco_right'
  | 'disco_left'
  | 'star_jump';

export interface NormalizedLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface PoseDefinition {
  id: PoseId;
  name: string;
  shortName: string;
  tagline: string;
  accentColor: string;
  difficulty: 'easy' | 'medium' | 'hype';
}

export interface PoseEvaluation {
  score: number; // 0..100
  hint: string;
}

export interface BeatNote {
  id: number;
  poseId: PoseId;
  hitTime: number; // seconds from song start
  beatIndex: number;
  isSyncopated?: boolean;
  section?: RemixSection;
  evaluatedP1: boolean;
  evaluatedP2: boolean;
  peakScoreP1: number;
  peakScoreP2: number;
  gradeP1?: HitGrade;
  gradeP2?: HitGrade;
}

export interface PlayerStats {
  id: PlayerId;
  name: string;
  color: string;
  score: number;
  combo: number;
  maxCombo: number;
  multiplier: number;
  perfects: number;
  goods: number;
  misses: number;
  liveMatch: number; // 0..100
  liveHint: string;
  detected: boolean;
}

export interface FloatingEffect {
  id: number;
  playerId: PlayerId;
  grade: HitGrade;
  points: number;
  x: number; // normalized canvas 0..1
  y: number; // normalized canvas 0..1
  createdAt: number; // performance.now()
  combo: number;
}

export interface SnapshotItem {
  id: string;
  playerId: PlayerId;
  dataUrl: string;
  poseId: PoseId;
  poseName: string;
  grade: HitGrade | 'HYPE';
  caption: string;
  timestampSec: number;
}

export interface CustomTrackInfo {
  name: string;
  durationSec: number;
  detectedBpm: number;
  beatOffsetSec: number;
  beatTimes: number[];
  buffer: AudioBuffer;
}

export type CameraStatus =
  | 'idle'
  | 'requesting'
  | 'ready'
  | 'denied'
  | 'not-found'
  | 'error'
  | 'demo';
