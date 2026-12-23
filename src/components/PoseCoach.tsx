import React, { useEffect, useRef, useState } from 'react';
import {
  beatsPerPoseForDensity,
  getRemixSectionForBar,
  POSE_MAP,
  REMIX_SECTION_META
} from '../engine/poses';
import type { BeatNote, GameMode, PoseDensity, PoseId, RemixSection } from '../types/game';
import { PoseSilhouette } from './PoseSilhouette';

interface PoseCoachProps {
  notes: BeatNote[];
  bpm: number;
  density: PoseDensity;
  beatOffsetSec: number;
  mode: GameMode;
  isActive: boolean;
  getClock: () => { elapsedSec: number; beatPulse: number };
}

const RING_RADIUS = 45;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export const PoseCoach: React.FC<PoseCoachProps> = ({
  notes,
  bpm,
  density,
  beatOffsetSec,
  mode,
  isActive,
  getClock
}) => {
  const [currentPoseId, setCurrentPoseId] = useState<PoseId | null>(null);
  const [nextPoseId, setNextPoseId] = useState<PoseId | null>(null);
  const [isSyncopated, setIsSyncopated] = useState<boolean>(false);
  const [remixSection, setRemixSection] = useState<RemixSection>('groove');
  const [inBreather, setInBreather] = useState<boolean>(false);

  const ringProgressRef = useRef<SVGCircleElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cueRef = useRef<HTMLSpanElement | null>(null);
  const getClockRef = useRef(getClock);
  getClockRef.current = getClock;

  const beatDur = 60 / bpm;
  const poseIntervalSec = beatDur * beatsPerPoseForDensity(density);
  const hitGlowWindow =
    density === 'remix'
      ? Math.min(0.18, beatDur * 0.36)
      : Math.min(0.22, poseIntervalSec * 0.42);

  useEffect(() => {
    if (!isActive || notes.length === 0) {
      setCurrentPoseId(null);
      setNextPoseId(null);
      setIsSyncopated(false);
      setInBreather(false);
      return;
    }

    let rafId = 0;
    let lastCurId: PoseId | null = null;
    let lastNextId: PoseId | null = null;
    let lastSync = false;
    let lastSection: RemixSection = 'groove';
    let lastBreather = false;
    let lastCueText = '';

    const frame = () => {
      rafId = requestAnimationFrame(frame);
      const { elapsedSec, beatPulse } = getClockRef.current();

      // Find active upcoming note and the one right after it
      let activeIdx = -1;
      for (let i = 0; i < notes.length; i++) {
        if (notes[i].hitTime >= elapsedSec - hitGlowWindow) {
          activeIdx = i;
          break;
        }
      }

      const activeNote = activeIdx >= 0 ? notes[activeIdx] : null;
      const nextNote = activeIdx >= 0 && activeIdx + 1 < notes.length ? notes[activeIdx + 1] : null;

      const curPose = activeNote?.poseId ?? null;
      const nxtPose = nextNote?.poseId ?? null;
      const syncFlag = Boolean(activeNote?.isSyncopated);

      if (curPose !== lastCurId) {
        lastCurId = curPose;
        setCurrentPoseId(curPose);
      }
      if (nxtPose !== lastNextId) {
        lastNextId = nxtPose;
        setNextPoseId(nxtPose);
      }
      if (syncFlag !== lastSync) {
        lastSync = syncFlag;
        setIsSyncopated(syncFlag);
      }

      if (density === 'remix') {
        const currentBeatNum = Math.floor((elapsedSec - beatOffsetSec) / beatDur);
        const barIdx = Math.max(0, Math.floor(currentBeatNum / 4));
        const sec = getRemixSectionForBar(barIdx);
        if (sec !== lastSection) {
          lastSection = sec;
          setRemixSection(sec);
        }
        const dtNext = activeNote ? activeNote.hitTime - elapsedSec : 99;
        const breathing =
          elapsedSec > 1.2 &&
          (sec === 'breathe' || (sec === 'halftime' && dtNext > beatDur * 1.6));
        if (breathing !== lastBreather) {
          lastBreather = breathing;
          setInBreather(breathing);
        }
      }

      // Smooth 60fps radial countdown ring driven strictly by AudioContext time
      if (ringProgressRef.current && activeNote) {
        const prevHit = activeIdx > 0 ? notes[activeIdx - 1].hitTime : activeNote.hitTime - Math.max(1.2, poseIntervalSec);
        const span = Math.max(0.45, Math.min(2.6, activeNote.hitTime - prevHit));
        const dt = activeNote.hitTime - elapsedSec;
        const progress = Math.max(0.04, Math.min(1, 1 - dt / span));
        const offset = RING_CIRCUMFERENCE * (1 - progress);
        ringProgressRef.current.style.strokeDashoffset = offset.toFixed(2);

        const onBeat = Math.abs(dt) <= hitGlowWindow;
        if (cardRef.current) {
          cardRef.current.classList.toggle('on-beat', onBeat);
          const pulseScale = onBeat ? 1.04 + beatPulse * 0.03 : 1 + beatPulse * 0.012;
          cardRef.current.style.setProperty('--coach-pulse', pulseScale.toFixed(3));
        }

        if (cueRef.current) {
          const nextText = onBeat ? 'STRIKE NOW!' : dt <= beatDur * 0.65 ? 'HOLD!' : 'GET READY';
          if (nextText !== lastCueText) {
            lastCueText = nextText;
            cueRef.current.textContent = nextText;
          }
        }
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [isActive, notes, beatDur, beatOffsetSec, poseIntervalSec, hitGlowWindow, density]);

  if (!isActive || !currentPoseId) return null;

  const curPose = POSE_MAP[currentPoseId];
  const nxtPose = nextPoseId ? POSE_MAP[nextPoseId] : null;
  const sectionMeta = REMIX_SECTION_META[remixSection];
  const accent = inBreather ? sectionMeta.color : isSyncopated ? '#ff00aa' : curPose.accentColor;

  return (
    <div
      className={`pose-coach-anchor coach-mode-${mode}`}
      aria-live="polite"
      aria-label={`Target pose: ${curPose.name}`}
    >
      <div
        ref={cardRef}
        className="pose-coach-card"
        style={{
          borderColor: `${accent}88`,
          boxShadow: `0 0 28px ${accent}33, 0 14px 40px rgba(0, 0, 0, 0.55)`
        }}
      >
        {/* Left/Top Radial Countdown Ring + Huge High-Contrast Pose Silhouette */}
        <div className="pose-coach-ring-wrap">
          <svg className="pose-coach-ring-svg" viewBox="0 0 104 104" aria-hidden="true">
            <circle
              cx="52"
              cy="52"
              r={RING_RADIUS}
              fill="rgba(8, 5, 22, 0.72)"
              stroke="rgba(255, 255, 255, 0.14)"
              strokeWidth="6"
            />
            <circle
              ref={ringProgressRef}
              cx="52"
              cy="52"
              r={RING_RADIUS}
              fill="none"
              stroke={accent}
              strokeWidth="6.5"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE.toFixed(2)}
              strokeDashoffset={RING_CIRCUMFERENCE.toFixed(2)}
              transform="rotate(-90 52 52)"
              style={{ filter: `drop-shadow(0 0 8px ${accent})` }}
            />
          </svg>
          <div className="pose-coach-silhouette">
            <PoseSilhouette poseId={curPose.id} color={accent} size={74} />
          </div>
        </div>

        {/* Pose Info + Cue + Mobile Inline NEXT Pill */}
        <div className="pose-coach-info">
          <div className="pose-coach-eyebrow">
            {density === 'remix' ? (
              <span style={{ color: sectionMeta.color }}>{sectionMeta.label}</span>
            ) : isSyncopated ? (
              <span style={{ color: '#ffe600' }}>⚡ SYNCOPATED BEAT</span>
            ) : (
              <span>TARGET POSE COACH</span>
            )}
          </div>

          <div
            className="pose-coach-name"
            style={{
              color: accent,
              textShadow: `0 0 16px ${accent}88`
            }}
          >
            {inBreather
              ? remixSection === 'breathe'
                ? 'BREATHE...'
                : 'HALF-TIME'
              : curPose.name}
          </div>

          <span ref={cueRef} className="pose-coach-cue">
            GET READY
          </span>

          {/* Inline NEXT pill (shown on Mobile Portrait horizontal banner) */}
          {nxtPose && (
            <div
              className="pose-coach-next-inline"
              style={{
                borderColor: `${nxtPose.accentColor}99`,
                color: nxtPose.accentColor,
                background: `${nxtPose.accentColor}1a`
              }}
            >
              <span>NEXT: {nxtPose.shortName}</span>
            </div>
          )}
        </div>
      </div>

      {/* Docked Side NEXT Card (shown on Desktop Full HD right beside Coach Card) */}
      {nxtPose && (
        <div
          className="pose-coach-next-dock"
          style={{
            borderColor: `${nxtPose.accentColor}77`,
            boxShadow: `0 0 18px ${nxtPose.accentColor}2a`
          }}
        >
          <span className="next-dock-label">NEXT</span>
          <PoseSilhouette poseId={nxtPose.id} color={nxtPose.accentColor} size={46} />
          <span className="next-dock-name" style={{ color: nxtPose.accentColor }}>
            {nxtPose.shortName}
          </span>
        </div>
      )}
    </div>
  );
};
