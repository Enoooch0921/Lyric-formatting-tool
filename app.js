const pptInput = document.getElementById('pptInput');
const pptDropZone = document.getElementById('pptDropZone');
const pptDropText = document.getElementById('pptDropText');
const pptStatus = document.getElementById('pptStatus');
const songChoices = document.getElementById('songChoices');
const importActions = document.getElementById('importActions');
const fileWarnings = document.getElementById('fileWarnings');
const inputLyrics = document.getElementById('inputLyrics');
const outputLyrics = document.getElementById('outputLyrics');
const wrapMode = document.getElementById('wrapMode');
const charLimit = document.getElementById('charLimit');
const copyBtn = document.getElementById('copyBtn');
const copyStatus = document.getElementById('copyStatus');
const undoBtn = document.getElementById('undoBtn');

let detectedSongs = [];
let originalDocumentText = '';
let selectedFileName = '';
let isFileParsing = false;

const inputHistory = [];
let editorState = { text: '', wrap: wrapMode.value, width: charLimit.value, replaceYou: false, replaceHe: false };
let typingTimer = 0;
let widthTimer = 0;
let composingEditor = false;
let editorDirty = false;
let copyTimer = 0;
let copying = false;
let currentSongTitle = '';

function songOrdinal(index) {
    return ['第一首', '第二首', '第三首', '第四首', '第五首', '第六首'][index] || `第 ${index + 1} 首`;
}

function setPptStatus(message, isError = false) {
    pptStatus.textContent = message;
    pptStatus.classList.toggle('is-error', isError);
}

function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
}

function actionButton(text, handler, className = 'btn-outline') {
    const button = makeElement('button', className, text);
    button.type = 'button';
    button.addEventListener('click', handler);
    return button;
}

function labelControl(text, control) {
    const label = makeElement('label', 'song-field');
    label.append(makeElement('span', '', text), control);
    return label;
}

function addOptions(select, entries) {
    for (const [value, text] of entries) {
        const option = makeElement('option', '', text);
        option.value = value;
        select.append(option);
    }
}

function defaultDraft(song, result) {
    if (!song.contentSlides) return result.text;
    return result.sections.map(section =>
        `${section.label}\n${section.lines.join('\n\n')}`).join('\n');
}

// Word and text songs without written section tags: use the library's sections when it knows the song.
function knownSongResult(song, result) {
    if (!result?.sections?.length || result.sections.some(section => section.explicit !== false)) return result;
    const text = song.paragraphs
        ? song.paragraphs.map(paragraph => paragraph.lines.join('\n')).join('\n\n')
        : result.sections.map(section => section.lines.join('\n')).join('\n\n');
    const known = labelKnownSong(text);
    if (!known) return result;
    const sections = known.text.split(/\n\n(?=\[)/).map(block => {
        const [label, ...lines] = block.split('\n').filter(line => line.trim());
        return { label, lines, repeatCount: 1, explicit: false };
    });
    return { ...result, text: known.text, sections, mode: 'library',
        warnings: [...(result.warnings || []), `已比對到《${known.title}》，套用收錄的段落。`] };
}

function prepareSong(song, sourceDescription, original) {
    const result = knownSongResult(song, original);
    const prepared = { ...song, sourceDescription, result, referenceDraft: '', options: { pagesPerSection: 'auto', referenceText: '' } };
    prepared.draft = defaultDraft(prepared, result);
    return prepared;
}

function prepareSlideSong(song) {
    const result = SlideSections.consolidateSlides(song.contentSlides, { title: song.title });
    return prepareSong(song, `投影片 ${song.startSlide}–${song.endSlide}`, result);
}

function draftWasEdited(song) {
    return song.draft !== defaultDraft(song, song.result);
}

function confirmDraftChanges(songs, { includeSettings = false } = {}) {
    const hasChanges = songs.some(song => draftWasEdited(song) ||
        (includeSettings && (song.options.pagesPerSection !== 'auto' || song.options.referenceText || song.referenceDraft)));
    const message = includeSettings
        ? '這項操作會重建所選歌曲的預覽與分段設定。確定繼續？'
        : '這項操作會重建歌詞預覽。確定捨棄預覽中的手動修改？';
    return !hasChanges || confirm(message);
}

function makeSourcePages(song) {
    const details = makeElement('details');
    const summary = makeElement('summary', '', '查看來源投影片文字');
    const list = makeElement('ol', 'source-pages');
    details.append(summary, list);
    details.addEventListener('toggle', () => {
        if (!details.open || list.children.length) return;
        for (const slide of song.slides) {
            const page = makeElement('li');
            page.append(
                makeElement('small', '', `第 ${slide.index} 頁${song.hasTitle && slide === song.slides[0] ? '（歌名）' : ''} `),
                document.createTextNode(slide.lines.join(' / '))
            );
            list.append(page);
        }
    });
    return details;
}

function makeBoundaryControls(song, index) {
    const details = makeElement('details');
    const summary = makeElement('summary', '', '調整歌曲範圍');
    const body = makeElement('div', 'song-boundaries');
    const titleToggle = makeElement('input');
    titleToggle.type = 'checkbox';
    titleToggle.checked = song.hasTitle;
    titleToggle.disabled = song.slides.length === 1;
    titleToggle.addEventListener('change', () => {
        if (!replaceSlideSongs(index, 1, [{ slides: song.slides, hasTitle: titleToggle.checked }], '已更新歌名頁設定。')) {
            titleToggle.checked = song.hasTitle;
        }
    });
    const titleLabel = makeElement('label');
    titleLabel.append(titleToggle, document.createTextNode(' 第一張是歌名頁'));
    const buttons = makeElement('div', 'song-actions');
    if (index > 0 && detectedSongs[index - 1].slides) {
        buttons.append(actionButton('與上一首合併', () => {
            const previous = detectedSongs[index - 1];
            replaceSlideSongs(index - 1, 2, [{ slides: [...previous.slides, ...song.slides], hasTitle: previous.hasTitle }], '已與上一首合併。');
        }));
    }

    const firstSplit = song.hasTitle ? 2 : 1;
    if (song.slides.length > firstSplit) {
        const picker = makeElement('select');
        addOptions(picker, song.slides.slice(firstSplit).map(slide =>
            [slide.index, `第 ${slide.index} 頁｜${slide.lines[0].slice(0, 24)}`]));
        const splitButton = actionButton('從選取頁另開一首', () => {
            const start = song.slides.findIndex(slide => slide.index === Number(picker.value));
            const newSongIndex = index + 1;
            replaceSlideSongs(index, 1, [
                { slides: song.slides.slice(0, start), hasTitle: song.hasTitle },
                { slides: song.slides.slice(start) }
            ], '已從選取頁另開一首。', newSongIndex);
        });
        buttons.append(labelControl('新歌起始頁', picker), splitButton);
    }
    body.append(titleLabel, buttons);
    details.append(summary, body);
    return details;
}

function replaceSlideSongs(index, count, replacements, message, focusIndex = index) {
    if (!confirmDraftChanges(detectedSongs.slice(index, index + count), { includeSettings: true })) return false;
    try {
        const songs = replacements.map(({ slides, hasTitle }, offset) =>
            prepareSlideSong(PptxLyricImporter.buildSong(slides, index + offset, { hasTitle })));
        detectedSongs.splice(index, count, ...songs);
        renderSongChoices(focusIndex, true);
        setPptStatus(`${message} 目前共 ${detectedSongs.length} 首歌。`);
        return true;
    } catch (error) {
        setPptStatus(error.message || '無法調整歌曲範圍，請重新選擇。', true);
        return false;
    }
}

function makeSlideOptions(song, meta, draft, reset, importButton) {
    const options = makeElement('details');
    const summary = makeElement('summary', '', '分段規則與參考歌詞');
    const body = makeElement('div', 'reference-box');
    const rule = makeElement('select');
    addOptions(rule, [
        ['auto', '自動分段'], ['infer', '自動分段（不比對歌庫）'], ['1', '每 1 個歌詞頁一段'], ['2', '每 2 個歌詞頁一段'],
        ['3', '每 3 個歌詞頁一段'], ['4', '每 4 個歌詞頁一段']
    ]);
    rule.value = song.options.pagesPerSection;

    const reference = makeElement('textarea');
    reference.maxLength = 20000;
    reference.spellcheck = false;
    reference.value = song.referenceDraft;
    reference.addEventListener('input', () => { song.referenceDraft = reference.value; });
    reference.placeholder = '[1]\n第一段歌詞\n\n[chorus]\n副歌歌詞…';
    const error = makeElement('p', 'ppt-status is-error song-rule-notice');
    error.setAttribute('role', 'alert');

    function applyOptions(next) {
        if (!confirmDraftChanges([song])) {
            rule.value = song.options.pagesPerSection;
            return;
        }
        try {
            song.result = SlideSections.consolidateSlides(song.contentSlides, { ...next, title: song.title });
            song.options = next;
            song.draft = defaultDraft(song, song.result);
            draft.value = song.draft;
            reset.hidden = true;
            importButton.disabled = !song.draft.trim();
            updateSongMeta(song, meta);
            updateSourceNote(song, draft);
            error.textContent = '';
        } catch (problem) {
            rule.value = song.options.pagesPerSection;
            error.textContent = problem.message;
        }
    }

    rule.addEventListener('change', () => applyOptions({ ...song.options, pagesPerSection: rule.value }));
    body.append(
        labelControl('分段規則', rule),
        labelControl('參考歌詞（選填）', reference),
        makeElement('p', 'ppt-import-helper', '保留投影片用字。內容比對一致時，沿用參考歌詞的換行。'),
        actionButton('套用參考歌詞', () =>
            applyOptions({ ...song.options, referenceText: reference.value, useReferenceLineBreaks: true })),
        error
    );
    options.append(summary, body);
    return options;
}

function updateSourceNote(song, draft) {
    if (!song.contentSlides) return;
    const note = draft.closest('.song-panel').querySelector('.draft-source-note');
    const sections = song.result.sections.map(section => {
        const pages = [...new Set(section.slideIndices || [])];
        return pages.length ? `${section.label} 第 ${pages.join('、')} 頁` : section.label;
    }).join('；');
    note.textContent = `辨識來源 ${sections}`;
    const warning = draft.closest('.song-panel').querySelector('.draft-warnings');
    warning.textContent = (song.result.warnings || []).join(' ');
}

function updateSongMeta(song, meta) {
    const state = draftWasEdited(song) ? '已手動調整' : `${song.result.sections.length} 段`;
    meta.textContent = `${song.sourceDescription}・${state}`;
}

function renderSongChoices(activeIndex = 0, focusSummary = false) {
    const cards = detectedSongs.map((song, index) => {
        const card = makeElement('details', 'song-choice');
        card.name = 'import-song';
        card.open = index === activeIndex;
        const summary = makeElement('summary', 'song-summary');
        const title = song.title || song.preview.split('\n')[0].slice(0, 24) || songOrdinal(index);
        const meta = makeElement('span', 'song-choice-meta');
        updateSongMeta(song, meta);
        summary.append(makeElement('span', 'song-choice-title', title), meta);

        const panel = makeElement('div', 'song-panel');
        const draft = makeElement('textarea', 'song-edit');
        draft.spellcheck = false;
        draft.value = song.draft;
        const reset = actionButton('回復辨識結果', () => {
            if (!confirmDraftChanges([song])) return;
            song.draft = defaultDraft(song, song.result);
            draft.value = song.draft;
            draft.focus();
            reset.hidden = true;
            importButton.disabled = false;
            updateSongMeta(song, meta);
            setPptStatus('已回復辨識結果。');
        });
        reset.hidden = !draftWasEdited(song);
        const importButton = actionButton('匯入這首歌', () => importDetectedSong(index), 'btn-primary');
        importButton.disabled = !song.draft.trim();
        draft.addEventListener('input', () => {
            song.draft = draft.value;
            reset.hidden = !draftWasEdited(song);
            importButton.disabled = !song.draft.trim();
            updateSongMeta(song, meta);
        });
        const actions = makeElement('div', 'song-actions');
        actions.append(importButton, reset);
        panel.append(labelControl('歌詞預覽（可編輯）', draft), actions);
        if (song.contentSlides) {
            const note = makeElement('p', 'song-choice-meta song-rule-notice draft-source-note');
            const warning = makeElement('p', 'ppt-import-helper song-rule-notice draft-warnings');
            warning.setAttribute('role', 'status');
            panel.append(
                makeElement('p', 'ppt-import-helper song-rule-notice', '調整段落標記與換行，空白行代表換頁。'),
                note, warning, makeBoundaryControls(song, index), makeSourcePages(song),
                makeSlideOptions(song, meta, draft, reset, importButton)
            );
            updateSourceNote(song, draft);
        } else if (song.result.mode === 'library') {
            panel.append(makeElement('p', 'ppt-import-helper song-rule-notice',
                `${song.result.warnings[song.result.warnings.length - 1]}不對可直接修改預覽。`));
        }
        card.append(summary, panel);
        return card;
    });
    songChoices.replaceChildren(...cards);
    songChoices.hidden = false;
    document.getElementById('importAllBtn').hidden = detectedSongs.length < 2;
    document.getElementById('importOriginalBtn').hidden = !originalDocumentText;
    importActions.hidden = detectedSongs.length < 2 && !originalDocumentText;
    if (focusSummary) cards[activeIndex]?.querySelector('summary').focus();
}

async function readImport(file) {
    if (/\.docx?$/i.test(file.name)) {
        const data = /\.doc$/i.test(file.name)
            ? await DocLyricImporter.parseDocFile(file)
            : await DocxLyricImporter.parseDocxFile(file);
        return {
            songs: DocxLyricImporter.detectSongs(data.paragraphs).map(song => prepareSong(song,
                `Word 文字段 ${song.startParagraph}–${song.endParagraph}`,
                DocxLyricImporter.consolidateSong(song.paragraphs))),
            text: data.paragraphs.map(paragraph => paragraph.lines.join('\n')).join('\n').trim(),
            source: 'Word 文件',
            warnings: data.warnings
        };
    }

    if (/\.pptx?$/i.test(file.name)) {
        const slides = /\.ppt$/i.test(file.name)
            ? await PptLyricImporter.parsePptFile(file)
            : await PptxLyricImporter.parsePptxFile(file);
        return {
            songs: PptxLyricImporter.detectSongs(slides).map(prepareSlideSong),
            text: slides.map(slide => slide.lines.join('\n')).join('\n\n'),
            source: `${slides.length} 張文字投影片`,
            warnings: ['請核對自動辨識的歌名和段落。這裡可匯入可選取的投影片文字。']
        };
    }

    if (/\.(txt|text|md|markdown|lrc|srt|vtt)$/i.test(file.name)) {
        const data = await TextLyricImporter.parseTextFile(file);
        return {
            songs: data.songs.map(song => prepareSong(song, song.sourceDescription, song.result)),
            text: data.text,
            source: '文字檔',
            warnings: data.warnings
        };
    }

    throw new Error('請選擇 PPT、PPTX、DOC、DOCX、TXT、MD、LRC、SRT 或 VTT 檔案。PDF、RTF 可先另存成 DOCX 或 TXT。');
}

async function handleLyricFile(file) {
    if (!file || isFileParsing) return;
    isFileParsing = true;
    pptDropZone.classList.add('is-loading');
    pptDropZone.setAttribute('aria-busy', 'true');
    pptInput.disabled = true;
    pptDropText.textContent = '解析中…';
    setPptStatus('正在讀取歌詞與段落…');

    try {
        const data = await readImport(file);
        if (!data.songs.length) throw new Error('找不到可匯入的歌詞。請檢查檔案是否包含可選取的文字。');
        if (!confirmDraftChanges(detectedSongs, { includeSettings: true })) {
            setPptStatus('已保留目前的歌曲。');
            return;
        }
        detectedSongs = data.songs;
        originalDocumentText = data.text;
        selectedFileName = file.name;
        fileWarnings.textContent = data.warnings.join(' ');
        fileWarnings.hidden = !fileWarnings.textContent;
        renderSongChoices();
        setPptStatus(`已從${data.source}辨識出 ${detectedSongs.length} 首歌。`);
    } catch (error) {
        setPptStatus(error.message || '無法解析這份歌詞檔案。請重新選擇或另存成 TXT。', true);
    } finally {
        isFileParsing = false;
        pptDropZone.classList.remove('is-loading');
        pptDropZone.removeAttribute('aria-busy');
        pptInput.disabled = false;
        pptDropText.textContent = '開啟歌詞檔';
    }
}

function importDetectedSong(index) {
    const song = detectedSongs[index];
    if (!song?.draft.trim()) return;
    importLyrics(song.draft, `已匯入${songOrdinal(index)}。`);
    currentSongTitle = song.title || '';
    window.EasySlidesPanel?.setTitle(song.title);
}

function importLyrics(text, message) {
    if (inputLyrics.value.trim() && inputLyrics.value !== text &&
        !confirm('確定用匯入內容取代目前的歌詞？可按「復原上一步」取回。')) return;
    updateEditor({ text, replaceYou: false, replaceHe: false });
    window.EasySlidesPanel?.forgetSong();
    const activeSong = songChoices.querySelector('.song-choice[open]');
    if (activeSong) activeSong.open = false;
    setPptStatus(message);
    inputLyrics.focus({ preventScroll: true });
    inputLyrics.setSelectionRange(0, 0);
    inputLyrics.scrollTop = 0;
    outputLyrics.scrollTop = 0;
    document.getElementById('editor').scrollIntoView({ block: 'start' });
}

function importAllSongs() {
    const songs = detectedSongs.filter(song => song.draft.trim());
    if (!songs.length) return;
    const text = songs.map((song, index) =>
        `${song.title || songOrdinal(index)}\n\n${song.draft}`).join('\n\n\n');
    importLyrics(text, `已匯入 ${songs.length} 首歌，以歌名分隔。`);
}

function importOriginalDocument() {
    if (originalDocumentText) importLyrics(originalDocumentText, '已匯入整份原文。');
}

pptInput.addEventListener('change', event => {
    handleLyricFile(event.target.files[0]);
    event.target.value = '';
});

// A lyric file can be dropped anywhere in the window.
const draggingFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files');
for (const eventName of ['dragenter', 'dragover']) {
    window.addEventListener(eventName, event => {
        if (!draggingFiles(event)) return;
        event.preventDefault();
        document.body.classList.add('is-dragging-file');
    });
}
window.addEventListener('dragleave', event => {
    if (!event.relatedTarget) document.body.classList.remove('is-dragging-file');
});
window.addEventListener('drop', event => {
    if (!draggingFiles(event)) return;
    event.preventDefault();
    document.body.classList.remove('is-dragging-file');
    handleLyricFile(event.dataTransfer.files[0]);
});

function renderEditor() {
    if (inputLyrics.value !== editorState.text) inputLyrics.value = editorState.text;
    wrapMode.value = editorState.wrap;
    charLimit.value = editorState.width;
    charLimit.disabled = editorState.wrap === 'preserve';
    document.getElementById('widthControl').hidden = charLimit.disabled;
    document.getElementById('replaceYouBtn').setAttribute('aria-pressed', editorState.replaceYou);
    document.getElementById('replaceHeBtn').setAttribute('aria-pressed', editorState.replaceHe);
    undoBtn.disabled = inputHistory.length === 0;
    let text = editorState.text;
    if (editorState.replaceYou) text = text.replaceAll('你', '祢');
    if (editorState.replaceHe) text = text.replaceAll('他', '祂');
    outputLyrics.value = LyricFormatter.formatLyricsText(text, editorState.width, {
        preserveLineBreaks: editorState.wrap === 'preserve'
    });
    copyBtn.disabled = copying || !outputLyrics.value.trim();
    document.getElementById('saveEasySlidesBtn').disabled = !outputLyrics.value.trim();
}

function clearCopyFeedback() {
    clearTimeout(copyTimer);
    copyBtn.removeAttribute('data-copied');
    copyStatus.textContent = '';
    copyStatus.classList.remove('is-error');
}

function rememberEditor() {
    inputHistory.push(editorState);
    if (inputHistory.length > 20) inputHistory.shift();
}

function updateEditor(changes, { group = false } = {}) {
    if (Object.keys(changes).every(key => changes[key] === editorState[key])) return;
    if (!group || !typingTimer) rememberEditor();
    clearTimeout(typingTimer);
    typingTimer = group ? setTimeout(() => { typingTimer = 0; }, 400) : 0;
    editorState = { ...editorState, ...changes };
    editorDirty = Boolean(editorState.text.trim());
    clearCopyFeedback();
    renderEditor();
}

function formatLyrics() {
    const changes = { text: inputLyrics.value, width: charLimit.value, wrap: wrapMode.value };
    updateEditor(changes);
    renderEditor();
}

function undoLastChange() {
    if (!inputHistory.length) return;
    clearTimeout(typingTimer);
    clearTimeout(widthTimer);
    typingTimer = 0;
    editorState = inputHistory.pop();
    editorDirty = Boolean(editorState.text.trim());
    clearCopyFeedback();
    renderEditor();
}

inputLyrics.addEventListener('compositionstart', () => { composingEditor = true; });
inputLyrics.addEventListener('compositionend', () => {
    composingEditor = false;
    updateEditor({ text: inputLyrics.value }, { group: true });
});
inputLyrics.addEventListener('input', event => {
    if (!composingEditor && !event.isComposing) updateEditor({ text: inputLyrics.value }, { group: true });
});
wrapMode.addEventListener('change', () => updateEditor({ wrap: wrapMode.value, text: inputLyrics.value }));
charLimit.addEventListener('input', () => {
    clearTimeout(widthTimer);
    const width = charLimit.value;
    if (width && charLimit.validity.valid) {
        widthTimer = setTimeout(() => updateEditor({ width, text: inputLyrics.value }, { group: true }), 120);
    }
});
charLimit.addEventListener('change', () => {
    clearTimeout(widthTimer);
    const width = String(Math.min(40, Math.max(5, Number.parseInt(charLimit.value, 10) || 13)));
    updateEditor({ width, text: inputLyrics.value });
    charLimit.value = width;
});

function keepChineseOnly() {
    filterByLanguage('chinese', '中文');
}

function keepEnglishOnly() {
    filterByLanguage('english', '英文');
}

function filterByLanguage(language, label) {
    const result = LyricFormatter.filterLyricsByLanguage(inputLyrics.value, language);
    if (!result.removedLines.length) {
        alert(`沒有找到可移除的非${label}行。`);
        return;
    }

    const sample = result.removedLines.slice(0, 5).map(item => `第 ${item.lineNumber} 行：${item.text}`).join('\n');
    const more = result.removedLines.length > 5 ? '\n…' : '';
    if (confirm(`確定移除這 ${result.removedLines.length} 行？\n\n${sample}${more}`)) {
        updateEditor({ text: result.text });
    }
}

function keepOddLines() {
    const result = LyricFormatter.keepOddContentLines(inputLyrics.value);
    const translation = result.mode === 'translation';
    if (!result.removedLines.length) {
        alert(translation ? '沒有找到英文翻譯行：這份歌詞的英文看起來是要唱的，全部保留。' : '沒有找到可移除的雙數行。');
        return;
    }
    const sample = result.removedLines.slice(0, 5).map(item => `第 ${item.lineNumber} 行：${item.text}`).join('\n');
    const more = result.removedLines.length > 5 ? '\n…' : '';
    const what = translation
        ? '緊接在中文下面的英文翻譯行（單獨要唱的英文會保留）'
        : '雙數行（空行不算，段落標籤後重新計算）';
    if (confirm(`確定移除${what}？共 ${result.removedLines.length} 行，可復原。\n\n${sample}${more}`)) {
        updateEditor({ text: result.text });
    }
}

function toggleReplacement(from) {
    const key = from === '你' ? 'replaceYou' : 'replaceHe';
    updateEditor({ [key]: !editorState[key], text: inputLyrics.value });
}

function clearAll() {
    if (inputLyrics.value.trim() && confirm('確定清空編輯區的歌詞？可按「復原上一步」取回。')) {
        updateEditor({ text: '', replaceYou: false, replaceHe: false });
        window.EasySlidesPanel?.forgetSong();
    }
}

async function copyToClipboard() {
    if (copying) return;
    formatLyrics();
    const text = outputLyrics.value;
    if (!text.trim()) return;

    copying = true;
    clearCopyFeedback();
    copyBtn.disabled = true;
    copyBtn.setAttribute('aria-busy', 'true');
    copyStatus.textContent = '複製中…';
    try {
        await navigator.clipboard.writeText(text);
        if (text === outputLyrics.value) {
            editorDirty = false;
            copyBtn.setAttribute('data-copied', '');
            copyStatus.textContent = '已複製';
            copyTimer = setTimeout(clearCopyFeedback, 1800);
        } else {
            copyStatus.textContent = '歌詞已更新，請再按一次複製。';
        }
    } catch {
        copyStatus.textContent = '已選取結果，請手動複製。';
        copyStatus.classList.add('is-error');
        outputLyrics.focus();
        outputLyrics.select();
    } finally {
        copying = false;
        copyBtn.removeAttribute('aria-busy');
        copyBtn.disabled = !outputLyrics.value.trim();
    }
}

window.addEventListener('beforeunload', event => {
    if (editorDirty || detectedSongs.some(draftWasEdited)) event.preventDefault();
});
renderEditor();

// Close the "更多工具" menu after choosing a tool or clicking elsewhere.
document.addEventListener('click', event => {
    const menu = document.querySelector('.more-tools');
    if (menu?.open && (!menu.contains(event.target) || event.target.closest('.tools-menu button'))) menu.open = false;
});

// One-click paste: replaces the lyrics with the clipboard text (undo with 復原).
async function pasteFromClipboard() {
    const status = document.getElementById('pasteStatus');
    status.classList.remove('is-error');
    try {
        const text = await navigator.clipboard.readText();
        if (!text.trim()) {
            status.textContent = '剪貼簿是空的';
            return;
        }
        const known = labelKnownSong(text);
        updateEditor({ text, replaceYou: false, replaceHe: false });
        window.EasySlidesPanel?.forgetSong();
        // A separate step, so 復原 returns to the lyrics as pasted.
        if (known) updateEditor({ text: known.text });
        currentSongTitle = known ? known.title : '';
        showKnownSong(known);
        inputLyrics.scrollTop = 0;
        outputLyrics.scrollTop = 0;
    } catch {
        status.textContent = '請允許瀏覽器讀取剪貼簿，或按 Ctrl+V';
        status.classList.add('is-error');
        inputLyrics.focus();
    }
}

// Lyrics pasted without section tags: when they match a song in the library, add its tags.
function labelKnownSong(text) {
    if (!window.SongLibrary || !window.SongFingerprints) return null;
    if (text.split(/\r\n?|\n/).some(line => LyricFormatter.classifyLyricLine(line) === 'section')) return null;
    return SongLibrary.labelText(text, SongFingerprints);
}

function showKnownSong(known) {
    const status = document.getElementById('pasteStatus');
    status.classList.remove('is-error');
    status.textContent = known
        ? `已比對到《${known.title}》並加上段落${known.removedRepeats ? '、移除重複段落' : ''}；不對請按復原`
        : '';
    if (known) window.EasySlidesPanel?.setTitle(known.title);
}

// Ctrl+V into an empty editor gets the same tags as the paste button.
inputLyrics.addEventListener('paste', event => {
    const text = event.clipboardData?.getData('text/plain') || '';
    if (inputLyrics.value.trim() || !text.trim()) return;
    // Lyrics pasted into an empty editor are a new song, not the one opened from EasySlides.
    window.EasySlidesPanel?.forgetSong();
    const known = labelKnownSong(text);
    if (!known) return;
    event.preventDefault();
    updateEditor({ text: text });
    updateEditor({ text: known.text });
    currentSongTitle = known.title;
    showKnownSong(known);
});

// Title for the EasySlides file: the imported or matched song, else the first lyric line.

function guessSongTitle() {
    const typed = document.getElementById('esTitle')?.value.trim();
    if (typed) return typed;
    if (currentSongTitle) return currentSongTitle;
    const first = editorState.text.split('\n').map(line => line.trim())
        .find(line => line && LyricFormatter.classifyLyricLine(line) !== 'section');
    return (first || '新歌').replace(/[\s，,。.!！?？]+.*$/u, '').slice(0, 20);
}

// Tag the lyrics with EasySlides sections: a known song takes its published sections,
// any other song is inferred from repeats, stanzas and the title. Undo returns the original.
function autoSection() {
    const status = document.getElementById('pasteStatus');
    status.classList.remove('is-error');
    const bare = editorState.text.split(/\r\n?|\n/).flatMap(line => {
        const section = LyricFormatter.parseSectionLine(line, { allowCompactShortcuts: true });
        if (!section) return [line];
        return section.content ? [section.content] : [];
    }).join('\n').trim();
    if (!bare) return;
    const known = window.SongLibrary && window.SongFingerprints ? SongLibrary.labelText(bare, SongFingerprints) : null;
    let text;
    let message;
    if (known) {
        currentSongTitle = known.title;
        window.EasySlidesPanel?.setTitle(known.title);
        text = known.text;
        message = `已比對到《${known.title}》，套用收錄的段落；不對請按復原`;
    } else {
        const blocks = bare.split(/\n\s*\n/).map(block => block.split('\n').map(line => line.trim()).filter(Boolean)).filter(block => block.length);
        const pages = blocks.length > 1 ? blocks : blocks[0].map(line => [line]);
        const result = SlideSections.consolidateSlides(pages.map((lines, index) => ({ index: index + 1, lines })),
            { title: currentSongTitle, pagesPerSection: 'infer' });
        text = result.sections.map(section => [section.label, ...section.lines].join('\n')).join('\n\n');
        message = '已推測段落，請核對；不對請按復原';
    }
    if (text === editorState.text) {
        status.textContent = '段落沒有變動';
        return;
    }
    updateEditor({ text });
    status.textContent = message;
}

function xmlEscape(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// EasySlides imports its own XML export format: one <Item> per song, lyrics in <Contents>
// with [1] / [chorus] tags and a blank line between slides.
function saveEasySlidesFile() {
    const contents = outputLyrics.value.trim();
    if (!contents) return;
    const title = prompt('歌名', guessSongTitle());
    if (title === null || !title.trim()) return;
    const xml = '\ufeff<?xml version="1.0" encoding="utf-8"?>\n<EasiSlides>\n  <Item>\n'
        + `    <Title1>${xmlEscape(title.trim())}</Title1>\n    <Title2 />\n    <Folder />\n    <SongNumber>0</SongNumber>\n`
        + `    <Contents>${xmlEscape(contents)}</Contents>\n`
        + '    <Notations />\n    <Sequence />\n    <Writer />\n    <Copyright />\n    <Category />\n    <Timing />\n'
        + '    <MusicKey />\n    <Capo>-1</Capo>\n    <LicenceAdmin1 />\n    <LicenceAdmin2 />\n    <BookReference />\n'
        + '    <UserReference />\n    <FormatData />\n    <Settings />\n  </Item>\n</EasiSlides>\n';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }));
    link.download = `${title.trim().replace(/[\\/:*?"<>|]/g, '')}.xml`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    copyStatus.classList.remove('is-error');
    copyStatus.textContent = '已存檔，到 EasySlides 匯入';
}
