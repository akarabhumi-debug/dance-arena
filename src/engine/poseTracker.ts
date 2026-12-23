import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { GameMode, NormalizedLandmark } from '../types/game';

function resolveLocalAsset(relativePath: string): string {
  const base = import.meta.env.BASE_URL || './';
  const baseUrl = new URL(base, window.location.href);
  return new URL(relativePath, baseUrl).href;
}

const CDN_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

export interface ZonePoses {
  p1: NormalizedLandmark[] | null;
  p2: NormalizedLandmark[] | null;
}

export class PoseTracker {
  private landmarker: PoseLandmarker | null = null;
  private initializing: Promise<void> | null = null;
  private currentNumPoses = 2;
  private lastVideoTime = -1;
  private lastDetectMs = 0;
  private lastTimestampMs = 0;
  private updatingOptions = false;
  private consecutiveErrors = 0;
  private ready = false;
  private errorMessage: string | null = null;

  public isReady(): boolean {
    return this.ready;
  }

  public getError(): string | null {
    return this.errorMessage;
  }

  public resetVideoState(): void {
    this.lastVideoTime = -1;
    this.lastDetectMs = 0;
  }

  public async init(numPoses: 1 | 2 = 2): Promise<void> {
    if (this.landmarker && this.currentNumPoses === numPoses) {
      return;
    }
    if (this.initializing) {
      await this.initializing;
      if (this.landmarker && this.currentNumPoses === numPoses) return;
    }

    this.currentNumPoses = numPoses;
    this.initializing = this.loadModel(numPoses);
    try {
      await this.initializing;
    } finally {
      this.initializing = null;
    }
  }

  private async loadModel(numPoses: 1 | 2, forceCpu = false): Promise<void> {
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

      const createWith = (delegate: 'GPU' | 'CPU') =>
        PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath,
            delegate
          },
          runningMode: 'VIDEO',
          numPoses,
          minPoseDetectionConfidence: 0.35,
          minPosePresenceConfidence: 0.35,
          minTrackingConfidence: 0.35
        });

      if (forceCpu) {
        this.landmarker = await createWith('CPU');
      } else {
        try {
          this.landmarker = await createWith('GPU');
        } catch {
          // Fallback to CPU delegate when WebGL / GPU acceleration is unavailable
          this.landmarker = await createWith('CPU');
        }
      }

      this.consecutiveErrors = 0;
      this.lastVideoTime = -1;
      this.lastDetectMs = 0;
      this.ready = true;
    } catch (err) {
      this.ready = false;
      this.errorMessage = err instanceof Error ? err.message : 'Failed to initialize pose tracking';
      throw err;
    }
  }

  private async resolveModelPath(): Promise<string> {
    const localModelUrl = resolveLocalAsset('models/pose_landmarker_lite.task');
    try {
      const res = await fetch(localModelUrl, { method: 'HEAD' });
      if (res.ok) return localModelUrl;
    } catch {
      // Fallback below
    }
    return CDN_MODEL_URL;
  }

  public async setMode(mode: GameMode): Promise<void> {
    const targetPoses: 1 | 2 = mode === 'solo' ? 1 : 2;
    if (!this.landmarker || !this.ready) return;
    if (this.currentNumPoses === targetPoses) return;
    this.updatingOptions = true;
    try {
      this.currentNumPoses = targetPoses;
      await this.landmarker.setOptions({ numPoses: targetPoses });
    } catch {
      // Ignore transient setOptions errors
    } finally {
      this.updatingOptions = false;
    }
  }

  public detect(video: HTMLVideoElement, timestampMs: number, mode: GameMode): ZonePoses | null {
    if (!this.landmarker || !this.ready || this.updatingOptions) return null;
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return null;

    // Run on every new video frame, OR at ~30fps even if a camera/browser stalls video.currentTime
    const frameChanged = video.currentTime !== this.lastVideoTime;
    if (!frameChanged && timestampMs - this.lastDetectMs < 33) return null;
    this.lastVideoTime = video.currentTime;
    this.lastDetectMs = timestampMs;

    // Guarantee strictly increasing integer timestamps required by MediaPipe VIDEO mode
    const safeTs = Math.max(Math.floor(timestampMs), this.lastTimestampMs + 1);
    this.lastTimestampMs = safeTs;

    try {
      const result = this.landmarker.detectForVideo(video, safeTs);
      this.consecutiveErrors = 0;
      const rawPoses = (result.landmarks ?? []) as NormalizedLandmark[][];
      return assignPosesToZones(rawPoses, mode);
    } catch {
      this.consecutiveErrors += 1;
      // If WebGL GPU context drops after multiple frames, recover cleanly onto CPU delegate
      if (this.consecutiveErrors === 5 && !this.initializing) {
        this.ready = false;
        this.initializing = this.loadModel(this.currentNumPoses as 1 | 2, true)
          .catch(() => {
            // Keep video rendering even if pose tracker cannot recover
          })
          .finally(() => {
            this.initializing = null;
          });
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
    this.ready = false;
  }
}

function computeMirroredTorsoX(landmarks: NormalizedLandmark[]): number {
  const idxs = [11, 12, 23, 24];
  let sum = 0;
  let count = 0;
  for (const idx of idxs) {
    const lm = landmarks[idx];
    if (lm) {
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
    // Pick pose closest to center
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

  // If 2 people are standing close enough that both landed on one side, split left/right cleanly
  if (annotated.length >= 2 && (!p1 || !p2)) {
    const sorted = [...annotated].sort((a, b) => a.cx - b.cx);
    if (sorted[sorted.length - 1].cx - sorted[0].cx > 0.15) {
      p1 = sorted[0].pose;
      p2 = sorted[sorted.length - 1].pose;
    }
  }

  return { p1, p2 };
}
