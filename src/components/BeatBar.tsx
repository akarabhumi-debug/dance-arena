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
  isActive: boolean; // true during countdown, playing, AND lobby TEST preview!
  getClock: () => { elapsedSec: number; beatPulse: number };
}

const HIT_ZONE_PCT = 14; // Clean left HIT target with generous runway for upcoming large pose cards
const TICK_POOL_SIZE = 24;

export const BeatBar: React.FC<BeatBarProps> = ({
  notes,
  bpm,
  density,
  beatOffsetSec,
  isActive,
  getClock
}) => {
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
  // Generous spacing so larger high-visibility cards never crowd or overlap
  const lookaheadSec =
    density === 'remix'
      ? Math.max(2.15, Math.min(3.4, beatDur * 4.2))
      : Math.max(2.3, Math.min(4.4, poseIntervalSec * 4.4));
  const hitGlowWindow =
    density === 'remix'
      ? Math.min(0.18, beatDur * 0.36)
      : Math.min(0.22, poseIntervalSec * 0.42);

  useEffect(() => {
    if (!isActive) {
      setCurrentBeatInBar(-1);
      setRemixSection('groove');
      setInBreatherGap(false);
      return;
    }

    let rafId = 0;
    let lastBeatSlot = -1;
    let lastSection: RemixSection = 'groove';
    let lastBreather = false;

    const frame = () => {
      rafId = requestAnimationFrame(frame);
      const { elapsedSec, beatPulse } = getClockRef.current();

      // 1. Update 4-beat bar indicator (1-2-3-4) & live Remix musical section
      const currentBeatNum = Math.floor((elapsedSec - beatOffsetSec) / beatDur);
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

      // 2. Update beat grid tick lines directly at 60fps from single exact beat grid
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

      // 3. Position every pose card directly from AudioContext time at 60fps
      let nextNoteDt = 99;
      let anyInHitZone = false;

      for (let i = 0; i < notes.length; i++) {
        const note = notes[i];
        const dt = note.hitTime - elapsedSec;

        if (nextNoteDt === 99 && dt >= -hitGlowWindow) {
          nextNoteDt = dt;
        }
        if (Math.abs(dt) <= hitGlowWindow) {
          anyInHitZone = true;
        }

        const el = noteRefs.current.get(note.id);
        if (!el) continue;

        if (dt < -0.45 || dt > lookaheadSec + 0.35) {
          el.style.display = 'none';
          continue;
        }

        const leftPct = HIT_ZONE_PCT + (dt / lookaheadSec) * (100 - HIT_ZONE_PCT);
        const inWindow = Math.abs(dt) <= hitGlowWindow;
        const passed = dt < -hitGlowWindow;
        const scale = inWindow ? 1.1 + beatPulse * 0.06 : 1;

        el.style.display = 'flex';
        el.style.left = `${leftPct}%`;
        el.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(3)})`;
        el.style.opacity = passed ? '0.2' : '1';
        el.style.zIndex = inWindow ? '7' : note.isSyncopated ? '5' : '4';
      }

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
        const scale = 1 + beatPulse * 0.14;
        hitRingRef.current.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(3)})`;
        hitRingRef.current.classList.toggle('active', anyInHitZone);
      }

      if (hitLineRef.current) {
        hitLineRef.current.style.opacity = `${(0.48 + beatPulse * 0.52).toFixed(2)}`;
        hitLineRef.current.style.boxShadow =
          beatPulse > 0.35
            ? '0 0 18px #ffffff, 0 0 28px #ffe600'
            : '0 0 8px rgba(255, 230, 0, 0.55)';
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [isActive, notes, beatDur, beatOffsetSec, lookaheadSec, hitGlowWindow, density]);

  const sectionMeta = REMIX_SECTION_META[remixSection];

  return (
    <div className="beat-bar-shell full-runway" aria-label="Upcoming dance poses beat runway">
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

        {/* Razor-sharp vertical HIT centerline */}
        <div
          ref={hitLineRef}
          className="hit-center-line"
          style={{ left: `${HIT_ZONE_PCT}%` }}
        />

        {/* Prominent glowing HIT target zone with live 1-2-3-4 beat dots */}
        <div
          ref={hitRingRef}
          className="hit-zone-ring"
          style={{
            left: `${HIT_ZONE_PCT}%`,
            transform: 'translate(-50%, -50%)'
          }}
        >
          <span className="hit-zone-label">HIT</span>
          <div className="hit-beat-dots" aria-hidden="true">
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

        {/* Large high-contrast scrolling Pose Cards (positioned directly via 60fps RAF) */}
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
                    ? `0 0 20px #ff00aa99, inset 0 0 12px #ffe60044`
                    : `0 0 16px ${pose.accentColor}66, inset 0 0 10px ${pose.accentColor}22`
                }}
              >
                {note.isSyncopated && (
                  <span className="sync-badge" title="Off-beat syncopation">
                    ⚡&amp;
                  </span>
                )}
                <PoseSilhouette poseId={note.poseId} color={pose.accentColor} size={54} />
                <span className="pose-note-label" style={{ color: pose.accentColor }}>
                  {pose.shortName}
                </span>
              </div>
            );
          })}

        {isActive && inBreatherGap && (
          <div className="breather-banner" style={{ color: sectionMeta.color }}>
            {remixSection === 'breathe'
              ? '🌊 CATCH YOUR BREATH — DROP INCOMING!'
              : '🌙 HALF-TIME CHILL — RESET YOUR STANCE!'}
          </div>
        )}

        {!isActive && (
          <div className="beat-idle-banner">
            {density === 'remix'
              ? '⚡ REMIX MODE — PRESS START OR TEST TO SEE POSES FLOW!'
              : 'STRIKE EACH POSE WHEN ITS CARD HITS THE YELLOW ZONE!'}
          </div>
        )}
      </div>
    </div>
  );
};
