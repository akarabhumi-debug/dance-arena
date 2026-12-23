import type { BpmOption, CustomTrackInfo, HitGrade } from '../types/game';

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
 * Estimates BPM from a decoded AudioBuffer using low-band energy onset autocorrelation.
 */
function estimateBpmFromBuffer(buffer: AudioBuffer): number {
  const sampleRate = buffer.sampleRate;
  const channel = buffer.getChannelData(0);
  // Analyze up to first 45 seconds for speed
  const maxSamples = Math.min(channel.length, sampleRate * 45);
  const hop = 1024;
  const frameCount = Math.floor(maxSamples / hop);
  if (frameCount < 64) return 120;

  const energies = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    const offset = i * hop;
    for (let j = 0; j < hop; j++) {
      const s = channel[offset + j];
      sum += s * s;
    }
    energies[i] = Math.sqrt(sum / hop);
  }

  // Onset strength (positive first difference)
  const onset = new Float32Array(frameCount);
  for (let i = 1; i < frameCount; i++) {
    onset[i] = Math.max(0, energies[i] - energies[i - 1]);
  }

  const fps = sampleRate / hop;
  const minBpm = 85;
  const maxBpm = 195;
  const minLag = Math.floor((60 / maxBpm) * fps);
  const maxLag = Math.ceil((60 / minBpm) * fps);

  let bestLag = Math.round((60 / 120) * fps);
  let bestCorr = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i < frameCount - lag; i++) {
      corr += onset[i] * onset[i + lag];
    }
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  const estimated = Math.round((60 * fps) / bestLag);
  return Math.max(85, Math.min(195, estimated));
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
  private startTimeCtx = 0;
  private nextStepTime = 0;
  private currentStep = 0;
  private schedulerTimer: number | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private customSource: AudioBufferSourceNode | null = null;
  private muted = false;

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.85;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.72;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.9;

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
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public async decodeTrackFile(file: File): Promise<CustomTrackInfo> {
    const ctx = this.ensureContext();
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const detectedBpm = estimateBpmFromBuffer(audioBuffer);
    return {
      name: file.name.replace(/\.[^/.]+$/, ''),
      durationSec: audioBuffer.duration,
      detectedBpm,
      buffer: audioBuffer
    };
  }

  public startTrack(bpm: number, customTrack?: CustomTrackInfo | null): void {
    this.stop();
    const ctx = this.ensureContext();
    this.bpm = bpm;
    this.isPlaying = true;
    this.startTimeCtx = ctx.currentTime + 0.05;

    if (customTrack && this.musicGain) {
      const source = ctx.createBufferSource();
      source.buffer = customTrack.buffer;
      source.connect(this.musicGain);
      source.start(this.startTimeCtx);
      this.customSource = source;
    } else {
      this.currentStep = 0;
      this.nextStepTime = this.startTimeCtx;
      this.schedulerTimer = window.setInterval(() => this.scheduleSynthLoop(), 25);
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

  public getElapsedSec(): number {
    if (!this.isPlaying || !this.ctx) return 0;
    return Math.max(0, this.ctx.currentTime - this.startTimeCtx);
  }

  public getBeatPulse(): number {
    if (!this.isPlaying) return 0;
    const elapsed = this.getElapsedSec();
    const beatPos = (elapsed * (this.bpm / 60)) % 1;
    return Math.pow(Math.max(0, 1 - beatPos * 2.6), 2);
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

  private scheduleSynthLoop(): void {
    if (!this.isPlaying || !this.ctx || !this.musicGain) return;
    const stepDur = 60 / this.bpm / 4; // 16th-note resolution
    const lookahead = 0.14;

    while (this.nextStepTime < this.ctx.currentTime + lookahead) {
      this.triggerSynthStep(this.currentStep, this.nextStepTime, stepDur);
      this.nextStepTime += stepDur;
      this.currentStep++;
    }
  }

  private triggerSynthStep(step: number, time: number, stepDur: number): void {
    if (!this.ctx || !this.musicGain) return;
    const stepInBar = step % 16;
    const barIndex = Math.floor(step / 16) % 4;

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

    // 1. Four-on-the-floor punchy EDM kick (steps 0, 4, 8, 12) + rave syncopation
    if (
      stepInBar % 4 === 0 ||
      (barIndex === 3 && stepInBar === 14) ||
      (this.bpm >= 160 && barIndex % 2 === 1 && stepInBar === 10)
    ) {
      this.playKick(time);
    }

    // 2. Crisp synth snare + clap on beats 2 & 4 (steps 4, 12) + hype fill at 180 BPM
    if (
      stepInBar === 4 ||
      stepInBar === 12 ||
      (this.bpm >= 180 && barIndex === 3 && stepInBar === 15)
    ) {
      this.playSnare(time);
    }

    // 3. Hi-hat groove (offbeats open, 16ths closed)
    if (stepInBar % 2 === 0) {
      this.playHiHat(time, stepInBar % 4 === 2);
    } else if (this.bpm >= 120) {
      this.playHiHat(time, false, this.bpm >= 160 ? 0.12 : 0.08);
    }

    // 4. Driving synthwave bassline on 8th notes
    if (stepInBar % 2 === 0) {
      const noteIdx = barIndex * 4 + Math.floor(stepInBar / 4);
      const midi = bassSeq[noteIdx % bassSeq.length];
      const octaveBump = stepInBar % 4 === 2 ? 12 : 0;
      this.playBass(time, midiToFreq(midi + octaveBump), stepDur * 1.75);
    }

    // 5. Neon arcade arpeggio lead (16th-note overdrive on 160/180 BPM!)
    if (
      this.bpm >= 160 ||
      stepInBar % 2 === 0 ||
      (barIndex % 2 === 1 && stepInBar === 15)
    ) {
      const arpMidi = arpSeq[(barIndex * 4 + stepInBar) % arpSeq.length];
      this.playArp(time, midiToFreq(arpMidi), stepDur * (this.bpm >= 160 ? 0.95 : 1.2));
    }
  }

  private playKick(time: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);

    gain.gain.setValueAtTime(0.95, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.24);

    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.25);
  }

  private playSnare(time: number): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;

    // Noise burst
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(1200, time);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.45, time);
    nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.musicGain);
    noise.start(time);
    noise.stop(time + 0.17);

    // Snare body snap
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, time);
    osc.frequency.exponentialRampToValueAtTime(100, time + 0.08);
    oGain.gain.setValueAtTime(0.32, time);
    oGain.gain.exponentialRampToValueAtTime(0.001, time + 0.1);
    osc.connect(oGain);
    oGain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.11);
  }

  private playHiHat(time: number, open: boolean, volume = 0.16): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(open ? 6500 : 8500, time);

    const gain = this.ctx.createGain();
    const dur = open ? 0.13 : 0.045;
    gain.gain.setValueAtTime(open ? volume * 1.2 : volume, time);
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
    filter.frequency.setValueAtTime(920, time);
    filter.frequency.exponentialRampToValueAtTime(240, time + dur);
    filter.Q.value = 3.5;

    gain.gain.setValueAtTime(0.28, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }

  private playArp(time: number, freq: number, dur: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2600, time);
    filter.frequency.exponentialRampToValueAtTime(900, time + dur);

    gain.gain.setValueAtTime(0.075, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }

  // ---- Arcade SFX ----

  public playCountdownBeep(step: 3 | 2 | 1 | 0): void {
    const ctx = this.ensureContext();
    if (!this.sfxGain) return;
    const now = ctx.currentTime;

    if (step === 0) {
      // "DANCE!" chord burst
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now + idx * 0.025);
        gain.gain.setValueAtTime(0.14, now + idx * 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        osc.connect(gain);
        gain.connect(this.sfxGain!);
        osc.start(now + idx * 0.025);
        osc.stop(now + 0.5);
      });
      return;
    }

    const freq = step === 3 ? 440 : step === 2 ? 523.25 : 659.25;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.03, now + 0.14);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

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
        osc.frequency.setValueAtTime(base * pitchBoost, now + idx * 0.045);
        gain.gain.setValueAtTime(0.18, now + idx * 0.045);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22 + idx * 0.045);
        osc.connect(gain);
        gain.connect(this.sfxGain!);
        osc.start(now + idx * 0.045);
        osc.stop(now + 0.28);
      });
    } else if (grade === 'GOOD') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.1);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.15);
    } else {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(165, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.16);
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.19);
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
