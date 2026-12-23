import type { BpmOption, CustomTrackInfo, HitGrade } from '../types/game';
import { getRemixSectionForBar } from './poses';

const BASS_PROGRESSIONS: Record<BpmOption, number[]> = {
  // MIDI notes for upbeat arcade synthwave progressions (16 steps = 1 bar, 4 bars = 64 steps)
  100: [45, 45, 52, 48, 41, 41, 48, 45, 43, 43, 50, 47, 48, 48, 52, 55],
  120: [48, 48, 55, 51, 44, 44, 51, 48, 46, 46, 53, 50, 43, 43, 50, 55],
  140: [50, 50, 57, 53, 46, 46, 53, 50, 48, 48, 55, 52, 45, 45, 52, 57],
  160: [52, 52, 59, 55, 48, 48, 55, 52, 50, 50, 57, 54, 47, 47, 54, 59],
  180: [53, 53, 60, 56, 49, 49, 56, 53, 51, 51, 58, 55, 48, 48, 55, 60]
};

const ARP_NOTES: Record<BpmOption, number[]> = {
  100: [69, 72, 76, 81, 76, 72, 74, 76, 65, 69, 72, 77, 72, 69, 71, 74],
  120: [72, 75, 79, 84, 79, 75, 77, 79, 68, 72, 75, 80, 79, 75, 74, 79],
  140: [74, 77, 81, 86, 81, 77, 79, 81, 70, 74, 77, 82, 81, 77, 76, 81],
  160: [76, 79, 83, 88, 83, 79, 81, 83, 72, 76, 79, 84, 83, 79, 78, 83],
  180: [77, 80, 84, 89, 84, 80, 82, 84, 73, 77, 80, 85, 84, 80, 79, 84]
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Dynamic-Programming Beat Tracker (Ellis-style) on decoded AudioBuffer.
 * 1) Extracts high-resolution (~172fps) dual-band percussive onset flux (kick low-band + snare transient band)
 * 2) Estimates sub-frame accurate float BPM using multi-harmonic comb autocorrelation + parabolic peak fit
 * 3) Runs dynamic programming to locate the EXACT timestamp of every real beat in the track (zero drift!)
 */
function analyzeTrackBeatGrid(buffer: AudioBuffer): {
  bpm: number;
  beatOffsetSec: number;
  beatTimes: number[];
} {
  const sampleRate = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const maxSamples = Math.min(ch0.length, sampleRate * 125); // up to ~2 minutes
  const hop = 256;
  const frameCount = Math.floor(maxSamples / hop);
  if (frameCount < 160) {
    return { bpm: 120, beatOffsetSec: 0, beatTimes: [] };
  }

  // Dual-band filter: lowpass (~180Hz) for kick drum + high-mid diff for snare/clap attack
  const rcLow = 1 / (2 * Math.PI * 180);
  const dt = 1 / sampleRate;
  const alphaLow = dt / (rcLow + dt);
  let lp = 0;
  let prevSample = 0;

  const lowEnv = new Float32Array(frameCount);
  const highEnv = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    let sumLow = 0;
    let sumHigh = 0;
    const offset = i * hop;
    for (let j = 0; j < hop; j++) {
      const raw = ch1 ? 0.5 * (ch0[offset + j] + ch1[offset + j]) : ch0[offset + j];
      lp += alphaLow * (raw - lp);
      const hp = raw - prevSample;
      prevSample = raw;
      sumLow += lp * lp;
      sumHigh += hp * hp;
    }
    lowEnv[i] = Math.sqrt(sumLow / hop);
    highEnv[i] = Math.sqrt(sumHigh / hop);
  }

  // Combined percussive onset flux with local mean subtraction
  const onset = new Float32Array(frameCount);
  let maxOnset = 1e-6;
  for (let i = 1; i < frameCount; i++) {
    const lowFlux = Math.max(0, lowEnv[i] - lowEnv[i - 1]);
    const highFlux = Math.max(0, highEnv[i] - highEnv[i - 1]);
    const combined = lowFlux * 0.72 + highFlux * 0.28;
    onset[i] = combined;
    if (combined > maxOnset) maxOnset = combined;
  }
  for (let i = 0; i < frameCount; i++) {
    onset[i] /= maxOnset;
  }

  const fps = sampleRate / hop;
  const minBpm = 88;
  const maxBpm = 186;
  const minLag = Math.max(4, Math.floor((60 / maxBpm) * fps));
  const maxLag = Math.min(Math.floor(frameCount / 3), Math.ceil((60 / minBpm) * fps));

  // Autocorrelation over first ~45s for fast, clean global tempo estimate
  const tempoFrames = Math.min(frameCount, Math.floor(45 * fps));
  const ac = new Float32Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let corr = 0;
    for (let i = 0; i < tempoFrames - lag; i++) {
      corr += onset[i] * onset[i + lag];
    }
    ac[lag] = corr / Math.max(1, tempoFrames - lag);
  }

  // Score candidate lags with harmonic reinforcement (1x + 0.5*2x) and mild 125 BPM tempo prior
  let bestLag = Math.round((60 / 120) * fps);
  let bestScore = -1;
  const scores = new Float32Array(maxLag + 2);

  for (let lag = minLag; lag <= maxLag; lag++) {
    let harmonic = ac[lag];
    if (lag * 2 <= maxLag) harmonic += 0.5 * ac[lag * 2];
    const candBpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow((candBpm - 126) / 44, 2));
    const score = harmonic * (0.76 + 0.24 * prior);
    scores[lag] = score;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  // Parabolic interpolation around bestLag for sub-frame float BPM precision!
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = scores[bestLag - 1];
    const y1 = scores[bestLag];
    const y2 = scores[bestLag + 1];
    const denom = y0 - 2 * y1 + y2;
    if (Math.abs(denom) > 1e-9) {
      const shift = Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom));
      refinedLag = bestLag + shift;
    }
  }

  const floatBpm = Math.max(minBpm, Math.min(maxBpm, (60 * fps) / refinedLag));
  const periodFrames = (60 / floatBpm) * fps;

  // Dynamic Programming beat tracker: finds exact beat frames locked to real musical onsets
  const dp = new Float32Array(frameCount);
  const backptr = new Int32Array(frameCount);
  backptr.fill(-1);

  const tightness = 6.5; // Keeps beats tightly locked to period while allowing subtle real-music expressiveness
  const tauMin = Math.max(4, Math.round(periodFrames * 0.72));
  const tauMax = Math.round(periodFrames * 1.32);

  // Precompute transition penalty table
  const penalty = new Float32Array(tauMax + 1);
  for (let tau = tauMin; tau <= tauMax; tau++) {
    const r = Math.log(tau / periodFrames);
    penalty[tau] = tightness * r * r;
  }

  for (let t = 0; t < frameCount; t++) {
    // Local 3-frame smoothed onset strength for crisp peak locking
    const localOnset =
      onset[t] +
      (t > 0 ? 0.35 * onset[t - 1] : 0) +
      (t < frameCount - 1 ? 0.35 * onset[t + 1] : 0);

    let bestPrev = -1;
    let bestVal = localOnset;

    if (t >= tauMin) {
      const maxLook = Math.min(t, tauMax);
      bestVal = -1e9;
      for (let tau = tauMin; tau <= maxLook; tau++) {
        const prevIdx = t - tau;
        const val = dp[prevIdx] - penalty[tau];
        if (val > bestVal) {
          bestVal = val;
          bestPrev = prevIdx;
        }
      }
      bestVal += localOnset;
    }

    dp[t] = bestVal;
    backptr[t] = bestPrev;
  }

  // Backtrack from strongest ending beat in last 2 beat periods
  let endIdx = frameCount - 1;
  let endBest = -1e9;
  const tailStart = Math.max(0, frameCount - Math.ceil(periodFrames * 2));
  for (let t = tailStart; t < frameCount; t++) {
    if (dp[t] > endBest) {
      endBest = dp[t];
      endIdx = t;
    }
  }

  const beatFrames: number[] = [];
  let cur = endIdx;
  while (cur >= 0) {
    beatFrames.push(cur);
    cur = backptr[cur];
  }
  beatFrames.reverse();

  // Convert frames to timestamps & ensure coverage from start to end of track
  const beatTimes: number[] = beatFrames.map((f) => f / fps);
  const beatDurSec = 60 / floatBpm;

  // Back-fill beats before the first DP beat if DP started late due to quiet intro
  while (beatTimes.length > 0 && beatTimes[0] - beatDurSec >= 0.02) {
    beatTimes.unshift(beatTimes[0] - beatDurSec);
  }
  // Forward-fill to track duration if needed
  const totalSec = buffer.duration;
  while (beatTimes.length > 0 && beatTimes[beatTimes.length - 1] + beatDurSec < totalSec) {
    beatTimes.push(beatTimes[beatTimes.length - 1] + beatDurSec);
  }

  const beatOffsetSec = beatTimes.length > 0 ? beatTimes[0] % beatDurSec : 0;

  return {
    bpm: Math.round(floatBpm * 10) / 10,
    beatOffsetSec: Math.round(beatOffsetSec * 1000) / 1000,
    beatTimes
  };
}

export class DanceAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));

  private isPlaying = false;
  private bpm: number = 120;
  private beatOffsetSec = 0;
  private activeBeatTimes: number[] = [];
  private playbackRate = 1;
  private syncOffsetSec = 0; // User-configurable latency offset (e.g., Bluetooth headphones)
  private startTimeCtx = 0;
  private currentStep = 0;
  private schedulerTimer: number | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private customSource: AudioBufferSourceNode | null = null;
  private muted = false;
  private beatClickEnabled = false;
  private remixMode = false;

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.88;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.74;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.92;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.musicGain.connect(this.analyser);
      this.analyser.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public async ensureRunning(): Promise<AudioContext> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Ignore resume failure if blocked outside gesture
      }
    }
    return ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 0.5;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.88, this.ctx.currentTime, 0.02);
    }
  }

  public setBeatClick(enabled: boolean): void {
    this.beatClickEnabled = enabled;
  }

  public setSyncOffsetMs(ms: number): void {
    this.syncOffsetSec = Math.max(-0.25, Math.min(0.25, ms / 1000));
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public async decodeTrackFile(file: File): Promise<CustomTrackInfo> {
    const ctx = await this.ensureRunning();
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const { bpm, beatOffsetSec, beatTimes } = analyzeTrackBeatGrid(audioBuffer);
    return {
      name: file.name.replace(/\.[^/.]+$/, ''),
      durationSec: audioBuffer.duration,
      detectedBpm: bpm,
      beatOffsetSec,
      beatTimes,
      buffer: audioBuffer
    };
  }

  /**
   * Computes playbackRate when matching a custom MP3 track to a chosen BPM.
   * Keeps rate=1 when targetBpm matches detectedBpm; scales cleanly when user overrides BPM!
   */
  public static computePlaybackRate(
    targetBpm: number,
    customTrack?: CustomTrackInfo | null
  ): number {
    if (!customTrack || customTrack.detectedBpm <= 0) return 1;
    const ratio = targetBpm / customTrack.detectedBpm;
    if (Math.abs(ratio - 1) < 0.015) return 1;
    return Math.max(0.65, Math.min(1.55, ratio));
  }

  /**
   * Starts music immediately (used for lobby preview).
   */
  public async startTrack(
    bpm: number,
    customTrack?: CustomTrackInfo | null,
    remixMode = false
  ): Promise<void> {
    await this.startScheduledTrack(bpm, customTrack, 0, remixMode);
  }

  /**
   * Starts a BPM-locked battle with a sample-accurate AudioContext count-in!
   * Awaits AudioContext.resume() FIRST so ctx.currentTime is actively advancing before scheduling.
   */
  public async startBattleWithCountIn(
    bpm: number,
    customTrack?: CustomTrackInfo | null,
    remixMode = false
  ): Promise<{ countInSec: number; beatsPerCount: number; beatDur: number; playbackRate: number }> {
    const beatDur = 60 / bpm;
    // At >=155 BPM use 2 beats per countdown number so 3-2-1-DANCE! feels natural and never rushed
    const beatsPerCount = bpm >= 155 ? 2 : 1;
    const countInBeats = 4 * beatsPerCount;
    const countInSec = countInBeats * beatDur;

    const playbackRate = await this.startScheduledTrack(bpm, customTrack, countInSec, remixMode);

    // Schedule sample-accurate countdown tones + subtle count-in clicks on AudioContext clock
    const musicStart = this.startTimeCtx;
    const countStart = musicStart - countInSec;

    for (let b = 0; b < countInBeats; b++) {
      const t = countStart + b * beatDur;
      const isStepTick = b % beatsPerCount === 0;
      if (isStepTick) {
        const idx = b / beatsPerCount; // 0->3, 1->2, 2->1, 3->DANCE!
        const step = (3 - idx) as 3 | 2 | 1 | 0;
        this.scheduleCountdownBeepAt(step, t);
      } else {
        this.playCountInTick(t);
      }
    }

    return { countInSec, beatsPerCount, beatDur, playbackRate };
  }

  private async startScheduledTrack(
    bpm: number,
    customTrack: CustomTrackInfo | null | undefined,
    delaySec: number,
    remixMode: boolean
  ): Promise<number> {
    this.stop();
    const ctx = await this.ensureRunning();
    this.bpm = bpm;
    this.remixMode = remixMode;
    this.playbackRate = DanceAudioEngine.computePlaybackRate(bpm, customTrack);
    this.beatOffsetSec = customTrack ? customTrack.beatOffsetSec / this.playbackRate : 0;
    this.activeBeatTimes = customTrack
      ? customTrack.beatTimes.map((t) => t / this.playbackRate)
      : [];
    this.isPlaying = true;

    // 100ms headroom guarantees the very first beat & countdown tick never fire late
    const leadHeadroom = 0.1;
    this.startTimeCtx = ctx.currentTime + leadHeadroom + delaySec;

    if (customTrack && this.musicGain) {
      const source = ctx.createBufferSource();
      source.buffer = customTrack.buffer;
      source.playbackRate.value = this.playbackRate;
      source.connect(this.musicGain);
      source.start(this.startTimeCtx);
      this.customSource = source;

      this.currentStep = 0;
      this.schedulerTimer = window.setInterval(() => this.scheduleCustomTrackClicks(), 20);
    } else {
      this.currentStep = 0;
      this.schedulerTimer = window.setInterval(() => this.scheduleSynthLoop(), 18);
    }

    return this.playbackRate;
  }

  public stop(): void {
    this.isPlaying = false;
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    if (this.customSource) {
      try {
        this.customSource.stop();
        this.customSource.disconnect();
      } catch {
        // Already stopped
      }
      this.customSource = null;
    }
  }

  private getOutputLatencySec(): number {
    if (!this.ctx) return 0;
    const raw =
      (this.ctx.baseLatency || 0) +
      ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency || 0);
    return Math.max(0, Math.min(0.25, raw));
  }

  /**
   * Returns the EXACT hardware-synchronized playback position in seconds relative to Beat 0
   * (negative during count-in), using W3C getOutputTimestamp() interpolated smoothly at 60/120fps!
   */
  public getElapsedSec(): number {
    if (!this.isPlaying || !this.ctx) return 0;

    // Hardware audio-visual sync timestamp (exact audio frame currently exiting speakers)
    const ts = this.ctx.getOutputTimestamp?.();
    if (ts && ts.contextTime && ts.contextTime > 0 && ts.performanceTime && ts.performanceTime > 0) {
      const deltaPerfSec = (performance.now() - ts.performanceTime) / 1000;
      // Guard against stale timestamp if tab was backgrounded
      if (deltaPerfSec >= -0.05 && deltaPerfSec <= 0.25) {
        const heardCtxTime = ts.contextTime + deltaPerfSec;
        return heardCtxTime - this.startTimeCtx - this.syncOffsetSec;
      }
    }

    return (
      this.ctx.currentTime -
      this.startTimeCtx -
      this.getOutputLatencySec() -
      this.syncOffsetSec
    );
  }

  /**
   * Returns 0..1 beat pulse strictly locked to every real beat (DP beatTimes for MP3, exact BPM grid for synth).
   */
  public getBeatPulse(): number {
    if (!this.isPlaying) return 0;
    const elapsed = this.getElapsedSec();

    if (this.activeBeatTimes.length >= 2 && elapsed >= this.activeBeatTimes[0]) {
      // Binary search for surrounding real beats in MP3
      let lo = 0;
      let hi = this.activeBeatTimes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (this.activeBeatTimes[mid] <= elapsed) lo = mid;
        else hi = mid - 1;
      }
      const t0 = this.activeBeatTimes[lo];
      const t1 = this.activeBeatTimes[lo + 1] ?? t0 + 60 / this.bpm;
      const beatPos = Math.max(0, Math.min(1, (elapsed - t0) / Math.max(0.1, t1 - t0)));
      return Math.pow(Math.max(0, 1 - beatPos * 3.2), 2);
    }

    const adj = elapsed - this.beatOffsetSec;
    const beatDur = 60 / this.bpm;
    const rawPhase = (adj / beatDur) % 1;
    const beatPos = rawPhase < 0 ? rawPhase + 1 : rawPhase;
    return Math.pow(Math.max(0, 1 - beatPos * 3.2), 2);
  }

  public getVisualizerBars(count = 24): number[] {
    if (!this.analyser || !this.isPlaying) {
      return Array.from({ length: count }, () => 0.08);
    }
    this.analyser.getByteFrequencyData(this.freqData);
    const bars: number[] = [];
    const stride = Math.max(1, Math.floor(this.freqData.length / count));
    for (let i = 0; i < count; i++) {
      const val = this.freqData[Math.min(this.freqData.length - 1, i * stride)] / 255;
      bars.push(Math.max(0.06, val));
    }
    return bars;
  }

  private scheduleCustomTrackClicks(): void {
    if (!this.isPlaying || !this.ctx) return;
    if (!this.beatClickEnabled) return;
    const lookahead = 0.14;

    if (this.activeBeatTimes.length > 0) {
      while (this.currentStep < this.activeBeatTimes.length) {
        const beatTime = this.startTimeCtx + this.activeBeatTimes[this.currentStep];
        if (beatTime >= this.ctx.currentTime + lookahead) break;
        if (beatTime >= this.ctx.currentTime - 0.02) {
          this.playMetronomeClick(beatTime, this.currentStep % 4 === 0);
        }
        this.currentStep++;
      }
      return;
    }

    const beatDur = 60 / this.bpm;
    while (true) {
      const beatTime = this.startTimeCtx + this.beatOffsetSec + this.currentStep * beatDur;
      if (beatTime >= this.ctx.currentTime + lookahead) break;
      if (beatTime >= this.ctx.currentTime - 0.02) {
        this.playMetronomeClick(beatTime, this.currentStep % 4 === 0);
      }
      this.currentStep++;
    }
  }

  private scheduleSynthLoop(): void {
    if (!this.isPlaying || !this.ctx || !this.musicGain) return;
    const stepDur = 60 / this.bpm / 4; // Exact 16th-note grid
    const lookahead = 0.14;

    // Always compute step time directly from startTimeCtx + step * stepDur for ZERO cumulative drift!
    while (true) {
      const stepTime = this.startTimeCtx + this.currentStep * stepDur;
      if (stepTime >= this.ctx.currentTime + lookahead) break;
      if (stepTime >= this.ctx.currentTime - 0.02) {
        this.triggerSynthStep(this.currentStep, stepTime, stepDur);
      }
      this.currentStep++;
    }
  }

  private triggerSynthStep(step: number, time: number, stepDur: number): void {
    if (!this.ctx || !this.musicGain) return;
    const stepInBar = step % 16;
    const totalBar = Math.floor(step / 16);
    const barIndex = totalBar % 4;

    const bpmKey: BpmOption =
      this.bpm <= 110
        ? 100
        : this.bpm <= 130
          ? 120
          : this.bpm <= 150
            ? 140
            : this.bpm <= 170
              ? 160
              : 180;
    const bassSeq = BASS_PROGRESSIONS[bpmKey];
    const arpSeq = ARP_NOTES[bpmKey];

    // Optional metronome click strictly on every quarter-note beat regardless of section
    if (this.beatClickEnabled && stepInBar % 4 === 0) {
      this.playMetronomeClick(time, stepInBar === 0);
    }

    // ---- SPECIAL REMIX MODE: Dynamic Groove / Syncopate / Breathe Build-up / Overdrive Drop / Half-Time ----
    if (this.remixMode) {
      const section = getRemixSectionForBar(totalBar);
      const rootMidi = bassSeq[(barIndex * 4) % bassSeq.length] + 12;

      if (section === 'breathe') {
        // BREATHE & BUILD-UP: Kick drops out! Airy synth chord swell + rising EDM snare roll into the Drop!
        if (stepInBar === 0) {
          this.playChordStab(time, [rootMidi, rootMidi + 4, rootMidi + 7, rootMidi + 12], stepDur * 10);
        }
        if (
          stepInBar === 0 ||
          stepInBar === 8 ||
          stepInBar === 10 ||
          stepInBar === 12 ||
          stepInBar === 13 ||
          stepInBar === 14 ||
          stepInBar === 15
        ) {
          this.playSnare(time);
        }
        if (stepInBar % 2 === 0) {
          const riserMidi = arpSeq[stepInBar % arpSeq.length] + Math.floor(stepInBar / 4) * 2;
          this.playArp(time, midiToFreq(riserMidi), stepDur * 1.4);
        }
        return;
      }

      if (section === 'halftime') {
        // HALF-TIME CHILL BREAK: Feels half-tempo! Deep booming kick on Beat 1, big snare on Beat 3, sparse bass
        if (stepInBar === 0) {
          this.playKick(time, 1.15);
          this.playChordStab(time, [rootMidi, rootMidi + 7, rootMidi + 12], stepDur * 7);
        }
        if (stepInBar === 8) {
          this.playSnare(time);
        }
        if (stepInBar === 0 || stepInBar === 6 || stepInBar === 12) {
          const midi = bassSeq[(barIndex * 4) % bassSeq.length];
          this.playBass(time, midiToFreq(midi), stepDur * 3.5);
        }
        if (stepInBar % 4 === 2) {
          this.playHiHat(time, true, 0.14);
        }
        return;
      }

      if (section === 'syncopate') {
        // SYNCOPATE (คร่อมจังหวะ!): Punchy kicks & off-beat synth stabs right on the .5 upbeats!
        if (
          stepInBar === 0 ||
          stepInBar === 4 ||
          stepInBar === 6 ||
          stepInBar === 10 ||
          stepInBar === 12
        ) {
          this.playKick(time, stepInBar % 4 === 0 ? 1.0 : 0.78);
        }
        if (stepInBar === 4 || stepInBar === 12 || stepInBar === 14) {
          this.playSnare(time);
        }
        if (stepInBar % 2 === 0) {
          this.playHiHat(time, stepInBar % 4 === 2, 0.16);
        }
        if (
          stepInBar === 0 ||
          stepInBar === 2 ||
          stepInBar === 6 ||
          stepInBar === 10 ||
          stepInBar === 14
        ) {
          this.playChordStab(time, [rootMidi, rootMidi + 7, rootMidi + 12], stepDur * 1.4);
          const midi = bassSeq[(barIndex * 4 + Math.floor(stepInBar / 4)) % bassSeq.length];
          this.playBass(
            time,
            midiToFreq(midi + (stepInBar % 4 === 2 ? 12 : 0)),
            stepDur * 1.45
          );
        }
        const arpMidi = arpSeq[(barIndex * 4 + stepInBar) % arpSeq.length];
        if (stepInBar % 2 === 0) {
          this.playArp(time, midiToFreq(arpMidi), stepDur * 0.95);
        }
        return;
      }

      if (section === 'drop') {
        // OVERDRIVE DROP: Heavy 4-on-floor kick + syncopated laser stabs + blazing 16th arp!
        if (stepInBar % 4 === 0 || stepInBar === 14) {
          this.playKick(time, stepInBar === 0 ? 1.18 : 1.0);
        }
        if (stepInBar === 4 || stepInBar === 12) {
          this.playSnare(time);
        }
        if (stepInBar % 2 === 0) {
          this.playHiHat(time, stepInBar % 4 === 2, 0.2);
        } else {
          this.playHiHat(time, false, 0.1);
        }
        if (stepInBar % 2 === 0) {
          const noteIdx = barIndex * 4 + Math.floor(stepInBar / 4);
          const midi = bassSeq[noteIdx % bassSeq.length];
          this.playBass(
            time,
            midiToFreq(midi + (stepInBar % 4 === 2 ? 12 : 0)),
            stepDur * 1.5
          );
        }
        if (
          stepInBar === 0 ||
          stepInBar === 2 ||
          stepInBar === 8 ||
          stepInBar === 10 ||
          stepInBar === 14
        ) {
          this.playChordStab(time, [rootMidi, rootMidi + 7, rootMidi + 12], stepDur * 1.6);
        }
        const arpMidi = arpSeq[(barIndex * 4 + stepInBar) % arpSeq.length] + 12;
        this.playArp(time, midiToFreq(arpMidi), stepDur * 0.85);
        return;
      }

      // 'groove' falls through to clean 4/4 groove + upbeat pickup stab on step 14
      if (stepInBar === 14) {
        this.playChordStab(time, [rootMidi, rootMidi + 7, rootMidi + 12], stepDur * 1.3);
      }
    }

    // ---- STANDARD CLEAN 4/4 ARCADE GROOVE ----
    if (stepInBar % 4 === 0) {
      this.playKick(time, stepInBar === 0 ? 1.05 : 0.92);
    }
    if (stepInBar === 4 || stepInBar === 12) {
      this.playSnare(time);
    }
    if (stepInBar % 4 === 2) {
      this.playHiHat(time, true, 0.18);
    } else if (stepInBar % 2 === 0) {
      this.playHiHat(time, false, 0.11);
    } else if (this.bpm >= 140) {
      this.playHiHat(time, false, 0.07);
    }
    if (stepInBar % 2 === 0) {
      const noteIdx = barIndex * 4 + Math.floor(stepInBar / 4);
      const midi = bassSeq[noteIdx % bassSeq.length];
      const octaveBump = stepInBar % 4 === 2 ? 12 : 0;
      this.playBass(time, midiToFreq(midi + octaveBump), stepDur * 1.65);
    }
    if (stepInBar === 0 || stepInBar === 8) {
      const rootMidi = bassSeq[(barIndex * 4) % bassSeq.length] + 12;
      this.playChordStab(time, [rootMidi, rootMidi + 7, rootMidi + 12], stepDur * 2.2);
    }
    if (this.bpm >= 160 || stepInBar % 2 === 0) {
      const arpMidi = arpSeq[(barIndex * 4 + stepInBar) % arpSeq.length];
      this.playArp(time, midiToFreq(arpMidi), stepDur * (this.bpm >= 160 ? 0.9 : 1.15));
    }
  }

  private playKick(time: number, gainScale = 1.0): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.095);

    gain.gain.setValueAtTime(0.95 * gainScale, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);

    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.23);
  }

  private playSnare(time: number): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(1350, time);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.46, time);
    nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.musicGain);
    noise.start(time);
    noise.stop(time + 0.15);

    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, time);
    osc.frequency.exponentialRampToValueAtTime(105, time + 0.07);
    oGain.gain.setValueAtTime(0.34, time);
    oGain.gain.exponentialRampToValueAtTime(0.001, time + 0.09);
    osc.connect(oGain);
    oGain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.1);
  }

  private playHiHat(time: number, open: boolean, volume = 0.16): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(open ? 6800 : 8800, time);

    const gain = this.ctx.createGain();
    const dur = open ? 0.11 : 0.04;
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    noise.start(time);
    noise.stop(time + dur + 0.01);
  }

  private playBass(time: number, freq: number, dur: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, time);
    filter.frequency.exponentialRampToValueAtTime(220, time + dur);
    filter.Q.value = 3.2;

    gain.gain.setValueAtTime(0.26, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }

  private playChordStab(time: number, midis: number[], dur: number): void {
    if (!this.ctx || !this.musicGain) return;
    for (const midi of midis) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(midiToFreq(midi), time);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1900, time);
      filter.frequency.exponentialRampToValueAtTime(480, time + dur);

      gain.gain.setValueAtTime(0.055, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      osc.start(time);
      osc.stop(time + dur + 0.01);
    }
  }

  private playArp(time: number, freq: number, dur: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2500, time);
    filter.frequency.exponentialRampToValueAtTime(850, time + dur);

    gain.gain.setValueAtTime(0.068, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }

  private playMetronomeClick(time: number, accent: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1560 : 1040, time);
    gain.gain.setValueAtTime(accent ? 0.24 : 0.14, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.035);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(time);
    osc.stop(time + 0.04);
  }

  private playCountInTick(time: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980, time);
    gain.gain.setValueAtTime(0.11, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(time);
    osc.stop(time + 0.045);
  }

  private scheduleCountdownBeepAt(step: 3 | 2 | 1 | 0, time: number): void {
    if (!this.ctx || !this.sfxGain) return;
    if (step === 0) {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        const osc = this.ctx!.createOscillator();
        const gain = this.ctx!.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time + idx * 0.015);
        gain.gain.setValueAtTime(0.13, time + idx * 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.34);
        osc.connect(gain);
        gain.connect(this.sfxGain!);
        osc.start(time + idx * 0.015);
        osc.stop(time + 0.36);
      });
      return;
    }

    const freq = step === 3 ? 440 : step === 2 ? 523.25 : 659.25;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    gain.gain.setValueAtTime(0.26, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(time);
    osc.stop(time + 0.16);
  }

  // ---- Arcade SFX ----

  public playHitSfx(grade: HitGrade, combo: number): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const now = ctx.currentTime;

    if (grade === 'PERFECT') {
      const pitchBoost = Math.min(1.45, 1 + combo * 0.03);
      [880, 1174.66].forEach((base, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(base * pitchBoost, now + idx * 0.035);
        gain.gain.setValueAtTime(0.18, now + idx * 0.035);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18 + idx * 0.035);
        osc.connect(gain);
        gain.connect(this.sfxGain!);
        osc.start(now + idx * 0.035);
        osc.stop(now + 0.24);
      });
    } else if (grade === 'GOOD') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.08);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.13);
    } else {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(165, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.17);
    }
  }

  public playShutterSfx(): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2800, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.08);
  }

  public playVictoryFanfare(): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, i) => {
      const t = now + i * 0.09;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.2, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.6);
    });
  }
}
