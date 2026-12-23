import React, { useEffect, useRef, useState } from 'react';
import {
  beatsPerPoseForDensity,
  getRemixSectionForBar,
  POSE_MAP,
  REMIX_SECTION_META
} from '../engine/poses';
import type { BeatNote, PoseDensity, RemixSection } from '../types/game';
import { PoseSilhouette } from './PoseSilhouette';

interface BeatBarProps {
  notes: BeatNote[];
  bpm: number;
  density: PoseDensity;
  beatOffsetSec: number;
  beatTimes?: number[];
  isActive: boolean; // true during both countdown and playing for continuous beat lock!
  getClock: () => { elapsedSec: number; beatPulse: number };
}

const HIT_ZONE_PCT = 16; // Hit target sits at 16% from left edge
const TICK_POOL_SIZE = 24;

export const BeatBar: React.FC<BeatBarProps> = ({
  notes,
  bpm,
  density,
  beatOffsetSec,
  beatTimes,
  isActive,
  getClock
}) => {
  const [featuredPoseId, setFeaturedPoseId] = useState<BeatNote['poseId'] | null>(null);
  const [currentBeatInBar, setCurrentBeatInBar] = useState<number>(-1);
  const [remixSection, setRemixSection] = useState<RemixSection>('groove');
  const [inBreatherGap, setInBreatherGap] = useState<boolean>(false);

  const hitRingRef = useRef<HTMLDivElement | null>(null);
  const hitLineRef = useRef<HTMLDivElement | null>(null);
  const noteRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const tickRefs = useRef<Array<HTMLDivElement | null>>([]);
  const getClockRef = useRef(getClock);
  getClockRef.current = getClock;

  const beatDur = 60 / bpm;
  const poseIntervalSec = beatDur * beatsPerPoseForDensity(density);
  // In Remix mode, keep tight ~4.4-beat span so half-beat syncopations stay crisply separated
  const lookaheadSec =
    density === 'remix'
      ? Math.max(2.15, Math.min(3.6, beatDur * 4.4))
      : Math.max(2.4, Math.min(4.8, poseIntervalSec * 4.8));
  const hitGlowWindow =
    density === 'remix'
      ? Math.min(0.18, beatDur * 0.36)
      : Math.min(0.22, poseIntervalSec * 0.42);

  useEffect(() => {
    if (!isActive) {
      setFeaturedPoseId(null);
      setCurrentBeatInBar(-1);
      setRemixSection('groove');
      setInBreatherGap(false);
      return;
    }

    let rafId = 0;
    let lastPoseId: BeatNote['poseId'] | null = null;
    let lastBeatSlot = -1;
    let lastSection: RemixSection = 'groove';
    let lastBreather = false;

    const hasRealBeats = Boolean(beatTimes && beatTimes.length >= 2);

    const frame = () => {
      rafId = requestAnimationFrame(frame);
      const { elapsedSec, beatPulse } = getClockRef.current();

      // 1. Update 4-beat bar indicator (1-2-3-4) & live Remix musical section
      let currentBeatNum: number;
      if (hasRealBeats && beatTimes && elapsedSec >= beatTimes[0]) {
        let lo = 0;
        let hi = beatTimes.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (beatTimes[mid] <= elapsedSec) lo = mid;
          else hi = mid - 1;
        }
        currentBeatNum = lo;
      } else {
        currentBeatNum = Math.floor((elapsedSec - beatOffsetSec) / beatDur);
      }

      const beatSlot = ((currentBeatNum % 4) + 4) % 4;
      if (beatSlot !== lastBeatSlot) {
        lastBeatSlot = beatSlot;
        setCurrentBeatInBar(beatSlot);
      }

      if (density === 'remix') {
        const barIdx = Math.max(0, Math.floor(currentBeatNum / 4));
        const sec = getRemixSectionForBar(barIdx);
        if (sec !== lastSection) {
          lastSection = sec;
          setRemixSection(sec);
        }
      }

      // 2. Update beat grid tick lines directly at 60fps (uses real MP3 beatTimes when available!)
      if (hasRealBeats && beatTimes) {
        // Find first beat within visible window
        let startIdx = Math.max(0, currentBeatNum - 2);
        while (startIdx > 0 && beatTimes[startIdx - 1] >= elapsedSec - 0.6) startIdx--;
        for (let i = 0; i < TICK_POOL_SIZE; i++) {
          const el = tickRefs.current[i];
          if (!el) continue;
          const b = startIdx + i;
          if (b >= beatTimes.length) {
            el.style.display = 'none';
            continue;
          }
          const dt = beatTimes[b] - elapsedSec;
          const pct = HIT_ZONE_PCT + (dt / lookaheadSec) * (100 - HIT_ZONE_PCT);
          if (pct >= 1 && pct <= 99) {
            el.style.display = 'block';
            el.style.left = `${pct}%`;
            el.className = b % 4 === 0 ? 'beat-tick downbeat' : 'beat-tick';
          } else {
            el.style.display = 'none';
          }
        }
      } else {
        const firstBeatIdx = Math.floor((elapsedSec - beatOffsetSec - 0.6) / beatDur);
        for (let i = 0; i < TICK_POOL_SIZE; i++) {
          const el = tickRefs.current[i];
          if (!el) continue;
          const b = firstBeatIdx + i;
          const beatTime = beatOffsetSec + b * beatDur;
          const dt = beatTime - elapsedSec;
          const pct = HIT_ZONE_PCT + (dt / lookaheadSec) * (100 - HIT_ZONE_PCT);
          if (pct >= 1 && pct <= 99) {
            el.style.display = 'block';
            el.style.left = `${pct}%`;
            const isDownbeat = ((b % 4) + 4) % 4 === 0;
            el.className = isDownbeat ? 'beat-tick downbeat' : 'beat-tick';
          } else {
            el.style.display = 'none';
          }
        }
      }

      // 3. Position every pose card directly from AudioContext time at 60fps (ZERO React lag!)
      let nextPose: BeatNote['poseId'] | null = null;
      let nextNoteDt = 99;
      let anyInHitZone = false;

      for (let i = 0; i < notes.length; i++) {
        const note = notes[i];
        const dt = note.hitTime - elapsedSec;

        if (nextPose === null && dt >= -hitGlowWindow) {
          nextPose = note.poseId;
          nextNoteDt = dt;
        }
        if (Math.abs(dt) <= hitGlowWindow) {
          anyInHitZone = true;
        }

        const el = noteRefs.current.get(note.id);
        if (!el) continue;

        if (dt < -0.48 || dt > lookaheadSec + 0.35) {
          el.style.display = 'none';
          continue;
        }

        const leftPct = HIT_ZONE_PCT + (dt / lookaheadSec) * (100 - HIT_ZONE_PCT);
        const inWindow = Math.abs(dt) <= hitGlowWindow;
        const passed = dt < -hitGlowWindow;
        const scale = inWindow ? 1.12 + beatPulse * 0.06 : 1;

        el.style.display = 'flex';
        el.style.left = `${leftPct}%`;
        el.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(3)})`;
        el.style.opacity = passed ? '0.24' : '1';
        el.style.zIndex = inWindow ? '7' : note.isSyncopated ? '5' : '4';
      }

      // Detect intentional breather / build-up gap in Remix mode
      const breathing =
        density === 'remix' &&
        elapsedSec > 1.5 &&
        (lastSection === 'breathe' || (lastSection === 'halftime' && nextNoteDt > beatDur * 1.4));
      if (breathing !== lastBreather) {
        lastBreather = breathing;
        setInBreatherGap(breathing);
      }

      // 4. Pulse HIT ZONE ring & sharp vertical HIT center line strictly on every beat
      if (hitRingRef.current) {
        const scale = 1 + beatPulse * 0.16;
        hitRingRef.current.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(3)})`;
        if (anyInHitZone) {
          hitRingRef.current.classList.add('active');
        } else {
          hitRingRef.current.classList.remove('active');
        }
      }

      if (hitLineRef.current) {
        hitLineRef.current.style.opacity = `${(0.45 + beatPulse * 0.55).toFixed(2)}`;
        hitLineRef.current.style.boxShadow =
          beatPulse > 0.35
            ? '0 0 18px #ffffff, 0 0 28px #ffe600'
            : '0 0 8px rgba(255, 230, 0, 0.55)';
      }

      if (nextPose !== lastPoseId) {
        lastPoseId = nextPose;
        setFeaturedPoseId(nextPose);
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [isActive, notes, beatDur, beatOffsetSec, beatTimes, lookaheadSec, hitGlowWindow, density]);

  const featuredPose = featuredPoseId ? POSE_MAP[featuredPoseId] : null;
  const sectionMeta = REMIX_SECTION_META[remixSection];

  return (
    <div className="beat-bar-shell" aria-label="Upcoming dance poses beat bar">
      {/* Left Current Pose Callout + 1-2-3-4 Live Beat Dots + Remix Section Pill */}
      <div className="beat-callout">
        <div className="beat-callout-top">
          {density === 'remix' && isActive ? (
            <span
              className="section-phase-pill"
              style={{
                color: sectionMeta.color,
                borderColor: sectionMeta.color
              }}
            >
              {sectionMeta.label}
            </span>
          ) : (
            <span className="beat-callout-label">NEXT POSE</span>
          )}
          <div className="beat-dots" aria-hidden="true">
            {[0, 1, 2, 3].map((dot) => (
              <span
                key={dot}
                className={`beat-dot ${dot === 0 ? 'downbeat' : ''} ${
                  isActive && currentBeatInBar === dot ? 'lit' : ''
                }`}
              />
            ))}
          </div>
        </div>
        <span
          className="beat-callout-name"
          style={{
            color: inBreatherGap
              ? sectionMeta.color
              : featuredPose?.accentColor ?? '#00f5ff'
          }}
        >
          {inBreatherGap
            ? remixSection === 'breathe'
              ? 'BREATHE...'
              : 'HALF-TIME'
            : featuredPose
              ? featuredPose.name
              : isActive
                ? 'FINALE!'
                : 'READY'}
        </span>
        <span className="beat-callout-hint">
          {inBreatherGap
            ? sectionMeta.sub
            : featuredPose
              ? featuredPose.tagline
              : 'Strike on the beat!'}
        </span>
      </div>

      {/* Scrolling Beat Track */}
      <div className="beat-track">
        {/* Horizontal neon rail */}
        <div className="beat-rail" />

        {/* 60fps BPM tick marks pool */}
        {Array.from({ length: TICK_POOL_SIZE }).map((_, idx) => (
          <div
            key={idx}
            ref={(el) => {
              tickRefs.current[idx] = el;
            }}
            className="beat-tick"
            style={{ display: 'none' }}
          />
        ))}

        {/* Razor-sharp vertical HIT centerline so players time exact center crossing */}
        <div
          ref={hitLineRef}
          className="hit-center-line"
          style={{ left: `${HIT_ZONE_PCT}%` }}
        />

        {/* Target HIT ZONE ring */}
        <div
          ref={hitRingRef}
          className="hit-zone-ring"
          style={{
            left: `${HIT_ZONE_PCT}%`,
            transform: 'translate(-50%, -50%)'
          }}
        >
          <span className="hit-zone-label">HIT</span>
        </div>

        {/* Scrolling Pose Cards (positioned directly via 60fps RAF) */}
        {isActive &&
          notes.map((note) => {
            const pose = POSE_MAP[note.poseId];
            return (
              <div
                key={note.id}
                ref={(el) => {
                  if (el) noteRefs.current.set(note.id, el);
                  else noteRefs.current.delete(note.id);
                }}
                className={`pose-note-card ${note.isSyncopated ? 'syncopated' : ''}`}
                style={{
                  display: 'none',
                  borderColor: note.isSyncopated ? '#ff00aa' : pose.accentColor,
                  boxShadow: note.isSyncopated
                    ? `0 0 18px #ff00aa88, inset 0 0 10px #ffe60044`
                    : `0 0 14px ${pose.accentColor}66`
                }}
              >
                {note.isSyncopated && (
                  <span className="sync-badge" title="Off-beat syncopation">
                    ⚡&amp;
                  </span>
                )}
                <PoseSilhouette poseId={note.poseId} color={pose.accentColor} size={44} />
                <span className="pose-note-label" style={{ color: pose.accentColor }}>
                  {pose.shortName}
                </span>
              </div>
            );
          })}

        {isActive && inBreatherGap && (
          <div
            className="breather-banner"
            style={{ color: sectionMeta.color }}
          >
            {remixSection === 'breathe'
              ? '🌊 CATCH YOUR BREATH — DROP INCOMING!'
              : '🌙 HALF-TIME CHILL — RESET YOUR STANCE!'}
          </div>
        )}

        {!isActive && (
          <div className="beat-idle-banner">
            {density === 'remix'
              ? '⚡ REMIX MODE: SYNCOPATED OFF-BEATS + BREATHE BREAKS + OVERDRIVE DROPS!'
              : 'MATCH UPCOMING SILHOUETTES RIGHT WHEN THEY HIT THE BEAT ZONE!'}
          </div>
        )}
      </div>
    </div>
  );
};
