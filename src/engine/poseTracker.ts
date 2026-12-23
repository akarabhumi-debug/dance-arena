import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { GameMode, NormalizedLandmark } from '../types/game';

function resolveLocalAsset(relativePath: string): string {
  const base = import.meta.env.BASE_URL || './';
  const baseUrl = new URL(base, window.location.href);
  return new URL(relativePath, baseUrl).href;
}

const CDN_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

export type TrackerDelegate = 'GPU' | 'CPU';

export interface ZonePoses {
  p1: NormalizedLandmark[] | null;
  p2: NormalizedLandmark[] | null;
}

export interface TrackerDiagnostics {
  delegate: TrackerDelegate;
  switching: boolean;
  lastInferenceMs: number;
  rawPoseCount: number;
}

const POSE_HOLD_MS = 320; // Keep last valid pose briefly to eliminate single-frame flicker
const SMOOTH_ALPHA = 0.6; // Responsive EMA smoothing for silky 60fps skeleton motion
const MAX_INPUT_DIM = 384; // BlazePose internally resizes to 256x256; 384px is sharp & 6x faster
const SLOW_GPU_MS = 130; // Auto-fallback to CPU if WebGL GPU delegate is software-emulated/slow
const SILENT_GPU_EMPTY_LIMIT = 40; // ~2.5-3s of 0 poses on live GPU -> auto-test CPU fallback

function smoothLandmarks(
  prev: NormalizedLandmark[] | null,
  next: NormalizedLandmark[]
): NormalizedLandmark[] {
  if (!prev || prev.length !== next.length) return next;
  return next.map((lm, i) => {
    const p = prev[i];
    return {
      x: p.x + (lm.x - p.x) * SMOOTH_ALPHA,
      y: p.y + (lm.y - p.y) * SMOOTH_ALPHA,
      z: p.z + (lm.z - p.z) * SMOOTH_ALPHA,
      visibility: lm.visibility ?? p.visibility
    };
  });
}

function hasHardwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(
      ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    ).toLowerCase();
    const isSoftware =
      renderer.includes('swiftshader') ||
      renderer.includes('llvmpipe') ||
      renderer.includes('software') ||
      renderer.includes('microsoft basic render');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return !isSoftware;
  } catch {
    return false;
  }
}

export class PoseTracker {
  private landmarker: PoseLandmarker | null = null;
  private initializing: Promise<void> | null = null;
  private nextDetectMs = 0;
  private lastTimestampMs = 0;
  private consecutiveErrors = 0;
  private activeDelegate: TrackerDelegate = 'GPU';
  private switching = false;
  private ready = false;
  private errorMessage: string | null = null;

  // Auto-recovery diagnostics for silent/slow GPU delegates
  private slowGpuFrames = 0;
  private emptyGpuFrames = 0;
  private everDetectedOnGpu = false;
  private autoSwitchedToCpu = false;
  private lastInferenceMs = 0;
  private lastRawPoseCount = 0;

  // Lightweight 2D canvas bridge avoids HTMLVideoElement WebGL YUV/texture bugs across browsers
  private inputCanvas: HTMLCanvasElement | null = null;
  private inputCtx: CanvasRenderingContext2D | null = null;

  // Anti-flicker pose buffers per zone
  private smoothP1: NormalizedLandmark[] | null = null;
  private smoothP2: NormalizedLandmark[] | null = null;
  private lastP1SeenMs = 0;
  private lastP2SeenMs = 0;

  public isReady(): boolean {
    return this.ready;
  }

  public getDelegate(): TrackerDelegate {
    return this.activeDelegate;
  }

  public getDiagnostics(): TrackerDiagnostics {
    return {
      delegate: this.activeDelegate,
      switching: this.switching,
      lastInferenceMs: this.lastInferenceMs,
      rawPoseCount: this.lastRawPoseCount
    };
  }

  public getError(): string | null {
    return this.errorMessage;
  }

  public resetVideoState(): void {
    this.nextDetectMs = 0;
    this.smoothP1 = null;
    this.smoothP2 = null;
    this.slowGpuFrames = 0;
    this.emptyGpuFrames = 0;
  }

  public async init(preferredDelegate: TrackerDelegate = 'GPU'): Promise<void> {
    if (this.landmarker && this.ready) {
      return;
    }
    if (this.initializing) {
      await this.initializing;
      return;
    }

    const useCpu = preferredDelegate === 'CPU' || !hasHardwareWebGL();
    this.initializing = this.loadModel(useCpu);
    try {
      await this.initializing;
    } finally {
      this.initializing = null;
    }
  }

  public async switchDelegate(target: TrackerDelegate): Promise<void> {
    if (this.switching) return;
    if (this.ready && this.activeDelegate === target) return;
    this.autoSwitchedToCpu = target === 'CPU';
    this.switching = true;
    this.ready = false;
    try {
      await this.loadModel(target === 'CPU');
    } finally {
      this.switching = false;
    }
  }

  private async loadModel(forceCpu = false): Promise<void> {
    this.errorMessage = null;
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore close error
      }
      this.landmarker = null;
    }

    try {
      const wasmRoot = resolveLocalAsset('mediapipe/wasm').replace(/\/$/, '');
      const vision = await FilesetResolver.forVisionTasks(wasmRoot);
      const modelAssetPath = await this.resolveModelPath();

      // Always keep numPoses: 2 and filter Solo vs 2P in JS — avoids setOptions graph-rebuild bugs
      const createWith = (delegate: TrackerDelegate) =>
        PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath,
            delegate
          },
          runningMode: 'VIDEO',
          numPoses: 2,
          minPoseDetectionConfidence: 0.2,
          minPosePresenceConfidence: 0.2,
          minTrackingConfidence: 0.2
        });

      if (forceCpu) {
        this.landmarker = await createWith('CPU');
        this.activeDelegate = 'CPU';
      } else {
        try {
          this.landmarker = await createWith('GPU');
          this.activeDelegate = 'GPU';
        } catch {
          this.landmarker = await createWith('CPU');
          this.activeDelegate = 'CPU';
        }
      }

      this.consecutiveErrors = 0;
      this.slowGpuFrames = 0;
      this.emptyGpuFrames = 0;
      this.nextDetectMs = 0;
      this.ready = true;
    } catch (err) {
      this.ready = false;
      this.errorMessage = err instanceof Error ? err.message : 'Failed to initialize pose tracking';
      throw err;
    }
  }

  private async resolveModelPath(): Promise<string> {
    const localModelUrl = resolveLocalAsset('models/pose_landmarker_full.task');
    try {
      const res = await fetch(localModelUrl, { method: 'HEAD' });
      if (res.ok) return localModelUrl;
    } catch {
      // Fallback below
    }
    return CDN_MODEL_URL;
  }

  public setMode(mode: GameMode): void {
    // Never call landmarker.setOptions() on live VIDEO graph (can break tracking in some browsers).
    // Instead keep numPoses: 2 and cleanly clear P2 buffer when entering solo mode.
    if (mode === 'solo') {
      this.smoothP2 = null;
    }
  }

  private prepareInputFrame(video: HTMLVideoElement): HTMLCanvasElement | null {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (vw === 0 || vh === 0) return null;

    const scale = Math.min(1, MAX_INPUT_DIM / Math.max(vw, vh));
    const cw = Math.max(64, Math.round(vw * scale));
    const ch = Math.max(64, Math.round(vh * scale));

    if (!this.inputCanvas) {
      this.inputCanvas = document.createElement('canvas');
      this.inputCtx = this.inputCanvas.getContext('2d');
    }
    if (!this.inputCtx) return null;

    if (this.inputCanvas.width !== cw || this.inputCanvas.height !== ch) {
      this.inputCanvas.width = cw;
      this.inputCanvas.height = ch;
    }
    this.inputCtx.drawImage(video, 0, 0, cw, ch);
    return this.inputCanvas;
  }

  private triggerAutoCpuFallback(): void {
    if (this.autoSwitchedToCpu || this.activeDelegate === 'CPU' || this.switching || this.initializing) {
      return;
    }
    this.autoSwitchedToCpu = true;
    this.switching = true;
    this.ready = false;
    this.initializing = this.loadModel(true)
      .catch(() => {
        // Keep video rendering even if CPU fallback fails
      })
      .finally(() => {
        this.switching = false;
        this.initializing = null;
      });
  }

  public detect(video: HTMLVideoElement, timestampMs: number, mode: GameMode): ZonePoses | null {
    if (!this.landmarker || !this.ready || this.switching) return null;
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return null;

    // Adaptive pacing keeps UI & 60fps canvas buttery-smooth on every device
    if (timestampMs < this.nextDetectMs) {
      return null;
    }

    const frameCanvas = this.prepareInputFrame(video);
    if (!frameCanvas) return null;

    // Guarantee strictly increasing integer timestamps required by MediaPipe VIDEO mode
    const safeTs = Math.max(Math.floor(timestampMs), this.lastTimestampMs + 1);
    this.lastTimestampMs = safeTs;

    try {
      const t0 = performance.now();
      const result = this.landmarker.detectForVideo(frameCanvas, safeTs);
      const elapsedMs = performance.now() - t0;
      this.lastInferenceMs = Math.round(elapsedMs);
      this.nextDetectMs = timestampMs + Math.max(28, Math.min(260, elapsedMs * 1.45));
      this.consecutiveErrors = 0;

      const rawPoses = (result.landmarks ?? []) as NormalizedLandmark[][];
      this.lastRawPoseCount = rawPoses.length;

      // Self-heal if WebGL GPU delegate is software-emulated (very slow) OR silently returns 0 poses
      if (this.activeDelegate === 'GPU' && !this.autoSwitchedToCpu) {
        if (elapsedMs > 400) {
          this.triggerAutoCpuFallback();
          return null;
        }
        if (elapsedMs > SLOW_GPU_MS) {
          this.slowGpuFrames += 1;
          if (this.slowGpuFrames >= 2) {
            this.triggerAutoCpuFallback();
            return null;
          }
        } else {
          this.slowGpuFrames = 0;
        }

        if (rawPoses.length > 0) {
          this.everDetectedOnGpu = true;
          this.emptyGpuFrames = 0;
        } else if (!this.everDetectedOnGpu) {
          this.emptyGpuFrames += 1;
          if (this.emptyGpuFrames >= SILENT_GPU_EMPTY_LIMIT) {
            this.triggerAutoCpuFallback();
            return null;
          }
        }
      }

      const assigned = assignPosesToZones(rawPoses, mode);

      // Smooth & hold poses across brief dropouts so skeletons stay rock-solid
      if (assigned.p1) {
        this.smoothP1 = smoothLandmarks(this.smoothP1, assigned.p1);
        this.lastP1SeenMs = timestampMs;
      } else if (rawPoses.length === 1 && assigned.p2) {
        this.smoothP1 = null;
      } else if (timestampMs - this.lastP1SeenMs > POSE_HOLD_MS) {
        this.smoothP1 = null;
      }

      if (mode === '2p' && assigned.p2) {
        this.smoothP2 = smoothLandmarks(this.smoothP2, assigned.p2);
        this.lastP2SeenMs = timestampMs;
      } else if (mode === 'solo' || (rawPoses.length === 1 && assigned.p1)) {
        this.smoothP2 = null;
      } else if (timestampMs - this.lastP2SeenMs > POSE_HOLD_MS) {
        this.smoothP2 = null;
      }

      return {
        p1: this.smoothP1,
        p2: mode === '2p' ? this.smoothP2 : null
      };
    } catch {
      this.consecutiveErrors += 1;
      if (this.consecutiveErrors >= 2 && this.activeDelegate === 'GPU') {
        this.triggerAutoCpuFallback();
      }
      return null;
    }
  }

  public dispose(): void {
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore close errors
      }
      this.landmarker = null;
    }
    this.inputCanvas = null;
    this.inputCtx = null;
    this.ready = false;
  }
}

function computeMirroredTorsoX(landmarks: NormalizedLandmark[]): number {
  const idxs = [0, 11, 12, 23, 24];
  let sum = 0;
  let count = 0;
  for (const idx of idxs) {
    const lm = landmarks[idx];
    if (lm && (lm.visibility === undefined || lm.visibility > 0.15)) {
      sum += 1 - lm.x;
      count++;
    }
  }
  return count > 0 ? sum / count : 0.5;
}

export function assignPosesToZones(
  poses: NormalizedLandmark[][],
  mode: GameMode
): ZonePoses {
  if (poses.length === 0) {
    return { p1: null, p2: null };
  }

  if (mode === 'solo') {
    let best = poses[0];
    let bestDist = Math.abs(computeMirroredTorsoX(best) - 0.5);
    for (let i = 1; i < poses.length; i++) {
      const d = Math.abs(computeMirroredTorsoX(poses[i]) - 0.5);
      if (d < bestDist) {
        best = poses[i];
        bestDist = d;
      }
    }
    return { p1: best, p2: null };
  }

  const annotated = poses.map((pose) => ({
    pose,
    cx: computeMirroredTorsoX(pose)
  }));

  let p1: NormalizedLandmark[] | null = null;
  let p2: NormalizedLandmark[] | null = null;

  const leftCandidates = annotated
    .filter((a) => a.cx < 0.5)
    .sort((a, b) => Math.abs(a.cx - 0.25) - Math.abs(b.cx - 0.25));
  const rightCandidates = annotated
    .filter((a) => a.cx >= 0.5)
    .sort((a, b) => Math.abs(a.cx - 0.75) - Math.abs(b.cx - 0.75));

  if (leftCandidates.length > 0) p1 = leftCandidates[0].pose;
  if (rightCandidates.length > 0) p2 = rightCandidates[0].pose;

  // If 2 people stand slightly off-center on the same half, split left/right cleanly
  if (annotated.length >= 2 && (!p1 || !p2)) {
    const sorted = [...annotated].sort((a, b) => a.cx - b.cx);
    if (sorted[sorted.length - 1].cx - sorted[0].cx > 0.12) {
      p1 = sorted[0].pose;
      p2 = sorted[sorted.length - 1].pose;
    }
  }

  return { p1, p2 };
}
