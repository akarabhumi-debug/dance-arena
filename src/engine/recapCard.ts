import type { GameMode, PlayerStats, SnapshotItem } from '../types/game';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export async function generateAndDownloadRecapCard(params: {
  mode: GameMode;
  p1: PlayerStats;
  p2: PlayerStats;
  snapshots: SnapshotItem[];
  trackLabel: string;
  bpm: number;
}): Promise<void> {
  const { mode, p1, p2, snapshots, trackLabel, bpm } = params;
  const W = 1280;
  const H = 860;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Deep cyber background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#070414');
  bg.addColorStop(0.5, '#0e0726');
  bg.addColorStop(1, '#15062b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Ambient neon corner glows
  const cyanGlow = ctx.createRadialGradient(220, 180, 20, 220, 180, 420);
  cyanGlow.addColorStop(0, 'rgba(0, 245, 255, 0.24)');
  cyanGlow.addColorStop(1, 'rgba(0, 245, 255, 0)');
  ctx.fillStyle = cyanGlow;
  ctx.fillRect(0, 0, W, H);

  const magGlow = ctx.createRadialGradient(W - 220, 180, 20, W - 220, 180, 420);
  magGlow.addColorStop(0, 'rgba(255, 0, 170, 0.24)');
  magGlow.addColorStop(1, 'rgba(255, 0, 170, 0)');
  ctx.fillStyle = magGlow;
  ctx.fillRect(0, 0, W, H);

  // Subtle retro grid lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 0; y < H; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  // Outer neon border
  ctx.strokeStyle = '#00f5ff';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 18, 18, W - 36, H - 36, 20);
  ctx.stroke();

  // Header title
  ctx.save();
  ctx.textAlign = 'center';
  ctx.font = '900 44px Orbitron, sans-serif';
  ctx.shadowColor = '#00f5ff';
  ctx.shadowBlur = 22;
  ctx.fillStyle = '#ffffff';
  ctx.fillText('DANCE ARENA', W / 2, 74);

  const winnerTitle =
    mode === 'solo'
      ? 'SOLO PRACTICE RECAP'
      : p1.score > p2.score
        ? '🏆 PLAYER 1 WINS THE BATTLE!'
        : p2.score > p1.score
          ? '🏆 PLAYER 2 WINS THE BATTLE!'
          : '⚡ LEGENDARY TIE BATTLE!';

  ctx.shadowColor = p2.score > p1.score && mode === '2p' ? '#ff00aa' : '#00f5ff';
  ctx.shadowBlur = 16;
  ctx.font = '800 24px Orbitron, sans-serif';
  ctx.fillStyle = p2.score > p1.score && mode === '2p' ? '#ff66cc' : '#66fbff';
  ctx.fillText(winnerTitle, W / 2, 114);

  ctx.shadowBlur = 0;
  ctx.font = '600 16px "Share Tech Mono", monospace';
  ctx.fillStyle = 'rgba(220, 230, 255, 0.72)';
  ctx.fillText(`${trackLabel.toUpperCase()}  •  ${bpm} BPM`, W / 2, 142);
  ctx.restore();

  // Stats banner boxes
  const drawStatBox = (player: PlayerStats, x: number, y: number, w: number, h: number) => {
    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = 'rgba(10, 10, 28, 0.82)';
    ctx.fill();
    ctx.strokeStyle = player.color;
    ctx.lineWidth = 2.5;
    ctx.shadowColor = player.color;
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.fillStyle = player.color;
    ctx.font = '800 20px Orbitron, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(player.name, x + 22, y + 34);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 40px Orbitron, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(player.score.toLocaleString(), x + w - 22, y + 48);

    const totalHits = player.perfects + player.goods + player.misses;
    const acc = totalHits > 0 ? Math.round(((player.perfects + player.goods * 0.6) / totalHits) * 100) : 0;

    ctx.textAlign = 'left';
    ctx.font = '600 15px "Share Tech Mono", monospace';
    ctx.fillStyle = 'rgba(235, 242, 255, 0.85)';
    ctx.fillText(
      `MAX COMBO: ${player.maxCombo}x   •   ACC: ${acc}%   •   P:${player.perfects}  G:${player.goods}  M:${player.misses}`,
      x + 22,
      y + 82
    );
    ctx.restore();
  };

  if (mode === 'solo') {
    drawStatBox(p1, W / 2 - 310, 166, 620, 104);
  } else {
    drawStatBox(p1, 56, 166, 560, 104);
    drawStatBox(p2, W - 616, 166, 560, 104);
  }

  // Snapshot section header
  ctx.save();
  ctx.textAlign = 'center';
  ctx.font = '700 18px Orbitron, sans-serif';
  ctx.fillStyle = '#ffe600';
  ctx.fillText('★ FUNNY SNAPSHOT RECAP ★', W / 2, 308);
  ctx.restore();

  const p1Snaps = snapshots.filter((s) => s.playerId === 1).slice(0, 3);
  const p2Snaps = snapshots.filter((s) => s.playerId === 2).slice(0, 3);

  const drawSnapGrid = async (
    items: SnapshotItem[],
    startX: number,
    areaW: number,
    accent: string,
    label: string
  ) => {
    const gap = 16;
    const count = Math.max(1, Math.min(3, items.length || 3));
    const cardW = Math.floor((areaW - gap * (count - 1)) / count);
    const cardH = 445;
    const startY = 332;

    if (items.length === 0) {
      ctx.save();
      drawRoundedRect(ctx, startX, startY, areaW, cardH, 14);
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.font = '600 18px Rajdhani, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`No ${label} snapshots captured`, startX + areaW / 2, startY + cardH / 2);
      ctx.restore();
      return;
    }

    for (let i = 0; i < items.length; i++) {
      const snap = items[i];
      const cx = startX + i * (cardW + gap);
      ctx.save();
      drawRoundedRect(ctx, cx, startY, cardW, cardH, 12);
      ctx.fillStyle = '#0e0b22';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.stroke();

      try {
        const img = await loadImage(snap.dataUrl);
        const pad = 10;
        const imgW = cardW - pad * 2;
        const imgH = cardH - 96;
        ctx.save();
        drawRoundedRect(ctx, cx + pad, startY + pad, imgW, imgH, 8);
        ctx.clip();

        // Cover-fit image
        const scale = Math.max(imgW / img.width, imgH / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(
          img,
          cx + pad + (imgW - dw) / 2,
          startY + pad + (imgH - dh) / 2,
          dw,
          dh
        );
        ctx.restore();
      } catch {
        // Ignore broken image
      }

      // Caption strip
      ctx.fillStyle = accent;
      ctx.font = '800 14px Orbitron, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${snap.poseName}`, cx + 14, startY + cardH - 52);

      ctx.fillStyle = '#ffe600';
      ctx.font = '700 13px "Share Tech Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${snap.grade}`, cx + cardW - 14, startY + cardH - 52);

      ctx.fillStyle = 'rgba(240, 245, 255, 0.9)';
      ctx.font = '600 14px Rajdhani, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(snap.caption, cx + 14, startY + cardH - 22);
      ctx.restore();
    }
  };

  if (mode === 'solo') {
    await drawSnapGrid(p1Snaps, 90, W - 180, '#00f5ff', 'PLAYER 1');
  } else {
    await drawSnapGrid(p1Snaps, 56, 560, '#00f5ff', 'PLAYER 1');
    await drawSnapGrid(p2Snaps, W - 616, 560, '#ff00aa', 'PLAYER 2');
  }

  // Footer stamp
  ctx.save();
  ctx.textAlign = 'center';
  ctx.font = '600 14px "Share Tech Mono", monospace';
  ctx.fillStyle = 'rgba(200, 215, 255, 0.55)';
  ctx.fillText(
    `DANCE ARENA ARCADE CARD  •  ${new Date().toLocaleDateString()}`,
    W / 2,
    H - 36
  );
  ctx.restore();

  // Trigger download
  const link = document.createElement('a');
  link.download = `dance-arena-recap-${Date.now()}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
