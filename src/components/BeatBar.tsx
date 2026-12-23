import React from 'react';
import { beatsPerPoseForDensity, POSE_MAP } from '../engine/poses';
import type { BeatNote, PoseDensity } from '../types/game';
import { PoseSilhouette } from './PoseSilhouette';

interface BeatBarProps {
  notes: BeatNote[];
  elapsedSec: number;
  bpm: number;
  density: PoseDensity;
  beatPulse: number;
  isPlaying: boolean;
}

const HIT_ZONE_PCT = 16; // Hit target sits at 16% from left edge

export const BeatBar: React.FC<BeatBarProps> = ({
  notes,
  elapsedSec,
  bpm,
  density,
  beatPulse,
  isPlaying
}) => {
  const beatDur = 60 / bpm;
  const poseIntervalSec = beatDur * beatsPerPoseForDensity(density);
  // Scale scroll window dynamically so cards stay crisply spaced even at 180 BPM + CRAZY
  const lookaheadSec = Math.max(2.6, Math.min(4.8, poseIntervalSec * 5.2));
  const hitGlowWindow = Math.min(0.32, poseIntervalSec * 0.45);

  const activeNote = notes.find(
    (n) => Math.abs(n.hitTime - elapsedSec) < hitGlowWindow
  );
  const nextNote = notes.find((n) => n.hitTime >= elapsedSec - hitGlowWindow);
  const featuredPose = nextNote ? POSE_MAP[nextNote.poseId] : null;

  // Render subtle beat grid markers synced to BPM
  const firstBeatIdx = Math.max(0, Math.floor((elapsedSec - 0.8) / beatDur));
  const beatTicks: Array<{ idx: number; pct: number; isDownbeat: boolean }> = [];
  for (let b = firstBeatIdx; b < firstBeatIdx + 24; b++) {
    const dt = b * beatDur - elapsedSec;
    const pct = HIT_ZONE_PCT + (dt / lookaheadSec) * (100 - HIT_ZONE_PCT);
    if (pct >= 2 && pct <= 99) {
      beatTicks.push({ idx: b, pct, isDownbeat: b % 4 === 0 });
    }
  }

  return (
    <div className="beat-bar-shell" aria-label="Upcoming dance poses beat bar">
      {/* Left Current Pose Callout */}
      <div className="beat-callout">
        <span className="beat-callout-label">NEXT POSE</span>
        <span
          className="beat-callout-name"
          style={{ color: featuredPose?.accentColor ?? '#00f5ff' }}
        >
          {featuredPose ? featuredPose.name : isPlaying ? 'FINALE!' : 'READY'}
        </span>
        <span className="beat-callout-hint">
          {featuredPose ? featuredPose.tagline : 'Strike on the beat!'}
        </span>
      </div>

      {/* Scrolling Beat Track */}
      <div className="beat-track">
        {/* Horizontal neon rail */}
        <div className="beat-rail" />

        {/* Pulsing BPM tick marks */}
        {isPlaying &&
          beatTicks.map((tick) => (
            <div
              key={tick.idx}
              className={`beat-tick ${tick.isDownbeat ? 'downbeat' : ''}`}
              style={{ left: `${tick.pct}%` }}
            />
          ))}

        {/* Target HIT ZONE ring */}
        <div
          className={`hit-zone-ring ${activeNote ? 'active' : ''}`}
          style={{
            left: `${HIT_ZONE_PCT}%`,
            transform: `translate(-50%, -50%) scale(${1 + beatPulse * 0.14})`
          }}
        >
          <span className="hit-zone-label">HIT</span>
        </div>

        {/* Scrolling Pose Cards */}
        {notes.map((note) => {
          const dt = note.hitTime - elapsedSec;
          if (dt < -0.55 || dt > lookaheadSec + 0.35) return null;

          const leftPct = HIT_ZONE_PCT + (dt / lookaheadSec) * (100 - HIT_ZONE_PCT);
          const pose = POSE_MAP[note.poseId];
          const inWindow = Math.abs(dt) <= hitGlowWindow;
          const passed = dt < -hitGlowWindow;

          return (
            <div
              key={note.id}
              className={`pose-note-card ${inWindow ? 'in-window' : ''} ${passed ? 'passed' : ''}`}
              style={{
                left: `${leftPct}%`,
                borderColor: pose.accentColor,
                boxShadow: inWindow
                  ? `0 0 24px ${pose.accentColor}, inset 0 0 14px ${pose.accentColor}55`
                  : `0 0 10px ${pose.accentColor}55`
              }}
            >
              <PoseSilhouette poseId={note.poseId} color={pose.accentColor} size={46} />
              <span className="pose-note-label" style={{ color: pose.accentColor }}>
                {pose.shortName}
              </span>
            </div>
          );
        })}

        {!isPlaying && (
          <div className="beat-idle-banner">
            MATCH UPCOMING SILHOUETTES WHEN THEY REACH THE HIT ZONE!
          </div>
        )}
      </div>
    </div>
  );
};
