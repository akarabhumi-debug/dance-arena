import type { BpmOption, CustomTrackInfo, HitGrade } from '../types/game';
import { getRemixBarOffsets } from './poses';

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
 * High-precision Constant-BPM + Phase Comb-Filter Analyzer for uploaded .mp3/.wav tracks.
 * Avoids wobbly beat drift by jointly optimizing exact (bpm, beatOffsetSec) to 0.1 BPM & ~10ms
 * directly against kick/snare percussive onset flux across up to 90 seconds of the song!
 */
export function analyzeTrackBeatGrid(buffer: AudioBuffer): {
  bpm: number;
  beatOffsetSec: number;
  beatTimes: number[];
} {
  const sampleRate = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const maxSamples = Math.min(ch0.length, sampleRate * 90);
  const hop = 256;
  const frameCount = Math.floor(maxSamples / hop);
  if (frameCount < 160) {
    return { bpm: 120, beatOffsetSec: 0, beatTimes: [] };
  }

  // Dual-band transient detector: lowpass (~170Hz) for kicks + highpass diff for snares/claps
  const rcLow = 1 / (2 * Math.PI * 170);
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

  // Half-wave onset flux with local baseline suppression so crisp transients stand out
  const onset = new Float32Array(frameCount);
  let maxOnset = 1e-6;
  for (let i = 1; i < frameCount; i++) {
    const lf = Math.max(0, lowEnv[i] - lowEnv[i - 1]);
    const hf = Math.max(0, highEnv[i] - highEnv[i - 1]);
    const v = lf * 0.78 + hf * 0.22;
    onset[i] = v;
    if (v > maxOnset) maxOnset = v;
  }
  for (let i = 0; i < frameCount; i++) {
    onset[i] /= maxOnset;
  }

  const fps = sampleRate / hop;
  const totalSec = frameCount / fps;

  // Helper: evaluate exact beat-grid alignment energy for any (bpm, phaseSec)
  const scoreGrid = (bpm: number, phaseSteps: number): { bestScore: number; bestPhase: number } => {
    const beatDur = 60 / bpm;
    let bestScore = -1;
    let bestPhase = 0;

    for (let p = 0; p < phaseSteps; p++) {
      const phase = (p / phaseSteps) * beatDur;
      let sum = 0;
      let count = 0;
      for (let t = phase; t < totalSec; t += beatDur) {
        const idx = Math.round(t * fps);
        if (idx >= 1 && idx < frameCount - 1) {
          sum += onset[idx] + 0.45 * onset[idx - 1] + 0.45 * onset[idx + 1];
          count++;
        }
      }
      const avg = count > 0 ? sum / count : 0;
      if (avg > bestScore) {
        bestScore = avg;
        bestPhase = phase;
      }
    }
    return { bestScore, bestPhase };
  };

  // Stage 1: Coarse scan across 82..188 BPM (1 BPM steps)
  const coarse: Array<{ bpm: number; score: number }> = [];
  for (let b = 82; b <= 188; b += 1) {
    const { bestScore } = scoreGrid(b, 16);
    // Mild dance-music tempo prior around 126 BPM to break exact 2x/0.5x ties cleanly
    const prior = 0.86 + 0.14 * Math.exp(-0.5 * Math.pow((b - 126) / 38, 2));
    coarse.push({ bpm: b, score: bestScore * prior });
  }
  coarse.sort((a, b) => b.score - a.score);

  // Pick top 4 distinct BPM peaks (at least 3 BPM apart)
  const seeds: number[] = [];
  for (const c of coarse) {
    if (seeds.every((s) => Math.abs(s - c.bpm) >= 3)) {
      seeds.push(c.bpm);
      if (seeds.length >= 4) break;
    }
  }

  // Stage 2: Fine 0.1 BPM × 40-phase optimization around each top peak!
  let bestBpm = 120;
  let bestOffset = 0;
  let bestFineScore = -1;

  for (const seed of seeds) {
    for (let b = Math.max(80, seed - 1.5); b <= Math.min(190, seed + 1.5); b += 0.1) {
      const roundedB = Math.round(b * 10) / 10;
      const { bestScore, bestPhase } = scoreGrid(roundedB, 40);
      const prior = 0.88 + 0.12 * Math.exp(-0.5 * Math.pow((roundedB - 126) / 38, 2));
      const weighted = bestScore * prior;
      if (weighted > bestFineScore) {
        bestFineScore = weighted;
        bestBpm = roundedB;
        bestOffset = bestPhase;
      }
    }
  }

  // Prevent half-tempo folding on fast 165-190 BPM tracks (e.g. 174 BPM detected as 87 BPM)
  if (bestBpm < 96 && bestBpm * 2 <= 190) {
    const baseRaw = scoreGrid(bestBpm, 40);
    const doubleRaw = scoreGrid(bestBpm * 2, 40);
    if (doubleRaw.bestScore >= baseRaw.bestScore * 0.85) {
      bestBpm = Math.round(bestBpm * 2 * 10) / 10;
      bestOffset = doubleRaw.bestPhase;
    }
  }

  // Snap to integer BPM if within 0.15 BPM of a clean integer (studio tracks are almost always integer BPM!)
  const nearestInt = Math.round(bestBpm);
  if (Math.abs(bestBpm - nearestInt) <= 0.15) {
    const intCheck = scoreGrid(nearestInt, 48);
    bestBpm = nearestInt;
    bestOffset = intCheck.bestPhase;
  }

  const beatDur = 60 / bestBpm;
  const beatTimes: number[] = [];
  for (let t = bestOffset; t < buffer.duration; t += beatDur) {
    beatTimes.push(t);
  }

  return {
    bpm: bestBpm,
    beatOffsetSec: Math.round(bestOffset * 1000) / 1000,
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
        // Ignore resume failure outside user gesture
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
   * Starts music immediately (used for lobby TEST preview — animates BeatBar live too!).
   */
  public async startTrack(
    bpm: number,
    customTrack?: CustomTrackInfo | null,
    remixMode = false,
    beatOffsetOverrideSec?: number
  ): Promise<void> {
    await this.startScheduledTrack(bpm, customTrack, 0, remixMode, beatOffsetOverrideSec);
  }

  /**
   * Starts a BPM-locked battle with a sample-accurate AudioContext count-in!
   * Awaits AudioContext.resume() FIRST so ctx.currentTime is actively advancing before scheduling.
   */
  public async startBattleWithCountIn(
    bpm: number,
    customTrack?: CustomTrackInfo | null,
    remixMode = false,
    beatOffsetOverrideSec?: number
  ): Promise<{ countInSec: number; beatsPerCount: number; beatDur: number }> {
    const beatDur = 60 / bpm;
    // At >=155 BPM use 2 beats per countdown number so 3-2-1-DANCE! feels natural and never rushed
    const beatsPerCount = bpm >= 155 ? 2 : 1;
    const countInBeats = 4 * beatsPerCount;
    const countInSec = countInBeats * beatDur;

    await this.startScheduledTrack(bpm, customTrack, countInSec, remixMode, beatOffsetOverrideSec);

    // Schedule sample-accurate countdown tones aligned to exact Beat 0 (+ beatOffsetSec for MP3!)
    const musicBeatZero = this.startTimeCtx + this.beatOffsetSec;
    const countStart = musicBeatZero - countInSec;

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

    return { countInSec, beatsPerCount, beatDur };
  }

  private async startScheduledTrack(
    bpm: number,
    customTrack: CustomTrackInfo | null | undefined,
    delaySec: number,
    remixMode: boolean,
    beatOffsetOverrideSec?: number
  ): Promise<void> {
    this.stop();
    const ctx = await this.ensureRunning();
    this.bpm = bpm;
    this.remixMode = remixMode;
    this.beatOffsetSec =
      beatOffsetOverrideSec !== undefined
        ? beatOffsetOverrideSec
        : customTrack
          ? customTrack.beatOffsetSec
          : 0;
    this.isPlaying = true;

    // 100ms headroom guarantees the very first beat & countdown tick never fire late
    const leadHeadroom = 0.1;
    this.startTimeCtx = ctx.currentTime + leadHeadroom + delaySec;

    if (customTrack && this.musicGain) {
      // Always keep custom MP3 at natural 1.0x speed (never unexpectedly chipmunk!)
      const source = ctx.createBufferSource();
      source.buffer = customTrack.buffer;
      source.playbackRate.value = 1;
      source.connect(this.musicGain);
      source.start(this.startTimeCtx);
      this.customSource = source;

      this.currentStep = 0;
      this.schedulerTimer = window.setInterval(() => this.scheduleCustomTrackClicks(), 18);
    } else {
      this.currentStep = 0;
      this.schedulerTimer = window.setInterval(() => this.scheduleSynthLoop(), 18);
    }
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
    return Math.max(0, Math.min(0.2, raw));
  }

  /**
   * Returns exact elapsed seconds relative to track start (0 = track start; negative during count-in),
   * using monotonic AudioContext.currentTime compensated cleanly for hardware output latency + user syncOffset.
   */
  public getElapsedSec(): number {
    if (!this.isPlaying || !this.ctx) return 0;
    return (
      this.ctx.currentTime -
      this.startTimeCtx -
      this.getOutputLatencySec() -
      this.syncOffsetSec
    );
  }

  /**
   * Returns 0..1 beat pulse strictly locked to every integer beat of the active BPM and beatOffsetSec.
   */
  public getBeatPulse(): number {
    if (!this.isPlaying) return 0;
    const adj = this.getElapsedSec() - this.beatOffsetSec;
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
    const beatDur = 60 / this.bpm;
    const lookahead = 0.14;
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

    // ---- SPECIAL REMIX MODE: Shared bar-for-bar pose offsets so EVERY syncopated pose has an audible accent! ----
    if (this.remixMode) {
      const { section, offsets } = getRemixBarOffsets(totalBar);
      const offsetHere = stepInBar / 4; // 0, 0.25, 0.5, ..., 3.75
      const isPoseHitHere = offsets.some((o) => Math.abs(o - offsetHere) < 0.01);
      const isSyncopatedHitHere = isPoseHitHere && stepInBar % 4 !== 0;
      const rootMidi = bassSeq[(barIndex * 4) % bassSeq.length] + 12;

      if (this.beatClickEnabled && isSyncopatedHitHere) {
        this.playSyncopationTick(time);
      }

      if (section === 'breathe') {
        // BREATHE & BUILD-UP: Kick drops out! Airy chord swell + rising snare roll into the Drop!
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
        // HALF-TIME CHILL BREAK: Deep booming kick on Beat 1, huge snare on Beat 3, sparse chill bass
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
        // SYNCOPATE: Anchor kick on every beat + crisp synth stab & clap RIGHT ON every exact pose offset!
        if (stepInBar % 4 === 0) {
          this.playKick(time, stepInBar === 0 ? 1.05 : 0.85);
        }
        if (stepInBar === 4 || stepInBar === 12) {
          this.playSnare(time);
        }
        if (isPoseHitHere) {
          this.playChordStab(
            time,
            [rootMidi, rootMidi + 7, rootMidi + (isSyncopatedHitHere ? 15 : 12)],
            stepDur * 1.35
          );
          if (isSyncopatedHitHere) {
            this.playSyncopationAccent(time);
          }
        }
        if (stepInBar % 2 === 0) {
          this.playHiHat(time, stepInBar % 4 === 2, 0.15);
          const midi = bassSeq[(barIndex * 4 + Math.floor(stepInBar / 4)) % bassSeq.length];
          this.playBass(time, midiToFreq(midi + (stepInBar % 4 === 2 ? 12 : 0)), stepDur * 1.45);
        }
        return;
      }

      if (section === 'drop') {
        // OVERDRIVE DROP: Heavy 4-on-floor kick + crisp snare + laser stab RIGHT ON every pose hit!
        if (stepInBar % 4 === 0) {
          this.playKick(time, stepInBar === 0 ? 1.18 : 1.0);
        }
        if (stepInBar === 4 || stepInBar === 12) {
          this.playSnare(time);
        }
        if (isPoseHitHere) {
          this.playChordStab(time, [rootMidi, rootMidi + 7, rootMidi + 12], stepDur * 1.5);
          if (isSyncopatedHitHere) {
            this.playSyncopationAccent(time);
          }
        }
        if (stepInBar % 2 === 0) {
          this.playHiHat(time, stepInBar % 4 === 2, 0.18);
          const noteIdx = barIndex * 4 + Math.floor(stepInBar / 4);
          const midi = bassSeq[noteIdx % bassSeq.length];
          this.playBass(time, midiToFreq(midi + (stepInBar % 4 === 2 ? 12 : 0)), stepDur * 1.5);
        } else {
          this.playHiHat(time, false, 0.09);
        }
        const arpMidi = arpSeq[(barIndex * 4 + stepInBar) % arpSeq.length] + 12;
        this.playArp(time, midiToFreq(arpMidi), stepDur * 0.85);
        return;
      }

      // 'groove' falls through to clean 4/4 groove + syncopated pickup accent if pose lands on 3.5!
      if (isSyncopatedHitHere) {
        this.playChordStab(time, [rootMidi, rootMidi + 7, rootMidi + 15], stepDur * 1.3);
        this.playSyncopationAccent(time);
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

  private playSyncopationAccent(time: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, time);
    osc.frequency.exponentialRampToValueAtTime(440, time + 0.065);
    gain.gain.setValueAtTime(0.24, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.09);
  }

  private playSyncopationTick(time: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2080, time);
    gain.gain.setValueAtTime(0.16, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.03);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(time);
    osc.stop(time + 0.035);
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
