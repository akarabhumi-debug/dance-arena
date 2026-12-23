import React, { useState } from 'react';
import { Camera, Download, Home, RotateCcw, Sparkles, Trophy } from 'lucide-react';
import { generateAndDownloadRecapCard } from '../engine/recapCard';
import type { GameMode, PlayerStats, SnapshotItem } from '../types/game';

interface ResultsModalProps {
  mode: GameMode;
  p1: PlayerStats;
  p2: PlayerStats;
  snapshots: SnapshotItem[];
  trackLabel: string;
  bpm: number;
  onRematch: () => void;
  onBackToLobby: () => void;
}

function calcAccuracy(player: PlayerStats): number {
  const total = player.perfects + player.goods + player.misses;
  if (total === 0) return 0;
  return Math.round(((player.perfects + player.goods * 0.6) / total) * 100);
}

export const ResultsModal: React.FC<ResultsModalProps> = ({
  mode,
  p1,
  p2,
  snapshots,
  trackLabel,
  bpm,
  onRematch,
  onBackToLobby
}) => {
  const [downloading, setDownloading] = useState(false);

  const p1Snaps = snapshots.filter((s) => s.playerId === 1);
  const p2Snaps = snapshots.filter((s) => s.playerId === 2);

  const winnerText =
    mode === 'solo'
      ? 'SOLO STAGE CLEARED!'
      : p1.score > p2.score
        ? 'PLAYER 1 WINS!'
        : p2.score > p1.score
          ? 'PLAYER 2 WINS!'
          : 'EPIC TIE BATTLE!';

  const winnerAccent =
    mode === '2p' && p2.score > p1.score ? '#ff00aa' : '#00f5ff';

  const handleDownloadCard = async () => {
    setDownloading(true);
    try {
      await generateAndDownloadRecapCard({
        mode,
        p1,
        p2,
        snapshots,
        trackLabel,
        bpm
      });
    } finally {
      setDownloading(false);
    }
  };

  const renderStatCard = (player: PlayerStats, isWinner: boolean) => {
    const acc = calcAccuracy(player);
    return (
      <div
        className={`result-player-card ${isWinner ? 'winner' : ''}`}
        style={{ borderColor: player.color }}
      >
        <div className="result-player-header">
          <span className="result-player-name" style={{ color: player.color }}>
            {player.name}
          </span>
          {isWinner && (
            <span className="winner-pill">
              <Trophy size={14} /> WINNER
            </span>
          )}
        </div>
        <div className="result-score-big">{player.score.toLocaleString()}</div>
        <div className="result-metrics-grid">
          <div className="metric-box">
            <span className="metric-label">MAX COMBO</span>
            <span className="metric-value" style={{ color: '#ffe600' }}>
              {player.maxCombo}x
            </span>
          </div>
          <div className="metric-box">
            <span className="metric-label">ACCURACY</span>
            <span className="metric-value" style={{ color: player.color }}>
              {acc}%
            </span>
          </div>
          <div className="metric-box">
            <span className="metric-label">PERFECT</span>
            <span className="metric-value text-green">{player.perfects}</span>
          </div>
          <div className="metric-box">
            <span className="metric-label">GOOD / MISS</span>
            <span className="metric-value">
              <span className="text-gold">{player.goods}</span> /{' '}
              <span className="text-red">{player.misses}</span>
            </span>
          </div>
        </div>
      </div>
    );
  };

  const renderSnapshotColumn = (
    items: SnapshotItem[],
    title: string,
    accent: string
  ) => (
    <div className="snapshot-column">
      <div className="snapshot-col-header" style={{ color: accent }}>
        <Camera size={16} />
        <span>{title}</span>
      </div>
      {items.length === 0 ? (
        <div className="snapshot-empty">No candid snapshots captured this round</div>
      ) : (
        <div className="snapshot-strip">
          {items.map((snap) => (
            <div
              key={snap.id}
              className="snapshot-polaroid"
              style={{ borderColor: accent }}
            >
              <div className="snapshot-img-wrap">
                <img src={snap.dataUrl} alt={`${title} ${snap.poseName}`} />
                <span className={`snap-grade-badge grade-${snap.grade.toLowerCase()}`}>
                  {snap.grade}
                </span>
                <span className="snap-time-badge">
                  {Math.floor(snap.timestampSec)}s
                </span>
              </div>
              <div className="snapshot-meta">
                <span className="snap-pose" style={{ color: accent }}>
                  {snap.poseName}
                </span>
                <span className="snap-caption">{snap.caption}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="results-backdrop" role="dialog" aria-modal="true" aria-label="Battle Results">
      <div className="results-panel">
        <div className="results-banner">
          <div className="results-crown" style={{ color: winnerAccent }}>
            <Trophy size={32} />
            <h2>{winnerText}</h2>
            <Sparkles size={28} />
          </div>
          <p className="results-subtitle">
            {trackLabel} • {bpm} BPM
          </p>
        </div>

        <div className={`results-stats-row ${mode === 'solo' ? 'solo' : ''}`}>
          {renderStatCard(p1, mode === 'solo' || p1.score >= p2.score)}
          {mode === '2p' && renderStatCard(p2, p2.score >= p1.score)}
        </div>

        <div className="snapshots-section">
          <div className="snapshots-title">
            <Camera size={18} />
            <span>FUNNY SNAPSHOT RECAP</span>
          </div>
          <div className={`snapshots-columns ${mode === 'solo' ? 'solo' : ''}`}>
            {renderSnapshotColumn(p1Snaps, 'PLAYER 1 HIGHLIGHTS', '#00f5ff')}
            {mode === '2p' &&
              renderSnapshotColumn(p2Snaps, 'PLAYER 2 HIGHLIGHTS', '#ff00aa')}
          </div>
        </div>

        <div className="results-actions">
          <button
            type="button"
            className="btn-neon btn-gold"
            onClick={handleDownloadCard}
            disabled={downloading}
          >
            <Download size={18} />
            {downloading ? 'RENDERING CARD...' : 'DOWNLOAD CARD'}
          </button>
          <button
            type="button"
            className="btn-neon btn-cyan"
            onClick={onRematch}
          >
            <RotateCcw size={18} />
            REMATCH
          </button>
          <button
            type="button"
            className="btn-neon btn-ghost"
            onClick={onBackToLobby}
          >
            <Home size={18} />
            LOBBY
          </button>
        </div>
      </div>
    </div>
  );
};
