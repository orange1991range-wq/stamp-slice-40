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
let cropEditorState = null; // 個別修正エディタの状態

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
  el.cropEditor = document.getElementById('cropEditor');
  el.cropStage = document.getElementById('cropStage');
  el.cropCanvas = document.getElementById('cropCanvas');
  el.cropFrame = document.getElementById('cropFrame');
  el.cropExpandBtn = document.getElementById('cropExpandBtn');
  el.cropShrinkBtn = document.getElementById('cropShrinkBtn');
  el.cropResetBtn = document.getElementById('cropResetBtn');
  el.cropCancelBtn = document.getElementById('cropCancelBtn');
  el.cropApplyBtn = document.getElementById('cropApplyBtn');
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
  el.cropStage.addEventListener('pointerdown', handleCropPointerDown);
  el.cropExpandBtn.addEventListener('click', () => resizeCropRect(1.08));
  el.cropShrinkBtn.addEventListener('click', () => resizeCropRect(0.92));
  el.cropResetBtn.addEventListener('click', resetCropRect);
  el.cropCancelBtn.addEventListener('click', closeCropEditor);
  el.cropApplyBtn.addEventListener('click', applyCropEditor);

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
  if (cropEditorState?.drag) { handleCropPointerMove(e); return; }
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
  if (cropEditorState) cropEditorState.drag = null;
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
      state.stamps.push({ id, sheetId: sheet.id, rect: { ...cell.rect }, baseRect: { ...cell.rect }, order: count, excluded: false });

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
  img.title = 'タップで切り取り範囲を直す';
  img.addEventListener('click', () => openCropEditor(id));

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
  mainBtn.textContent = '表紙用';
  mainBtn.setAttribute('aria-label', '表紙画像（main.png）に指定');
  mainBtn.addEventListener('click', () => setExportStamp('mainStampId', id));

  const tabBtn = document.createElement('button');
  tabBtn.type = 'button';
  tabBtn.className = 'stamp-action-btn tab-btn2';
  tabBtn.textContent = 'タブ用';
  tabBtn.setAttribute('aria-label', 'タブ画像（tab.png）に指定');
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
  const name = key === 'mainStampId' ? '表紙用' : 'タブ用';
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

    updateStatus(`ZIP保存を開始しました（全 ${fileCount} ファイル：連番＋表紙＋タブ画像）。`);
  } catch (err) {
    console.error(err);
    updateStatus('ZIP作成中にエラーが発生しました。');
  } finally {
    el.exportBtn.disabled = false;
  }
}


// ---- 個別修正エディタ（コマごとの切り取り範囲調整） ----
function openCropEditor(id) {
  const stamp = getStamp(id);
  if (!stamp) return;
  const sheet = state.sheets.find((sh) => sh.id === stamp.sheetId);
  const img = sheetImages.get(stamp.sheetId);
  if (!sheet || !img) return;
  const r = stamp.rect;
  const padX = r.w * 0.6;
  const padY = r.h * 0.6;
  const view = {
    x: Math.max(0, r.x - padX),
    y: Math.max(0, r.y - padY),
  };
  view.w = Math.min(sheet.width - view.x, r.w + padX * 2);
  view.h = Math.min(sheet.height - view.y, r.h + padY * 2);
  cropEditorState = { stampId: id, sheet, img, view, rect: { ...r }, drag: null };
  el.cropCanvas.width = Math.round(view.w);
  el.cropCanvas.height = Math.round(view.h);
  el.cropCanvas.getContext('2d').drawImage(img, view.x, view.y, view.w, view.h, 0, 0, view.w, view.h);
  el.cropEditor.hidden = false;
  renderCropFrame();
}

function renderCropFrame() {
  if (!cropEditorState) return;
  const { view, rect } = cropEditorState;
  el.cropFrame.style.left = `${((rect.x - view.x) / view.w) * 100}%`;
  el.cropFrame.style.top = `${((rect.y - view.y) / view.h) * 100}%`;
  el.cropFrame.style.width = `${(rect.w / view.w) * 100}%`;
  el.cropFrame.style.height = `${(rect.h / view.h) * 100}%`;
}

function clampCropRect(rect) {
  const { sheet } = cropEditorState;
  const min = 20;
  rect.w = Math.max(min, Math.min(sheet.width, rect.w));
  rect.h = Math.max(min, Math.min(sheet.height, rect.h));
  rect.x = Math.max(0, Math.min(sheet.width - rect.w, rect.x));
  rect.y = Math.max(0, Math.min(sheet.height - rect.h, rect.y));
  return rect;
}

function handleCropPointerDown(e) {
  if (!cropEditorState) return;
  const handle = e.target.dataset?.handle;
  if (!handle && e.target !== el.cropFrame) return;
  e.preventDefault();
  cropEditorState.drag = {
    mode: handle || 'move',
    startX: e.clientX,
    startY: e.clientY,
    orig: { ...cropEditorState.rect },
  };
}

function handleCropPointerMove(e) {
  const st = cropEditorState;
  if (!st?.drag) return;
  e.preventDefault();
  const stageRect = el.cropStage.getBoundingClientRect();
  const scale = st.view.w / stageRect.width;
  const dx = (e.clientX - st.drag.startX) * scale;
  const dy = (e.clientY - st.drag.startY) * scale;
  const o = st.drag.orig;
  const r = { ...o };
  const mode = st.drag.mode;
  if (mode === 'move') {
    r.x = o.x + dx;
    r.y = o.y + dy;
  } else {
    if (mode.includes('e')) r.w = o.w + dx;
    if (mode.includes('s')) r.h = o.h + dy;
    if (mode.includes('w')) { r.x = o.x + dx; r.w = o.w - dx; }
    if (mode.includes('n')) { r.y = o.y + dy; r.h = o.h - dy; }
  }
  st.rect = clampCropRect(r);
  renderCropFrame();
}

function resizeCropRect(factor) {
  if (!cropEditorState) return;
  const r = cropEditorState.rect;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const w = r.w * factor;
  const h = r.h * factor;
  cropEditorState.rect = clampCropRect({ x: cx - w / 2, y: cy - h / 2, w, h });
  renderCropFrame();
}

function resetCropRect() {
  if (!cropEditorState) return;
  const stamp = getStamp(cropEditorState.stampId);
  if (!stamp) return;
  cropEditorState.rect = clampCropRect({ ...stamp.baseRect });
  renderCropFrame();
}

function closeCropEditor() {
  cropEditorState = null;
  el.cropEditor.hidden = true;
}

function applyCropEditor() {
  if (!cropEditorState) return;
  const stamp = getStamp(cropEditorState.stampId);
  const img = cropEditorState.img;
  if (!stamp || !img) { closeCropEditor(); return; }
  stamp.rect = {
    x: Math.round(cropEditorState.rect.x),
    y: Math.round(cropEditorState.rect.y),
    w: Math.round(cropEditorState.rect.w),
    h: Math.round(cropEditorState.rect.h),
  };
  const canvas = processStampRect(img, stamp.rect, state.effects);
  const idx = processedCanvases.findIndex((item) => item.id === stamp.id);
  if (idx >= 0) {
    releaseCanvas(processedCanvases[idx].canvas);
    processedCanvases[idx] = { id: stamp.id, canvas };
  } else {
    processedCanvases.push({ id: stamp.id, canvas });
  }
  const card = el.previewGrid.querySelector(`[data-stamp-id="${stamp.id}"]`);
  const cardImg = card?.querySelector('img');
  if (cardImg) cardImg.src = canvas.toDataURL('image/png');
  closeCropEditor();
  updateStatus('このコマの切り取り範囲を直しました。');
}

function updateStatus(message) {
  if (el.statusBar) el.statusBar.textContent = message;
}
