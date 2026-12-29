/**
 * StampSlice 40 - 状態管理・データ構造定義 (src/types/state.js)
 *
 * 【Muse向け設計ルール】
 * - 非破壊編集を前提とし、元画像(sheets)と加工設定(effects)、出力設定(exportConfig)を分離して管理する。
 * - 将来このスキーマを変更する場合は schemaVersion を上げ、移行処理(migrateState)を追加すること。
 */

export const SCHEMA_VERSION = 1;

/**
 * LINE Creators Market の公式規定
 */
export const LINE_SPEC = {
  allowedCounts: [8, 16, 24, 32, 40],
  maxStampWidth: 370,
  maxStampHeight: 320,
  maxFileSizeBytes: 1024 * 1024, // 1MB
  mainImage: { width: 240, height: 240 },
  tabImage: { width: 96, height: 74 },
  paddingPx: 10,
};

/**
 * 初期状態のアプリStateを生成する
 */
export function createInitialState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    // 読み込んだ元画像（シート）の配列
    sheets: [],
    // 切り出された各スタンプ（最大40枠）のメタデータ
    // { id, sheetId, rect: { x, y, w, h }, order, excluded, overrideEffects: null | object }
    stamps: [],
    // 全体共通の加工設定（一括適用）
    effects: {
      transparentBg: true,      // 外周フラッドフィルによる白透過
      threshold: 25,            // 透過の許容値 (0-100)
      outlineWidth: 4,          // 白フチの太さ (px, 0でなし)
      outlineColor: '#FFFFFF',  // フチの色
      padding: 8,               // 出力時の上下左右余白 (px)
    },
    // プレビュー表示設定
    preview: {
      background: 'checker',    // 'checker' | 'line-light' | 'line-dark'
      activeSheetId: null,
    },
    // 出力設定
    exportConfig: {
      mainStampId: null,        // main.png に使うスタンプID
      tabStampId: null,         // tab.png に使うスタンプID
      prefix: '',               // 将来用のファイル名接頭辞
    },
  };
}

/**
 * シート（元画像）1枚分のデータオブジェクトを生成する
 * @param {Object} params
 * @param {string} params.id
 * @param {string} params.name
 * @param {number} params.width
 * @param {number} params.height
 * @param {number} [params.rows=6]
 * @param {number} [params.cols=4]
 */
export function createSheet({ id, name, width, height, rows = 6, cols = 4 }) {
  return {
    id,
    name,
    width,
    height,
    // 可変グリッドの分割位置（0.0 〜 1.0 の比率配列。境界線のドラッグ微調整に対応）
    grid: {
      rows,
      cols,
      // 例: cols=3 なら [0, 0.333, 0.666, 1]
      colLines: createEvenLines(cols),
      rowLines: createEvenLines(rows),
    },
  };
}

/**
 * 指定した分割数から均等な境界線比率配列（0 〜 1）を作る
 * @param {number} count
 * @returns {number[]}
 */
export function createEvenLines(count) {
  const lines = [];
  for (let i = 0; i <= count; i++) {
    lines.push(Number((i / count).toFixed(4)));
  }
  return lines;
}

/**
 * 将来のスキーマ変更時に古い保存データを変換する受け皿
 * @param {Object} rawState
 * @returns {Object}
 */
export function migrateState(rawState) {
  if (!rawState || rawState.schemaVersion === SCHEMA_VERSION) {
    return rawState || createInitialState();
  }
  return { ...createInitialState(), ...rawState, schemaVersion: SCHEMA_VERSION };
}
