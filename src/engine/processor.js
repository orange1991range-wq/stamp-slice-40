/**
 * StampSlice 40 - 画像処理エンジン (src/engine/processor.js)
 *
 * 【Muse向け設計ルール】
 * - サーバー送信なしの純粋な Canvas 処理。
 * - iPhone Safari のメモリ制限を考慮し、作業用/出力用 Canvas は使い終わったらサイズを 0 にして解放する。
 * - 外周フラッドフィルで白い服・肌の内側を残したまま背景を抜く。
 */

import { LINE_SPEC } from '../types/state.js';

/**
 * シートのグリッド比率から各コマのピクセル矩形配列を生成する
 * @param {{ width: number, height: number, grid: { colLines: number[], rowLines: number[] } }} sheet
 * @returns {Array<{ row: number, col: number, rect: { x: number, y: number, w: number, h: number } }>}
 */
export function buildGridRects(sheet) {
  const { width, height, grid } = sheet;
  const cols = grid.colLines;
  const rows = grid.rowLines;
  const rects = [];

  for (let r = 0; r < rows.length - 1; r++) {
    const y0 = Math.round(rows[r] * height);
    const y1 = Math.round(rows[r + 1] * height);
    for (let c = 0; c < cols.length - 1; c++) {
      const x0 = Math.round(cols[c] * width);
      const x1 = Math.round(cols[c + 1] * width);
      rects.push({
        row: r,
        col: c,
        rect: {
          x: Math.max(0, x0),
          y: Math.max(0, y0),
          w: Math.max(1, x1 - x0),
          h: Math.max(1, y1 - y0),
        },
      });
    }
  }
  return rects;
}

/**
 * 元画像から指定矩形を切り出し、透過・フチ取り・LINE規定サイズ整形を行う
 * @param {HTMLImageElement | HTMLCanvasElement} source
 * @param {{ x: number, y: number, w: number, h: number }} rect
 * @param {{ transparentBg: boolean, threshold: number, outlineWidth: number, outlineColor: string, padding: number }} effects
 * @returns {HTMLCanvasElement}
 */
export function processStampRect(source, rect, effects) {
  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = rect.w;
  cropCanvas.height = rect.h;
  const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
  cropCtx.drawImage(source, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);

  if (effects.transparentBg) {
    removeOuterBackgroundFloodFill(cropCanvas, effects.threshold ?? 25);
  }

  const trimmed = trimTransparentBounds(cropCanvas);
  releaseCanvas(cropCanvas);

  const outlined = effects.outlineWidth > 0
    ? applyOutline(trimmed, effects.outlineWidth, effects.outlineColor || '#FFFFFF')
    : trimmed;
  if (outlined !== trimmed) {
    releaseCanvas(trimmed);
  }

  const finalCanvas = fitToLineStampCanvas(outlined, effects.padding ?? LINE_SPEC.paddingPx);
  if (finalCanvas !== outlined) {
    releaseCanvas(outlined);
  }

  return finalCanvas;
}

/**
 * 外周からつながっている白系背景のみを BFS フラッドフィルで透過する
 * （白い服や目・歯など、閉じた内側の白は保持する）
 * @param {HTMLCanvasElement} canvas
 * @param {number} threshold - 0〜100 の許容値
 */
export function removeOuterBackgroundFloodFill(canvas, threshold = 25) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width, height } = canvas;
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // 許容値を RGB 距離ベースへ変換（0〜100 -> 約0〜110）
  const tolerance = Math.max(0, Math.min(100, threshold)) * 1.1;
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const isNearWhite = (idx) => {
    const p = idx * 4;
    if (data[p + 3] === 0) return true;
    const dr = 255 - data[p];
    const dg = 255 - data[p + 1];
    const db = 255 - data[p + 2];
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    return dist <= tolerance;
  };

  const enqueueIfCandidate = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const idx = y * width + x;
    if (visited[idx]) return;
    if (!isNearWhite(idx)) return;
    visited[idx] = 1;
    queue[tail++] = idx;
  };

  // 四辺の外周ピクセルをシードにする
  for (let x = 0; x < width; x++) {
    enqueueIfCandidate(x, 0);
    enqueueIfCandidate(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    enqueueIfCandidate(0, y);
    enqueueIfCandidate(width - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx - x) / width;

    data[idx * 4 + 3] = 0;

    if (x > 0) enqueueIfCandidate(x - 1, y);
    if (x < width - 1) enqueueIfCandidate(x + 1, y);
    if (y > 0) enqueueIfCandidate(x, y - 1);
    if (y < height - 1) enqueueIfCandidate(x, y + 1);
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * 透過余白を削った Canvas を返す（すべて透明な場合は元を複製して返す）
 * @param {HTMLCanvasElement} canvas
 * @returns {HTMLCanvasElement}
 */
export function trimTransparentBounds(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[rowOffset + x * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const out = document.createElement('canvas');
  if (maxX < minX || maxY < minY) {
    out.width = width;
    out.height = height;
    out.getContext('2d').drawImage(canvas, 0, 0);
    return out;
  }

  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  out.width = w;
  out.height = h;
  out.getContext('2d').drawImage(canvas, minX, minY, w, h, 0, 0, w, h);
  return out;
}

/**
 * 不透明部分の周囲にフチ取り（アウトライン）を付与する
 * @param {HTMLCanvasElement} canvas
 * @param {number} widthPx
 * @param {string} color
 * @returns {HTMLCanvasElement}
 */
export function applyOutline(canvas, widthPx, color = '#FFFFFF') {
  const pad = Math.ceil(widthPx);
  const out = document.createElement('canvas');
  out.width = canvas.width + pad * 2;
  out.height = canvas.height + pad * 2;
  const ctx = out.getContext('2d');

  // 影マスク用のオフスクリーンを作成
  const mask = document.createElement('canvas');
  mask.width = out.width;
  mask.height = out.height;
  const mctx = mask.getContext('2d');
  mctx.drawImage(canvas, pad, pad);
  mctx.globalCompositeOperation = 'source-in';
  mctx.fillStyle = color;
  mctx.fillRect(0, 0, mask.width, mask.height);

  // 8方向＋円周近似でフチを描画
  const steps = 24;
  for (let i = 0; i < steps; i++) {
    const angle = (Math.PI * 2 * i) / steps;
    const dx = Math.cos(angle) * widthPx;
    const dy = Math.sin(angle) * widthPx;
    ctx.drawImage(mask, dx, dy);
  }

  ctx.drawImage(canvas, pad, pad);
  releaseCanvas(mask);
  return out;
}

/**
 * LINE スタンプ規定（最大 370×320px、縦横偶数）に収めて中央配置する
 * @param {HTMLCanvasElement} canvas
 * @param {number} padding
 * @returns {HTMLCanvasElement}
 */
export function fitToLineStampCanvas(canvas, padding = 10) {
  const maxW = LINE_SPEC.maxStampWidth;
  const maxH = LINE_SPEC.maxStampHeight;
  const availW = Math.max(20, maxW - padding * 2);
  const availH = Math.max(20, maxH - padding * 2);

  const scale = Math.min(availW / canvas.width, availH / canvas.height, 2.5);
  const drawW = Math.max(1, Math.round(canvas.width * scale));
  const drawH = Math.max(1, Math.round(canvas.height * scale));

  // コンテンツを包む偶数サイズ（最大 370×320）に合わせる
  const targetW = clampEven(Math.min(maxW, drawW + padding * 2), 2, maxW);
  const targetH = clampEven(Math.min(maxH, drawH + padding * 2), 2, maxH);

  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const dx = Math.round((targetW - drawW) / 2);
  const dy = Math.round((targetH - drawH) / 2);
  ctx.drawImage(canvas, dx, dy, drawW, drawH);
  return out;
}

/**
 * 指定範囲内の偶数に丸める
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clampEven(value, min, max) {
  let n = Math.round(value);
  if (n % 2 !== 0) n -= 1;
  return Math.max(min, Math.min(max, n));
}

/**
 * Safari メモリ解放用ヘルパー
 * @param {HTMLCanvasElement | null | undefined} canvas
 */
export function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}
