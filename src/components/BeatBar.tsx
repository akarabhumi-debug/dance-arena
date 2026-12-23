import React from 'react';
import { POSE_MAP } from '../engine/poses';
import type { BeatNote } from '../types/game';
import { PoseSilhouette } from './PoseSilhouette';

interface BeatBarProps {
  notes: BeatNote[];
  elapsedSec: number;
  bpm: number;
  beatPulse: number;
  isPlaying: boolean;
}

const LOOKAHEAD_SEC = 5.2; // How many seconds of upcoming notes fit across the track
const HIT_ZONE_PCT = 16; // Hit target sits at 16% from left edge

export const BeatBar: React.FC<BeatBarProps> = ({
  notes,
  elapsedSec,
  bpm,
  beatPulse,
  isPlaying
}) => {
  const activeNote = notes.find(
    (n) => Math.abs(n.hitTime - elapsedSec) < 0.45
  );
  const nextNote = notes.find((n) => n.hitTime >= elapsedSec - 0.25);
  const featuredPose = nextNote ? POSE_MAP[nextNote.poseId] : null;

  // Render subtle beat grid markers synced to BPM
  const beatDur = 60 / bpm;
  const firstBeatIdx = Math.max(0, Math.floor((elapsedSec - 0.8) / beatDur));
  const beatTicks: Array<{ idx: number; pct: number; isDownbeat: boolean }> = [];
  for (let b = firstBeatIdx; b < firstBeatIdx + 18; b++) {
    const dt = b * beatDur - elapsedSec;
    const pct = HIT_ZONE_PCT + (dt / LOOKAHEAD_SEC) * (100 - HIT_ZONE_PCT);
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
          if (dt < -0.65 || dt > LOOKAHEAD_SEC + 0.4) return null;

          const leftPct = HIT_ZONE_PCT + (dt / LOOKAHEAD_SEC) * (100 - HIT_ZONE_PCT);
          const pose = POSE_MAP[note.poseId];
          const inWindow = Math.abs(dt) <= 0.28;
          const passed = dt < -0.28;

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
