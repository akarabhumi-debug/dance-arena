import type {
  BeatNote,
  BpmOption,
  NormalizedLandmark,
  PoseDefinition,
  PoseDensity,
  PoseEvaluation,
  PoseId,
  RemixSection
} from '../types/game';

export const POSE_LIST: PoseDefinition[] = [
  {
    id: 'hands_up',
    name: 'HANDS UP',
    shortName: 'HANDS UP',
    tagline: 'Both arms high!',
    accentColor: '#00f5ff',
    difficulty: 'easy'
  },
  {
    id: 't_pose',
    name: 'T-POSE',
    shortName: 'T-POSE',
    tagline: 'Arms straight out!',
    accentColor: '#38ef7d',
    difficulty: 'easy'
  },
  {
    id: 'left_dab',
    name: 'LEFT DAB',
    shortName: 'L-DAB',
    tagline: 'Dab to the left!',
    accentColor: '#ff00aa',
    difficulty: 'medium'
  },
  {
    id: 'right_dab',
    name: 'RIGHT DAB',
    shortName: 'R-DAB',
    tagline: 'Dab to the right!',
    accentColor: '#ff7b00',
    difficulty: 'medium'
  },
  {
    id: 'squat',
    name: 'SQUAT',
    shortName: 'SQUAT',
    tagline: 'Drop it low!',
    accentColor: '#ffe600',
    difficulty: 'medium'
  },
  {
    id: 'disco_right',
    name: 'DISCO POINT',
    shortName: 'DISCO R',
    tagline: 'Point high right!',
    accentColor: '#b84dff',
    difficulty: 'easy'
  },
  {
    id: 'disco_left',
    name: 'DISCO LEFT',
    shortName: 'DISCO L',
    tagline: 'Point high left!',
    accentColor: '#00d9ff',
    difficulty: 'easy'
  },
  {
    id: 'star_jump',
    name: 'STAR POSE',
    shortName: 'STAR X',
    tagline: 'Wide neon X!',
    accentColor: '#ff2e63',
    difficulty: 'hype'
  }
];

export const POSE_MAP: Record<PoseId, PoseDefinition> = POSE_LIST.reduce(
  (acc, pose) => {
    acc[pose.id] = pose;
    return acc;
  },
  {} as Record<PoseId, PoseDefinition>
);

export const FUNNY_CAPTIONS: Record<PoseId, string[]> = {
  hands_up: ['RAISING THE ROOF!', 'MAXIMUM HYPE!', 'TOUCH THE LASERS!'],
  t_pose: ['ASSERTING DOMINANCE', 'PURE AERODYNAMICS', 'ARCADE STATUE'],
  left_dab: ['CERTIFIED DAB MASTER', 'LEFT-SIDE SWAG', 'TOO FAST TO BLINK'],
  right_dab: ['ULTRA RIGHT DAB!', 'NEON NINJA MOVE', 'STYLE OVERLOAD'],
  squat: ['GRAVITY CHECK!', 'LOW RIDER MODE', 'KNEE-DEEP GROOVE'],
  disco_right: ['SATURDAY NIGHT FEVER', 'DISCO ROYALTY', 'POINTING TO VICTORY'],
  disco_left: ['RETRO SUPERSTAR', 'BOOGIE ALERT!', 'LASER POINTER'],
  star_jump: ['MAIN CHARACTER ENERGY', 'SUPERSTAR EXPLOSION', 'FULL NEON X!']
};

interface Vec2 {
  x: number;
  y: number;
  v: number;
}

function mirrorPoint(lm?: NormalizedLandmark): Vec2 {
  if (!lm) return { x: 0.5, y: 0.5, v: 0 };
  return {
    x: 1 - lm.x,
    y: lm.y,
    v: lm.visibility ?? 1
  };
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Angle in degrees from a to b in screen space (0 = right, -90 = up, 90 = down, +-180 = left) */
function vectorAngleDeg(a: Vec2, b: Vec2): number {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

function angularDiffDeg(a: number, b: number): number {
  let d = ((a - b + 180) % 360 + 360) % 360 - 180;
  return Math.abs(d);
}

/** Interior angle at vertex b in degrees [0..180] */
function jointAngleDeg(a: Vec2, b: Vec2, c: Vec2): number {
  const ux = a.x - b.x;
  const uy = a.y - b.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const mag = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (mag < 1e-6) return 180;
  const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / mag));
  return (Math.acos(cos) * 180) / Math.PI;
}

function rampScore(value: number, goodMax: number, zeroAt: number): number {
  if (value <= goodMax) return 1;
  if (value >= zeroAt) return 0;
  return 1 - (value - goodMax) / (zeroAt - goodMax);
}

function minThresholdScore(value: number, goodMin: number, zeroAt: number): number {
  if (value >= goodMin) return 1;
  if (value <= zeroAt) return 0;
  return (value - zeroAt) / (goodMin - zeroAt);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Evaluate how closely a player's detected MediaPipe landmarks match the target pose.
 * Operates in MIRRORED screen space so silhouettes match what players see on screen 1-to-1.
 */
export function evaluatePose(
  landmarks: NormalizedLandmark[] | null,
  poseId: PoseId
): PoseEvaluation {
  if (!landmarks || landmarks.length < 29) {
    return { score: 0, hint: 'Step into frame' };
  }

  const nose = mirrorPoint(landmarks[0]);
  const s11 = mirrorPoint(landmarks[11]);
  const s12 = mirrorPoint(landmarks[12]);

  // Orient screen-left and screen-right robustly by mirrored X
  const swapped = s11.x > s12.x;
  const lShoulder = swapped ? s12 : s11;
  const rShoulder = swapped ? s11 : s12;
  const lElbow = mirrorPoint(landmarks[swapped ? 14 : 13]);
  const rElbow = mirrorPoint(landmarks[swapped ? 13 : 14]);
  const lWrist = mirrorPoint(landmarks[swapped ? 16 : 15]);
  const rWrist = mirrorPoint(landmarks[swapped ? 15 : 16]);
  const lHip = mirrorPoint(landmarks[swapped ? 24 : 23]);
  const rHip = mirrorPoint(landmarks[swapped ? 23 : 24]);
  const lKnee = mirrorPoint(landmarks[swapped ? 26 : 25]);
  const rKnee = mirrorPoint(landmarks[swapped ? 25 : 26]);
  const lAnkle = mirrorPoint(landmarks[swapped ? 28 : 27]);
  const rAnkle = mirrorPoint(landmarks[swapped ? 27 : 28]);

  const shoulderMid = {
    x: (lShoulder.x + rShoulder.x) / 2,
    y: (lShoulder.y + rShoulder.y) / 2,
    v: Math.min(lShoulder.v, rShoulder.v)
  };
  const hipMid = {
    x: (lHip.x + rHip.x) / 2,
    y: (lHip.y + rHip.y) / 2,
    v: Math.min(lHip.v, rHip.v)
  };

  const shoulderWidth = Math.max(0.06, Math.abs(rShoulder.x - lShoulder.x));
  const torsoH = Math.max(0.1, Math.abs(hipMid.y - shoulderMid.y), shoulderWidth * 1.15);

  const lArmAngle = vectorAngleDeg(lShoulder, lWrist);
  const rArmAngle = vectorAngleDeg(rShoulder, rWrist);
  const lUpperAngle = vectorAngleDeg(lShoulder, lElbow);
  const rUpperAngle = vectorAngleDeg(rShoulder, rElbow);
  const lElbowBend = jointAngleDeg(lShoulder, lElbow, lWrist);
  const rElbowBend = jointAngleDeg(rShoulder, rElbow, rWrist);

  const lKneeVisible = lKnee.v > 0.3 && lAnkle.v > 0.25 && lHip.v > 0.3;
  const rKneeVisible = rKnee.v > 0.3 && rAnkle.v > 0.25 && rHip.v > 0.3;

  let total = 0;
  let hint = 'Hold it!';

  switch (poseId) {
    case 'hands_up': {
      const lUp = rampScore(angularDiffDeg(lArmAngle, -100), 28, 72);
      const rUp = rampScore(angularDiffDeg(rArmAngle, -80), 28, 72);
      const lHigh = minThresholdScore((lShoulder.y - lWrist.y) / torsoH, 0.45, -0.05);
      const rHigh = minThresholdScore((rShoulder.y - rWrist.y) / torsoH, 0.45, -0.05);
      const straight =
        0.5 * minThresholdScore(lElbowBend, 125, 65) +
        0.5 * minThresholdScore(rElbowBend, 125, 65);
      total = lUp * 0.28 + rUp * 0.28 + lHigh * 0.16 + rHigh * 0.16 + straight * 0.12;
      if (lHigh < 0.7 || rHigh < 0.7) hint = 'Lift both hands higher!';
      else hint = 'Sky high!';
      break;
    }

    case 't_pose': {
      const lHoriz = rampScore(angularDiffDeg(lArmAngle, 180), 18, 52);
      const rHoriz = rampScore(angularDiffDeg(rArmAngle, 0), 18, 52);
      const lUpperH = rampScore(angularDiffDeg(lUpperAngle, 180), 22, 55);
      const rUpperH = rampScore(angularDiffDeg(rUpperAngle, 0), 22, 55);
      const lStraight = minThresholdScore(lElbowBend, 145, 95);
      const rStraight = minThresholdScore(rElbowBend, 145, 95);
      total =
        lHoriz * 0.25 +
        rHoriz * 0.25 +
        lUpperH * 0.15 +
        rUpperH * 0.15 +
        lStraight * 0.1 +
        rStraight * 0.1;
      if (lHoriz < 0.65 || rHoriz < 0.65) hint = 'Level arms out wide!';
      else if (lStraight < 0.7 || rStraight < 0.7) hint = 'Straighten elbows!';
      else hint = 'Locked T-Pose!';
      break;
    }

    case 'left_dab': {
      // Screen-left arm extended diagonally UP-LEFT (~ -148 deg), straight elbow
      const extDir = rampScore(angularDiffDeg(lArmAngle, -148), 26, 68);
      const extStraight = minThresholdScore(lElbowBend, 138, 85);
      // Screen-right arm bent across chest/face toward LEFT
      const crossReach = minThresholdScore((rShoulder.x - rWrist.x) / shoulderWidth, 0.25, -0.35);
      const crossBend = rampScore(rElbowBend, 108, 160);
      const crossHeight = rampScore(Math.abs(rWrist.y - (nose.y + lShoulder.y) * 0.5) / torsoH, 0.38, 0.95);
      total =
        extDir * 0.3 +
        extStraight * 0.15 +
        crossReach * 0.25 +
        crossBend * 0.18 +
        crossHeight * 0.12;
      if (extDir < 0.65) hint = 'Extend left arm up-left!';
      else if (crossReach < 0.65 || crossBend < 0.65) hint = 'Tuck right arm across face!';
      else hint = 'Clean Left Dab!';
      break;
    }

    case 'right_dab': {
      // Screen-right arm extended diagonally UP-RIGHT (~ -32 deg), straight elbow
      const extDir = rampScore(angularDiffDeg(rArmAngle, -32), 26, 68);
      const extStraight = minThresholdScore(rElbowBend, 138, 85);
      // Screen-left arm bent across chest/face toward RIGHT
      const crossReach = minThresholdScore((lWrist.x - lShoulder.x) / shoulderWidth, 0.25, -0.35);
      const crossBend = rampScore(lElbowBend, 108, 160);
      const crossHeight = rampScore(Math.abs(lWrist.y - (nose.y + rShoulder.y) * 0.5) / torsoH, 0.38, 0.95);
      total =
        extDir * 0.3 +
        extStraight * 0.15 +
        crossReach * 0.25 +
        crossBend * 0.18 +
        crossHeight * 0.12;
      if (extDir < 0.65) hint = 'Extend right arm up-right!';
      else if (crossReach < 0.65 || crossBend < 0.65) hint = 'Tuck left arm across face!';
      else hint = 'Clean Right Dab!';
      break;
    }

    case 'squat': {
      const kneeMidY = (lKnee.y + rKnee.y) / 2;
      const hipToKneeRatio = (kneeMidY - hipMid.y) / torsoH;
      if (lKneeVisible || rKneeVisible) {
        const lKneeAngle = lKneeVisible ? jointAngleDeg(lHip, lKnee, lAnkle) : 120;
        const rKneeAngle = rKneeVisible ? jointAngleDeg(rHip, rKnee, rAnkle) : 120;
        const avgKnee = (lKneeAngle + rKneeAngle) / 2;
        const bendScore = rampScore(avgKnee, 122, 166);
        const dropScore = rampScore(hipToKneeRatio, 0.68, 1.08);
        const balanceArms =
          0.5 * rampScore(Math.abs(lWrist.y - shoulderMid.y) / torsoH, 0.55, 1.25) +
          0.5 * rampScore(Math.abs(rWrist.y - shoulderMid.y) / torsoH, 0.55, 1.25);
        total = bendScore * 0.52 + dropScore * 0.36 + balanceArms * 0.12;
        if (bendScore < 0.65) hint = 'Bend knees deeper!';
        else hint = 'Deep squat!';
      } else {
        // Upper-body webcam fallback: crouch low in frame with elbows bent out
        const lowHead = minThresholdScore(shoulderMid.y, 0.52, 0.28);
        const elbowsOut =
          0.5 * minThresholdScore(Math.abs(lElbow.x - shoulderMid.x) / shoulderWidth, 0.72, 0.38) +
          0.5 * minThresholdScore(Math.abs(rElbow.x - shoulderMid.x) / shoulderWidth, 0.72, 0.38);
        total = lowHead * 0.72 + elbowsOut * 0.28;
        hint = lowHead < 0.65 ? 'Drop lower!' : 'Low groove!';
      }
      break;
    }

    case 'disco_right': {
      // Screen-right arm pointing high UP-RIGHT (~ -55 deg)
      const pointDir = rampScore(angularDiffDeg(rArmAngle, -55), 26, 68);
      const pointHigh = minThresholdScore((rShoulder.y - rWrist.y) / torsoH, 0.42, -0.05);
      const pointStraight = minThresholdScore(rElbowBend, 132, 78);
      // Screen-left arm lowered toward hip/side
      const lowArm = minThresholdScore((lWrist.y - lShoulder.y) / torsoH, 0.25, -0.2);
      const hipProximity = rampScore(dist(lWrist, lHip) / torsoH, 0.68, 1.35);
      total =
        pointDir * 0.3 +
        pointHigh * 0.22 +
        pointStraight * 0.14 +
        lowArm * 0.2 +
        hipProximity * 0.14;
      if (pointHigh < 0.65 || pointDir < 0.65) hint = 'Point right hand high!';
      else if (lowArm < 0.65) hint = 'Left hand on hip!';
      else hint = 'Disco Fever!';
      break;
    }

    case 'disco_left': {
      // Screen-left arm pointing high UP-LEFT (~ -125 deg)
      const pointDir = rampScore(angularDiffDeg(lArmAngle, -125), 26, 68);
      const pointHigh = minThresholdScore((lShoulder.y - lWrist.y) / torsoH, 0.42, -0.05);
      const pointStraight = minThresholdScore(lElbowBend, 132, 78);
      // Screen-right arm lowered toward hip/side
      const lowArm = minThresholdScore((rWrist.y - rShoulder.y) / torsoH, 0.25, -0.2);
      const hipProximity = rampScore(dist(rWrist, rHip) / torsoH, 0.68, 1.35);
      total =
        pointDir * 0.3 +
        pointHigh * 0.22 +
        pointStraight * 0.14 +
        lowArm * 0.2 +
        hipProximity * 0.14;
      if (pointHigh < 0.65 || pointDir < 0.65) hint = 'Point left hand high!';
      else if (lowArm < 0.65) hint = 'Right hand on hip!';
      else hint = 'Boogie Star!';
      break;
    }

    case 'star_jump': {
      const lDiag = rampScore(angularDiffDeg(lArmAngle, -135), 24, 62);
      const rDiag = rampScore(angularDiffDeg(rArmAngle, -45), 24, 62);
      const armsStraight =
        0.5 * minThresholdScore(lElbowBend, 135, 85) +
        0.5 * minThresholdScore(rElbowBend, 135, 85);
      if (lKneeVisible && rKneeVisible) {
        const stanceW = Math.abs(rAnkle.x - lAnkle.x) / shoulderWidth;
        const wideLegs = minThresholdScore(stanceW, 1.25, 0.55);
        total = lDiag * 0.28 + rDiag * 0.28 + armsStraight * 0.14 + wideLegs * 0.3;
        if (wideLegs < 0.65) hint = 'Spread legs wide!';
        else if (lDiag < 0.65 || rDiag < 0.65) hint = 'Arms in a wide V!';
        else hint = 'Superstar X!';
      } else {
        total = lDiag * 0.4 + rDiag * 0.4 + armsStraight * 0.2;
        hint = lDiag < 0.65 || rDiag < 0.65 ? 'Spread arms in a wide V!' : 'Superstar X!';
      }
      break;
    }
  }

  return {
    score: Math.round(clamp01(total) * 100),
    hint
  };
}

export const REMIX_SECTION_META: Record<
  RemixSection,
  { label: string; sub: string; color: string }
> = {
  groove: { label: 'GROOVE', sub: 'Lock into the beat', color: '#00f5ff' },
  syncopate: { label: '⚡ SYNCOPATE', sub: 'Off-beat combos!', color: '#ff00aa' },
  breathe: { label: '🌊 BREATHE', sub: 'Catch your breath — build-up!', color: '#38ef7d' },
  drop: { label: '🔥 OVERDRIVE DROP', sub: 'Max syncopated combo!', color: '#ffe600' },
  halftime: { label: '🌙 HALF-TIME', sub: 'Slow chill groove', color: '#b84dff' }
};

/**
 * Shared 8-bar musical phrase structure used by BOTH the Remix pose chart and the Web Audio synth!
 * Bar 0 = intro (beats 0..3), then every 8-bar cycle shifts groove, syncopation, rest, drop, and half-time.
 */
export function getRemixSectionForBar(barIndex: number): RemixSection {
  if (barIndex <= 0) return 'groove';
  const slot = (barIndex - 1) % 8;
  if (slot === 0 || slot === 1) return 'groove'; // Bars 1-2: Groovy warm-up + pickup
  if (slot === 2 || slot === 3) return 'syncopate'; // Bars 3-4: Dense syncopation (คร่อมจังหวะ)
  if (slot === 4) return 'breathe'; // Bar 5: Full breather / build-up rest!
  if (slot === 5 || slot === 6) return 'drop'; // Bars 6-7: Explosive syncopated drop!
  return 'halftime'; // Bar 8: Half-time chill rest before next wave!
}

export function beatsPerPoseForDensity(density: PoseDensity): number {
  switch (density) {
    case 'normal':
      return 4; // Every bar downbeat (Kick 1)
    case 'fast':
      return 2; // Every half-bar (Kick 1 & Kick 3)
    case 'crazy':
      return 1; // Every single beat (4-on-the-floor Kick & Snare!)
    case 'remix':
      return 1.25; // Average spacing reference for dynamic lookahead
  }
}

/**
 * Generates a 4/4 beat-locked sequence of dance pose notes synced to BPM, density, and track phase offset.
 * In special 'remix' mode, combines dense half-beat syncopations (คร่อมจังหวะ) with musical breather & half-time breaks!
 */
export function generateBeatChart(
  durationSec: number,
  bpm: BpmOption | number,
  density: PoseDensity = 'fast',
  beatOffsetSec = 0,
  beatTimes?: number[]
): BeatNote[] {
  const beatDur = 60 / bpm;
  const endTime = Math.max(8, durationSec - 0.6);

  // Resolve any integer or fractional beatIndex (e.g. 13.5 for syncopation) to exact song time!
  // Uses real DP-tracked beatTimes for custom MP3s (zero drift!) or exact beatDur grid for synth.
  const resolveBeatTime = (beatIndex: number): number => {
    if (beatTimes && beatTimes.length >= 2) {
      const baseIdx = Math.floor(beatIndex);
      const frac = beatIndex - baseIdx;
      if (baseIdx >= 0 && baseIdx < beatTimes.length) {
        const t0 = beatTimes[baseIdx];
        if (frac < 1e-4) return t0;
        const t1 =
          baseIdx + 1 < beatTimes.length
            ? beatTimes[baseIdx + 1]
            : t0 + beatDur;
        return t0 + frac * (t1 - t0);
      }
      if (baseIdx >= beatTimes.length) {
        const last = beatTimes[beatTimes.length - 1];
        return last + (beatIndex - (beatTimes.length - 1)) * beatDur;
      }
    }
    return beatOffsetSec + beatIndex * beatDur;
  };

  const sequencePool: PoseId[] = [
    'hands_up',
    't_pose',
    'disco_right',
    'left_dab',
    'squat',
    'right_dab',
    'disco_left',
    'star_jump'
  ];

  // Snappy upper-body poses ideal for rapid half-beat syncopated transitions
  const snappyArmPool: PoseId[] = [
    'hands_up',
    't_pose',
    'left_dab',
    'right_dab',
    'disco_right',
    'disco_left',
    'star_jump'
  ];

  const comboFollowUps: Partial<Record<PoseId, PoseId[]>> = {
    left_dab: ['right_dab', 'hands_up', 'disco_right'],
    right_dab: ['left_dab', 'star_jump', 'disco_left'],
    disco_right: ['disco_left', 'hands_up', 't_pose'],
    disco_left: ['disco_right', 'star_jump', 't_pose'],
    squat: ['hands_up', 'star_jump', 't_pose'],
    t_pose: ['hands_up', 'star_jump', 'left_dab', 'right_dab'],
    hands_up: ['t_pose', 'disco_right', 'disco_left', 'star_jump']
  };

  const notes: BeatNote[] = [];
  let prevPose: PoseId | null = null as PoseId | null;
  let id = 1;

  const pickPose = (allowSquat: boolean, preferCombo: boolean): PoseId => {
    const pool = allowSquat ? sequencePool : snappyArmPool;
    const followUps: PoseId[] | undefined = prevPose ? comboFollowUps[prevPose] : undefined;
    let candidate: PoseId;

    if (followUps && followUps.length > 0 && preferCombo && Math.random() < 0.55) {
      const validFollowUps = allowSquat
        ? followUps
        : followUps.filter((p) => p !== 'squat');
      candidate =
        validFollowUps.length > 0
          ? validFollowUps[Math.floor(Math.random() * validFollowUps.length)]
          : pool[Math.floor(Math.random() * pool.length)];
    } else {
      candidate = pool[Math.floor(Math.random() * pool.length)];
    }

    if (prevPose !== null && candidate === prevPose) {
      const nextIdx: number =
        (pool.indexOf(candidate) + 1 + Math.floor(Math.random() * 3)) % pool.length;
      candidate = pool[nextIdx];
    }
    prevPose = candidate;
    return candidate;
  };

  if (density === 'remix') {
    // Special Mode: Bar-by-bar dynamic arrangement with syncopation (.5 beats) + breather/half-time breaks!
    const maxBar = Math.ceil((endTime - beatOffsetSec) / (beatDur * 4)) + 2;

    for (let bar = 1; bar <= maxBar; bar++) {
      const section = getRemixSectionForBar(bar);
      const slotInCycle = (bar - 1) % 8;
      let offsets: number[] = [];

      switch (section) {
        case 'groove':
          offsets = slotInCycle === 0 ? [0, 2] : [0, 2, 3.5];
          break;
        case 'syncopate':
          offsets =
            slotInCycle === 2
              ? [0, 1, 1.5, 2.5, 3]
              : [0, 0.5, 1.5, 2.5, 3.5];
          break;
        case 'breathe':
          offsets = [];
          break;
        case 'drop':
          offsets =
            slotInCycle === 5
              ? [0, 0.5, 1, 2, 2.5, 3, 3.5]
              : [0, 1, 1.5, 2, 2.5, 3.5];
          break;
        case 'halftime':
          offsets = [0];
          break;
      }

      for (let i = 0; i < offsets.length; i++) {
        const offsetInBar = offsets[i];
        const beatIndex = bar * 4 + offsetInBar;
        const hitTime = resolveBeatTime(beatIndex);
        if (hitTime > endTime) break;

        const isSyncopated = Math.abs(offsetInBar % 1) > 0.01;
        const gapFromPrev = i > 0 ? offsetInBar - offsets[i - 1] : 2;
        const allowSquat = !isSyncopated && gapFromPrev >= 1.5;
        const poseId = pickPose(allowSquat, true);

        notes.push({
          id: id++,
          poseId,
          hitTime,
          beatIndex,
          isSyncopated,
          section,
          evaluatedP1: false,
          evaluatedP2: false,
          peakScoreP1: 0,
          peakScoreP2: 0
        });
      }
    }

    return notes;
  }

  // Standard steady 4/4 modes (Normal 4B, Fast 2B, Crazy 1B)
  const beatsPerPose = beatsPerPoseForDensity(density);
  const startBeat = 4;
  let beatIndex = startBeat;

  while (true) {
    const hitTime = resolveBeatTime(beatIndex);
    if (hitTime > endTime) break;
    const poseId = pickPose(beatsPerPose >= 2, density !== 'normal');
    notes.push({
      id: id++,
      poseId,
      hitTime,
      beatIndex,
      isSyncopated: false,
      evaluatedP1: false,
      evaluatedP2: false,
      peakScoreP1: 0,
      peakScoreP2: 0
    });

    beatIndex += beatsPerPose;
  }

  return notes;
}

/**
 * Generates realistic synthetic 33-point MediaPipe landmarks for Demo / Virtual Dancer Mode
 * when no physical camera is attached. Coordinates are in raw (unmirrored) space so the
 * mirrored renderer + evaluatePose pipeline executes identically to a live webcam.
 */
export function generateVirtualPose(
  targetPose: PoseId | null,
  timeSec: number,
  screenCenterX: number, // 0.25 for P1, 0.75 for P2, 0.5 for Solo
  bpm: number,
  seed: number
): NormalizedLandmark[] {
  const beatPhase = (timeSec * (bpm / 60)) % 1;
  const bounce = Math.sin(beatPhase * Math.PI * 2) * 0.015;
  const sway = Math.sin(timeSec * 2.1 + seed) * 0.012;

  // Work in mirrored screen coords first, then flip X back to raw MediaPipe space at the end
  const cx = screenCenterX + sway;
  const isSquat = targetPose === 'squat';
  const hipY = (isSquat ? 0.64 : 0.55) + bounce;
  const shoulderY = hipY - 0.21;
  const headY = shoulderY - 0.095;
  const sW = 0.075;
  const hW = 0.052;

  const lShoulder = { x: cx - sW, y: shoulderY };
  const rShoulder = { x: cx + sW, y: shoulderY };
  const lHip = { x: cx - hW, y: hipY };
  const rHip = { x: cx + hW, y: hipY };

  // Default relaxed dance groove arms
  let lElbow = { x: lShoulder.x - 0.045, y: lShoulder.y + 0.095 };
  let lWrist = { x: lShoulder.x - 0.06, y: lShoulder.y + 0.17 };
  let rElbow = { x: rShoulder.x + 0.045, y: rShoulder.y + 0.095 };
  let rWrist = { x: rShoulder.x + 0.06, y: rShoulder.y + 0.17 };

  let lKnee = { x: lHip.x - 0.01, y: hipY + 0.17 };
  let rKnee = { x: rHip.x + 0.01, y: hipY + 0.17 };
  let lAnkle = { x: lHip.x - 0.015, y: hipY + 0.33 };
  let rAnkle = { x: rHip.x + 0.015, y: hipY + 0.33 };

  // Add subtle realism jitter so P1 and P2 get varied PERFECT / GOOD scores
  const wobble = Math.sin(timeSec * 3.7 + seed * 3.1) * 0.015;

  switch (targetPose) {
    case 'hands_up':
      lElbow = { x: lShoulder.x - 0.035, y: lShoulder.y - 0.095 };
      lWrist = { x: lShoulder.x - 0.055 + wobble, y: lShoulder.y - 0.2 };
      rElbow = { x: rShoulder.x + 0.035, y: rShoulder.y - 0.095 };
      rWrist = { x: rShoulder.x + 0.055 - wobble, y: rShoulder.y - 0.2 };
      break;
    case 't_pose':
      lElbow = { x: lShoulder.x - 0.1, y: lShoulder.y + wobble * 0.5 };
      lWrist = { x: lShoulder.x - 0.19, y: lShoulder.y + wobble };
      rElbow = { x: rShoulder.x + 0.1, y: rShoulder.y - wobble * 0.5 };
      rWrist = { x: rShoulder.x + 0.19, y: rShoulder.y - wobble };
      break;
    case 'left_dab':
      lElbow = { x: lShoulder.x - 0.085, y: lShoulder.y - 0.055 };
      lWrist = { x: lShoulder.x - 0.17, y: lShoulder.y - 0.11 };
      rElbow = { x: rShoulder.x - 0.03, y: rShoulder.y - 0.02 };
      rWrist = { x: cx - 0.055, y: headY + 0.025 };
      break;
    case 'right_dab':
      rElbow = { x: rShoulder.x + 0.085, y: rShoulder.y - 0.055 };
      rWrist = { x: rShoulder.x + 0.17, y: rShoulder.y - 0.11 };
      lElbow = { x: lShoulder.x + 0.03, y: lShoulder.y - 0.02 };
      lWrist = { x: cx + 0.055, y: headY + 0.025 };
      break;
    case 'squat':
      lKnee = { x: lHip.x - 0.065, y: hipY + 0.085 };
      rKnee = { x: rHip.x + 0.065, y: hipY + 0.085 };
      lAnkle = { x: lHip.x - 0.045, y: hipY + 0.23 };
      rAnkle = { x: rHip.x + 0.045, y: hipY + 0.23 };
      lElbow = { x: lShoulder.x - 0.06, y: lShoulder.y + 0.03 };
      lWrist = { x: lShoulder.x - 0.09, y: lShoulder.y + 0.01 };
      rElbow = { x: rShoulder.x + 0.06, y: rShoulder.y + 0.03 };
      rWrist = { x: rShoulder.x + 0.09, y: rShoulder.y + 0.01 };
      break;
    case 'disco_right':
      rElbow = { x: rShoulder.x + 0.065, y: rShoulder.y - 0.08 };
      rWrist = { x: rShoulder.x + 0.125, y: rShoulder.y - 0.175 };
      lElbow = { x: lShoulder.x - 0.06, y: lShoulder.y + 0.085 };
      lWrist = { x: lHip.x - 0.01, y: lHip.y - 0.01 };
      break;
    case 'disco_left':
      lElbow = { x: lShoulder.x - 0.065, y: lShoulder.y - 0.08 };
      lWrist = { x: lShoulder.x - 0.125, y: lShoulder.y - 0.175 };
      rElbow = { x: rShoulder.x + 0.06, y: rShoulder.y + 0.085 };
      rWrist = { x: rHip.x + 0.01, y: rHip.y - 0.01 };
      break;
    case 'star_jump':
      lElbow = { x: lShoulder.x - 0.075, y: lShoulder.y - 0.075 };
      lWrist = { x: lShoulder.x - 0.145, y: lShoulder.y - 0.15 };
      rElbow = { x: rShoulder.x + 0.075, y: rShoulder.y - 0.075 };
      rWrist = { x: rShoulder.x + 0.145, y: rShoulder.y - 0.15 };
      lKnee = { x: lHip.x - 0.055, y: hipY + 0.16 };
      rKnee = { x: rHip.x + 0.055, y: hipY + 0.16 };
      lAnkle = { x: lHip.x - 0.11, y: hipY + 0.31 };
      rAnkle = { x: rHip.x + 0.11, y: hipY + 0.31 };
      break;
    default:
      // Idle dancing groove
      lWrist = {
        x: lShoulder.x - 0.07,
        y: lShoulder.y + 0.06 + Math.sin(timeSec * 6 + seed) * 0.05
      };
      rWrist = {
        x: rShoulder.x + 0.07,
        y: rShoulder.y + 0.06 + Math.cos(timeSec * 6 + seed) * 0.05
      };
      break;
  }

  const landmarks: NormalizedLandmark[] = Array.from({ length: 33 }, () => ({
    x: 1 - cx,
    y: headY,
    z: 0,
    visibility: 0.98
  }));

  const setPt = (idx: number, pt: { x: number; y: number }) => {
    landmarks[idx] = { x: 1 - pt.x, y: pt.y, z: 0, visibility: 0.99 };
  };

  setPt(0, { x: cx, y: headY });
  setPt(7, { x: cx - 0.028, y: headY });
  setPt(8, { x: cx + 0.028, y: headY });
  setPt(11, lShoulder);
  setPt(12, rShoulder);
  setPt(13, lElbow);
  setPt(14, rElbow);
  setPt(15, lWrist);
  setPt(16, rWrist);
  setPt(23, lHip);
  setPt(24, rHip);
  setPt(25, lKnee);
  setPt(26, rKnee);
  setPt(27, lAnkle);
  setPt(28, rAnkle);

  return landmarks;
}
