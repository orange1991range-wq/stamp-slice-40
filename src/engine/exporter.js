/**
 * StampSlice 40 - 書き出し・ZIP生成エンジン (src/engine/exporter.js)
 *
 * 【Muse向け設計ルール】
 * - LINE Creators Market 規定（01.png〜, main.png, tab.png）に準拠したBlob群を生成する。
 * - 外部ライブラリ依存を最小限にするため、自前の無圧縮ZIPパッカーを内蔵。
 */

import { LINE_SPEC } from '../types/state.js';
import { releaseCanvas } from './processor.js';

/**
 * Canvas を PNG Blob に変換する
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<Blob>}
 */
export function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG変換に失敗しました'));
    }, 'image/png');
  });
}

/**
 * スタンプ用 Canvas から main.png (240x240) を生成する
 * @param {HTMLCanvasElement} sourceCanvas
 * @returns {HTMLCanvasElement}
 */
export function createMainImageCanvas(sourceCanvas) {
  return createCenteredCanvas(
    sourceCanvas,
    LINE_SPEC.mainImage.width,
    LINE_SPEC.mainImage.height,
    8
  );
}

/**
 * スタンプ用 Canvas から tab.png (96x74) を生成する
 * @param {HTMLCanvasElement} sourceCanvas
 * @returns {HTMLCanvasElement}
 */
export function createTabImageCanvas(sourceCanvas) {
  return createCenteredCanvas(
    sourceCanvas,
    LINE_SPEC.tabImage.width,
    LINE_SPEC.tabImage.height,
    4
  );
}

/**
 * 指定サイズ内にアスペクト比維持で中央配置する
 * @param {HTMLCanvasElement} sourceCanvas
 * @param {number} targetW
 * @param {number} targetH
 * @param {number} padding
 * @returns {HTMLCanvasElement}
 */
function createCenteredCanvas(sourceCanvas, targetW, targetH, padding) {
  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const availW = Math.max(1, targetW - padding * 2);
  const availH = Math.max(1, targetH - padding * 2);
  const scale = Math.min(availW / sourceCanvas.width, availH / sourceCanvas.height);
  const drawW = Math.max(1, Math.round(sourceCanvas.width * scale));
  const drawH = Math.max(1, Math.round(sourceCanvas.height * scale));

  const dx = Math.round((targetW - drawW) / 2);
  const dy = Math.round((targetH - drawH) / 2);
  ctx.drawImage(sourceCanvas, dx, dy, drawW, drawH);
  return out;
}

/**
 * スタンプ配列（最大40個）から LINE 提出用 ZIP Blob を構築する
 * @param {Array<{ id: string, canvas: HTMLCanvasElement }>} stampItems
 * @param {{ mainStampId?: string | null, tabStampId?: string | null, prefix?: string }} exportConfig
 * @returns {Promise<{ zipBlob: Blob, warnings: string[], fileCount: number }>}
 */
export async function buildLineExportZip(stampItems, exportConfig = {}) {
  const warnings = [];
  const entries = [];
  const prefix = exportConfig.prefix || '';

  if (!LINE_SPEC.allowedCounts.includes(stampItems.length)) {
    warnings.push(
      `現在のスタンプ数は ${stampItems.length} 個です（LINE規定は 8 / 16 / 24 / 32 / 40 個）。`
    );
  }

  const padLen = Math.max(2, String(stampItems.length).length);

  for (let i = 0; i < stampItems.length; i++) {
    const item = stampItems[i];
    const fileName = `${prefix}${String(i + 1).padStart(padLen, '0')}.png`;
    const blob = await canvasToPngBlob(item.canvas);

    if (blob.size > LINE_SPEC.maxFileSizeBytes) {
      warnings.push(`${fileName} が 1MB を超えています（${(blob.size / 1024).toFixed(0)} KB）。`);
    }

    entries.push({ name: fileName, data: new Uint8Array(await blob.arrayBuffer()) });
  }

  const baseForSub =
    stampItems.find((s) => s.id === exportConfig.mainStampId)?.canvas || stampItems[0]?.canvas;
  const baseForTab =
    stampItems.find((s) => s.id === exportConfig.tabStampId)?.canvas || baseForSub;

  if (baseForSub) {
    const mainCanvas = createMainImageCanvas(baseForSub);
    const mainBlob = await canvasToPngBlob(mainCanvas);
    entries.push({ name: `${prefix}main.png`, data: new Uint8Array(await mainBlob.arrayBuffer()) });
    releaseCanvas(mainCanvas);
  }

  if (baseForTab) {
    const tabCanvas = createTabImageCanvas(baseForTab);
    const tabBlob = await canvasToPngBlob(tabCanvas);
    entries.push({ name: `${prefix}tab.png`, data: new Uint8Array(await tabBlob.arrayBuffer()) });
    releaseCanvas(tabCanvas);
  }

  const zipBlob = createStoreZipBlob(entries);
  if (zipBlob.size > 60 * 1024 * 1024) {
    warnings.push('ZIP全体が 60MB を超えています。分割数を減らすか再生成してください。');
  }

  return { zipBlob, warnings, fileCount: entries.length };
}

/**
 * 外部ライブラリ不要の無圧縮（STORE方式）ZIP バイナリ生成
 * @param {Array<{ name: string, data: Uint8Array }>} files
 * @returns {Blob}
 */
function createStoreZipBlob(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const crc = crc32(file.data);
    const size = file.data.length;

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, file.data);

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + size;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
