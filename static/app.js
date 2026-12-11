'use strict';
const $ = (id) => document.getElementById(id);
const state = {
  files: [],
  current: 0,
  zoom: 1,
  splits: [100 / 3, 200 / 3],
  views: ['original', 'overlay', 'reconstruction'],
  busy: false,
  ready: false,
  job: null,
  image: null,
  imageToken: 0,
  exportingImage: false,
  addingCharacter: false,
  selected: null
};
let noticeTimer;
const comparisonViewKeys = {original: 'original', overlay: 'overlay', reconstruction: 'paper'};

function trackJob(jobId) {
  state.job = jobId;
  sessionStorage.setItem('ku2-active-job', jobId);
}

function notice(message, error = false) {
  showMessage($('notice'), message);
  $('notice').className = error ? 'error' : '';
  $('notice').hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    $('notice').hidden = true;
  }, error ? 8000 : 3500);
}
async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error(t('connectionLost'));
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data.detail === 'string' ? data.detail : t('requestFailed', {
      status: response.status
    }));
  }
  return response.json();
}

function currentPage() {
  return state.files[state.current];
}

function imageCharacters(page = currentPage()) {
  const deleted = new Set(page?.deletedCharacterIds ?? []);
  return [...(page?.result?.reading_order.characters ?? []), ...(page?.addedCharacters ?? [])]
    .filter((item) => !deleted.has(item.character_id));
}

function hasPageEdits(page) {
  return page.editedText !== undefined || !!page.deletedCharacterIds?.length || !!page.addedCharacters?.length;
}

function canEditImage() {
  return !!state.image && !!currentPage()?.result && !state.busy && !state.exportingImage;
}

function defaultCharacterSize(page = currentPage()) {
  const sizes = (page?.result?.reading_order.characters ?? []).map(({bbox_xyxy: [x1, y1, x2, y2]}) =>
    Math.min(x2 - x1, y2 - y1)).sort((a, b) => a - b);
  return Math.max(5, (sizes[Math.floor(sizes.length / 2)] ?? 20) * .88);
}

function imageEditSnapshot(page) {
  return {added: page.addedCharacters ?? [], deleted: page.deletedCharacterIds ?? [], selected: state.selected};
}

function recordImageEdit(page, snapshot = imageEditSnapshot(page)) {
  page.imageEditHistory = [...(page.imageEditHistory ?? []), snapshot];
}

function updateImageEditOutput() {
  $('json-output').textContent = JSON.stringify(exportData(currentPage()), null, 2);
}

function updateCharacterSelection() {
  const deleted = new Set((currentPage()?.deletedCharacterIds ?? []).map(String));
  document.querySelectorAll('#character-rows tr').forEach((row) => {
    const removed = deleted.has(row.dataset.id);
    row.classList.toggle('selected', !removed && row.dataset.id === String(state.selected));
    row.classList.toggle('deleted-character', removed);
    row.setAttribute('aria-disabled', String(removed));
    row.tabIndex = removed ? -1 : 0;
    row.title = removed ? `${row.dataset.coordinates}\n${t('removedFromImages')}` : row.dataset.coordinates;
  });
}

function selectCharacter(item) {
  state.selected = item?.character_id ?? null;
  updateCharacterSelection();
  redraw();
  setButtons();
}

function deleteSelectedCharacter() {
  if (!canEditImage()) return;
  const page = currentPage();
  if (!imageCharacters(page).some((item) => item.character_id === state.selected)) return;
  recordImageEdit(page);
  page.deletedCharacterIds = [...(page.deletedCharacterIds ?? []), state.selected];
  selectCharacter(null);
  updateImageEditOutput();
}

function undoImageEdit() {
  if (!canEditImage()) return;
  const page = currentPage();
  const previous = page.imageEditHistory?.at(-1);
  if (!previous) return;
  page.imageEditHistory = page.imageEditHistory.slice(0, -1);
  page.addedCharacters = previous.added;
  page.deletedCharacterIds = previous.deleted;
  selectCharacter(imageCharacters(page).find((item) => item.character_id === previous.selected));
  updateImageEditOutput();
}

function originalTextOf(page) {
  const ordered = page?.result?.reading_order;
  if (Array.isArray(ordered?.lines)) return ordered.lines.map((line) => line.text).join('\n');
  return ordered?.text_with_line_breaks ?? ordered?.text ?? '';
}

function imageTextLayout(page) {
  const cached = page.imageTextLayoutCache;
  if (cached?.result === page.result && cached?.added === page.addedCharacters && cached?.deleted === page.deletedCharacterIds) return cached.entries;
  const entries = TextSync.layout(page.result, page.addedCharacters, page.deletedCharacterIds);
  page.imageTextLayoutCache = {result: page.result, added: page.addedCharacters, deleted: page.deletedCharacterIds, entries};
  return entries;
}

function ensureTextSync(page) {
  if (!page.textSync) page.textSync = TextSync.create(TextSync.layout(page.result), textOf(page));
  return page.textSync;
}

function hasPendingTextUpdate(page) {
  if (!page?.result) return false;
  const baseline = page.textSync?.entries ?? TextSync.layout(page.result);
  return TextSync.signature(baseline) !== TextSync.signature(imageTextLayout(page));
}

function textOf(page) {
  return page?.editedText ?? originalTextOf(page);
}

function exportData(page) {
  return {
    ...page.result,
    image_deleted_character_ids: page.deletedCharacterIds ?? [],
    image_added_characters: page.addedCharacters ?? [],
    corrected_text: textOf(page),
    text_edited: page.editedText !== undefined && page.editedText !== originalTextOf(page)
  };
}

function download(data, type, name) {
  const url = URL.createObjectURL(new Blob([data], {
    type
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportName(extension) {
  return `${currentPage().file.name.replace(/\.[^.]+$/, '')}.${extension}`;
}

function setButtons() {
  const hasImage = !!currentPage();
  const hasResult = !!currentPage()?.result;
  $('recognize-button').disabled = !state.ready || !state.files.length || state.busy;
  label($('recognize-button').firstElementChild, state.busy ? 'recognizing' : state.job ? 'rerun' : 'start');
  $('clear-button').disabled = !state.files.length || state.busy;
  $('file-input').disabled = state.busy;
  $('sample-button').disabled = state.busy;
  $('empty-sample').disabled = state.busy;
  $('choose-button').disabled = state.busy;
  for (const id of ['zoom-in', 'zoom-out', 'zoom-reset']) $(id).disabled = !hasImage;
  const exportView = $('image-export-view');
  for (const option of exportView.options) option.disabled = option.value !== 'original' && !hasResult;
  if (!hasResult) exportView.value = 'original';
  exportView.disabled = !state.image || state.exportingImage;
  $('download-image').disabled = !state.image || state.exportingImage;
  const editable = canEditImage();
  const selected = imageCharacters().find((item) => item.character_id === state.selected);
  $('add-character').disabled = !editable;
  $('add-character').setAttribute('aria-pressed', String(state.addingCharacter));
  label('add-character', state.addingCharacter ? 'cancelAddCharacter' : 'addCharacter');
  $('image-comparison').classList.toggle('adding-character', state.addingCharacter);
  $('image-comparison').classList.toggle('can-drag-character', editable && !!selected?.manual && !state.addingCharacter);
  $('delete-character').disabled = !editable || !selected;
  const deletedCount = currentPage()?.deletedCharacterIds?.length ?? 0;
  $('undo-character').disabled = !editable || !currentPage()?.imageEditHistory?.length;
  const addedCount = (currentPage()?.addedCharacters ?? []).filter((item) => !currentPage()?.deletedCharacterIds?.includes(item.character_id)).length;
  label('image-edit-hint', state.addingCharacter ? 'chooseCharacterPosition' : addedCount || deletedCount ? 'imageEditCount' : 'imageEditHint', {added: addedCount, deleted: deletedCount});
  $('added-size-control').hidden = !selected?.manual;
  $('added-character-size').disabled = !editable;
  if (selected?.manual && document.activeElement !== $('added-character-size')) $('added-character-size').value = selected.font_size;
  for (const id of ['copy-text', 'export-txt', 'export-json', 'export-xml']) $(id).disabled = !hasResult;
  $('recognized-text').disabled = !hasResult;
  const pendingText = hasPendingTextUpdate(currentPage());
  $('update-recognized-text').disabled = !hasResult || state.busy || !!characterDrag || !pendingText;
  label('text-sync-status', pendingText ? 'textSyncPending' : 'textSyncHint');
  $('previous-page').disabled = !hasImage || state.current === 0;
  $('next-page').disabled = !hasImage || state.current >= state.files.length - 1;
}

function renderQueue() {
  $('queue-count').hidden = !state.files.length;
  if (state.files.length) label('queue-count', 'selectedCount', {
    count: state.files.length
  });
  setButtons();
}
async function addFiles(files) {
  if (state.busy) return;
  if (state.job) {
    notice(t('clearFirst'));
    return;
  }
  const accepted = [];
  let total = state.files.reduce((sum, page) => sum + page.file.size, 0);
  for (const file of files) {
    if (!/\.(jpe?g|png|webp|bmp|tiff?)$/i.test(file.name)) {
      notice(t('unsupported', {
        name: file.name
      }), true);
      continue;
    }
    if (file.size > 30 * 1024 * 1024) {
      notice(t('fileTooLarge', {
        name: file.name
      }), true);
      continue;
    }
    if (total + file.size > 150 * 1024 * 1024 || state.files.length + accepted.length >= 30) {
      notice(t('batchLimit'), true);
      break;
    }
    accepted.push({
      file,
      url: URL.createObjectURL(file),
      status: 'new'
    });
    total += file.size;
  }
  const wasEmpty = !state.files.length;
  state.files.push(...accepted);
  renderQueue();
  if (wasEmpty) await renderPage();
}
async function sample() {
  if (state.job) {
    notice(t('clearFirst'));
    return;
  }
  try {
    const response = await fetch('/sample.png');
    if (!response.ok) throw new Error(t('sampleFailed'));
    await addFiles([new File([await response.blob()], 'sample.png', {
      type: 'image/png'
    })]);
  } catch {
    notice(t('sampleFailed'), true);
  }
}

function drawOriginalCanvas(target, fullSize = false) {
  if (!state.image) return;
  const image = state.image;
  const scale = fullSize ? 1 : Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));
  target.width = Math.round(image.naturalWidth * scale);
  target.height = Math.round(image.naturalHeight * scale);
  const ctx = target.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, image.naturalWidth, image.naturalHeight);
  ctx.drawImage(image, 0, 0);
  if (fullSize) return;
  const item = imageCharacters().find((character) => character.character_id === state.selected);
  if (item) {
    const [x1, y1, x2, y2] = item.bbox_xyxy;
    ctx.fillStyle = '#00000018';
    ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
  }
}

let renderedReconstruction = null;
let renderedDeletedCharacters = null;
let renderedAddedCharacters = null;

function renderReconstruction() {
  const page = currentPage();
  const result = page?.result;
  const glyphs = $('reconstruction-glyphs');
  const selection = $('reconstruction-selection');
  if (!result) {
    renderedReconstruction = null;
    renderedDeletedCharacters = null;
    renderedAddedCharacters = null;
    glyphs.replaceChildren();
    selection.setAttribute('hidden', '');
    return;
  }
  const characters = imageCharacters(page);
  if (result !== renderedReconstruction || page.deletedCharacterIds !== renderedDeletedCharacters || page.addedCharacters !== renderedAddedCharacters) {
    const [height, width] = result.reading_order.original_size_hw;
    for (const id of ['overlay-layer', 'reconstruction-layer']) $(id).setAttribute('viewBox', `0 0 ${width} ${height}`);
    const fontSize = defaultCharacterSize(page);
    glyphs.setAttribute('font-size', String(fontSize));
    glyphs.setAttribute('font-family', '"Noto Serif CJK JP", "Yu Mincho", serif');
    const fragment = document.createDocumentFragment();
    for (const item of characters) {
      const [x1, y1, x2, y2] = item.bbox_xyxy;
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.dataset.characterId = item.character_id;
      if (item.manual) text.setAttribute('font-size', String(item.font_size));
      text.setAttribute('x', String((x1 + x2) / 2));
      text.setAttribute('y', String((y1 + y2) / 2));
      text.textContent = item.classification.character;
      fragment.append(text);
    }
    // Both views share one set of vector glyphs; zoom never enlarges a text bitmap.
    glyphs.replaceChildren(fragment);
    renderedReconstruction = result;
    renderedDeletedCharacters = page.deletedCharacterIds;
    renderedAddedCharacters = page.addedCharacters;
  }
  const item = characters.find((character) => character.character_id === state.selected);
  selection.toggleAttribute('hidden', !item);
  if (item) {
    const [x1, y1, x2, y2] = item.bbox_xyxy;
    for (const [name, value] of Object.entries({
        x: x1,
        y: y1,
        width: x2 - x1,
        height: y2 - y1
      })) selection.setAttribute(name, String(value));
  }
}

function comparisonGap() {
  const width = $('image-comparison').getBoundingClientRect().width;
  // Keep the two 44 px drag targets separate, including after zoom or resize.
  return width ? Math.min(100, 44 / width * 100) : 0;
}

function updateComparison() {
  const ready = !!state.image && !!currentPage()?.result;
  const comparison = $('image-comparison');
  const views = ready ? state.views : ['original'];
  const splits = ready ? state.splits : [];
  const gap = comparisonGap();
  if (splits.length === 2 && splits[1] - splits[0] < gap) {
    const center = (splits[0] + splits[1]) / 2;
    splits[0] = Math.max(0, Math.min(100 - gap, center - gap / 2));
    splits[1] = splits[0] + gap;
  }
  const boundaries = [0, ...splits, 100];
  const regions = Object.fromEntries(views.map((view, index) => [view, [boundaries[index], boundaries[index + 1]]]));
  for (const view of ['overlay', 'reconstruction']) {
    const layer = $(`${view}-layer`);
    layer.toggleAttribute('hidden', !ready || !regions[view]);
    if (regions[view]) {
      const [start, end] = regions[view];
      layer.style.clipPath = `inset(0 ${100 - end}% 0 ${start}%)`;
    }
  }
  document.querySelectorAll('[data-view]').forEach((input) => {
    input.checked = state.views.includes(input.dataset.view);
    input.disabled = !ready || (input.checked && state.views.length === 1);
  });
  const regionWidth = (view) => regions[view] ? Math.round(regions[view][1] - regions[view][0]) : 0;
  const description = t('comparisonPosition', {
    original: regionWidth('original'),
    overlay: regionWidth('overlay'),
    reconstruction: regionWidth('reconstruction')
  });
  comparison.querySelectorAll('[data-divider]').forEach((divider, index) => {
    divider.hidden = index >= splits.length;
    if (divider.hidden) return;
    const [beforeJa, beforeEn] = t(comparisonViewKeys[views[index]]).split('\n');
    const [afterJa, afterEn] = t(comparisonViewKeys[views[index + 1]]).split('\n');
    divider.setAttribute('aria-label', t('comparisonSlider', {beforeJa, beforeEn, afterJa, afterEn}));
    divider.style.left = `${splits[index]}%`;
    divider.setAttribute('aria-valuemin', (index === 0 ? 0 : splits[index - 1] + gap).toFixed(2));
    divider.setAttribute('aria-valuemax', (index === splits.length - 1 ? 100 : splits[index + 1] - gap).toFixed(2));
    divider.setAttribute('aria-valuenow', splits[index].toFixed(2));
    divider.setAttribute('aria-valuetext', description);
  });
  comparison.querySelectorAll('[data-comparison-view]').forEach((label) => {
    const region = regions[label.dataset.comparisonView];
    label.hidden = !ready || !region;
    if (label.hidden) return;
    const [start, end] = region;
    label.style.left = `${(start + end) / 2}%`;
    label.style.maxWidth = `calc(${end - start}% - 16px)`;
    // Hide a label when its region cannot fit even a short caption.
    if (ready && (end - start) / 100 * comparison.clientWidth < 72) label.hidden = true;
  });
}

function setComparisonPosition(index, percent) {
  if (index >= state.splits.length || !state.image || !currentPage()?.result) return;
  const gap = comparisonGap();
  const min = index === 0 ? 0 : state.splits[index - 1] + gap;
  const max = index === state.splits.length - 1 ? 100 : state.splits[index + 1] - gap;
  state.splits[index] = Math.max(min, Math.min(max, percent));
  updateComparison();
}

function redraw() {
  if (!state.image) return;
  const canvas = $('preview-canvas');
  drawOriginalCanvas(canvas);
  renderReconstruction();
  const viewport = $('image-viewport');
  const style = getComputedStyle(viewport);
  const availableWidth = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const availableHeight = viewport.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  // Mobile layout changes can briefly collapse the viewport. Keep the last valid fit.
  if (availableWidth <= 0 || availableHeight <= 0) return;
  const fit = Math.min(availableWidth / state.image.naturalWidth, availableHeight / state.image.naturalHeight, 1);
  const comparison = $('image-comparison');
  comparison.style.width = `${Math.max(1, state.image.naturalWidth * fit * state.zoom)}px`;
  comparison.style.height = `${Math.max(1, state.image.naturalHeight * fit * state.zoom)}px`;
  updateComparison();
}

function renderOutputs() {
  const page = currentPage();
  const result = page?.result;
  $('recognized-text').value = textOf(page);
  label('text-hint', page?.editedText !== undefined ? 'editedHint' : 'readingHint');
  label('result-stats', result ? 'stats' : page?.status === 'error' ? 'pageFailed' : 'notRecognized', result ? {
    count: result.reading_order.num_detections,
    seconds: result.elapsed_seconds.toFixed(2)
  } : {});
  $('json-output').textContent = result ? JSON.stringify(exportData(page), null, 2) : '{}';
  $('character-rows').replaceChildren();
  $('characters-empty').hidden = !!result;
  if (result) {
    const fragment = document.createDocumentFragment();
    for (const item of result.reading_order.characters) {
      const row = document.createElement('tr');
      row.tabIndex = 0;
      row.dataset.id = item.character_id;
      const classification = item.classification;
      const values = [item.order_index + 1, classification.character, `${(classification.confidence * 100).toFixed(1)}%`, classification.top5.map((p) => `${p.character} ${(p.confidence * 100).toFixed(1)}%`).join('　')];
      values.forEach((value, index) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        if (index === 2 && classification.confidence < .7) cell.className = 'low-confidence';
        row.append(cell);
      });
      row.title = t('coordinates', {
        coords: item.bbox_xyxy.map((v) => Math.round(v)).join(', ')
      });
      row.dataset.coordinates = row.title;
      row.onclick = () => {
        if (currentPage()?.deletedCharacterIds?.includes(item.character_id)) return;
        if (!state.image) {
          notice(t('waitPreview'));
          return;
        }
        selectCharacter(item);
        const [x1, y1, x2, y2] = item.bbox_xyxy;
        const canvas = $('preview-canvas');
        const viewport = $('image-viewport');
        const canvasBounds = canvas.getBoundingClientRect(),
          viewportBounds = viewport.getBoundingClientRect();
        viewport.scrollLeft += canvasBounds.left - viewportBounds.left + (x1 + x2) / 2 * canvas.clientWidth / state.image.naturalWidth - viewport.clientWidth / 2;
        viewport.scrollTop += canvasBounds.top - viewportBounds.top + (y1 + y2) / 2 * canvas.clientHeight / state.image.naturalHeight - viewport.clientHeight / 2;
      };
      row.onkeydown = (event) => {
        if (event.key === 'Enter') row.click();
      };
      fragment.append(row);
    }
    $('character-rows').append(fragment);
  }
  updateCharacterSelection();
  renderReconstruction();
  updateComparison();
  setButtons();
}
async function renderPage() {
  finishCharacterDrag(true);
  state.addingCharacter = false;
  textBeforeInput = null;
  const token = ++state.imageToken;
  const page = currentPage();
  state.image = null;
  $('page-counter').textContent = state.files.length ? `${state.current + 1} / ${state.files.length}` : '0 / 0';
  if (page) {
    $('page-title').classList.remove('bilingual');
    $('page-title').textContent = page.file.name;
  } else label('page-title', 'preview');
  $('empty-state').hidden = !!page;
  $('preview-canvas').hidden = true;
  $('image-comparison').hidden = true;
  label('image-info', page ? 'loadingImage' : 'waitingImage');
  renderOutputs();
  if (!page) return;
  const image = new Image();
  image.src = page.imageUrl || page.url;
  try {
    await image.decode();
    if (token !== state.imageToken) return;
    state.image = image;
    $('preview-canvas').hidden = false;
    $('image-comparison').hidden = false;
    label('image-info', 'imagePixels', {
      width: image.naturalWidth,
      height: image.naturalHeight
    });
    redraw();
    setButtons();
  } catch {
    if (token !== state.imageToken) return;
    label('image-info', 'previewUnsupported');
  }
}
async function pollJob() {
  const job = await request(`/api/jobs/${state.job}`);
  $('progress').value = job.progress;
  showMessage($('progress-message'), job.message);
  $('progress-message').title = job.message;
  label('progress-detail', job.elapsed_seconds ? 'progressTimed' : 'progress', {
    completed: job.completed,
    total: job.pages.length,
    percent: job.progress,
    seconds: job.elapsed_seconds?.toFixed(1)
  });
  for (const page of job.pages) {
    const local = state.files[page.index];
    local.status = page.status;
    local.imageUrl = `/api/jobs/${job.id}/pages/${page.index}/image`;
    if (page.status === 'done' && !local.result) {
      local.result = await request(`/api/jobs/${job.id}/pages/${page.index}/result`);
      if (state.current === page.index) {
        renderOutputs();
        redraw();
      }
    }
  }
  renderQueue();
  if (['done', 'partial', 'error', 'cancelled', 'interrupted'].includes(job.status)) {
    state.busy = false;
    $('cancel-button').hidden = true;
    setButtons();
    notice(job.message, job.status === 'error' || job.status === 'partial' || job.status === 'interrupted');
    return true;
  }
  return false;
}
async function monitorJob() {
  let failures = 0;
  while (state.busy) {
    try {
      if (await pollJob()) break;
      failures = 0;
    } catch (error) {
      failures += 1;
      label('progress-message', 'retrying', {
        count: failures
      });
      if (failures >= 10) {
        state.busy = false;
        $('cancel-button').hidden = true;
        setButtons();
        notice(t('connectionLost'), true);
        break;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
}
async function recognize() {
  if (state.busy || !state.files.length) return;
  if (state.files.some(hasPageEdits) && !window.confirm(t('confirmRerun'))) return;
  state.busy = true;
  renderQueue();
  $('progress-panel').hidden = false;
  $('progress').value = 0;
  label('progress-message', 'uploading');
  $('cancel-button').hidden = true;
  $('progress-detail').textContent = '';
  const data = new FormData();
  state.files.forEach((page) => data.append('files', page.file));
  try {
    const job = await request('/api/jobs', {
      method: 'POST',
      body: data
    });
    state.files.forEach((p, index) => {
      delete p.result;
      delete p.editedText;
      delete p.deletedCharacterIds;
      delete p.addedCharacters;
      delete p.imageEditHistory;
      delete p.textSync;
      delete p.imageTextLayoutCache;
      p.status = 'pending';
      p.imageUrl = `/api/jobs/${job.id}/pages/${index}/image`;
    });
    trackJob(job.id);
    state.selected = null;
    $('cancel-button').hidden = false;
    $('cancel-button').disabled = false;
    renderPage();
    await monitorJob();
  } catch (error) {
    state.busy = false;
    setButtons();
    label('progress-message', 'submitFailed');
    notice(error.message, true);
  }
}
async function restore() {
  const jobId = sessionStorage.getItem('ku2-active-job');
  if (!/^[a-f0-9]{32}$/.test(jobId || '')) return;
  try {
    const job = await request(`/api/jobs/${jobId}`);
    // Restore actual uploaded files too, so a retry submits the same pixels.
    const files = [];
    for (const page of job.pages) {
      const imageUrl = `/api/jobs/${jobId}/pages/${page.index}/image`;
      const response = await fetch(imageUrl);
      if (!response.ok) throw new Error(t('restoreImageFailed'));
      const file = new File([await response.blob()], page.filename, {
        type: 'image/png'
      });
      files.push({
        file,
        url: URL.createObjectURL(file),
        imageUrl,
        status: page.status
      });
    }
    state.files = files;
    state.busy = true;
    trackJob(jobId);
    $('progress-panel').hidden = false;
    $('cancel-button').hidden = false;
    renderQueue();
    renderPage();
    await monitorJob();
  } catch {
    sessionStorage.removeItem('ku2-active-job');
    state.job = null;
    state.busy = false;
    setButtons();
    notice(t('restoreFailed'), true);
  }
}
$('choose-button').onclick = () => $('file-input').click();
$('file-input').onchange = (event) => {
  addFiles(Array.from(event.target.files));
  event.target.value = '';
};
for (const name of ['dragover', 'dragenter']) $('dropzone').addEventListener(name, (event) => {
  event.preventDefault();
  if (!state.busy) $('dropzone').classList.add('dragover');
});
for (const name of ['dragleave', 'drop']) $('dropzone').addEventListener(name, (event) => {
  event.preventDefault();
  $('dropzone').classList.remove('dragover');
});
$('dropzone').addEventListener('drop', (event) => addFiles(Array.from(event.dataTransfer.files)));
$('sample-button').onclick = sample;
$('empty-sample').onclick = sample;
$('clear-button').onclick = async () => {
  if (state.busy) return;
  if (state.files.some(hasPageEdits) && !window.confirm(t('confirmClear'))) return;
  $('clear-button').disabled = true;
  try {
    if (state.job) await request(`/api/jobs/${state.job}/clear`, {
      method: 'POST'
    });
  } catch (error) {
    setButtons();
    notice(error.message, true);
    return;
  }
  state.files.forEach((p) => URL.revokeObjectURL(p.url));
  state.files = [];
  state.job = null;
  state.current = 0;
  state.selected = null;
  state.splits = state.views.slice(1).map((_, index) => (index + 1) * 100 / state.views.length);
  sessionStorage.removeItem('ku2-active-job');
  $('progress-panel').hidden = true;
  renderQueue();
  renderPage();
};
$('recognize-button').onclick = recognize;
$('cancel-button').onclick = async () => {
  $('cancel-button').disabled = true;
  try {
    await request(`/api/jobs/${state.job}/cancel`, {
      method: 'POST'
    });
    notice(t('stopping'));
  } catch (error) {
    $('cancel-button').disabled = false;
    notice(error.message, true);
  }
};
for (const [id, direction] of [
    ['previous-page', -1],
    ['next-page', 1]
  ]) $(id).onclick = () => {
  state.current += direction;
  state.zoom = 1;
  state.selected = null;
  renderQueue();
  renderPage();
};
$('zoom-in').onclick = () => {
  state.zoom = Math.min(8, state.zoom * 1.4);
  redraw();
};
$('zoom-out').onclick = () => {
  state.zoom = Math.max(.25, state.zoom / 1.4);
  redraw();
};
$('zoom-reset').onclick = () => {
  state.zoom = 1;
  redraw();
};
window.addEventListener('resize', redraw);
document.querySelectorAll('[data-view]').forEach((input) => {
  input.onchange = () => {
    const views = Array.from(document.querySelectorAll('[data-view]:checked'), (selected) => selected.dataset.view);
    if (views.length) {
      state.views = views;
      state.splits = views.slice(1).map((_, index) => (index + 1) * 100 / views.length);
    }
    updateComparison();
  };
});
document.querySelectorAll('[data-divider]').forEach((divider) => {
  const index = Number(divider.dataset.divider);
  let pointer = null;

  function move(event) {
    const bounds = $('image-comparison').getBoundingClientRect();
    if (bounds.width) setComparisonPosition(index, (event.clientX - bounds.left) / bounds.width * 100);
  }

  function stop(event) {
    if (event.pointerId !== pointer) return;
    pointer = null;
    divider.classList.remove('dragging');
    if (divider.hasPointerCapture(event.pointerId)) divider.releasePointerCapture(event.pointerId);
  }

  divider.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    pointer = event.pointerId;
    divider.setPointerCapture(event.pointerId);
    divider.focus({
      preventScroll: true
    });
    divider.classList.add('dragging');
    move(event);
  };
  divider.onpointermove = (event) => {
    if (event.pointerId === pointer) move(event);
  };
  divider.onpointerup = stop;
  divider.onpointercancel = stop;
  divider.onlostpointercapture = stop;
  divider.onkeydown = (event) => {
    const step = event.shiftKey ? 10 : 1;
    const positions = {
      ArrowLeft: state.splits[index] - step,
      ArrowRight: state.splits[index] + step,
      ArrowDown: state.splits[index] - step,
      ArrowUp: state.splits[index] + step,
      Home: 0,
      End: 100
    };
    if (!(event.key in positions)) return;
    event.preventDefault();
    setComparisonPosition(index, positions[event.key]);
  };
});
document.querySelectorAll('[data-tab]').forEach((button) => {
  button.onclick = () => {
    document.querySelectorAll('[data-tab]').forEach((b) => {
      const active = b === button;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
      $(`panel-${b.dataset.tab}`).hidden = !active;
    });
  };
});
let textBeforeInput = null;
$('recognized-text').addEventListener('beforeinput', (event) => {
  const input = $('recognized-text');
  textBeforeInput = {value: input.value, start: input.selectionStart, end: input.selectionEnd, type: event.inputType};
});
$('recognized-text').oninput = () => {
  const page = currentPage();
  const model = ensureTextSync(page);
  model.tokens = TextSync.edit(model.tokens, $('recognized-text').value, textBeforeInput);
  textBeforeInput = null;
  page.editedText = $('recognized-text').value;
  label('text-hint', 'editedHint');
  $('json-output').textContent = JSON.stringify(exportData(currentPage()), null, 2);
};
$('update-recognized-text').onclick = () => {
  const page = currentPage();
  if (!page?.result || state.busy || characterDrag || !hasPendingTextUpdate(page)) return;
  const model = ensureTextSync(page);
  // Reconcile programmatic/autofill edits too, before applying image deltas.
  model.tokens = TextSync.edit(model.tokens, textOf(page));
  page.textSync = TextSync.update(model, imageTextLayout(page));
  page.editedText = TextSync.value(page.textSync.tokens);
  textBeforeInput = null;
  renderOutputs();
  notice(t('textSyncUpdated'));
};
$('vertical-text').onchange = () => $('recognized-text').classList.toggle('vertical', $('vertical-text').checked);
$('copy-text').onclick = async () => {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(textOf(currentPage()));
    else {
      $('recognized-text').select();
      if (!document.execCommand('copy')) throw new Error(t('copyManually'));
    }
    notice(t('copied'));
  } catch (error) {
    notice(error.message || t('copyFailed'), true);
  }
};
$('export-txt').onclick = () => download(textOf(currentPage()), 'text/plain;charset=utf-8', exportName('txt'));
$('export-json').onclick = () => download(JSON.stringify(exportData(currentPage()), null, 2), 'application/json;charset=utf-8', exportName('json'));
$('export-xml').onclick = () => {
  const result = currentPage().result;
  const ordered = result.reading_order;
  const doc = document.implementation.createDocument('', 'KU2OCR');
  const root = doc.documentElement;
  root.setAttribute('version', '1.0');

  function element(name, parent, attrs, text) {
    const el = doc.createElement(name);
    for (const [key, value] of Object.entries(attrs || {})) el.setAttribute(key, String(value));
    if (text !== undefined) el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  const page = element('PAGE', root, {
    name: result.filename,
    width: ordered.original_size_hw[1],
    height: ordered.original_size_hw[0]
  });
  element('TEXT', page, {
    edited: String(currentPage().editedText !== undefined)
  }, textOf(currentPage()));
  element('ORIGINAL_TEXT', page, {}, ordered.text);
  for (const item of ordered.characters) element('CHAR', page, {
    id: item.character_id,
    order: item.order_index,
    bbox: item.bbox_xyxy.join(','),
    confidence: item.classification.confidence
  }, item.classification.character);
  download(`<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(doc)}`, 'application/xml;charset=utf-8', exportName('xml'));
};
$('download-image').onclick = async () => {
  if (state.exportingImage) return;
  if (!state.image) {
    notice(t('waitPreview'));
    return;
  }
  const view = $('image-export-view').value;
  if (view !== 'original' && !currentPage()?.result) return;
  const filename = exportName(view === 'original' ? 'png' : `${view}.png`);
  state.exportingImage = true;
  setButtons();
  let glyphUrl;
  try {
    const canvas = document.createElement('canvas');
    drawOriginalCanvas(canvas, true);
    const ctx = canvas.getContext('2d');
    if (view !== 'original') {
      // Embed the shared vector glyphs in a standalone SVG, without preview
      // clipping, selection, labels, or dividers. Snapshot before awaiting.
      renderReconstruction();
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', String(canvas.width));
      svg.setAttribute('height', String(canvas.height));
      svg.setAttribute('viewBox', $('reconstruction-layer').getAttribute('viewBox'));
      svg.setAttribute('text-rendering', 'geometricPrecision');
      const glyphs = $('reconstruction-glyphs').cloneNode(true);
      glyphs.removeAttribute('id');
      svg.append(glyphs);
      if (view === 'reconstruction') {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      await document.fonts.ready;
      glyphUrl = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], {
        type: 'image/svg+xml;charset=utf-8'
      }));
      const image = new Image();
      image.src = glyphUrl;
      await image.decode();
      ctx.drawImage(image, 0, 0);
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error(t('pngFailed'));
    download(blob, 'image/png', filename);
  } catch {
    notice(t('pngFailed'), true);
  } finally {
    if (glyphUrl) URL.revokeObjectURL(glyphUrl);
    state.exportingImage = false;
    setButtons();
  }
};
$('delete-character').onclick = deleteSelectedCharacter;
$('undo-character').onclick = undoImageEdit;
let characterDraft = null;
let nextAddedCharacterId = 0;
let characterDrag = null;
let suppressImageClick = false;

function imagePoint(event) {
  const rect = $('preview-canvas').getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(state.image.naturalWidth, (event.clientX - rect.left) * state.image.naturalWidth / rect.width)),
    y: Math.max(0, Math.min(state.image.naturalHeight, (event.clientY - rect.top) * state.image.naturalHeight / rect.height))
  };
}

function characterAt(point) {
  // Added glyphs are painted last, so select the topmost glyph first.
  return imageCharacters().reverse().find(({bbox_xyxy: [x1, y1, x2, y2]}) =>
    point.x >= x1 && point.x <= x2 && point.y >= y1 && point.y <= y2);
}

function centeredBox(x, y, size) {
  return [x - size / 2, y - size / 2, x + size / 2, y + size / 2];
}

$('add-character').onclick = () => {
  if (!canEditImage()) return;
  state.addingCharacter = !state.addingCharacter;
  setButtons();
  if (state.addingCharacter) $('image-comparison').focus({preventScroll: true});
};
$('cancel-add-character').onclick = () => $('add-character-dialog').close();
$('add-character-dialog').addEventListener('close', () => {
  characterDraft = null;
  state.addingCharacter = false;
  setButtons();
});
$('new-character').oninput = () => $('new-character').setCustomValidity('');
$('add-character-form').onsubmit = (event) => {
  event.preventDefault();
  const input = $('new-character');
  const value = input.value.trim();
  const letters = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(value))
    : Array.from(value);
  if (letters.length !== 1 || /\s/u.test(value)) {
    input.setCustomValidity(t('oneCharacterRequired'));
    input.reportValidity();
    return;
  }
  if (!characterDraft || characterDraft.page !== currentPage() || !canEditImage()) {
    $('add-character-dialog').close();
    return;
  }
  const page = currentPage();
  const size = Number($('new-character-size').value);
  if (!$('new-character-size').reportValidity()) return;
  const item = {
    character_id: `added-${++nextAddedCharacterId}`,
    classification: {character: value},
    bbox_xyxy: centeredBox(characterDraft.x, characterDraft.y, size),
    font_size: size,
    manual: true
  };
  recordImageEdit(page);
  page.addedCharacters = [...(page.addedCharacters ?? []), item];
  state.addingCharacter = false;
  $('add-character-dialog').close();
  selectCharacter(item);
  updateImageEditOutput();
};
$('added-character-size').onchange = () => {
  if (!canEditImage()) return;
  const page = currentPage();
  const item = imageCharacters().find((character) => character.character_id === state.selected && character.manual);
  if (!item) return;
  const input = $('added-character-size');
  if (!input.reportValidity()) {
    input.value = item.font_size;
    return;
  }
  const size = Number(input.value);
  if (size === item.font_size) return;
  recordImageEdit(page);
  const [x1, y1, x2, y2] = item.bbox_xyxy;
  const updated = {...item, font_size: size, bbox_xyxy: centeredBox((x1 + x2) / 2, (y1 + y2) / 2, size)};
  page.addedCharacters = page.addedCharacters.map((character) => character.character_id === item.character_id ? updated : character);
  selectCharacter(updated);
  updateImageEditOutput();
};

function finishCharacterDrag(cancelled = false) {
  if (!characterDrag) return;
  const drag = characterDrag;
  characterDrag = null;
  if (cancelled) drag.page.addedCharacters = drag.before.added;
  else if (drag.moved) {
    recordImageEdit(drag.page, drag.before);
    suppressImageClick = true;
    setTimeout(() => { suppressImageClick = false; }, 0);
  }
  const canvas = $('preview-canvas');
  if (canvas.hasPointerCapture(drag.pointerId)) canvas.releasePointerCapture(drag.pointerId);
  if (currentPage() === drag.page) {
    redraw();
    setButtons();
    updateImageEditOutput();
  }
}
$('preview-canvas').onpointerdown = (event) => {
  if (!event.isPrimary || event.button !== 0 || !canEditImage() || state.addingCharacter) return;
  const point = imagePoint(event);
  const item = characterAt(point);
  if (!item?.manual) return;
  selectCharacter(item);
  const canvas = $('preview-canvas');
  characterDrag = {page: currentPage(), item, point, clientX: event.clientX, clientY: event.clientY,
    pointerId: event.pointerId, before: imageEditSnapshot(currentPage()), moved: false};
  canvas.setPointerCapture(event.pointerId);
  $('image-comparison').focus({preventScroll: true});
};
$('preview-canvas').onpointermove = (event) => {
  const drag = characterDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!canEditImage()) {
    finishCharacterDrag(true);
    return;
  }
  if (!drag.moved && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < 3) return;
  drag.moved = true;
  const point = imagePoint(event);
  const [x1, y1, x2, y2] = drag.item.bbox_xyxy;
  const x = Math.max(0, Math.min(state.image.naturalWidth, (x1 + x2) / 2 + point.x - drag.point.x));
  const y = Math.max(0, Math.min(state.image.naturalHeight, (y1 + y2) / 2 + point.y - drag.point.y));
  const updated = {...drag.item, bbox_xyxy: centeredBox(x, y, drag.item.font_size)};
  drag.page.addedCharacters = drag.page.addedCharacters.map((item) => item.character_id === updated.character_id ? updated : item);
  redraw();
};
$('preview-canvas').onpointerup = (event) => {
  if (event.pointerId === characterDrag?.pointerId) finishCharacterDrag();
};
for (const name of ['pointercancel', 'lostpointercapture']) $('preview-canvas').addEventListener(name, (event) => {
  if (event.pointerId === characterDrag?.pointerId) finishCharacterDrag(true);
});
for (const id of ['image-comparison', 'character-rows']) $(id).addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    finishCharacterDrag(true);
    state.addingCharacter = false;
    setButtons();
    return;
  }
  if (event.key !== 'Delete' || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest('input, textarea, select, button, [contenteditable], [role="slider"]')) return;
  if ($('delete-character').disabled) return;
  event.preventDefault();
  deleteSelectedCharacter();
});
$('preview-canvas').onclick = (event) => {
  if (suppressImageClick) return;
  if (!state.image || !currentPage()?.result) return;
  const point = imagePoint(event);
  if (state.addingCharacter && canEditImage()) {
    characterDraft = {page: currentPage(), ...point};
    $('new-character').value = '';
    $('new-character').setCustomValidity('');
    $('new-character-size').value = Math.min(1000, defaultCharacterSize());
    $('add-character-dialog').showModal();
    return;
  }
  const item = characterAt(point);
  $('image-comparison').focus({preventScroll: true});
  if (!item) {
    selectCharacter(null);
    return;
  }
  selectCharacter(item);
  notice(t(item.manual ? 'addedCharacterInfo' : 'characterInfo', {
    index: item.order_index + 1,
    char: item.classification.character,
    confidence: ((item.classification.confidence ?? 0) * 100).toFixed(1)
  }));
};
window.addEventListener('beforeunload', (event) => {
  if (state.files.some(hasPageEdits)) {
    event.preventDefault();
    event.returnValue = '';
  }
});
(async () => {
  try {
    const health = await request('/api/health');
    state.ready = health.status === 'ok';
    if (!state.ready) notice(t('missingFiles', {
      files: health.missing_models.join(', ')
    }), true);
  } catch {
    notice(t('startService'), true);
  }
  setButtons();
  await restore();
})();
