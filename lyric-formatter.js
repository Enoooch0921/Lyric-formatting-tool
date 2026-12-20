(function (root, factory) {
    const api = factory();

    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }

    root.LyricFormatter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const verseNumberWords = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
    const han = /\p{Script=Han}/u;
    const wordSegmenter = typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter('zh-Hant', { granularity: 'word' })
        : null;

    function fullWidthToHalfWidth(str) {
        return str.replace(/[\uff01-\uff5e]/g, function (ch) {
            return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
        }).replace(/\u3000/g, ' ');
    }

    function getVisualLength(str) {
        let len = 0;
        for (const character of str) {
            if (!/\p{Mark}/u.test(character)) len += character.codePointAt(0) <= 127 ? 1 : 2;
        }
        return len;
    }

    function normalizeLine(line) {
        return fullWidthToHalfWidth(line).replace(/\s+/g, ' ').trim();
    }

    function makeSection(label, content) {
        return {
            label: `[${label}]`,
            content: (content || '').trim()
        };
    }

    // Typed shortcuts such as "c哈利路亞", "p前副歌", "v1主啊" or "1主啊": a tag directly
    // followed by Chinese lyrics, without a space. Only used for text typed in the editor.
    const chineseNumbers = '一二三四五六七八';

    function verseNumber(value) {
        return chineseNumbers.includes(value) ? chineseNumbers.indexOf(value) + 1 : Number(value);
    }

    // Chinese labels typed for EasySlides: 一. 一、 (一) 第一段 主歌一 副歌 前副歌 橋段.
    // A bare 一 is never a tag, because many lyrics start with it (一生、一切).
    function parseChineseShortcut(normalized) {
        const n = `[${chineseNumbers}]`;
        let match = normalized.match(new RegExp(`^(?:\\(\\s*(${n})\\s*\\)|(${n})\\s*[.、:]|第\\s*(${n}|[1-8])\\s*段|主歌\\s*(${n}|[1-8]))\\s*[.、:]?\\s*(.*)$`, 'u'));
        if (match) return makeSection(verseNumber(match[1] || match[2] || match[3] || match[4]), match[5]);

        match = normalized.match(/^(前副歌|副歌|橋段|前奏|結尾)(?=\s|[.、:]|$)\s*[.、:]?\s*(.*)$/u);
        if (!match) return null;
        const tag = { 前副歌: 'prechorus', 副歌: 'chorus', 橋段: 'bridge', 前奏: 'intro', 結尾: 'ending' }[match[1]];
        return makeSection(tag, match[2]);
    }

    function parseCompactShortcut(normalized) {
        const chinese = parseChineseShortcut(normalized);
        if (chinese) return chinese;
        const match = normalized.match(/^(?:v(?:erse)?\s*([1-8])|([1-8])|([cbp]))(?=[\p{Script=Han}\u3100-\u312f])(.*)$/iu);
        if (!match) return null;
        if (match[1] || match[2]) return makeSection(match[1] || match[2], match[4]);
        const tag = match[3].toLowerCase();
        return makeSection(tag === 'c' ? 'chorus' : tag === 'b' ? 'bridge' : 'prechorus', match[4]);
    }

    // Repeat markers such as (x2), ×2, *2, 2x, (2次), (重複) are instructions, not lyrics.
    const repeatMarker = /(?:^|\s)(?:[(\[【〔]\s*(?:[x×*]\s*\d+|\d+\s*[x×]|\d+\s*[次遍]|重複|重复|反覆|反复|repeat)\s*[)\]】〕]|[x×*]\s*\d+|\d+\s*[x×])(?=\s|$)/giu;

    function stripRepeatMarkers(text) {
        return text.replace(repeatMarker, ' ').replace(/\s+/g, ' ').trim();
    }

    const openBrackets = '\\[【〔〖『「《(';
    const closeBrackets = '\\]】〕〗』」》)';
    const bracketedHeading = new RegExp(`^[${openBrackets}]\\s*([^${closeBrackets}]+?)\\s*[${closeBrackets}]\\s*(.*)$`, 'u');

    // 【副歌】, 〔主歌一〕, (Chorus) and [副歌] are clear headings, so Chinese labels are accepted
    // inside brackets even when importing files.
    function parseBracketedHeading(normalized) {
        const match = normalized.match(bracketedHeading);
        // "(C) 2020" is a copyright line, not a chorus.
        if (!match || (normalized.startsWith('(') && /^[cbp]$/i.test(match[1]))) return null;
        const inner = parseSectionLine(match[1], { allowCompactShortcuts: true });
        return inner && !stripRepeatMarkers(inner.content) ? makeSection(inner.label.slice(1, -1), match[2]) : null;
    }

    function parseSectionLine(line, { allowCompactShortcuts = false } = {}) {
        const normalized = normalizeLine(line);
        if (!normalized) return null;

        const bracketed = parseBracketedHeading(normalized);
        if (bracketed) return bracketed;

        if (allowCompactShortcuts) {
            const compact = parseCompactShortcut(normalized);
            if (compact) return compact;
        }

        let match = normalized.match(/^\[\s*([1-8])\s*\]\s*(?:[:.]\s*)?(.*)$/);
        if (match) return makeSection(match[1], match[2]);

        match = normalized.match(/^\[?\s*(?:v(?:erse)?\s*([1-8])|verse\s+([a-z]+))(?:\s*\]|(?=\s|[:.]|$))\s*(?:[:.]\s*)?(.*)$/i);
        if (match) {
            const number = match[1] || verseNumberWords.indexOf(match[2].toLowerCase()) + 1;
            if (number) return makeSection(number, match[3]);
        }

        // An unnumbered Verse denotes verse 1. Require a clear boundary before inline lyrics.
        match = normalized.match(/^(?:\[\s*verse\s*\]|verse(?=\s*[:.]|$))\s*[:.]?\s*(.*)$/i);
        if (match) return makeSection(1, match[1]);

        match = normalized.match(/^([1-8])\s+(.+)$/);
        if (match) return makeSection(match[1], match[2]);

        match = normalized.match(/^([1-8])\s*(?:[:.]\s*(.*))?$/);
        if (match) return makeSection(match[1], match[2]);

        match = normalized.match(/^(?:\[\s*(intro|tag|ending)\s*\]|(intro|tag|ending)(?=\s*(?:[:.]|$)))\s*(?:[:.]\s*)?(.*)$/i);
        if (match) return makeSection((match[1] || match[2]).toLowerCase(), match[3]);

        // Other headings in published lyrics (YouTube descriptions, chord charts). EasySlides has
        // no such sections: map each to the closest tag; instrumental parts become intro (dropped).
        match = normalized.match(/^(?:\[\s*(outro|coda|refrain|hook|rap|vamp|interlude|instrumental)\s*\]|(outro|coda|refrain|hook|rap|vamp|interlude|instrumental)(?=\s*(?::|$)))\s*:?\s*(.*)$/i);
        if (match) {
            const tag = { outro: 'ending', coda: 'ending', refrain: 'chorus', hook: 'chorus', rap: 'bridge', vamp: 'tag',
                interlude: 'intro', instrumental: 'intro' }[(match[1] || match[2]).toLowerCase()];
            return makeSection(tag, match[3]);
        }

        match = normalized.match(/^\[?\s*(pre[\s-]?chorus|chorus|bridge)\s*([1-4])(?:\s*\]|(?=\s|[:.]|$))\s*(?:[:.]\s*)?(.*)$/i);
        if (match) {
            const tag = match[1].toLowerCase().replace(/[\s-]/g, '');
            // EasySlides writes a second chorus as [chorus 2], with a space.
            return makeSection(match[2] === '1' ? tag : `${tag} ${match[2]}`, match[3]);
        }

        match = normalized.match(/^\[?\s*(pre[\s-]?(?:chorus|chrous|c)|pro[\s-]?(?:chorus|chrous|c)|chorus|chrous|chrouse|chros|bridge|brisge|brigde|br|pre|c|b|p)\s*\]?(?=\s|[:.]|$)\s*(?:[:.]\s*)?(.*)$/i);
        if (!match) return null;

        const tag = match[1].toLowerCase().replace(/[\s-]/g, '');
        if (tag === 'c' || tag.startsWith('ch')) {
            return makeSection('chorus', match[2]);
        }
        if (tag === 'b' || tag === 'br' || tag.startsWith('bri')) {
            return makeSection('bridge', match[2]);
        }
        return makeSection('prechorus', match[2]);
    }

    function cleanLyricContent(content) {
        const apostropheTokens = {
            "'": '\ue000',
            '\u2018': '\ue001',
            '\u2019': '\ue002'
        };
        const tokenApostrophes = Object.fromEntries(
            Object.entries(apostropheTokens).map(([apostrophe, token]) => [token, apostrophe])
        );

        return fullWidthToHalfWidth(content)
            // Keep apostrophes that are part of an English word while cleaning other punctuation.
            .replace(/(\p{Script=Latin})(['\u2018\u2019])(?=\p{Script=Latin})/gu, (
                _match,
                letter,
                apostrophe
            ) => letter + apostropheTokens[apostrophe])
            // Treat all remaining punctuation and symbols as word boundaries.
            .replace(/[\p{P}\p{S}]+/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/[\ue000-\ue002]/g, token => tokenApostrophes[token]);
    }

    function wrapContent(content, visualLimit) {
        const segments = content.split(' ').flatMap((word, wordIndex) => {
            if (!word) return [];
            const leadingSpace = wordIndex > 0 ? ' ' : '';
            if (!han.test(word) || getVisualLength(word) <= visualLimit) return [{ text: word, leadingSpace }];

            // Try Chinese word boundaries before splitting an overlong word into characters.
            const words = wordSegmenter
                ? Array.from(wordSegmenter.segment(word), item => item.segment)
                : word.match(/\p{Script=Han}|\P{Script=Han}+/gu);
            return words.flatMap(text => han.test(text) && getVisualLength(text) > visualLimit ? [...text] : [text])
                .map((text, index) => ({ text, leadingSpace: index === 0 ? leadingSpace : '' }));
        });
        const wrapped = [];
        let currentLine = '';
        let currentLength = 0;

        for (const [index, segment] of segments.entries()) {
            const length = getVisualLength(segment.text);
            const space = currentLine ? segment.leadingSpace : '';
            // Orphan protection: let the last word of a line overflow a little instead of
            // leaving it alone on the next slide (applies to Chinese and English alike).
            const isLastSegment = index === segments.length - 1;
            const tolerance = isLastSegment ? Math.min(8, Math.max(5, Math.ceil(visualLimit * 0.3))) : 0;

            if (currentLine && currentLength + space.length + length > visualLimit + tolerance) {
                wrapped.push(currentLine);
                currentLine = segment.text;
                currentLength = length;
            } else {
                currentLine += space + segment.text;
                currentLength += space.length + length;
            }
        }

        if (currentLine) wrapped.push(currentLine);
        return wrapped;
    }

    function formatLyricsText(inputLyrics, charLimit, { preserveLineBreaks = false } = {}) {
        const parsedLimit = Number.parseInt(charLimit, 10);
        const safeLimit = Number.isFinite(parsedLimit)
            ? Math.min(40, Math.max(5, parsedLimit))
            : 12;
        const visualLimit = safeLimit * 2;
        const formattedLines = [];

        for (const rawLine of inputLyrics.split(/\r\n?|\n/)) {
            const normalizedLine = normalizeLine(rawLine);
            if (!normalizedLine) {
                // One blank line ends a slide; more would add empty slides (e.g. after a dropped heading).
                if (preserveLineBreaks && formattedLines[formattedLines.length - 1] !== '') formattedLines.push('');
                continue;
            }

            const section = parseSectionLine(normalizedLine, { allowCompactShortcuts: true });
            const content = cleanLyricContent(stripRepeatMarkers(section ? section.content : normalizedLine));
            // EasySlides has no intro section, so an Intro or 前奏 heading is dropped from the output.
            const label = section && section.label !== '[intro]' ? section.label : '';
            // Skip a repeated label on the next line (e.g. "Chorus" then "副歌") to avoid an empty section.
            if (label && formattedLines[formattedLines.length - 1] !== label) formattedLines.push(label);
            if (!content) continue;

            if (preserveLineBreaks) {
                formattedLines.push(content);
            } else {
                for (const line of wrapContent(content, visualLimit)) formattedLines.push(line, '');
            }
        }

        return formattedLines.join('\n').trim();
    }

    function classifyLyricLine(line) {
        if (!line.trim()) return 'blank';
        if (parseSectionLine(line, { allowCompactShortcuts: true })) return 'section';

        const hasChinese = /[\p{Script=Han}\u3100-\u312f\u31a0-\u31bf]/u.test(line);
        const hasEnglish = /\p{Script=Latin}/u.test(line);

        if (hasChinese && hasEnglish) return 'mixed';
        if (hasChinese) return 'chinese';
        if (hasEnglish) return 'english';
        return 'neutral';
    }

    function filterLyricsByLanguage(inputLyrics, language) {
        const removedLines = [];
        let ambiguousCount = 0;

        const keptLines = inputLyrics.split('\n').filter((line, index) => {
            const kind = classifyLyricLine(line);
            const shouldKeep = kind === 'blank'
                || kind === 'section'
                || kind === 'mixed'
                || kind === 'neutral'
                || kind === language;

            if (kind === 'mixed' || kind === 'neutral') ambiguousCount++;
            if (!shouldKeep) removedLines.push({ lineNumber: index + 1, text: line });
            return shouldKeep;
        });

        return {
            text: keptLines.join('\n'),
            removedLines,
            ambiguousCount
        };
    }

    // Removes translation lines. In lyrics written as Chinese line + English translation, an
    // English line right under a Chinese line (blank lines between them don't matter) is that
    // line's translation; English with no Chinese line of its own above it is sung, and stays.
    // Two checks keep sung English: lyrics count as translated only when at least half of the
    // Chinese lines have an English line under them, and three or more English lines in a row
    // are a sung English part (a translation is at most itself plus one sung line).
    // Lyrics with no Chinese at all drop every second line, counting only lines with words and
    // restarting at section tags.
    function keepOddContentLines(inputLyrics) {
        const lines = inputLyrics.split('\n');
        const kinds = lines.map(classifyLyricLine);
        const isChinese = kind => kind === 'chinese' || kind === 'mixed';
        const hasChinese = kinds.some(isChinese);
        const remove = new Set();

        if (hasChinese) {
            // Lines with words, split at section tags; blank lines are skipped.
            const groups = [[]];
            kinds.forEach((kind, index) => {
                if (kind === 'section') groups.push([]);
                else if (kind !== 'blank') groups[groups.length - 1].push(index);
            });
            const candidates = [];
            let chineseLines = 0;
            for (const group of groups) {
                group.forEach((index, at) => {
                    if (isChinese(kinds[index])) chineseLines++;
                    if (kinds[index] !== 'english' || at === 0 || !isChinese(kinds[group[at - 1]])) return;
                    let run = 0;
                    while (at + run < group.length && kinds[group[at + run]] === 'english') run++;
                    if (run <= 2) candidates.push(index);
                });
            }
            if (candidates.length * 2 >= chineseLines) candidates.forEach(index => remove.add(index));
        } else {
            let counter = 0;
            kinds.forEach((kind, index) => {
                if (kind === 'section') counter = 0;
                else if (kind !== 'blank' && ++counter % 2 === 0) remove.add(index);
            });
        }

        // A removed line between two blank lines takes one of them along.
        const keptLines = [];
        lines.forEach((line, index) => {
            if (!remove.has(index)) {
                keptLines.push(line);
            } else if (keptLines.length && !keptLines[keptLines.length - 1].trim() && !String(lines[index + 1] ?? '').trim()) {
                keptLines.pop();
            }
        });

        return {
            text: keptLines.join('\n'),
            removedLines: [...remove].map(index => ({ lineNumber: index + 1, text: lines[index] })),
            mode: hasChinese ? 'translation' : 'alternate'
        };
    }

    return {
        fullWidthToHalfWidth,
        getVisualLength,
        parseSectionLine,
        cleanLyricContent,
        formatLyricsText,
        classifyLyricLine,
        filterLyricsByLanguage,
        keepOddContentLines
    };
});
