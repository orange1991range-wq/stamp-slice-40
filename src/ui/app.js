/**
 * StampSlice 40 - UIコントローラー (src/ui/app.js)
 *
 * 【Muse向け設計ルール】
 * - iPhone Safari ファースト（縦画面ステップ進行・タッチ操作対応）。
 * - 状態(state)と描画用リソース(sheetImages / processedCanvases)を分離管理する。
 */

import {
  createInitialState,
  createSheet,
  createEvenLines,
  LINE_SPEC,
} from '../types/state.js';
import {
  buildGridRects,
  processStampRect,
  releaseCanvas,
} from '../engine/processor.js';
import { buildLineExportZip } from '../engine/exporter.js';

const state = createInitialState();
// JSONシリアライズ対象外の実行時リソース
const sheetImages = new Map(); // sheetId -> HTMLImageElement
const processedCanvases = [];  // [{ id, canvas }]

let dragState = null; // { type: 'col'|'row', index: number, sheetId: string }

const el = {};

document.addEventListener('DOMContentLoaded', () => {
  cacheElements();
  bindEvents();
  updateStatus('まずはスタンプ画像（1枚〜複数枚）を選んでください。');
});

function cacheElements() {
  el.fileInput = document.getElementById('fileInput');
  el.sheetTabs = document.getElementById('sheetTabs');
  el.rowsInput = document.getElementById('rowsInput');
  el.colsInput = document.getElementById('colsInput');
  el.applyGridBtn = document.getElementById('applyGridBtn');
  el.gridStage = document.getElementById('gridStage');
  el.gridCanvas = document.getElementById('gridCanvas');
  el.gridHandles = document.getElementById('gridHandles');

  el.transparentBg = document.getElementById('transparentBg');
  el.threshold = document.getElementById('threshold');
  el.thresholdVal = document.getElementById('thresholdVal');
  el.outlineWidth = document.getElementById('outlineWidth');
  el.outlineWidthVal = document.getElementById('outlineWidthVal');
  el.outlineColor = document.getElementById('outlineColor');
  el.padding = document.getElementById('padding');
  el.paddingVal = document.getElementById('paddingVal');
  el.processBtn = document.getElementById('processBtn');

  el.previewBg = document.getElementById('previewBg');
  el.previewGrid = document.getElementById('previewGrid');
  el.stampCountBadge = document.getElementById('stampCountBadge');
  el.warningsBox = document.getElementById('warningsBox');
  el.exportBtn = document.getElementById('exportBtn');
  el.statusBar = document.getElementById('statusBar');
}

function bindEvents() {
  el.fileInput.addEventListener('change', handleFilesSelected);
  el.applyGridBtn.addEventListener('click', handleApplyGrid);

  el.transparentBg.addEventListener('change', (e) => {
    state.effects.transparentBg = e.target.checked;
  });
  el.threshold.addEventListener('input', (e) => {
    state.effects.threshold = Number(e.target.value);
    el.thresholdVal.textContent = e.target.value;
  });
  el.outlineWidth.addEventListener('input', (e) => {
    state.effects.outlineWidth = Number(e.target.value);
    el.outlineWidthVal.textContent = `${e.target.value}px`;
  });
  el.outlineColor.addEventListener('input', (e) => {
    state.effects.outlineColor = e.target.value;
  });
  el.padding.addEventListener('input', (e) => {
    state.effects.padding = Number(e.target.value);
    el.paddingVal.textContent = `${e.target.value}px`;
  });

  el.processBtn.addEventListener('click', handleProcessAll);

  el.previewBg.addEventListener('change', (e) => {
    state.preview.background = e.target.value;
    el.previewGrid.dataset.bg = e.target.value;
  });

  el.exportBtn.addEventListener('click', handleExportZip);

  // ドラッグ中のポインターイベント（windowで受けて指が外れても追従）
  window.addEventListener('pointermove', handlePointerMove, { passive: false });
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', handlePointerUp);
}

async function handleFilesSelected(event) {
  const files = Array.from(event.target.files || []);
  if (!files.length) return;

  for (const file of files) {
    try {
      const img = await loadImageFromFile(file);
      const id = `sheet_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const rows = Math.max(1, Math.min(10, Number(el.rowsInput.value) || 6));
      const cols = Math.max(1, Math.min(10, Number(el.colsInput.value) || 4));

      const sheet = createSheet({
        id,
        name: file.name,
        width: img.naturalWidth,
        height: img.naturalHeight,
        rows,
        cols,
      });

      state.sheets.push(sheet);
      sheetImages.set(id, img);
      state.preview.activeSheetId = id;
    } catch (err) {
      console.error(err);
      updateStatus(`画像の読み込みに失敗しました: ${file.name}`);
    }
  }

  el.fileInput.value = '';
  renderSheetTabs();
  renderActiveSheet();
  updateStatus(`${state.sheets.length}枚のシートを読み込みました。境界線を合わせて「一括生成」を押してください。`);
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function renderSheetTabs() {
  el.sheetTabs.innerHTML = '';
  state.sheets.forEach((sheet, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tab-btn ${sheet.id === state.preview.activeSheetId ? 'active' : ''}`;
    btn.textContent = `シート${index + 1} (${sheet.grid.rows}×${sheet.grid.cols})`;
    btn.addEventListener('click', () => {
      state.preview.activeSheetId = sheet.id;
      el.rowsInput.value = sheet.grid.rows;
      el.colsInput.value = sheet.grid.cols;
      renderSheetTabs();
      renderActiveSheet();
    });
    el.sheetTabs.appendChild(btn);
  });
}

function getActiveSheet() {
  return state.sheets.find((s) => s.id === state.preview.activeSheetId) || null;
}

function handleApplyGrid() {
  const sheet = getActiveSheet();
  if (!sheet) {
    updateStatus('先に画像を読み込んでください。');
    return;
  }
  const rows = Math.max(1, Math.min(10, Number(el.rowsInput.value) || 6));
  const cols = Math.max(1, Math.min(10, Number(el.colsInput.value) || 4));
  sheet.grid.rows = rows;
  sheet.grid.cols = cols;
  sheet.grid.rowLines = createEvenLines(rows);
  sheet.grid.colLines = createEvenLines(cols);
  renderSheetTabs();
  renderActiveSheet();
  updateStatus(`グリッドを たて${rows}段 × よこ${cols}列 に更新しました。`);
}

function renderActiveSheet() {
  const sheet = getActiveSheet();
  if (!sheet) {
    el.gridStage.hidden = true;
    return;
  }
  const img = sheetImages.get(sheet.id);
  if (!img) return;

  el.gridStage.hidden = false;
  const ctx = el.gridCanvas.getContext('2d');
  el.gridCanvas.width = sheet.width;
  el.gridCanvas.height = sheet.height;
  ctx.drawImage(img, 0, 0);

  // グリッド線オーバーレイを描画
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 185, 0, 0.9)';
  ctx.lineWidth = Math.max(2, Math.round(sheet.width / 350));

  sheet.grid.colLines.forEach((ratio) => {
    const x = ratio * sheet.width;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, sheet.height);
    ctx.stroke();
  });

  sheet.grid.rowLines.forEach((ratio) => {
    const y = ratio * sheet.height;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(sheet.width, y);
    ctx.stroke();
  });
  ctx.restore();

  renderGridHandles(sheet);
}

function renderGridHandles(sheet) {
  el.gridHandles.innerHTML = '';

  // 内側の縦線（ドラッグ可能）
  for (let i = 1; i < sheet.grid.colLines.length - 1; i++) {
    const handle = document.createElement('div');
    handle.className = 'grid-handle handle-col';
    handle.style.left = `${sheet.grid.colLines[i] * 100}%`;
    handle.setAttribute('aria-label', `縦線${i}`);
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragState = { type: 'col', index: i, sheetId: sheet.id };
    });
    el.gridHandles.appendChild(handle);
  }

  // 内側の横線（ドラッグ可能）
  for (let i = 1; i < sheet.grid.rowLines.length - 1; i++) {
    const handle = document.createElement('div');
    handle.className = 'grid-handle handle-row';
    handle.style.top = `${sheet.grid.rowLines[i] * 100}%`;
    handle.setAttribute('aria-label', `横線${i}`);
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragState = { type: 'row', index: i, sheetId: sheet.id };
    });
    el.gridHandles.appendChild(handle);
  }
}

function handlePointerMove(e) {
  if (!dragState) return;
  const sheet = state.sheets.find((s) => s.id === dragState.sheetId);
  if (!sheet) return;

  e.preventDefault();
  const rect = el.gridHandles.getBoundingClientRect();
  const minGap = 0.03;

  if (dragState.type === 'col') {
    const ratio = (e.clientX - rect.left) / rect.width;
    const prev = sheet.grid.colLines[dragState.index - 1] + minGap;
    const next = sheet.grid.colLines[dragState.index + 1] - minGap;
    sheet.grid.colLines[dragState.index] = Number(
      Math.max(prev, Math.min(next, ratio)).toFixed(4)
    );
  } else {
    const ratio = (e.clientY - rect.top) / rect.height;
    const prev = sheet.grid.rowLines[dragState.index - 1] + minGap;
    const next = sheet.grid.rowLines[dragState.index + 1] - minGap;
    sheet.grid.rowLines[dragState.index] = Number(
      Math.max(prev, Math.min(next, ratio)).toFixed(4)
    );
  }

  renderActiveSheet();
}

function handlePointerUp() {
  dragState = null;
}

function clearProcessedCanvases() {
  while (processedCanvases.length) {
    const item = processedCanvases.pop();
    releaseCanvas(item.canvas);
  }
}

async function handleProcessAll() {
  if (!state.sheets.length) {
    updateStatus('先に画像を読み込んでください。');
    return;
  }

  el.processBtn.disabled = true;
  el.exportBtn.disabled = true;
  clearProcessedCanvases();
  state.stamps = [];
  state.exportConfig.mainStampId = null;
  state.exportConfig.tabStampId = null;
  el.previewGrid.innerHTML = '';
  el.previewGrid.dataset.bg = state.preview.background;

  let count = 0;
  const maxCount = 40;

  for (const sheet of state.sheets) {
    const img = sheetImages.get(sheet.id);
    if (!img) continue;
    const rects = buildGridRects(sheet);

    for (const cell of rects) {
      if (count >= maxCount) break;
      const id = `${sheet.id}_r${cell.row}_c${cell.col}`;
      const canvas = processStampRect(img, cell.rect, state.effects);
      processedCanvases.push({ id, canvas });
      state.stamps.push({ id, sheetId: sheet.id, rect: cell.rect, order: count, excluded: false });

      appendPreviewCard(id, count + 1, canvas);
      count++;

      // Safari のUIフリーズ防止に1フレーム譲る
      if (count % 4 === 0) {
        updateStatus(`処理中... ${count} 個完了`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    if (count >= maxCount) break;
  }

  refreshPreviewState();
  el.processBtn.disabled = false;
  updateStatus(`${count} 個のスタンプを生成しました。プレビューで確認してZIP保存できます。`);
}

function appendPreviewCard(id, number, canvas) {
  const card = document.createElement('div');
  card.className = 'preview-card';
  card.dataset.stampId = id;

  const label = document.createElement('span');
  label.className = 'preview-num';
  label.textContent = String(number).padStart(2, '0');

  const img = document.createElement('img');
  img.alt = `スタンプ ${number}`;
  img.src = canvas.toDataURL('image/png');

  const actions = document.createElement('div');
  actions.className = 'preview-actions';

  const excludeBtn = document.createElement('button');
  excludeBtn.type = 'button';
  excludeBtn.className = 'stamp-action-btn exclude-btn';
  excludeBtn.textContent = '除外';
  excludeBtn.setAttribute('aria-label', 'このコマを除外／復活');
  excludeBtn.addEventListener('click', () => toggleExcluded(id));

  const mainBtn = document.createElement('button');
  mainBtn.type = 'button';
  mainBtn.className = 'stamp-action-btn main-btn';
  mainBtn.textContent = 'main';
  mainBtn.setAttribute('aria-label', 'main.pngに指定');
  mainBtn.addEventListener('click', () => setExportStamp('mainStampId', id));

  const tabBtn = document.createElement('button');
  tabBtn.type = 'button';
  tabBtn.className = 'stamp-action-btn tab-btn2';
  tabBtn.textContent = 'tab';
  tabBtn.setAttribute('aria-label', 'tab.pngに指定');
  tabBtn.addEventListener('click', () => setExportStamp('tabStampId', id));

  actions.append(excludeBtn, mainBtn, tabBtn);
  card.append(label, img, actions);
  el.previewGrid.appendChild(card);
}

function getStamp(id) {
  return state.stamps.find((s) => s.id === id) || null;
}

function getActiveStamps() {
  return state.stamps.filter((s) => !s.excluded);
}

function toggleExcluded(id) {
  const stamp = getStamp(id);
  if (!stamp) return;
  stamp.excluded = !stamp.excluded;
  if (stamp.excluded) {
    if (state.exportConfig.mainStampId === id) state.exportConfig.mainStampId = null;
    if (state.exportConfig.tabStampId === id) state.exportConfig.tabStampId = null;
  }
  refreshPreviewState();
  updateStatus(stamp.excluded ? 'コマを除外しました。もう一度押すと復活します。' : 'コマを復活しました。');
}

function setExportStamp(key, id) {
  const stamp = getStamp(id);
  if (!stamp || stamp.excluded) return;
  state.exportConfig[key] = state.exportConfig[key] === id ? null : id;
  refreshPreviewState();
  const name = key === 'mainStampId' ? 'main.png' : 'tab.png';
  updateStatus(state.exportConfig[key] ? `${name} に指定しました。` : `${name} の指定を解除しました（先頭の有効スタンプを使います）。`);
}

function refreshPreviewState() {
  const active = getActiveStamps();
  const activeIndex = new Map(active.map((s, i) => [s.id, i + 1]));
  el.previewGrid.querySelectorAll('.preview-card').forEach((card) => {
    const id = card.dataset.stampId;
    const stamp = getStamp(id);
    const excluded = Boolean(stamp?.excluded);
    card.classList.toggle('excluded', excluded);
    const label = card.querySelector('.preview-num');
    if (label) label.textContent = excluded ? '除外' : String(activeIndex.get(id) || 0).padStart(2, '0');
    const excludeBtn = card.querySelector('.exclude-btn');
    if (excludeBtn) {
      excludeBtn.textContent = excluded ? '復活' : '除外';
      excludeBtn.classList.toggle('active', excluded);
      excludeBtn.setAttribute('aria-pressed', String(excluded));
    }
    const mainBtn = card.querySelector('.main-btn');
    if (mainBtn) {
      const on = state.exportConfig.mainStampId === id;
      mainBtn.classList.toggle('active', on);
      mainBtn.disabled = excluded;
      mainBtn.setAttribute('aria-pressed', String(on));
    }
    const tabBtn = card.querySelector('.tab-btn2');
    if (tabBtn) {
      const on = state.exportConfig.tabStampId === id;
      tabBtn.classList.toggle('active', on);
      tabBtn.disabled = excluded;
      tabBtn.setAttribute('aria-pressed', String(on));
    }
  });
  el.stampCountBadge.textContent = `${active.length} / 40個`;
  const countOk = LINE_SPEC.allowedCounts.includes(active.length);
  el.warningsBox.innerHTML = active.length && !countOk
    ? `<div class="warn-text">※現在 ${active.length} 個です（LINE規定は 8 / 16 / 24 / 32 / 40 個）。</div>`
    : '';
  el.exportBtn.disabled = active.length === 0;
}

async function handleExportZip() {
  const activeIds = new Set(getActiveStamps().map((s) => s.id));
  const activeItems = processedCanvases.filter((item) => activeIds.has(item.id));
  if (!activeItems.length) {
    updateStatus('先に「一括生成」を実行し、有効なコマを残してください。');
    return;
  }

  el.exportBtn.disabled = true;
  updateStatus('ZIPファイルを作成中...');

  try {
    const { zipBlob, warnings, fileCount } = await buildLineExportZip(
      activeItems,
      state.exportConfig
    );

    if (warnings.length) {
      el.warningsBox.innerHTML = warnings
        .map((w) => `<div class="warn-text">・${w}</div>`)
        .join('');
    }

    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `line-stamps-${activeItems.length}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    updateStatus(`ZIP保存を開始しました（全 ${fileCount} ファイル：連番＋main.png＋tab.png）。`);
  } catch (err) {
    console.error(err);
    updateStatus('ZIP作成中にエラーが発生しました。');
  } finally {
    el.exportBtn.disabled = false;
  }
}

function updateStatus(message) {
  if (el.statusBar) el.statusBar.textContent = message;
}
