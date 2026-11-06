(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.TextLyricImporter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    const MAX_FILE_BYTES = 4 * 1024 * 1024;
    const EXTENSIONS = /\.(txt|text|md|markdown|lrc|srt|vtt)$/i;
    const TIME_RANGE = /^(?:\d{2,}:)?\d{2}:\d{2}[,.]\d{3}\s+-->\s+(?:\d{2,}:)?\d{2}:\d{2}[,.]\d{3}(?:\s+.*)?$/;

    function documentImporter() {
        return root.DocxLyricImporter || require('./docx-importer.js');
    }

    function formatter() {
        return root.LyricFormatter || require('./lyric-formatter.js');
    }

    function decodeText(bytes) {
        let encoding = 'utf-8';
        const warnings = [];
        if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
        else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
        let text;
        try {
            text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
        } catch (_error) {
            // Traditional Chinese text exported by older Windows editors may be Big5.
            if (encoding !== 'utf-8' || (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)) {
                throw new Error('文字編碼不完整，請另存為 UTF-8 後再試。');
            }
            try {
                text = new TextDecoder('big5', { fatal: true }).decode(bytes);
                encoding = 'big5';
                warnings.push('此檔案不是 UTF-8，已嘗試以 Big5 讀取；若有亂碼，請另存為 UTF-8 後再匯入。');
            } catch (_big5Error) {
                throw new Error('無法辨識文字編碼，請另存為 UTF-8 後再試。');
            }
        }
        if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text)) {
            throw new Error('檔案含有非文字資料，請使用純文字檔；UTF-16 請含編碼標記（BOM）。');
        }
        if (/^\s*\{\\rtf\d/i.test(text)) {
            throw new Error('這是 RTF 文件，請先另存為純文字 TXT 或 Word DOCX。');
        }
        return { text: text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), encoding, warnings };
    }

    function subtitleText(text, extension) {
        const blocks = text.trim().split(/\n[\t ]*\n+/);
        const lines = [];
        let cueCount = 0;
        for (const block of blocks) {
            const blockLines = block.split('\n').map(line => line.trim());
            if (extension === 'vtt' && /^(?:WEBVTT(?:\s|$)|NOTE(?:\s|$)|STYLE$|REGION$)/.test(blockLines[0])) continue;
            const timingIndex = blockLines.findIndex(line => TIME_RANGE.test(line));
            if (timingIndex < 0 || timingIndex > 1) {
                throw new Error('字幕格式不完整，請確認每段含有正確時間碼，並以空白行分隔。');
            }
            cueCount++;
            for (const line of blockLines.slice(timingIndex + 1)) {
                // Remove subtitle styling and karaoke timestamps, never interpret HTML.
                lines.push(line.replace(/<\/?(?:b|i|u|ruby|rt)(?:\s[^>]*)?>|<\/?c(?:\.[^\s>]*)?(?:\s[^>]*)?>|<\/?(?:v|lang)(?:\s[^>]*)?>|<(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}>/gi, '')
                    .replace(/&(?:amp|lt|gt|nbsp|quot|apos);/g, entity => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&quot;': '"', '&apos;': "'" })[entity]));
            }
        }
        if (!cueCount) throw new Error('字幕檔裡找不到可匯入的字幕。');
        // Cue boundaries describe timing, not verses. Keep all cues in source order.
        return lines.join('\n');
    }

    function parseTextBytes(bytes, filename) {
        const extension = (filename || '').match(EXTENSIONS)?.[1].toLowerCase();
        if (!extension) throw new Error('請選擇 TXT、MD、LRC、SRT 或 VTT 文字檔。');
        const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        if (data.byteLength > MAX_FILE_BYTES) throw new Error('文字檔超過 4 MB，請拆分檔案後再試。');
        const decoded = decodeText(data);
        const warnings = [...decoded.warnings];
        let text = decoded.text;
        let title = '';
        if (extension === 'srt' || extension === 'vtt') {
            text = subtitleText(text, extension);
            warnings.push('已移除字幕序號、時間碼及樣式；保留字幕原順序與重複句，不把每個字幕片段當成主歌。');
        } else if (extension === 'lrc') {
            text = text.split('\n').map(line => {
                const metadata = line.trim().match(/^\[(ti|ar|al|by|offset|length|re|ve):([^\]]*)\]$/i);
                if (metadata) {
                    if (metadata[1].toLowerCase() === 'ti') title = metadata[2].trim();
                    return null;
                }
                return line.replace(/\[\d+:\d{2}(?:[.:]\d{1,3})?\]/g, '')
                    .replace(/<\d+:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
            }).filter(line => line !== null).join('\n');
            warnings.push('已移除 LRC 時間碼及資訊欄；依檔案順序保留歌詞，多個時間碼共用的同一行只匯入一次。');
        }
        const markdown = extension === 'md' || extension === 'markdown';
        let inFence = false;
        const paragraphs = [];
        text.split('\n').forEach((rawLine, index) => {
            let line = rawLine.trim();
            let isHeading = false;
            if (markdown) {
                if (/^(?:`{3,}|~{3,})/.test(line)) {
                    inFence = !inFence;
                    return;
                }
                if (!inFence) {
                    const heading = line.match(/^#{1,6}\s+(.+?)(?:\s+#+)?$/);
                    if (heading) line = heading[1];
                    line = line.replace(/^(\*\*|__)(.+)\1$/, '$2');
                    isHeading = Boolean(heading && !formatter().parseSectionLine(line));
                    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) line = '';
                }
            }
            paragraphs.push({ index: index + 1, text: line, lines: [line], isHeading, fontSize: 0 });
        });
        if (!paragraphs.some(paragraph => paragraph.text)) throw new Error('文字檔裡找不到可匯入的歌詞。');
        const importer = documentImporter();
        // Subtitle cues and LRC metadata already supply the document structure.
        const timed = ['srt', 'vtt', 'lrc'].includes(extension);
        const songs = timed ? [{ title, paragraphs, startParagraph: 1, endParagraph: paragraphs.length,
            preview: paragraphs.filter(p => p.text).slice(0, 2).map(p => p.text).join('\n') }]
            : importer.detectSongs(paragraphs);
        const fallbackTitle = filename.replace(/\.[^.]+$/, '');
        return {
            encoding: decoded.encoding,
            warnings,
            text: (title ? title + '\n\n' : '') + paragraphs.map(paragraph => paragraph.text).join('\n').trim(),
            songs: songs.map(song => ({
                ...song,
                title: song.title || (songs.length === 1 ? fallbackTitle : ''),
                sourceDescription: `文字行 ${song.startParagraph}–${song.endParagraph}`,
                result: importer.consolidateSong(song.paragraphs)
            }))
        };
    }

    async function parseTextFile(file) {
        if (!file || !EXTENSIONS.test(file.name || '')) throw new Error('請選擇 TXT、MD、LRC、SRT 或 VTT 文字檔。');
        if (file.size > MAX_FILE_BYTES) throw new Error('文字檔超過 4 MB，請拆分檔案後再試。');
        return parseTextBytes(await file.arrayBuffer(), file.name);
    }

    return { parseTextBytes, parseTextFile };
});
