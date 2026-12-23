import type {
  FloatingEffect,
  GameMode,
  NormalizedLandmark,
  PlayerId,
  PlayerStats,
  PoseId
} from '../types/game';

// Core body skeleton connections: shoulders, elbows, wrists, hips, knees, ankles
const SKELETON_EDGES: Array<[number, number]> = [
  [11, 12], // shoulders
  [11, 23], // left torso
  [12, 24], // right torso
  [23, 24], // hips
  [11, 13], // left upper arm
  [13, 15], // left forearm
  [12, 14], // right upper arm
  [14, 16], // right forearm
  [23, 25], // left thigh
  [25, 27], // left shin
  [24, 26], // right thigh
  [26, 28] // right shin
];

const KEY_JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

export interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  video: HTMLVideoElement | null;
  demoMode: boolean;
  mirror?: boolean;
  mode: GameMode;
  p1Pose: NormalizedLandmark[] | null;
  p2Pose: NormalizedLandmark[] | null;
  p1Stats: PlayerStats;
  p2Stats: PlayerStats;
  targetPoseId?: PoseId | null;
  showPoseGuide?: boolean;
  effects: FloatingEffect[];
  particles: SparkParticle[];
  beatPulse: number;
  visualizerBars: number[];
  flashAlpha: number;
  isPlaying: boolean;
  nowMs: number;
}

export function renderArenaFrame(params: RenderFrameParams): void {
  const {
    ctx,
    width,
    height,
    video,
    demoMode,
    mirror = true,
    mode,
    p1Pose,
    p2Pose,
    p1Stats,
    p2Stats,
    targetPoseId = null,
    showPoseGuide = true,
    effects,
    particles,
    beatPulse,
    visualizerBars,
    flashAlpha,
    isPlaying,
    nowMs
  } = params;

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // 1. Draw Webcam Feed (mirrored for front selfie cam, unmirrored for rear cam) OR Neon Synthwave Virtual Stage
  let videoRect = { dx: 0, dy: 0, dw: width, dh: height };
  if (!demoMode && video && video.readyState >= 2 && video.videoWidth > 0) {
    videoRect = drawVideoCover(ctx, video, width, height, mirror);
    // Subtle dark arcade vignette so neon skeletons pop sharply
    const vignette = ctx.createRadialGradient(
      width / 2,
      height / 2,
      height * 0.25,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72
    );
    vignette.addColorStop(0, 'rgba(6, 3, 18, 0.14)');
    vignette.addColorStop(1, 'rgba(6, 3, 18, 0.56)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  } else {
    drawSynthwaveDemoStage(ctx, width, height, mode, beatPulse, nowMs);
  }

  // 2. Draw Dual-Zone Colored Lighting & Center Laser Divider
  drawZoneLighting(ctx, width, height, mode, beatPulse, p1Stats, p2Stats);

  // 3. Draw Bottom Reactive Audio Equalizer Bars
  if (isPlaying) {
    drawVisualizer(ctx, width, height, visualizerBars, mode);
  }

  // 4. Draw Subtle Dotted Hologram Target Arm Guide + Glowing Neon Skeleton Overlays
  const skeletonMirror = demoMode ? true : mirror;
  if (isPlaying && showPoseGuide && targetPoseId) {
    if (p1Pose) {
      drawPoseGuide(ctx, p1Pose, videoRect, targetPoseId, p1Stats.liveMatch, beatPulse, skeletonMirror);
    }
    if (mode === '2p' && p2Pose) {
      drawPoseGuide(ctx, p2Pose, videoRect, targetPoseId, p2Stats.liveMatch, beatPulse, skeletonMirror);
    }
  }
  if (p1Pose) {
    drawNeonSkeleton(ctx, p1Pose, videoRect, '#00f5ff', p1Stats, isPlaying, beatPulse, skeletonMirror);
  }
  if (mode === '2p' && p2Pose) {
    drawNeonSkeleton(ctx, p2Pose, videoRect, '#ff00aa', p2Stats, isPlaying, beatPulse, skeletonMirror);
  }

  // 5. Draw Zone Presence Badges when a player hasn't stepped in yet
  drawZoneStatusBadges(ctx, width, height, mode, Boolean(p1Pose), Boolean(p2Pose), isPlaying);

  // 6. Draw Sparks & Particles
  drawParticles(ctx, particles);

  // 7. Draw Floating Hit Effects (PERFECT! +200, GOOD! +100, MISS)
  drawFloatingEffects(ctx, width, height, effects, nowMs);

  // 8. Camera Shutter Flash when auto-capturing a funny snapshot
  if (flashAlpha > 0.01) {
    ctx.fillStyle = `rgba(255, 255, 255, ${flashAlpha * 0.55})`;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = `rgba(255, 230, 0, ${flashAlpha})`;
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, width - 10, height - 10);
  }

  ctx.restore();
}

interface VideoRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

function drawVideoCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  width: number,
  height: number,
  mirror: boolean
): VideoRect {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const scale = Math.max(width / vw, height / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = (width - dw) / 2;
  const dy = (height - dh) / 2;

  ctx.save();
  if (mirror) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, dx, dy, dw, dh);
  ctx.restore();

  return { dx, dy, dw, dh };
}

function drawSynthwaveDemoStage(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: GameMode,
  beatPulse: number,
  nowMs: number
) {
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#070316');
  bg.addColorStop(0.58, '#13072b');
  bg.addColorStop(1, '#1e0836');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Spotlights pulsing with beat
  const pulseR = height * (0.45 + beatPulse * 0.14);
  if (mode === '2p') {
    const g1 = ctx.createRadialGradient(width * 0.25, height * 0.35, 10, width * 0.25, height * 0.35, pulseR);
    g1.addColorStop(0, `rgba(0, 245, 255, ${0.22 + beatPulse * 0.14})`);
    g1.addColorStop(1, 'rgba(0, 245, 255, 0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, width / 2, height);

    const g2 = ctx.createRadialGradient(width * 0.75, height * 0.35, 10, width * 0.75, height * 0.35, pulseR);
    g2.addColorStop(0, `rgba(255, 0, 170, ${0.22 + beatPulse * 0.14})`);
    g2.addColorStop(1, 'rgba(255, 0, 170, 0)');
    ctx.fillStyle = g2;
    ctx.fillRect(width / 2, 0, width / 2, height);
  } else {
    const gSolo = ctx.createRadialGradient(width * 0.5, height * 0.38, 10, width * 0.5, height * 0.38, pulseR * 1.2);
    gSolo.addColorStop(0, `rgba(0, 245, 255, ${0.24 + beatPulse * 0.14})`);
    gSolo.addColorStop(1, 'rgba(0, 245, 255, 0)');
    ctx.fillStyle = gSolo;
    ctx.fillRect(0, 0, width, height);
  }

  // Retro perspective cyber-floor grid
  const horizonY = height * 0.64;
  ctx.save();
  ctx.strokeStyle = `rgba(0, 245, 255, ${0.18 + beatPulse * 0.15})`;
  ctx.lineWidth = 1.25;

  // Horizontal scrolling lines
  const speed = (nowMs * 0.0005) % 1;
  for (let i = 0; i < 10; i++) {
    const t = ((i + speed) / 10) ** 1.8;
    const y = horizonY + t * (height - horizonY);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Perspective vertical rays
  const rayCount = 14;
  for (let i = -rayCount / 2; i <= rayCount / 2; i++) {
    const topX = width / 2 + i * (width / 18);
    const botX = width / 2 + i * (width / 5.5);
    ctx.beginPath();
    ctx.moveTo(topX, horizonY);
    ctx.lineTo(botX, height);
    ctx.stroke();
  }
  ctx.restore();
}

function drawZoneLighting(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: GameMode,
  beatPulse: number,
  p1: PlayerStats,
  p2: PlayerStats
) {
  ctx.save();
  if (mode === '2p') {
    // Left Cyan Zone edge aura
    const leftGrad = ctx.createLinearGradient(0, 0, width * 0.16, 0);
    leftGrad.addColorStop(0, `rgba(0, 245, 255, ${0.2 + beatPulse * 0.15 + (p1.combo >= 3 ? 0.12 : 0)})`);
    leftGrad.addColorStop(1, 'rgba(0, 245, 255, 0)');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(0, 0, width * 0.16, height);

    // Right Magenta Zone edge aura
    const rightGrad = ctx.createLinearGradient(width, 0, width * 0.84, 0);
    rightGrad.addColorStop(0, `rgba(255, 0, 170, ${0.2 + beatPulse * 0.15 + (p2.combo >= 3 ? 0.12 : 0)})`);
    rightGrad.addColorStop(1, 'rgba(255, 0, 170, 0)');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(width * 0.84, 0, width * 0.16, height);

    // Pulsing center laser beam divider
    const midX = width / 2;
    const beamGrad = ctx.createLinearGradient(midX, 0, midX, height);
    beamGrad.addColorStop(0, '#00f5ff');
    beamGrad.addColorStop(0.5, '#ffffff');
    beamGrad.addColorStop(1, '#ff00aa');

    ctx.strokeStyle = beamGrad;
    ctx.lineWidth = 2.5 + beatPulse * 3;
    ctx.shadowColor = '#b84dff';
    ctx.shadowBlur = 14 + beatPulse * 14;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.moveTo(midX, 0);
    ctx.lineTo(midX, height);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;

    // Corner zone labels
    drawCornerLabel(ctx, 'P1 • CYAN ZONE', 18, 22, '#00f5ff', 'left');
    drawCornerLabel(ctx, 'P2 • MAGENTA ZONE', width - 18, 22, '#ff00aa', 'right');
  } else {
    // Full stage Cyan border glow for Solo Mode
    ctx.strokeStyle = `rgba(0, 245, 255, ${0.35 + beatPulse * 0.35})`;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, width - 4, height - 4);
    drawCornerLabel(ctx, 'SOLO PRACTICE STAGE', 18, 22, '#00f5ff', 'left');
  }
  ctx.restore();
}

function drawCornerLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  align: 'left' | 'right'
) {
  ctx.save();
  ctx.font = '700 13px Orbitron, sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawVisualizer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bars: number[],
  mode: GameMode
) {
  ctx.save();
  const barCount = bars.length;
  const barW = width / barCount;
  const maxH = height * 0.12;

  for (let i = 0; i < barCount; i++) {
    const val = bars[i];
    const h = Math.max(4, val * maxH);
    const x = i * barW + 2;
    const isRight = mode === '2p' && i >= barCount / 2;
    ctx.fillStyle = isRight ? 'rgba(255, 0, 170, 0.36)' : 'rgba(0, 245, 255, 0.36)';
    ctx.fillRect(x, height - h, Math.max(2, barW - 4), h);
  }
  ctx.restore();
}

// Target arm vectors in screen space relative to shoulder center (scaled by shoulder width)
const GUIDE_ARMS: Record<
  PoseId,
  {
    left: Array<[number, number]>;
    right: Array<[number, number]>;
  }
> = {
  hands_up: {
    left: [[-0.5, 0], [-0.92, -0.58], [-1.02, -1.32]],
    right: [[0.5, 0], [0.92, -0.58], [1.02, -1.32]]
  },
  t_pose: {
    left: [[-0.5, 0], [-1.18, 0.02], [-1.88, 0.02]],
    right: [[0.5, 0], [1.18, 0.02], [1.88, 0.02]]
  },
  left_dab: {
    left: [[-0.5, 0], [-1.15, -0.38], [-1.82, -0.78]],
    right: [[0.5, 0], [0.92, -0.18], [-0.08, -0.52]]
  },
  right_dab: {
    left: [[-0.5, 0], [-0.92, -0.18], [0.08, -0.52]],
    right: [[0.5, 0], [1.15, -0.38], [1.82, -0.78]]
  },
  squat: {
    left: [[-0.5, 0.45], [-1.05, 0.55], [-1.45, 0.35]],
    right: [[0.5, 0.45], [1.05, 0.55], [1.45, 0.35]]
  },
  disco_right: {
    left: [[-0.5, 0], [-1.05, 0.42], [-0.55, 0.92]],
    right: [[0.5, 0], [1.12, -0.55], [1.65, -1.25]]
  },
  disco_left: {
    left: [[-0.5, 0], [-1.12, -0.55], [-1.65, -1.25]],
    right: [[0.5, 0], [1.05, 0.42], [0.55, 0.92]]
  },
  star_jump: {
    left: [[-0.5, 0], [-1.1, -0.45], [-1.68, -1.05]],
    right: [[0.5, 0], [1.1, -0.45], [1.68, -1.05]]
  }
};

function drawPoseGuide(
  ctx: CanvasRenderingContext2D,
  landmarks: NormalizedLandmark[],
  videoRect: VideoRect,
  poseId: PoseId,
  liveMatch: number,
  beatPulse: number,
  mirror: boolean
) {
  const sL = landmarks[11];
  const sR = landmarks[12];
  if (!sL || !sR) return;
  if ((sL.visibility !== undefined && sL.visibility < 0.2) || (sR.visibility !== undefined && sR.visibility < 0.2)) {
    return;
  }

  const pL = {
    x: videoRect.dx + (mirror ? 1 - sL.x : sL.x) * videoRect.dw,
    y: videoRect.dy + sL.y * videoRect.dh
  };
  const pR = {
    x: videoRect.dx + (mirror ? 1 - sR.x : sR.x) * videoRect.dw,
    y: videoRect.dy + sR.y * videoRect.dh
  };

  const cx = (pL.x + pR.x) / 2;
  const cy = (pL.y + pR.y) / 2;
  const sw = Math.max(46, Math.hypot(pL.x - pR.x, pL.y - pR.y));
  const arms = GUIDE_ARMS[poseId];
  const locked = liveMatch >= 74;
  const color = locked ? '#38ef7d' : '#7ef9ff';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = locked ? 18 : 10;
  ctx.globalAlpha = locked ? 0.82 : 0.46 + beatPulse * 0.14;
  ctx.lineWidth = locked ? 4.5 : 3;
  ctx.setLineDash([8, 7]);

  const drawChain = (pts: Array<[number, number]>) => {
    ctx.beginPath();
    pts.forEach(([ox, oy], idx) => {
      const px = cx + ox * sw;
      const py = cy + oy * sw;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    // Target hand/wrist ring halo at tip
    const [tipX, tipY] = pts[pts.length - 1];
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx + tipX * sw, cy + tipY * sw, locked ? 15 : 12 + beatPulse * 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([8, 7]);
  };

  drawChain(arms.left);
  drawChain(arms.right);
  ctx.restore();
}

function drawNeonSkeleton(
  ctx: CanvasRenderingContext2D,
  landmarks: NormalizedLandmark[],
  videoRect: VideoRect,
  color: string,
  stats: PlayerStats,
  isPlaying: boolean,
  beatPulse: number,
  mirror: boolean
) {
  const toScreen = (idx: number) => {
    const lm = landmarks[idx];
    if (!lm) return null;
    if (lm.visibility !== undefined && lm.visibility < 0.15) return null;
    return {
      x: videoRect.dx + (mirror ? 1 - lm.x : lm.x) * videoRect.dw,
      y: videoRect.dy + lm.y * videoRect.dh
    };
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const comboHot = stats.combo >= 5;
  const glowColor = comboHot ? '#ffe600' : color;

  // Pass 1: Wide outer neon bloom
  ctx.strokeStyle = color;
  ctx.lineWidth = 10 + beatPulse * 3;
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = comboHot ? 26 : 18;
  ctx.globalAlpha = 0.52;
  ctx.beginPath();
  for (const [a, b] of SKELETON_EDGES) {
    const pa = toScreen(a);
    const pb = toScreen(b);
    if (pa && pb) {
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
    }
  }
  ctx.stroke();

  // Pass 2: Crisp bright inner neon tube
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3.5;
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.globalAlpha = 0.96;
  ctx.beginPath();
  for (const [a, b] of SKELETON_EDGES) {
    const pa = toScreen(a);
    const pb = toScreen(b);
    if (pa && pb) {
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
    }
  }
  ctx.stroke();

  // Glowing head halo ring
  const nose = toScreen(0);
  const sL = toScreen(11);
  const sR = toScreen(12);
  if (nose) {
    const headR = sL && sR ? Math.max(16, Math.min(44, Math.hypot(sL.x - sR.x, sL.y - sR.y) * 0.28)) : 24;
    ctx.beginPath();
    ctx.arc(nose.x, nose.y, headR, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 16;
    ctx.stroke();

    const pillY = Math.max(44, nose.y - headR - 22);
    if (isPlaying) {
      const match = stats.liveMatch;
      const badgeColor = match >= 76 ? '#38ef7d' : match >= 52 ? '#ffe600' : color;
      ctx.shadowBlur = 10;
      ctx.shadowColor = badgeColor;
      ctx.font = '800 15px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = badgeColor;
      ctx.fillText(`${match}%`, nose.x, pillY);
    } else if (stats.liveHint) {
      // Live Lobby Warm-up Pose Feedback so players can test poses BEFORE hitting START!
      ctx.shadowBlur = 14;
      ctx.shadowColor = '#38ef7d';
      ctx.font = '800 16px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#38ef7d';
      ctx.fillText(stats.liveHint, nose.x, pillY);
    }
  }

  // Glowing joint nodes (shoulders, elbows, wrists, hips, knees, ankles)
  for (const idx of KEY_JOINTS) {
    const pt = toScreen(idx);
    if (!pt) continue;
    const isExtremity = idx === 15 || idx === 16 || idx === 27 || idx === 28;
    const radius = isExtremity ? 7.5 + beatPulse * 2 : 5.5;

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = isExtremity && comboHot ? '#ffe600' : color;
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = isExtremity ? 18 : 12;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius * 0.45, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowBlur = 0;
    ctx.fill();
  }

  ctx.restore();
}

function drawZoneStatusBadges(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: GameMode,
  hasP1: boolean,
  hasP2: boolean,
  isPlaying: boolean
) {
  if (isPlaying) return;

  const drawEmptyPrompt = (cx: number, label: string, color: string) => {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(8, 6, 22, 0.78)';
    const maxBoxW = mode === '2p' ? Math.max(142, width * 0.44) : Math.max(210, width - 32);
    const boxW = Math.min(286, maxBoxW);
    const compact = boxW < 220;
    const boxH = compact ? 52 : 58;
    const cy = height * 0.44;
    ctx.fillRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH);
    ctx.font = `700 ${compact ? 11 : 15}px Orbitron, sans-serif`;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillText(label, cx, cy - 2);
    ctx.shadowBlur = 0;
    ctx.font = `600 ${compact ? 10 : 11}px Rajdhani, sans-serif`;
    ctx.fillStyle = 'rgba(230, 236, 255, 0.78)';
    ctx.fillText(compact ? 'HEAD, SHOULDERS & ARMS' : 'SHOW HEAD, SHOULDERS & ARMS', cx, cy + 16);
    ctx.restore();
  };

  if (mode === '2p') {
    if (!hasP1) drawEmptyPrompt(width * 0.25, 'P1 STEP INTO ZONE', '#00f5ff');
    if (!hasP2) drawEmptyPrompt(width * 0.75, 'P2 STEP INTO ZONE', '#ff00aa');
  } else if (!hasP1) {
    drawEmptyPrompt(width * 0.5, 'STEP INTO CAMERA FRAME', '#00f5ff');
  }
}

function drawParticles(ctx: CanvasRenderingContext2D, particles: SparkParticle[]) {
  ctx.save();
  for (const p of particles) {
    const alpha = Math.max(0, p.life / p.maxLife);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawFloatingEffects(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effects: FloatingEffect[],
  nowMs: number
) {
  const duration = 1150;
  const hitFontPx = Math.max(20, Math.min(34, Math.round(width * 0.048)));
  ctx.save();
  for (const fx of effects) {
    const age = nowMs - fx.createdAt;
    if (age < 0 || age > duration) continue;
    const progress = age / duration;
    const easeOut = 1 - Math.pow(1 - progress, 3);
    const alpha = progress < 0.7 ? 1 : 1 - (progress - 0.7) / 0.3;

    const x = fx.x * width;
    const y = fx.y * height - easeOut * 88;
    const scale = progress < 0.16 ? 0.6 + (progress / 0.16) * 0.55 : 1.15 - progress * 0.15;

    const color =
      fx.grade === 'PERFECT'
        ? '#38ef7d'
        : fx.grade === 'GOOD'
          ? '#ffe600'
          : '#ff3b6b';

    // Shockwave ring on PERFECT / GOOD
    if (fx.grade !== 'MISS' && progress < 0.45) {
      const ringProgress = progress / 0.45;
      ctx.save();
      ctx.globalAlpha = (1 - ringProgress) * 0.75;
      ctx.strokeStyle = color;
      ctx.lineWidth = 4 * (1 - ringProgress);
      ctx.beginPath();
      ctx.arc(x, fx.y * height, 24 + ringProgress * Math.min(95, width * 0.18), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';

    const mainText = fx.grade === 'MISS' ? 'MISS!' : `${fx.grade}! +${fx.points}`;
    ctx.font = `900 ${hitFontPx}px Orbitron, sans-serif`;
    ctx.shadowColor = color;
    ctx.shadowBlur = 22;
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#070415';
    ctx.strokeText(mainText, 0, 0);
    ctx.fillStyle = color;
    ctx.fillText(mainText, 0, 0);

    if (fx.combo >= 3 && fx.grade !== 'MISS') {
      ctx.font = '800 17px Orbitron, sans-serif';
      ctx.shadowColor = '#ffe600';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#ffe600';
      ctx.fillText(`🔥 ${fx.combo} COMBO!`, 0, 26);
    }

    ctx.restore();
  }
  ctx.restore();
}

/**
 * Captures a cropped snapshot of Player 1 (left half) or Player 2 (right half)
 * directly from the live neon arena canvas so their glowing skeleton is preserved!
 */
export function capturePlayerSnapshot(
  sourceCanvas: HTMLCanvasElement,
  playerId: PlayerId,
  mode: GameMode
): string {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  const cropW = mode === 'solo' ? Math.round(sw * 0.62) : Math.round(sw * 0.5);
  const cropX =
    mode === 'solo'
      ? Math.round((sw - cropW) / 2)
      : playerId === 1
        ? 0
        : Math.round(sw * 0.5);

  const outW = 360;
  const outH = Math.round((sh / cropW) * outW);
  const off = document.createElement('canvas');
  off.width = outW;
  off.height = outH;
  const octx = off.getContext('2d');
  if (!octx) return '';

  octx.drawImage(sourceCanvas, cropX, 0, cropW, sh, 0, 0, outW, outH);
  return off.toDataURL('image/jpeg', 0.86);
}
