import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Flame,
  Music,
  Play,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  SwitchCamera,
  Upload,
  User,
  Users,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { BeatBar } from './components/BeatBar';
import { PoseCoach } from './components/PoseCoach';
import { ResultsModal } from './components/ResultsModal';
import { DanceAudioEngine } from './engine/audioEngine';
import {
  capturePlayerSnapshot,
  renderArenaFrame,
  type SparkParticle
} from './engine/canvasRenderer';
import {
  beatsPerPoseForDensity,
  evaluatePose,
  FUNNY_CAPTIONS,
  generateBeatChart,
  generateVirtualPose,
  POSE_LIST,
  POSE_MAP
} from './engine/poses';
import { PoseTracker, type TrackerDelegate } from './engine/poseTracker';
import type {
  BeatNote,
  BpmOption,
  CameraStatus,
  CustomTrackInfo,
  FloatingEffect,
  GameMode,
  GamePhase,
  HitGrade,
  NormalizedLandmark,
  PlayerId,
  PlayerStats,
  PoseDensity,
  PoseId,
  SnapshotItem
} from './types/game';

const HIT_WINDOW_SEC = 0.25;
const PERFECT_THRESHOLD = 75;
const GOOD_THRESHOLD = 50;

function createInitialStats(id: PlayerId): PlayerStats {
  return {
    id,
    name: id === 1 ? 'PLAYER 1' : 'PLAYER 2',
    color: id === 1 ? '#00f5ff' : '#ff00aa',
    score: 0,
    combo: 0,
    maxCombo: 0,
    multiplier: 1,
    perfects: 0,
    goods: 0,
    misses: 0,
    liveMatch: 0,
    liveHint: '',
    detected: false
  };
}

function multiplierForCombo(combo: number): number {
  if (combo >= 10) return 4;
  if (combo >= 6) return 3;
  if (combo >= 3) return 2;
  return 1;
}

function detectWarmupPoseHint(landmarks: NormalizedLandmark[] | null): string {
  if (!landmarks) return '';
  let bestScore = 0;
  let bestName = '';
  for (const pose of POSE_LIST) {
    const score = evaluatePose(landmarks, pose.id).score;
    if (score > bestScore) {
      bestScore = score;
      bestName = pose.name;
    }
  }
  return bestScore >= 72 ? `✨ ${bestName}! ${bestScore}%` : '';
}

export const App: React.FC = () => {
  // Game configuration state (default to SOLO on portrait mobile phones for comfortable full-body framing)
  const [mode, setMode] = useState<GameMode>(() => {
    if (typeof window !== 'undefined' && window.innerWidth <= 768 && window.innerHeight > window.innerWidth) {
      return 'solo';
    }
    return '2p';
  });
  const [phase, setPhase] = useState<GamePhase>('lobby');
  const [bpm, setBpm] = useState<BpmOption>(120);
  const [density, setDensity] = useState<PoseDensity>('fast');
  const [durationSec, setDurationSec] = useState<number>(45);
  const [muted, setMuted] = useState<boolean>(false);
  const [beatClick, setBeatClick] = useState<boolean>(false);
  const [showPoseGuide, setShowPoseGuide] = useState<boolean>(true);
  const [syncOffsetMs, setSyncOffsetMs] = useState<number>(0);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState<boolean>(false);

  // Custom local MP3 track state
  const [customTrack, setCustomTrack] = useState<CustomTrackInfo | null>(null);
  const [customBpm, setCustomBpm] = useState<number>(120);
  const [customBeatOffset, setCustomBeatOffset] = useState<number>(0);
  const [useCustomBpm, setUseCustomBpm] = useState<boolean>(true);
  const [trackError, setTrackError] = useState<string | null>(null);

  // Camera & Tracker status
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraErrorMsg, setCameraErrorMsg] = useState<string>('');
  const [trackerStatus, setTrackerStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [trackerError, setTrackerError] = useState<string | null>(null);
  const [trackerDelegate, setTrackerDelegate] = useState<TrackerDelegate>('GPU');
  const [trackerSwitching, setTrackerSwitching] = useState<boolean>(false);

  // Live HUD state (synced smoothly from refs)
  const [countdownVal, setCountdownVal] = useState<3 | 2 | 1 | 0>(3);
  const [p1Stats, setP1Stats] = useState<PlayerStats>(() => createInitialStats(1));
  const [p2Stats, setP2Stats] = useState<PlayerStats>(() => createInitialStats(2));
  const [notesState, setNotesState] = useState<BeatNote[]>([]);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
  const [previewPlaying, setPreviewPlaying] = useState<boolean>(false);

  // Refs for 60fps loop without React re-render overhead
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const tapTimesRef = useRef<number[]>([]);

  const trackerRef = useRef<PoseTracker | null>(null);
  const audioRef = useRef<DanceAudioEngine | null>(null);

  const modeRef = useRef<GameMode>(mode);
  const phaseRef = useRef<GamePhase>(phase);
  const cameraStatusRef = useRef<CameraStatus>(cameraStatus);
  const facingModeRef = useRef<'user' | 'environment'>(facingMode);
  const showPoseGuideRef = useRef<boolean>(showPoseGuide);
  const effectiveBpmRef = useRef<number>(bpm);
  const densityRef = useRef<PoseDensity>(density);
  const songDurationRef = useRef<number>(durationSec);

  const p1StatsRef = useRef<PlayerStats>(createInitialStats(1));
  const p2StatsRef = useRef<PlayerStats>(createInitialStats(2));
  const p1PoseRef = useRef<NormalizedLandmark[] | null>(null);
  const p2PoseRef = useRef<NormalizedLandmark[] | null>(null);

  const notesRef = useRef<BeatNote[]>([]);
  const effectsRef = useRef<FloatingEffect[]>([]);
  const particlesRef = useRef<SparkParticle[]>([]);
  const nextEffectIdRef = useRef<number>(1);
  const flashAlphaRef = useRef<number>(0);

  const snapshotsRef = useRef<SnapshotItem[]>([]);
  const snapshotScheduleRef = useRef<Array<{ time: number; taken: boolean }>>([]);
  const countInRef = useRef<{ countInSec: number; beatsPerCount: number; beatDur: number }>({
    countInSec: 2,
    beatsPerCount: 1,
    beatDur: 0.5
  });
  const lastCountdownValRef = useRef<3 | 2 | 1 | 0>(3);

  const activeBpm = customTrack && useCustomBpm ? customBpm : bpm;
  const beatOffsetSec = customTrack ? customBeatOffset : 0;
  const effectiveDuration = customTrack
    ? Math.min(Math.max(25, Math.floor(customTrack.durationSec)), 120)
    : durationSec;

  const getBeatBarClock = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return { elapsedSec: 0, beatPulse: 0 };
    return {
      elapsedSec: audio.getElapsedSec(),
      beatPulse: audio.getBeatPulse()
    };
  }, []);

  useEffect(() => {
    modeRef.current = mode;
    trackerRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    cameraStatusRef.current = cameraStatus;
  }, [cameraStatus]);

  useEffect(() => {
    effectiveBpmRef.current = activeBpm;
  }, [activeBpm]);

  useEffect(() => {
    densityRef.current = density;
  }, [density]);

  useEffect(() => {
    songDurationRef.current = effectiveDuration;
  }, [effectiveDuration]);

  useEffect(() => {
    audioRef.current?.setBeatClick(beatClick);
  }, [beatClick]);

  useEffect(() => {
    showPoseGuideRef.current = showPoseGuide;
  }, [showPoseGuide]);

  useEffect(() => {
    audioRef.current?.setSyncOffsetMs(syncOffsetMs);
  }, [syncOffsetMs]);

  // Initialize Audio Engine & MediaPipe PoseLandmarker on mount
  useEffect(() => {
    audioRef.current = new DanceAudioEngine();
    const tracker = new PoseTracker();
    trackerRef.current = tracker;

    let cancelled = false;
    setTrackerStatus('loading');
    tracker
      .init('GPU')
      .then(() => {
        if (!cancelled) {
          setTrackerDelegate(tracker.getDelegate());
          setTrackerStatus('ready');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setTrackerStatus('error');
          setTrackerError(err instanceof Error ? err.message : 'Pose tracker failed to load');
        }
      });

    return () => {
      cancelled = true;
      audioRef.current?.stop();
      tracker.dispose();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
      }
    };
  }, []);

  const toggleTrackerDelegate = useCallback(async () => {
    const tracker = trackerRef.current;
    if (!tracker || trackerSwitching) return;
    const next: TrackerDelegate = tracker.getDelegate() === 'GPU' ? 'CPU' : 'GPU';
    setTrackerSwitching(true);
    try {
      await tracker.switchDelegate(next);
      setTrackerDelegate(tracker.getDelegate());
      setTrackerStatus('ready');
    } catch (err) {
      setTrackerStatus('error');
      setTrackerError(err instanceof Error ? err.message : 'Pose tracker failed to switch');
    } finally {
      setTrackerSwitching(false);
    }
  }, [trackerSwitching]);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const requestCamera = useCallback(
    async (overrideFacing?: 'user' | 'environment') => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('not-found');
        setCameraErrorMsg(
          'Camera access requires a secure browser context (HTTPS or localhost) with a connected webcam.'
        );
        return;
      }

      const targetFacing = overrideFacing ?? facingModeRef.current;
      facingModeRef.current = targetFacing;
      setFacingMode(targetFacing);

      setCameraStatus('requesting');
      setCameraErrorMsg('');
      stopCameraStream();

      const isPortrait = typeof window !== 'undefined' && window.innerHeight > window.innerWidth;

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: isPortrait ? 720 : 960 },
              height: { ideal: isPortrait ? 960 : 540 },
              frameRate: { ideal: 30 },
              facingMode: { ideal: targetFacing }
            },
            audio: false
          });
        } catch (firstErr) {
          const firstName = firstErr instanceof DOMException ? firstErr.name : '';
          if (firstName === 'NotAllowedError' || firstName === 'PermissionDeniedError') {
            throw firstErr;
          }
          // Fallback to minimal constraints if ideal resolution / facingMode fails on this device
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: targetFacing },
            audio: false
          }).catch(() =>
            navigator.mediaDevices.getUserMedia({
              video: true,
              audio: false
            })
          );
        }

        streamRef.current = stream;
        trackerRef.current?.resetVideoState();

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          const settings = videoTrack.getSettings?.();
          if (settings?.facingMode === 'user' || settings?.facingMode === 'environment') {
            facingModeRef.current = settings.facingMode;
            setFacingMode(settings.facingMode);
          }
          videoTrack.onended = () => {
            if (streamRef.current === stream) {
              streamRef.current = null;
              setCameraStatus('error');
              setCameraErrorMsg(
                'Camera stream disconnected (another app or browser tab may have taken the camera). Click Retry to reconnect.'
              );
            }
          };
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await Promise.race([
            videoRef.current.play().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 350))
          ]);
        }
        setCameraStatus('ready');
      } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraStatus('denied');
        setCameraErrorMsg(
          'Camera permission was denied. Click the camera icon in your browser address bar to allow access, then retry.'
        );
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        setCameraStatus('error');
        setCameraErrorMsg(
          'Webcam is currently busy in another tab or app (like another Dance Arena tab, Zoom, Meet, or LINE). Close the other tab/app and click Retry.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraStatus('not-found');
        setCameraErrorMsg(
          'No webcam was detected on this device. Connect a camera or jump into Demo Mode to preview with virtual dancers!'
        );
      } else {
        setCameraStatus('error');
        setCameraErrorMsg(
          err instanceof Error ? err.message : 'Unable to access webcam.'
        );
      }
    }
  }, [stopCameraStream]);

  const flipCamera = useCallback(() => {
    const nextFacing = facingModeRef.current === 'user' ? 'environment' : 'user';
    void requestCamera(nextFacing);
  }, [requestCamera]);

  const enableDemoMode = useCallback(() => {
    stopCameraStream();
    setCameraStatus('demo');
    setCameraErrorMsg('');
  }, [stopCameraStream]);

  const spawnBurstParticles = useCallback(
    (normX: number, normY: number, color: string, count: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const cx = normX * canvas.width;
      const cy = normY * canvas.height;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2.2 + Math.random() * 6.5;
        particlesRef.current.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.8,
          life: 28 + Math.random() * 24,
          maxLife: 52,
          color,
          size: 3 + Math.random() * 4.5
        });
      }
    },
    []
  );

  const captureSnapshotsNow = useCallback(
    (poseId: PoseId, timestampSec: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      flashAlphaRef.current = 1;
      audioRef.current?.playShutterSfx();

      const pose = POSE_MAP[poseId];
      const captions = FUNNY_CAPTIONS[poseId];

      const addForPlayer = (pid: PlayerId) => {
        const dataUrl = capturePlayerSnapshot(canvas, pid, modeRef.current);
        if (!dataUrl) return;
        const pStats = pid === 1 ? p1StatsRef.current : p2StatsRef.current;
        const grade: HitGrade | 'HYPE' =
          pStats.liveMatch >= PERFECT_THRESHOLD
            ? 'PERFECT'
            : pStats.liveMatch >= GOOD_THRESHOLD
              ? 'GOOD'
              : 'HYPE';

        const caption = captions[Math.floor(Math.random() * captions.length)];
        snapshotsRef.current.push({
          id: `snap-${pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          playerId: pid,
          dataUrl,
          poseId,
          poseName: pose.name,
          grade,
          caption,
          timestampSec
        });
      };

      addForPlayer(1);
      if (modeRef.current === '2p') {
        addForPlayer(2);
      }
      setSnapshots([...snapshotsRef.current]);
    },
    []
  );

  const gradePlayerNote = useCallback(
    (playerId: PlayerId, note: BeatNote, peakScore: number) => {
      const stats = playerId === 1 ? p1StatsRef.current : p2StatsRef.current;
      const grade: HitGrade =
        peakScore >= PERFECT_THRESHOLD
          ? 'PERFECT'
          : peakScore >= GOOD_THRESHOLD
            ? 'GOOD'
            : 'MISS';

      let points = 0;
      if (grade === 'PERFECT') {
        stats.perfects += 1;
        stats.combo += 1;
        stats.maxCombo = Math.max(stats.maxCombo, stats.combo);
        stats.multiplier = multiplierForCombo(stats.combo);
        points = 100 * stats.multiplier;
        stats.score += points;
      } else if (grade === 'GOOD') {
        stats.goods += 1;
        stats.combo += 1;
        stats.maxCombo = Math.max(stats.maxCombo, stats.combo);
        stats.multiplier = multiplierForCombo(stats.combo);
        points = 50 * stats.multiplier;
        stats.score += points;
      } else {
        stats.misses += 1;
        stats.combo = 0;
        stats.multiplier = 1;
      }

      if (playerId === 1) note.gradeP1 = grade;
      else note.gradeP2 = grade;

      const fxX =
        modeRef.current === 'solo' ? 0.5 : playerId === 1 ? 0.25 : 0.75;
      const fxY = 0.34;

      effectsRef.current.push({
        id: nextEffectIdRef.current++,
        playerId,
        grade,
        points,
        x: fxX,
        y: fxY,
        createdAt: performance.now(),
        combo: stats.combo
      });

      if (grade === 'PERFECT') {
        spawnBurstParticles(fxX, fxY, playerId === 1 ? '#00f5ff' : '#ff00aa', 26);
        spawnBurstParticles(fxX, fxY, '#ffe600', 12);
      } else if (grade === 'GOOD') {
        spawnBurstParticles(fxX, fxY, '#ffe600', 14);
      }

      audioRef.current?.playHitSfx(grade, stats.combo);
    },
    [spawnBurstParticles]
  );

  const finishBattle = useCallback(() => {
    audioRef.current?.stop();
    audioRef.current?.playVictoryFanfare();
    setP1Stats({ ...p1StatsRef.current });
    setP2Stats({ ...p2StatsRef.current });
    setSnapshots([...snapshotsRef.current]);
    setPhase('results');
  }, []);

  const startBattle = useCallback(async () => {
    if (cameraStatusRef.current !== 'ready' && cameraStatusRef.current !== 'demo') {
      void requestCamera();
      return;
    }

    // Stop lobby preview if playing
    setPreviewPlaying(false);
    const audio = audioRef.current;
    if (!audio) return;
    audio.stop();
    audio.setBeatClick(beatClick);
    audio.setSyncOffsetMs(syncOffsetMs);

    // Reset player stats & battle state
    p1StatsRef.current = createInitialStats(1);
    p2StatsRef.current = createInitialStats(2);
    setP1Stats({ ...p1StatsRef.current });
    setP2Stats({ ...p2StatsRef.current });

    const chart = generateBeatChart(
      songDurationRef.current,
      effectiveBpmRef.current,
      densityRef.current,
      beatOffsetSec
    );
    notesRef.current = chart;
    setNotesState(chart);
    effectsRef.current = [];
    particlesRef.current = [];
    snapshotsRef.current = [];
    setSnapshots([]);
    setElapsedSec(0);

    // Schedule 3 candid funny snapshots spread across the battle (randomized slightly)
    const dur = songDurationRef.current;
    const slots = [0.24, 0.54, 0.82].map((frac) => ({
      time: Math.max(4, frac * dur + (Math.random() - 0.5) * 3.5),
      taken: false
    }));
    snapshotScheduleRef.current = slots;

    // Await running AudioContext FIRST, then schedule BPM-locked count-in -> Beat 0 seamlessly!
    countInRef.current = await audio.startBattleWithCountIn(
      effectiveBpmRef.current,
      customTrack,
      densityRef.current === 'remix',
      beatOffsetSec
    );
    lastCountdownValRef.current = 3;
    setCountdownVal(3);
    phaseRef.current = 'countdown';
    setPhase('countdown');
  }, [beatClick, beatOffsetSec, customTrack, requestCamera, syncOffsetMs]);

  const stopToLobby = useCallback(() => {
    audioRef.current?.stop();
    setPreviewPlaying(false);
    setNotesState([]);
    phaseRef.current = 'lobby';
    setPhase('lobby');
  }, []);

  const toggleMusicPreview = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (previewPlaying) {
      audio.stop();
      setPreviewPlaying(false);
    } else {
      setNotesState([]);
      void audio.startTrack(activeBpm, customTrack, density === 'remix', beatOffsetSec);
      setPreviewPlaying(true);
    }
  }, [activeBpm, beatOffsetSec, customTrack, density, previewPlaying]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    audioRef.current?.setMuted(next);
  }, [muted]);

  const handleTapBpm = useCallback(() => {
    const now = performance.now();
    const prev = tapTimesRef.current;
    // Reset tap window if > 2 seconds since last tap
    const recent = prev.length > 0 && now - prev[prev.length - 1] > 2000 ? [now] : [...prev.slice(-5), now];
    tapTimesRef.current = recent;

    if (recent.length >= 2) {
      let sumInterval = 0;
      for (let i = 1; i < recent.length; i++) {
        sumInterval += recent[i] - recent[i - 1];
      }
      const avgMs = sumInterval / (recent.length - 1);
      const tappedBpm = Math.max(70, Math.min(200, Math.round((60000 / avgMs) * 2) / 2));
      setCustomBpm(tappedBpm);
      setUseCustomBpm(true);

      // If previewing the MP3 right now, also lock exact beat phase to the user's tap!
      if (previewPlaying && audioRef.current) {
        const beatDur = 60 / tappedBpm;
        const t = audioRef.current.getElapsedSec();
        const phase = ((t % beatDur) + beatDur) % beatDur;
        setCustomBeatOffset(Math.round(phase * 1000) / 1000);
      }
    }
  }, [previewPlaying]);

  const handleUploadTrack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !audioRef.current) return;
    setTrackError(null);
    try {
      const info = await audioRef.current.decodeTrackFile(file);
      setCustomTrack(info);
      setCustomBpm(info.detectedBpm);
      setCustomBeatOffset(info.beatOffsetSec);
      setUseCustomBpm(true);
      tapTimesRef.current = [];
      if (previewPlaying) {
        void audioRef.current.startTrack(info.detectedBpm, info, density === 'remix', info.beatOffsetSec);
      }
    } catch {
      setTrackError('Could not decode that audio file. Please try a standard .mp3 or .wav track.');
    }
    e.target.value = '';
  };

  const clearCustomTrack = () => {
    if (previewPlaying) {
      audioRef.current?.stop();
      setPreviewPlaying(false);
    }
    setCustomTrack(null);
    setCustomBeatOffset(0);
    setTrackError(null);
  };

  // Main 60fps Animation, Pose Detection & Gameplay Loop
  useEffect(() => {
    let rafId = 0;
    let lastHudSync = 0;

    const tick = (nowMs: number) => {
      rafId = requestAnimationFrame(tick);

      const canvas = canvasRef.current;
      const video = videoRef.current;
      const audio = audioRef.current;
      const tracker = trackerRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Sync canvas backing size smoothly with container aspect (portrait-safe bounds)
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const targetW = Math.max(320, Math.round(rect.width * dpr));
      const targetH = Math.max(240, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      let isPlaying = phaseRef.current === 'playing';
      const isCountingIn = phaseRef.current === 'countdown';
      const rawElapsed = (isPlaying || isCountingIn) && audio ? audio.getElapsedSec() : 0;

      // Drive 3-2-1-DANCE! countdown strictly from AudioContext clock so Beat 0 drops dead-on!
      if (isCountingIn) {
        const { countInSec, beatsPerCount, beatDur } = countInRef.current;
        const stepSec = beatsPerCount * beatDur;
        const elapsedSinceCountStart = rawElapsed + countInSec;
        const stepIdx = Math.floor(elapsedSinceCountStart / stepSec);
        const displayVal = Math.max(0, Math.min(3, 3 - stepIdx)) as 3 | 2 | 1 | 0;
        if (displayVal !== lastCountdownValRef.current) {
          lastCountdownValRef.current = displayVal;
          setCountdownVal(displayVal);
        }
        if (rawElapsed >= 0) {
          phaseRef.current = 'playing';
          isPlaying = true;
          setPhase('playing');
        }
      }

      const elapsed = isPlaying ? Math.max(0, rawElapsed) : 0;
      const pulse = audio ? audio.getBeatPulse() : 0;
      const vizBars = audio ? audio.getVisualizerBars(24) : [];

      const poseIntervalSec =
        (60 / effectiveBpmRef.current) * beatsPerPoseForDensity(densityRef.current);
      const hitWindowSec = Math.min(HIT_WINDOW_SEC, poseIntervalSec * 0.44);

      // Find upcoming active pose for live scoring & Demo virtual dancers
      const upcomingNote =
        isPlaying || isCountingIn
          ? notesRef.current.find((n) => n.hitTime >= rawElapsed - hitWindowSec)
          : null;

      // 1. Acquire Poses (Real MediaPipe PoseLandmarker OR Virtual Demo Dancers)
      if (cameraStatusRef.current === 'demo') {
        const demoTime = isPlaying || isCountingIn ? rawElapsed : nowMs * 0.001;
        const p1Lead = Math.min(1.0, poseIntervalSec * 0.72);
        const p2Lead = Math.min(0.85, poseIntervalSec * 0.62);
        const p1TargetPose: PoseId | null = upcomingNote
          ? upcomingNote.hitTime - rawElapsed < p1Lead
            ? upcomingNote.poseId
            : null
          : null;
        // Give Player 2 a slight playful delay/variation so battles feel lively
        const p2ShouldHit = upcomingNote && (upcomingNote.id % 5 !== 0);
        const p2TargetPose: PoseId | null = p2ShouldHit
          ? upcomingNote.hitTime - rawElapsed < p2Lead
            ? upcomingNote.poseId
            : null
          : null;

        p1PoseRef.current = generateVirtualPose(
          p1TargetPose,
          demoTime,
          modeRef.current === 'solo' ? 0.5 : 0.25,
          effectiveBpmRef.current,
          1.1
        );
        p2PoseRef.current =
          modeRef.current === '2p'
            ? generateVirtualPose(p2TargetPose, demoTime, 0.75, effectiveBpmRef.current, 4.7)
            : null;
      } else if (cameraStatusRef.current === 'ready' && video) {
        if (video.paused && streamRef.current?.active) {
          void video.play().catch(() => {});
        }
        if (tracker?.isReady()) {
          const detected = tracker.detect(video, nowMs, modeRef.current);
          if (detected) {
            p1PoseRef.current = detected.p1;
            p2PoseRef.current = detected.p2;
          }
        }
      } else {
        p1PoseRef.current = null;
        p2PoseRef.current = null;
      }

      p1StatsRef.current.detected = Boolean(p1PoseRef.current);
      p2StatsRef.current.detected = Boolean(p2PoseRef.current);

      // 2. Gameplay Pose Evaluation, Scoring & Auto-Snapshots
      if (isPlaying) {
        if (upcomingNote) {
          const evalP1 = evaluatePose(p1PoseRef.current, upcomingNote.poseId);
          p1StatsRef.current.liveMatch = evalP1.score;
          p1StatsRef.current.liveHint = evalP1.hint;

          if (modeRef.current === '2p') {
            const evalP2 = evaluatePose(p2PoseRef.current, upcomingNote.poseId);
            p2StatsRef.current.liveMatch = evalP2.score;
            p2StatsRef.current.liveHint = evalP2.hint;
          }
        }

        const notes = notesRef.current;
        // Compensate for ~95ms real webcam + MediaPipe capture delay so striking a pose ON the beat scores PERFECT!
        const cameraLatencySec = cameraStatusRef.current === 'ready' ? 0.095 : 0;
        const evalElapsed = elapsed - cameraLatencySec;

        for (let i = 0; i < notes.length; i++) {
          const note = notes[i];
          const dt = evalElapsed - note.hitTime;

          const prevTime = i > 0 ? notes[i - 1].hitTime : note.hitTime - 2;
          const nextTime = i < notes.length - 1 ? notes[i + 1].hitTime : note.hitTime + 2;
          const localGap = Math.min(note.hitTime - prevTime, nextTime - note.hitTime);
          const noteHitWindow = Math.min(HIT_WINDOW_SEC, Math.max(0.16, localGap * 0.48));
          const goodSnapDt = Math.min(0.06, noteHitWindow * 0.35);

          // Record peak pose match score inside this note's non-overlapping hit window
          if (Math.abs(dt) <= noteHitWindow) {
            if (!note.evaluatedP1) {
              const s1 = evaluatePose(p1PoseRef.current, note.poseId).score;
              if (s1 > note.peakScoreP1) note.peakScoreP1 = s1;
            }
            if (modeRef.current === '2p' && !note.evaluatedP2) {
              const s2 = evaluatePose(p2PoseRef.current, note.poseId).score;
              if (s2 > note.peakScoreP2) note.peakScoreP2 = s2;
            }
          }

          // Snappy ON-BEAT grading: fire PERFECT right on Beat (dt >= 0), GOOD cleanly right after, or finalize at +noteHitWindow
          const p1Ready =
            dt > noteHitWindow ||
            (dt >= 0 && note.peakScoreP1 >= PERFECT_THRESHOLD) ||
            (dt >= goodSnapDt && note.peakScoreP1 >= GOOD_THRESHOLD);
          if (!note.evaluatedP1 && p1Ready) {
            note.evaluatedP1 = true;
            gradePlayerNote(1, note, note.peakScoreP1);
          }

          const p2Ready =
            dt > noteHitWindow ||
            (dt >= 0 && note.peakScoreP2 >= PERFECT_THRESHOLD) ||
            (dt >= goodSnapDt && note.peakScoreP2 >= GOOD_THRESHOLD);
          if (modeRef.current === '2p' && !note.evaluatedP2 && p2Ready) {
            note.evaluatedP2 = true;
            gradePlayerNote(2, note, note.peakScoreP2);
          }
        }

        // Emit subtle neon combo sparks from wrists when player is on a combo streak
        if (p1StatsRef.current.combo >= 3 && p1PoseRef.current && Math.random() < 0.28) {
          const wrist = p1PoseRef.current[Math.random() < 0.5 ? 15 : 16];
          if (wrist) spawnBurstParticles(1 - wrist.x, wrist.y, '#00f5ff', 2);
        }
        if (
          modeRef.current === '2p' &&
          p2StatsRef.current.combo >= 3 &&
          p2PoseRef.current &&
          Math.random() < 0.28
        ) {
          const wrist = p2PoseRef.current[Math.random() < 0.5 ? 15 : 16];
          if (wrist) spawnBurstParticles(1 - wrist.x, wrist.y, '#ff00aa', 2);
        }

        // End battle when song finishes
        if (elapsed >= songDurationRef.current) {
          finishBattle();
        }
      } else if (phaseRef.current === 'lobby') {
        p1StatsRef.current.liveHint = detectWarmupPoseHint(p1PoseRef.current);
        p2StatsRef.current.liveHint =
          modeRef.current === '2p' ? detectWarmupPoseHint(p2PoseRef.current) : '';
      } else {
        p1StatsRef.current.liveHint = '';
        p2StatsRef.current.liveHint = '';
      }

      // 3. Update particles & prune old effects
      for (let i = particlesRef.current.length - 1; i >= 0; i--) {
        const pt = particlesRef.current[i];
        pt.x += pt.vx;
        pt.y += pt.vy;
        pt.vy += 0.14;
        pt.life -= 1;
        if (pt.life <= 0) particlesRef.current.splice(i, 1);
      }

      if (effectsRef.current.length > 0) {
        effectsRef.current = effectsRef.current.filter((fx) => nowMs - fx.createdAt < 1200);
      }

      if (flashAlphaRef.current > 0) {
        flashAlphaRef.current = Math.max(0, flashAlphaRef.current - 0.06);
      }

      // 4. Render 60fps Neon Arena Canvas
      renderArenaFrame({
        ctx,
        width: canvas.width,
        height: canvas.height,
        video,
        demoMode: cameraStatusRef.current === 'demo',
        mirror: facingModeRef.current === 'user',
        mode: modeRef.current,
        p1Pose: p1PoseRef.current,
        p2Pose: p2PoseRef.current,
        p1Stats: p1StatsRef.current,
        p2Stats: p2StatsRef.current,
        targetPoseId: upcomingNote?.poseId ?? null,
        showPoseGuide: showPoseGuideRef.current,
        effects: effectsRef.current,
        particles: particlesRef.current,
        beatPulse: pulse,
        visualizerBars: vizBars,
        flashAlpha: flashAlphaRef.current,
        isPlaying,
        nowMs
      });

      // 5. Trigger Auto Funny Snapshots AFTER rendering the neon skeleton onto canvas!
      if (isPlaying) {
        for (const slot of snapshotScheduleRef.current) {
          if (!slot.taken && elapsed >= slot.time) {
            slot.taken = true;
            const snapPose: PoseId = upcomingNote?.poseId ?? 'hands_up';
            captureSnapshotsNow(snapPose, elapsed);
          }
        }
      }

      // 6. Update React scoreboard & timer HUD (~15Hz; BeatBar runs at its own direct 60fps!)
      if (nowMs - lastHudSync > 60) {
        lastHudSync = nowMs;
        if (isPlaying) {
          setElapsedSec(elapsed);
          setP1Stats({ ...p1StatsRef.current });
          setP2Stats({ ...p2StatsRef.current });
        } else {
          // Keep lobby detection indicators & auto-recovery engine state live
          setP1Stats((prev) =>
            prev.detected === p1StatsRef.current.detected ? prev : { ...p1StatsRef.current }
          );
          setP2Stats((prev) =>
            prev.detected === p2StatsRef.current.detected ? prev : { ...p2StatsRef.current }
          );
          if (tracker) {
            const diag = tracker.getDiagnostics();
            setTrackerDelegate((prev) => (prev === diag.delegate ? prev : diag.delegate));
            setTrackerSwitching((prev) => (prev === diag.switching ? prev : diag.switching));
          }
        }
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [captureSnapshotsNow, finishBattle, gradePlayerNote, spawnBurstParticles]);

  // Scorebar balance percentage for 2P tug-of-war meter
  const totalScore = p1Stats.score + p2Stats.score;
  const p1LeadPct = totalScore === 0 ? 50 : Math.max(12, Math.min(88, (p1Stats.score / totalScore) * 100));
  const songProgressPct = Math.min(100, (elapsedSec / Math.max(1, effectiveDuration)) * 100);
  const trackLabel = customTrack ? customTrack.name : `NEON SYNTH LOOP`;

  const needsCameraSetup =
    cameraStatus !== 'ready' && cameraStatus !== 'demo';

  return (
    <div className="arena-app">
      {/* Top Arcade Header & Live Scorebars */}
      <header className="arena-header">
        <div className="brand-block">
          <div className="brand-title-row">
            <Sparkles size={20} className="brand-icon" />
            <h1 className="brand-title">DANCE ARENA</h1>
          </div>
          <span className="brand-sub">
            {mode === '2p' ? '2-PLAYER NEON BATTLE' : 'SOLO PRACTICE MODE'}
          </span>
        </div>

        {/* Center Live Scorebars during Play / Countdown */}
        {phase === 'playing' || phase === 'countdown' ? (
          <div className="live-scoreboard">
            <div className="player-hud p1">
              <div className="player-hud-top">
                <span className="player-tag cyan">P1</span>
                {p1Stats.combo >= 2 && (
                  <span className="combo-pill cyan">
                    <Flame size={13} /> {p1Stats.combo}x ({p1Stats.multiplier}X)
                  </span>
                )}
              </div>
              <div className="player-score-val">{p1Stats.score.toLocaleString()}</div>
              {mode === 'solo' && p1Stats.liveHint && (
                <div className="practice-hint">{p1Stats.liveHint}</div>
              )}
            </div>

            <div className="center-meter-col">
              <div className="timer-row">
                <span className="bpm-chip">{activeBpm} BPM</span>
                <span className="time-left">
                  {Math.max(0, Math.ceil(effectiveDuration - elapsedSec))}s
                </span>
                <span className="snap-counter">
                  <Camera size={12} /> {Math.floor(snapshots.length / (mode === '2p' ? 2 : 1))}/3
                </span>
              </div>

              {/* Dual-zone battle bar OR Solo progress bar */}
              {mode === '2p' ? (
                <div className="tug-bar" title="Live score lead">
                  <div className="tug-p1" style={{ width: `${p1LeadPct}%` }} />
                  <div className="tug-spark" style={{ left: `${p1LeadPct}%` }} />
                </div>
              ) : (
                <div className="solo-progress-bar">
                  <div className="solo-progress-fill" style={{ width: `${songProgressPct}%` }} />
                </div>
              )}

              <div className="song-mini-bar">
                <div className="song-mini-fill" style={{ width: `${songProgressPct}%` }} />
              </div>
            </div>

            {mode === '2p' && (
              <div className="player-hud p2">
                <div className="player-hud-top">
                  {p2Stats.combo >= 2 && (
                    <span className="combo-pill magenta">
                      <Flame size={13} /> {p2Stats.combo}x ({p2Stats.multiplier}X)
                    </span>
                  )}
                  <span className="player-tag magenta">P2</span>
                </div>
                <div className="player-score-val">{p2Stats.score.toLocaleString()}</div>
              </div>
            )}
          </div>
        ) : (
          <div className="lobby-quick-status">
            <span
              className={`status-dot ${
                trackerSwitching
                  ? 'loading'
                  : trackerStatus === 'ready'
                    ? 'ok'
                    : trackerStatus === 'error'
                      ? 'err'
                      : 'loading'
              }`}
            />
            <span className="status-text">
              {trackerSwitching
                ? 'OPTIMIZING TRACKING...'
                : trackerStatus === 'ready'
                  ? 'BODY TRACKING READY'
                  : trackerStatus === 'error'
                    ? 'TRACKER ERROR'
                    : 'LOADING TRACKING ENGINE...'}
            </span>
            {trackerStatus === 'ready' && cameraStatus === 'ready' && (
              <button
                type="button"
                className="delegate-chip"
                onClick={() => void toggleTrackerDelegate()}
                disabled={trackerSwitching}
                title="Switch tracking engine between GPU and CPU if body tracking doesn't lock on"
              >
                {trackerDelegate}
              </button>
            )}
            {cameraStatus === 'ready' && p1Stats.detected && (
              <span className="player-tag cyan">P1 LOCKED</span>
            )}
            {cameraStatus === 'ready' && mode === '2p' && p2Stats.detected && (
              <span className="player-tag magenta">P2 LOCKED</span>
            )}
            {cameraStatus === 'demo' && (
              <span className="demo-badge">VIRTUAL DANCERS ACTIVE</span>
            )}
          </div>
        )}

        {/* Right Header Controls */}
        <div className="header-actions">
          {phase === 'lobby' && cameraStatus === 'ready' && (
            <>
              <button
                type="button"
                className="icon-btn"
                onClick={flipCamera}
                title={facingMode === 'user' ? 'Switch to rear camera' : 'Switch to front camera'}
                aria-label="Flip camera"
              >
                <SwitchCamera size={15} />
                <span className="btn-label-desktop">{facingMode === 'user' ? 'FLIP CAM' : 'FRONT CAM'}</span>
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => void requestCamera()}
                title="Reconnect webcam"
                aria-label="Reset camera"
              >
                <Camera size={15} />
                <span className="btn-label-desktop">RESET CAM</span>
              </button>
            </>
          )}

          {phase === 'lobby' && (
            <div className="mode-toggle" role="group" aria-label="Game Mode">
              <button
                type="button"
                className={`mode-btn ${mode === '2p' ? 'active' : ''}`}
                onClick={() => setMode('2p')}
              >
                <Users size={15} /> <span>2P</span><span className="btn-label-desktop"> BATTLE</span>
              </button>
              <button
                type="button"
                className={`mode-btn ${mode === 'solo' ? 'active' : ''}`}
                onClick={() => setMode('solo')}
              >
                <User size={15} /> SOLO
              </button>
            </div>
          )}

          {phase === 'playing' || phase === 'countdown' ? (
            <button
              type="button"
              className="icon-btn danger"
              onClick={stopToLobby}
              title="Exit battle"
            >
              <Square size={16} /> STOP
            </button>
          ) : null}

          <button
            type="button"
            className="icon-btn"
            onClick={toggleMute}
            title={muted ? 'Unmute audio' : 'Mute audio'}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          >
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
        </div>
      </header>

      {/* Main Dual-Zone Stage Canvas */}
      <main className="stage-wrapper">
        {/* Keep live webcam video in-viewport behind canvas so browsers always decode 60fps frames for MediaPipe */}
        <video ref={videoRef} autoPlay playsInline muted className="stage-video" />
        <canvas ref={canvasRef} className="arena-canvas" />

        {/* Camera Permission / Setup Gate Overlay */}
        {needsCameraSetup && phase === 'lobby' && (
          <div className="permission-overlay">
            <div className="permission-card">
              <div className="permission-icon">
                {cameraStatus === 'denied' || cameraStatus === 'not-found' || cameraStatus === 'error' ? (
                  <CameraOff size={42} />
                ) : (
                  <Camera size={42} />
                )}
              </div>
              <h2>STEP ONTO THE NEON DANCEFLOOR</h2>
              <p>
                {cameraErrorMsg ||
                  'Allow webcam access to track your moves in real time. All video processing stays 100% private on your device.'}
              </p>

              {(cameraStatus === 'denied' || cameraStatus === 'error') && (
                <div className="permission-tip">
                  <ShieldAlert size={16} />
                  <span>
                    Check your browser&apos;s camera permission icon in the address bar and allow access, then click Retry.
                  </span>
                </div>
              )}

              {trackerError && (
                <div className="permission-tip">
                  <ShieldAlert size={16} />
                  <span>{trackerError}</span>
                </div>
              )}

              <div className="permission-actions">
                <button
                  type="button"
                  className="btn-neon btn-cyan"
                  onClick={() => void requestCamera()}
                  disabled={cameraStatus === 'requesting'}
                >
                  <Camera size={18} />
                  {cameraStatus === 'requesting'
                    ? 'REQUESTING CAMERA...'
                    : cameraStatus === 'denied'
                      ? 'RETRY CAMERA ACCESS'
                      : 'ENABLE WEBCAM'}
                </button>
                <button
                  type="button"
                  className="btn-neon btn-magenta"
                  onClick={enableDemoMode}
                >
                  <Sparkles size={18} />
                  TRY DEMO MODE (VIRTUAL DANCERS)
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Lobby Control Dock (overlaid cleanly at bottom of stage once camera/demo is active) */}
        {!needsCameraSetup && phase === 'lobby' && (
          <div className={`lobby-dock ${mobileSettingsOpen ? 'mobile-open' : ''}`}>
            <div className="mobile-dock-bar">
              <button
                type="button"
                className={`mobile-settings-toggle ${mobileSettingsOpen ? 'active' : ''}`}
                onClick={() => setMobileSettingsOpen((v) => !v)}
              >
                <SlidersHorizontal size={15} />
                <span>
                  {activeBpm} BPM • {density === 'remix' ? '⚡ REMIX' : density.toUpperCase()}
                </span>
              </button>

              <button
                type="button"
                className="btn-start-battle mobile-start-btn"
                onClick={() => {
                  setMobileSettingsOpen(false);
                  void startBattle();
                }}
              >
                <Play size={18} fill="currentColor" />
                START
              </button>
            </div>

            <div className="lobby-dock-body">
              <div className="lobby-dock-section">
              <span className="dock-label">
                <Music size={14} /> MUSIC &amp; BPM
              </span>

              <div className="bpm-row">
                {([100, 120, 140, 160, 180] as BpmOption[]).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className={`chip-btn ${opt >= 160 ? 'hyper' : ''} ${(!customTrack || !useCustomBpm) && bpm === opt ? 'active' : ''}`}
                    onClick={() => {
                      setBpm(opt);
                      if (customTrack) setUseCustomBpm(false);
                      if (previewPlaying) {
                        audioRef.current?.startTrack(opt, customTrack, density === 'remix');
                      }
                    }}
                  >
                    {opt} BPM
                  </button>
                ))}

                <button
                  type="button"
                  className={`chip-btn preview ${previewPlaying ? 'active' : ''}`}
                  onClick={toggleMusicPreview}
                  title="Preview synth beat"
                >
                  {previewPlaying ? <Square size={12} /> : <Play size={12} />}
                  {previewPlaying ? 'STOP' : 'TEST'}
                </button>

                <button
                  type="button"
                  className={`chip-btn ${beatClick ? 'active' : ''}`}
                  onClick={() => setBeatClick((v) => !v)}
                  title="Toggle audible beat click metronome"
                >
                  CLICK {beatClick ? 'ON' : 'OFF'}
                </button>

                <button
                  type="button"
                  className={`chip-btn ${showPoseGuide ? 'active' : ''}`}
                  onClick={() => setShowPoseGuide((v) => !v)}
                  title="Toggle translucent dotted hologram target arm guide on the dancefloor"
                >
                  GUIDE {showPoseGuide ? 'ON' : 'OFF'}
                </button>

                <div className="sync-stepper" title="Adjust audio-visual sync for Bluetooth speakers or headphones">
                  <button
                    type="button"
                    className="sync-step-btn"
                    onClick={() => setSyncOffsetMs((v) => Math.max(-200, v - 25))}
                    aria-label="Decrease audio sync offset"
                  >
                    -
                  </button>
                  <span className="sync-step-val">
                    SYNC {syncOffsetMs > 0 ? `+${syncOffsetMs}` : syncOffsetMs}ms
                  </span>
                  <button
                    type="button"
                    className="sync-step-btn"
                    onClick={() => setSyncOffsetMs((v) => Math.min(200, v + 25))}
                    aria-label="Increase audio sync offset"
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  className="chip-btn upload"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={13} /> {customTrack ? 'CHANGE MP3' : 'UPLOAD MP3'}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.ogg"
                  onChange={handleUploadTrack}
                  hidden
                />
              </div>

              {customTrack && (
                <div className="custom-track-pill">
                  <Music size={13} />
                  <span className="track-name">{customTrack.name}</span>
                  <button
                    type="button"
                    className={`auto-bpm-toggle ${useCustomBpm ? 'active' : ''}`}
                    onClick={() => setUseCustomBpm((v) => !v)}
                  >
                    {customBpm} BPM
                  </button>
                  <button
                    type="button"
                    className="auto-bpm-toggle"
                    onClick={() => {
                      setCustomBpm((b) => Math.max(70, Math.round((b - 1) * 10) / 10));
                      setUseCustomBpm(true);
                    }}
                    title="Decrease track BPM by 1"
                  >
                    -1
                  </button>
                  <button
                    type="button"
                    className="auto-bpm-toggle"
                    onClick={() => {
                      setCustomBpm((b) => Math.min(200, Math.round((b + 1) * 10) / 10));
                      setUseCustomBpm(true);
                    }}
                    title="Increase track BPM by 1"
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    className="auto-bpm-toggle"
                    onClick={() => {
                      setCustomBpm((b) => (b > 135 ? Math.round((b / 2) * 10) / 10 : Math.min(200, Math.round(b * 2 * 10) / 10)));
                      setUseCustomBpm(true);
                    }}
                    title="Toggle half / double tempo"
                  >
                    {customBpm > 135 ? '÷2' : '×2'}
                  </button>
                  <button
                    type="button"
                    className="auto-bpm-toggle active"
                    onClick={handleTapBpm}
                    title="Tap 3-4 times on the beat while pressing TEST to lock exact BPM & beat phase!"
                  >
                    TAP
                  </button>
                  <button
                    type="button"
                    className="clear-track-btn"
                    onClick={clearCustomTrack}
                    aria-label="Remove custom track"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
              {trackError && <div className="track-error">{trackError}</div>}
            </div>

            <div className="lobby-dock-section compact">
              <span className="dock-label">POSE DENSITY</span>
              <div className="bpm-row">
                {(
                  [
                    { id: 'normal', label: 'NORMAL (4B)' },
                    { id: 'fast', label: 'FAST (2B)' },
                    { id: 'crazy', label: 'CRAZY (1B)' },
                    { id: 'remix', label: '⚡ REMIX' }
                  ] as Array<{ id: PoseDensity; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`chip-btn ${opt.id === 'crazy' ? 'hyper' : ''} ${opt.id === 'remix' ? 'remix' : ''} ${density === opt.id ? 'active' : ''}`}
                    title={
                      opt.id === 'remix'
                        ? 'Special Mode: Syncopated off-beats + Breathe breaks + Overdrive Drops + Half-Time!'
                        : undefined
                    }
                    onClick={() => {
                      setDensity(opt.id);
                      if (previewPlaying) {
                        void audioRef.current?.startTrack(activeBpm, customTrack, opt.id === 'remix', beatOffsetSec);
                      }
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {!customTrack && (
              <div className="lobby-dock-section compact">
                <span className="dock-label">LENGTH</span>
                <div className="bpm-row">
                  {[30, 45, 60].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={`chip-btn ${durationSec === sec ? 'active' : ''}`}
                      onClick={() => setDurationSec(sec)}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="lobby-dock-cta">
              {cameraStatus === 'demo' ? (
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => void requestCamera()}
                  title="Switch to real webcam"
                >
                  <Camera size={14} /> USE WEBCAM
                </button>
              ) : (
                <button
                  type="button"
                  className="chip-btn"
                  onClick={enableDemoMode}
                  title="Switch to virtual dancers"
                >
                  <Sparkles size={14} /> DEMO MODE
                </button>
              )}

              <button
                type="button"
                className="btn-start-battle desktop-start-btn"
                onClick={() => {
                  setMobileSettingsOpen(false);
                  void startBattle();
                }}
              >
                <Play size={20} fill="currentColor" />
                START {mode === '2p' ? 'BATTLE' : 'PRACTICE'}
              </button>
            </div>
            </div>
          </div>
        )}

        {/* Eye-Level Target Pose Coach (Center on PC 2P, Upper-Right on PC Solo, Top Banner on Mobile Portrait) */}
        <PoseCoach
          notes={notesState}
          bpm={activeBpm}
          density={density}
          beatOffsetSec={beatOffsetSec}
          mode={mode}
          isActive={phase === 'playing' || (phase === 'lobby' && previewPlaying)}
          getClock={getBeatBarClock}
        />

        {/* 3-2-1-DANCE Countdown Overlay */}
        {phase === 'countdown' && (
          <div className="countdown-overlay" aria-live="assertive">
            <div key={countdownVal} className="countdown-number">
              {countdownVal === 0 ? 'DANCE!' : countdownVal}
            </div>
            <div className="countdown-sub">
              {mode === '2p'
                ? 'LEFT: CYAN (P1)  •  RIGHT: MAGENTA (P2)'
                : 'MATCH THE POSES ON THE BEAT!'}
            </div>
          </div>
        )}
      </main>

      {/* Bottom Scrolling Beat Bar */}
      <footer className="arena-footer">
        <BeatBar
          notes={notesState}
          bpm={activeBpm}
          density={density}
          beatOffsetSec={beatOffsetSec}
          isActive={phase === 'countdown' || phase === 'playing' || previewPlaying}
          getClock={getBeatBarClock}
        />
      </footer>

      {/* Results & Funny Snapshot Recap Modal */}
      {phase === 'results' && (
        <ResultsModal
          mode={mode}
          p1={p1Stats}
          p2={p2Stats}
          snapshots={snapshots}
          trackLabel={trackLabel}
          bpm={activeBpm}
          onRematch={() => void startBattle()}
          onBackToLobby={stopToLobby}
        />
      )}
    </div>
  );
};

export default App;
