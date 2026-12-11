'use strict';
// Japanese is always displayed above English. Values are inserted as text, never HTML.
const messages = {
  "updateRecognizedText": ["認識テキストを更新", "Update recognized text"],
  "textSyncHint": ["画像の文字編集は更新ボタンで反映・テキストの手動修正も保持", "Apply image edits with Update · manual text corrections are retained"],
  "textSyncPending": ["未反映の画像編集があります・追加文字は最寄りの列の位置に挿入", "Image edits pending · additions follow their position in the nearest column"],
  "textSyncUpdated": ["画像の文字編集をテキストに反映しました", "Image character edits applied to text"],
  "selectImages": [
    "画像を選択",
    "Select images"
  ],
  "sampleShort": [
    "サンプル",
    "Sample"
  ],
  "cpuExecution": [
    "CPU 実行",
    "Runs on CPU"
  ],
  "clear": [
    "クリア",
    "Clear"
  ],
  "start": [
    "認識を開始",
    "Start recognition"
  ],
  "recognizing": [
    "認識中…",
    "Recognizing…"
  ],
  "rerun": [
    "すべて再認識",
    "Recognize all again"
  ],
  "preparing": [
    "準備中…",
    "Preparing…"
  ],
  "stop": [
    "停止",
    "Stop"
  ],
  "preview": [
    "画像プレビュー",
    "Page preview"
  ],
  "previous": [
    "前のページ",
    "Previous page"
  ],
  "next": [
    "次のページ",
    "Next page"
  ],
  "original": [
    "原画像",
    "Original"
  ],
  "paper": [
    "文字を再配置",
    "Text reconstruction"
  ],
  "overlay": [
    "文字を重ねる",
    "Text overlay"
  ],
  "comparisonViews": [
    "表示する画像",
    "Views to display"
  ],
  "imageCharacterEditing": [
    "画像の文字を編集",
    "Edit image characters"
  ],
  "imageEditHint": [
    "画像内の文字をクリックして選択・重ね合わせと再配置画像を編集",
    "Click an image character to select · edits apply to overlay and reconstruction"
  ],
  "imageEditCount": [
    "追加 {added} 文字・削除 {deleted} 文字・元に戻すボタンで編集を取り消し",
    "Added {added} · removed {deleted} · undo reverses the last image edit"
  ],
  "addCharacter": ["文字を追加", "Add character"],
  "cancelAddCharacter": ["キャンセル", "Cancel"],
  "confirmAddCharacter": ["追加", "Add"],
  "oneCharacter": ["追加する 1 文字", "Character to add"],
  "oneCharacterRequired": ["空白以外の文字を 1 つ入力してください", "Enter exactly one non-whitespace character"],
  "characterSize": ["文字サイズ (px)", "Font size (px)"],
  "chooseCharacterPosition": ["文字を追加する位置を画像内でクリックしてください", "Click the image where you want to add a character"],
  "addedCharacterHint": ["追加後はドラッグで移動・文字サイズを調整できます", "After adding, drag to move and adjust the font size"],
  "addedCharacterInfo": ["追加文字「{char}」・ドラッグで移動できます", "Added character “{char}” · drag to move"],
  "deleteCharacter": [
    "選択文字を削除",
    "Delete selected character"
  ],
  "undoCharacter": [
    "元に戻す",
    "Undo edit"
  ],
  "removedFromImages": [
    "画像から削除済み",
    "Removed from images"
  ],
  "comparisonSlider": [
    "{beforeJa}と{afterJa}の境界を移動（矢印キーでも操作できます）",
    "Move the boundary between {beforeEn} and {afterEn} (arrow keys also work)"
  ],
  "comparisonPosition": [
    "原画像 {original}%・文字重ね合わせ {overlay}%・白背景 {reconstruction}%",
    "Original {original}% · Text overlay {overlay}% · White reconstruction {reconstruction}%"
  ],
  "png": [
    "PNG を保存 ↓",
    "Save PNG ↓"
  ],
  "saveView": [
    "保存する画像",
    "Image to save"
  ],
  "emptyHint": [
    "画像を読み込むと、原画像と認識結果がここに表示されます。",
    "Import an image to see the page and its recognition results here."
  ],
  "emptySample": [
    "サンプル画像を使う →",
    "Use a sample image →"
  ],
  "waitingImage": [
    "画像の読み込み待ち",
    "Waiting for an image"
  ],
  "zoomOut": [
    "縮小",
    "Zoom out"
  ],
  "zoomIn": [
    "拡大",
    "Zoom in"
  ],
  "fit": [
    "画面に合わせる",
    "Fit to view"
  ],
  "outputs": [
    "認識結果",
    "Recognition output"
  ],
  "text": [
    "認識テキスト",
    "Recognized text"
  ],
  "characters": [
    "文字の詳細",
    "Character details"
  ],
  "json": [
    "JSON データ",
    "JSON data"
  ],
  "notRecognized": [
    "未認識",
    "Not recognized"
  ],
  "readingHint": [
    "画像の 1 列を 1 行で表示・手動修正可能",
    "One image column per text line · editable"
  ],
  "editedHint": [
    "手動修正済み・元の認識データも保持",
    "Manually edited · original OCR data retained"
  ],
  "vertical": [
    "縦書き",
    "Vertical text"
  ],
  "copy": [
    "テキストをコピー",
    "Copy text"
  ],
  "editable": [
    "認識テキスト・手動修正可能",
    "Recognized text, editable"
  ],
  "placeholder": [
    "認識が完了すると、ここにテキストが表示されます。",
    "Recognized text will appear here when processing is complete."
  ],
  "candidateHint": [
    "行をクリックすると画像内の文字を表示します。候補は分類モデルの上位 5 件です。",
    "Click a row to locate the character. Candidates are the classifier’s top five predictions."
  ],
  "order": [
    "順序",
    "Order"
  ],
  "character": [
    "文字",
    "Character"
  ],
  "confidence": [
    "信頼度",
    "Confidence"
  ],
  "candidates": [
    "候補文字",
    "Candidates"
  ],
  "charactersEmpty": [
    "認識後に文字の座標と候補を確認できます。",
    "Character coordinates and candidates are available after recognition."
  ],
  "exportCurrent": [
    "現在のページを書き出す",
    "Export current page"
  ],
  "requestFailed": [
    "リクエストに失敗しました ({status})",
    "Request failed ({status})"
  ],
  "selectedCount": [
    "{count} 枚の画像を選択中",
    "Selected images: {count}"
  ],
  "clearFirst": [
    "新しい画像を読み込む前に、現在のタスクをクリアしてください。",
    "Clear the current task before importing new images."
  ],
  "unsupported": [
    "{name}：対応していないファイル形式です",
    "{name}: unsupported file format"
  ],
  "fileTooLarge": [
    "{name}：1 枚あたり 30 MB 以下にしてください",
    "{name}: each image must be 30 MB or smaller"
  ],
  "batchLimit": [
    "1 回につき最大 30 枚、合計 150 MB 以下です。",
    "A batch can contain up to 30 images and 150 MB in total."
  ],
  "sampleFailed": [
    "サンプル画像を読み込めませんでした",
    "Could not load the sample image"
  ],
  "coordinates": [
    "原画像の座標：{coords}",
    "Original image coordinates: {coords}"
  ],
  "waitPreview": [
    "画像プレビューの読み込みをお待ちください。",
    "Please wait for the image preview to load."
  ],
  "stats": [
    "{count} 文字・{seconds} 秒",
    "{count} characters · {seconds} s"
  ],
  "pageFailed": [
    "このページの認識に失敗しました",
    "Recognition failed for this page"
  ],
  "loadingImage": [
    "画像を読み込み中…",
    "Loading image…"
  ],
  "imagePixels": [
    "{width} × {height} px・原画像の座標",
    "{width} × {height} px · original image coordinates"
  ],
  "previewUnsupported": [
    "この形式はブラウザーで表示できません。認識時にサーバーで変換します。",
    "This format cannot be previewed here. The server will convert it for recognition."
  ],
  "progress": [
    "{completed} / {total} ページ完了・{percent}%",
    "{completed} / {total} pages completed · {percent}%"
  ],
  "progressTimed": [
    "{completed} / {total} ページ完了・{percent}%・{seconds} 秒",
    "{completed} / {total} pages completed · {percent}% · {seconds} s"
  ],
  "retrying": [
    "接続が切れました。再試行中 ({count}/10)…",
    "Connection lost. Retrying ({count}/10)…"
  ],
  "connectionLost": [
    "接続できません。タスクが実行中の場合は、再読み込みで復元できます。",
    "Could not reconnect. The task may still be running; reload to restore it."
  ],
  "confirmRerun": [
    "再認識するとテキスト修正と画像の文字編集は失われます。必要な結果を書き出しましたか？続行しますか？",
    "Recognizing again discards text edits and image character edits. Export any results you want to keep. Continue?"
  ],
  "uploading": [
    "画像をアップロード中…",
    "Uploading images…"
  ],
  "submitFailed": [
    "送信に失敗しました",
    "Submission failed"
  ],
  "restoreImageFailed": [
    "原画像を復元できませんでした",
    "Could not restore the original image"
  ],
  "restoreFailed": [
    "タスクを復元できませんでした",
    "Could not restore the task"
  ],
  "confirmClear": [
    "このタスクの出力、テキスト修正、画像の文字編集をクリアします。必要な結果を書き出しましたか？続行しますか？",
    "Clear deletes this task’s output, text edits, and image character edits. Export any results you want to keep. Continue?"
  ],
  "stopping": [
    "現在のページが完了したら停止します。",
    "Processing will stop after the current page."
  ],
  "copyManually": [
    "テキストを選択して手動でコピーしてください",
    "Please select and copy the text manually"
  ],
  "copied": [
    "テキストをコピーしました",
    "Text copied"
  ],
  "copyFailed": [
    "コピーできませんでした。手動でコピーしてください。",
    "Copy failed. Please copy the text manually."
  ],
  "pngFailed": [
    "PNG を保存できませんでした",
    "Could not export PNG"
  ],
  "characterInfo": [
    "{index} 文字目「{char}」・信頼度 {confidence}%",
    "Character {index} “{char}” · confidence {confidence}%"
  ],
  "missingFiles": [
    "不足しているモデル：{files}",
    "Missing model files: {files}"
  ],
  "startService": [
    "start.sh を実行し、http://127.0.0.1:9000 を開いてください。",
    "Run start.sh, then open http://127.0.0.1:9000."
  ]
};

function t(key, values = {}) {
  if (!messages[key]) throw new Error(`Unknown translation: ${key}`);
  return messages[key].map((text) => text.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? `{${name}}`))).join('\n');
}

function showMessage(element, text) {
  const [ja, ...english] = String(text).split('\n');
  element.classList.add('bilingual');
  const primary = document.createElement('span');
  primary.lang = 'ja';
  primary.className = 'bi-ja';
  primary.textContent = ja;
  const children = [primary];
  if (english.length) {
    const secondary = document.createElement('span');
    secondary.lang = 'en';
    secondary.className = 'bi-en';
    secondary.textContent = english.join('\n');
    children.push(secondary);
  }
  element.replaceChildren(...children);
}

function label(target, key, values) {
  showMessage(typeof target === 'string' ? document.getElementById(target) : target, t(key, values));
}
document.querySelectorAll('[data-i18n]').forEach((el) => label(el, el.dataset.i18n));
document.querySelectorAll('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nAria)));
document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder)));
