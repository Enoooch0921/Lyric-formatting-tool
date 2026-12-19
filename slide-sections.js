(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.SlideSections = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    const formatter = () => root.LyricFormatter || require('./lyric-formatter.js');
    const importer = () => root.PptxLyricImporter || require('./pptx-importer.js');
    const exactKey = lines => lines.map(line => line.normalize('NFKC').trim()).join('\n');
    const comparison = text => text.normalize('NFKD').toLowerCase().replace(/[\p{M}\p{P}\p{S}\s]+/gu, '');
    const sectionText = text => text.normalize('NFKC').replace(/[\p{P}\p{S}\s]+/gu, '');

    function parseLabel(line) {
        const parsed = formatter().parseSectionLine(line);
        if (parsed) return parsed;
        const text = line.normalize('NFKC').trim();
        let match = text.match(/^主歌\s*([1-8一二三四五六七八])(?=\s|[:.、]|$)\s*[:.、]?\s*(.*)$/);
        if (match) {
            const number = Number(match[1]) || '一二三四五六七八'.indexOf(match[1]) + 1;
            return { label: `[${number}]`, content: match[2] };
        }
        match = text.match(/^(前副歌|副歌前段|副歌|橋段)(?=\s|[:.]|$)\s*[:.]?\s*(.*)$/);
        if (!match) return null;
        return { label: match[1] === '副歌' ? '[chorus]' : match[1] === '橋段' ? '[bridge]' : '[prechorus]', content: match[2] };
    }

    function pagesFromSlides(slides) {
        const pages = [];
        slides.forEach(slide => {
            const lines = slide.lines.map(line => line.trim()).filter(Boolean);
            if (!lines.length) return;
            const previous = pages[pages.length - 1];
            if (previous && exactKey(previous.lines) === exactKey(lines)) {
                previous.slideIndices.push(slide.index);
            } else {
                pages.push({ lines, slideIndices: [slide.index] });
            }
        });
        return pages;
    }

    // Remove repeated whole-page cycles only within an already established stanza.
    function collapseCycles(pages) {
        const result = [];
        for (let start = 0; start < pages.length;) {
            let width = 1;
            let copies = 1;
            // Long unusual cycles are kept instead of doing unbounded quadratic work.
            for (let candidate = 1; candidate <= Math.min(32, (pages.length - start) / 2); candidate++) {
                const same = offset => {
                    for (let index = 0; index < candidate; index++) {
                        if (exactKey(pages[start + index].lines) !== exactKey(pages[offset + index].lines)) return false;
                    }
                    return true;
                };
                if (!same(start + candidate)) continue;
                width = candidate;
                while (start + (copies + 1) * width <= pages.length && same(start + copies * width)) copies++;
                break;
            }
            result.push(...pages.slice(start, start + width));
            start += width * copies;
        }
        return result;
    }

    function section(label, pages) {
        return { label, lines: collapseCycles(pages).flatMap(page => page.lines),
            slideIndices: pages.flatMap(page => page.slideIndices), repeatCount: 1 };
    }

    function resultFromSections(sections, slides, mode, warnings = []) {
        const unique = [];
        sections.filter(item => item.lines.length).forEach(item => {
            const duplicate = unique.find(previous => previous.label === item.label && exactKey(previous.lines) === exactKey(item.lines));
            if (duplicate) {
                duplicate.repeatCount++;
                duplicate.slideIndices.push(...item.slideIndices);
            } else unique.push({ ...item, lines: [...item.lines], slideIndices: [...item.slideIndices] });
        });
        return { sections: unique, text: unique.map(item => [item.label, ...item.lines].join('\n')).join('\n\n'),
            sourceSlideCount: slides.length, mode, warnings, missingSections: [] };
    }

    // Source/reference numbers describe provenance, not export positions. Gapped
    // verse tags cannot be saved by some lyric applications, so number the actual
    // imported verses consecutively, without adding any missing lyrics.
    function forExport(result) {
        const sections = [];
        const warnings = [...result.warnings];
        const mappings = [];
        let verseCount = 0;
        let lastVerse;
        result.sections.forEach(item => {
            const sourceLabel = item.label;
            const exported = { ...item, sourceLabel, lines: [...item.lines], slideIndices: [...(item.slideIndices || [])] };
            if (/^\[[1-8]\]$/.test(sourceLabel)) {
                verseCount++;
                exported.label = `[${Math.min(verseCount, 8)}]`;
                if (exported.label !== sourceLabel) mappings.push(`匯出 ${exported.label} 對應${result.mode === 'reference' ? '參考' : '原始'} ${sourceLabel}`);
                if (verseCount > 8) {
                    lastVerse.lines.push(...exported.lines);
                    lastVerse.slideIndices.push(...exported.slideIndices);
                    return;
                }
                lastVerse = exported;
            }
            sections.push(exported);
        });
        if (mappings.length) warnings.push(`主歌已連續編號：${mappings.join('；')}。原始編號僅供核對，不放入匯出標記。`);
        if (verseCount > 8) warnings.push('主歌超過八段，後續歌詞已併入 [8]，未刪除內容；請核對。');
        return { ...result, sections, warnings, text: sections.map(item => [item.label, ...item.lines].join('\n')).join('\n\n') };
    }

    function explicitSections(pages) {
        if (!pages.some(page => page.lines.some(line => parseLabel(line)))) return null;
        const sections = [];
        let current;
        pages.forEach(page => {
            page.lines.forEach(line => {
                const tag = parseLabel(line);
                if (tag && (!current || current.label !== tag.label)) {
                    current = { label: tag.label, pages: [] };
                    sections.push(current);
                }
                const content = tag ? tag.content : line;
                if (!content) return;
                if (!current) {
                    current = { label: '[1]', pages: [] };
                    sections.push(current);
                }
                const last = current.pages[current.pages.length - 1];
                if (last && last.slideIndices === page.slideIndices) last.lines.push(content);
                else current.pages.push({ lines: [content], slideIndices: page.slideIndices });
            });
        });
        return sections.map(item => section(item.label, item.pages));
    }

    function parseReference(text) {
        if (text.length > 20000) throw new Error('參考歌詞最多 20,000 字，請只貼入這一首歌。');
        const sections = [];
        let current;
        text.replace(/\r\n?/g, '\n').split('\n').forEach(line => {
            const trimmed = line.trim();
            if (!trimmed) return;
            if (/^(?:\d+|(?:Verse|V)\s*\d+)\s*[.、:]?$/i.test(trimmed)
                && !parseLabel(trimmed.replace(/、$/, '.'))) {
                throw new Error('參考主歌編號只支援 1 到 8。');
            }
            const tag = parseLabel(trimmed.replace(/^([1-8])、/, '$1.'));
            if (tag) {
                current = { label: tag.label, lines: [] };
                sections.push(current);
                if (tag.content) current.lines.push(tag.content);
            } else if (current) current.lines.push(trimmed);
            // A title or language heading before the first label is not lyric content.
        });
        const unique = [];
        sections.filter(item => item.lines.length).forEach(item => {
            const previous = unique.find(candidate => candidate.label === item.label);
            if (previous && comparison(previous.lines.join('')) !== comparison(item.lines.join(''))) {
                throw new Error(`參考歌詞 ${item.label} 有不同內容，請使用不同段落標記。`);
            }
            if (!previous) unique.push(item);
        });
        if (!unique.length) throw new Error('請在參考歌詞加入 1.、2. 或 Verse／Chorus 等段落標記，再比對。');
        if (unique.length > 16) throw new Error('參考歌詞段落過多，請只貼入這一首歌。');
        return unique;
    }

    function pairs(text) {
        const counts = new Map();
        for (let index = 0; index < text.length - 1; index++) {
            const token = text.slice(index, index + 2);
            counts.set(token, (counts.get(token) || 0) + 1);
        }
        return counts;
    }
    function coverage(source, targetPairs) {
        let total = 0, covered = 0;
        pairs(source).forEach((count, token) => {
            total += count;
            covered += Math.min(count, targetPairs.get(token) || 0);
        });
        return total ? covered / total : 0;
    }

    function matchReference(pages, references) {
        const normalized = references.map(item => comparison(item.lines.join('')));
        const tokens = normalized.map(pairs);
        return pages.map(page => {
            const content = comparison(page.lines.map(line => {
                const tag = parseLabel(line);
                return tag ? tag.content : line;
            }).join(''));
            const scores = normalized.map((reference, index) => ({ index,
                score: content && reference.includes(content) ? 1 : coverage(content, tokens[index]) }));
            const candidates = scores.filter(item => item.score >= 0.85).sort((left, right) => right.score - left.score);
            const confident = content.length >= 8 && candidates.length
                && (candidates.length === 1 || candidates[0].score - candidates[1].score >= 0.1);
            return { index: confident ? candidates[0].index : -1, candidates: candidates.map(item => item.index) };
        });
    }

    function reflowByReference(sourceLines, referenceLines) {
        const targetLengths = referenceLines.map(line => sectionText(line).length).filter(Boolean);
        const source = sourceLines.reduce((joined, line) => {
            const space = /[\p{Script=Latin}\d]$/u.test(joined) && /^[\p{Script=Latin}\d]/u.test(line) ? ' ' : '';
            return joined + space + line;
        }, '');
        const lines = [];
        let current = '';
        let length = 0;
        for (const character of source) {
            const significant = sectionText(character).length;
            if (significant && length === targetLengths[lines.length]) {
                lines.push(current.trim());
                current = '';
                length = 0;
            }
            current += character;
            length += significant;
            if (length > targetLengths[lines.length]) return sourceLines;
        }
        if (current.trim()) lines.push(current.trim());
        return lines.length === targetLengths.length ? lines : sourceLines;
    }

    function matchReferenceSequence(pages, references, useReferenceLineBreaks) {
        const referenceLineKeys = new Set(references.flatMap(item => item.lines.map(sectionText)).filter(Boolean));
        const referenceKeys = references.map((item, index) => ({ key: sectionText(item.lines.join('')), index }));
        const cuePages = new Set();
        const candidates = pages.map(page => {
            const lines = page.lines.map(line => {
                if (!useReferenceLineBreaks) return line;
                const bareCue = line.match(/^(.+\p{L})[1-9]$/u);
                if (!bareCue || !referenceLineKeys.has(sectionText(bareCue[1])) || referenceLineKeys.has(sectionText(line))) {
                    return line;
                }
                page.slideIndices.forEach(index => cuePages.add(index));
                return bareCue[1];
            });
            return { ...page, lines, key: sectionText(lines.join('')) };
        });
        const sections = new Map();
        let previous;
        let endingRepeated = false;

        for (let start = 0; start < candidates.length;) {
            let matches = referenceKeys;
            let prefix = '';
            let exact;
            for (let end = start; end < candidates.length && matches.length; end++) {
                prefix += candidates[end].key;
                matches = matches.filter(item => item.key.startsWith(prefix));
                const complete = matches.filter(item => item.key === prefix);
                if (complete.length === 1) exact = { index: complete[0].index, end: end + 1 };
                if (complete.length > 1) exact = undefined;
                matches = matches.filter(item => item.key.length > prefix.length);
            }

            if (!exact) {
                const lastLine = previous && sectionText(references[previous.index].lines.at(-1));
                const remaining = candidates.slice(start);
                if (!useReferenceLineBreaks || !lastLine || !remaining.every(page => (
                    page.lines.every(line => sectionText(line) === lastLine)
                ))) return null;
                previous.section.slideIndices.push(...remaining.flatMap(page => page.slideIndices));
                endingRepeated = true;
                break;
            }

            const matched = candidates.slice(start, exact.end);
            let item = sections.get(exact.index);
            if (!item) {
                const reference = references[exact.index];
                const sourceLines = matched.flatMap(page => page.lines);
                item = {
                    label: reference.label,
                    lines: useReferenceLineBreaks ? reflowByReference(sourceLines, reference.lines) : sourceLines,
                    slideIndices: [],
                    repeatCount: 0
                };
                sections.set(exact.index, item);
            }
            item.slideIndices.push(...matched.flatMap(page => page.slideIndices));
            item.repeatCount++;
            previous = { index: exact.index, section: item };
            start = exact.end;
        }
        return sections.size ? { sections, cuePages, endingRepeated } : null;
    }

    // Many church decks mark each slide with a small code such as V_01, C_03 or B_06:
    // the letter is the section type, the number is just the slide's position.
    const slideMarker = /^(vs?|verse|c|ch|chorus|b|br|bridge|p|pc|pre|e|end|ending|t|tag|i|in|intro)(?:[_\-.]\d{1,3}|\s?\d{2,3})$/i;
    // V1 or C2 stay explicit section labels (verse 1, chorus 2); a marker needs V_01, C-03 or B06.
    const markerTypes = { v: 'verse', vs: 'verse', verse: 'verse', c: 'chorus', ch: 'chorus', chorus: 'chorus',
        b: 'bridge', br: 'bridge', bridge: 'bridge', p: 'prechorus', pc: 'prechorus', pre: 'prechorus',
        e: 'ending', end: 'ending', ending: 'ending', t: 'tag', tag: 'tag', i: 'intro', in: 'intro', intro: 'intro' };

    function stripSlideMarkers(slides) {
        let marked = 0;
        const result = slides.map(slide => {
            let type = null;
            const lines = slide.lines.filter(line => {
                const match = line.normalize('NFKC').trim().match(slideMarker);
                if (!match) return true;
                type = markerTypes[match[1].toLowerCase()];
                return false;
            });
            if (type) marked++;
            return { ...slide, lines, markerType: type };
        });
        return marked && marked * 2 >= slides.length ? result : null;
    }

    function markerSections(markedSlides) {
        const blocks = [];
        let type = 'verse';
        markedSlides.forEach(slide => {
            type = slide.markerType || type;
            const last = blocks[blocks.length - 1];
            if (last && last.type === type) last.slides.push(slide);
            else blocks.push({ type, slides: [slide] });
        });
        const verseNumbers = new Map();
        return blocks.map(block => {
            const pages = pagesFromSlides(block.slides);
            if (block.type !== 'verse') return section(`[${block.type}]`, pages);
            const key = exactKey(collapseCycles(pages).flatMap(page => page.lines));
            if (!verseNumbers.has(key)) verseNumbers.set(key, Math.min(verseNumbers.size + 1, 8));
            return section(`[${verseNumbers.get(key)}]`, pages);
        }).filter(item => item.lines.length);
    }

    // Without labels or repetition, guess the structure: the song opens with a verse, verses share
    // one melody (same line count, similar line lengths), and a chorus often contains the title.
    function guessStructure(pages, title = '') {
        const units = collapseCycles(pages);
        if (units.length < 2 || units.length > 8) return null;
        const lengths = unit => unit.lines.map(line => sectionText(line).length);
        const similar = (left, right) => {
            const a = lengths(left);
            const b = lengths(right);
            return a.length === b.length && a.every((value, index) => (
                Math.abs(value - b[index]) <= Math.max(2, 0.3 * Math.max(value, b[index]))));
        };
        const titleKey = sectionText(title);
        const containsTitle = unit => {
            if (titleKey.length < 3) return false;
            const text = sectionText(unit.lines.join(''));
            const needed = Math.max(3, Math.ceil(titleKey.length * 0.7));
            for (let size = titleKey.length; size >= needed; size--) {
                for (let start = 0; start + size <= titleKey.length; start++) {
                    if (text.includes(titleKey.slice(start, start + size))) return true;
                }
            }
            return false;
        };
        const verseLike = unit => similar(unit, units[0]);
        let chorusStart = units.findIndex((unit, index) => index > 0 && containsTitle(unit) && !verseLike(unit));
        if (chorusStart < 0) chorusStart = units.findIndex((unit, index) => index > 0 && !verseLike(unit));
        // Every page alike: verses may be split across several slides, so the count is unknowable.
        if (chorusStart < 0) return null;

        const sections = [];
        let verseCount = 0;
        units.forEach((unit, index) => {
            const startsVerse = index === 0 || (verseLike(unit) && index !== chorusStart);
            const label = startsVerse ? `[${Math.min(++verseCount, 8)}]`
                : index === chorusStart ? '[chorus]' : null;
            if (label) sections.push({ label, pages: [unit] });
            else sections[sections.length - 1].pages.push(unit);
        });
        if (sections.length < 2) return null;
        return sections.map(item => section(item.label, item.pages));
    }

    function consolidateSlides(slides, options = {}) {
        const removedCues = new Set();
        const lyricSlides = slides.map(slide => ({ ...slide, lines: slide.lines.map(line => {
            const cleaned = importer().stripPerformanceCue(line);
            if (cleaned !== line) removedCues.add(slide.index);
            return cleaned;
        }) }));
        const markedSlides = stripSlideMarkers(lyricSlides);
        const pages = pagesFromSlides(markedSlides || lyricSlides);
        if (!pages.length) throw new Error('這首歌沒有可匯入的歌詞。');
        const explicit = markedSlides ? true : explicitSections(pages);
        let result;
        if (markedSlides) {
            result = resultFromSections(markerSections(markedSlides), slides, 'explicit',
                ['依投影片上的 V／C／B 等標記分段，重複的段落只保留一次。']);
        } else if (explicit) {
            result = resultFromSections(explicit, slides, 'explicit', ['已有明確段落標記，優先依標記合併分頁，不套用固定頁數。']);
        } else if (options.pagesPerSection && options.pagesPerSection !== 'auto') {
            const size = Number(options.pagesPerSection);
            if (!Number.isInteger(size) || size < 1 || size > 4) throw new Error('每段頁數請選擇 1 到 4。');
            const sections = [];
            for (let start = 0; start < pages.length; start += size) {
                const label = `[${Math.min(sections.length + 1, 8)}]`;
                const chunk = section(label, pages.slice(start, start + size));
                const duplicate = sections.find(item => exactKey(item.lines) === exactKey(chunk.lines));
                if (duplicate) {
                    duplicate.slideIndices.push(...chunk.slideIndices);
                    duplicate.repeatCount++;
                } else if (sections.length >= 8) {
                    sections[7].lines.push(...chunk.lines);
                    sections[7].slideIndices.push(...chunk.slideIndices);
                } else sections.push(chunk);
            }
            result = resultFromSections(sections, slides, 'pages', [`每 ${size} 個歌詞頁合成一段；連續相同頁先去重，不足頁數的末段仍保留。請核對分段。`]);
        } else {
            // Repetition counts matter to inference; do not remove performance copies first.
            const inferred = importer().consolidateSong(lyricSlides);
            if (inferred.sections.some(item => /chorus|bridge/.test(item.label))) {
                result = { ...inferred, mode: 'auto', missingSections: [],
                    warnings: ['依重複演唱順序推測段落，請核對；投影片分頁不一定是段落。'] };
            } else {
                const guessed = guessStructure(pages, options.title);
                result = guessed
                    ? resultFromSections(guessed, slides, 'auto',
                        ['推測的段落：開頭當主歌，結構相同的頁當其他主歌，其餘當副歌。請核對，或改選每幾頁一段。'])
                    : resultFromSections([section('[1]', pages)], slides, 'auto',
                        ['沒有可靠段落界線，暫保留為一段。可選每幾頁合併，或貼入有編號的參考歌詞。']);
            }
        }
        const cueWarning = removedCues.size ? `已從歌詞略過箭頭提示（投影片 ${[...removedCues].join('、')}）。` : '';
        if (cueWarning) result.warnings.push(cueWarning);
        if (!(options.referenceText || '').trim()) return forExport(result);

        const references = parseReference(options.referenceText);
        const sequence = !explicit && matchReferenceSequence(pages, references, options.useReferenceLineBreaks);
        if (sequence) {
            const missingSections = references.filter((_, index) => !sequence.sections.has(index)).map(item => item.label);
            const warnings = ['依投影片順序對應完整的參考段落，保留歌詞字詞。'];
            if (cueWarning) warnings.push(cueWarning);
            if (sequence.cuePages.size) warnings.push(`參考歌詞確認並移除句尾數字提示（投影片 ${[...sequence.cuePages].join('、')}）。`);
            if (sequence.endingRepeated) warnings.push('最後幾頁只重唱已對應段落的尾句，已歸入該段落。');
            if (missingSections.length) warnings.push(`參考歌詞 ${missingSections.join('、')} 未在投影片找到；未自動補入。`);
            const sourceOrder = [...sequence.sections.keys()];
            if (sourceOrder.some((value, index) => index && value < sourceOrder[index - 1])) {
                warnings.push('投影片段落順序與參考不同，已保留投影片首次出現的順序。');
            }
            result = resultFromSections([...sequence.sections.values()], slides, 'reference', warnings);
            return forExport({ ...result, missingSections });
        }
        const matches = matchReference(pages, references);
        const unmatched = matches.filter(item => item.index < 0).length;
        const possible = new Set(matches.flatMap(item => item.candidates));
        const missing = references.filter((_, index) => !possible.has(index)).map(item => item.label);
        const warnings = [];
        if (missing.length) warnings.push(`參考歌詞 ${missing.join('、')} 未在投影片找到；未自動補入。`);
        if (unmatched) warnings.push(`有 ${unmatched} 個歌詞頁無法可靠對應參考段落；保留目前分段，請核對。`);
        references.forEach((reference, index) => {
            const matched = pages.filter((_, pageIndex) => matches[pageIndex].index === index);
            if (!matched.length) return;
            const actual = comparison(collapseCycles(matched).flatMap(page => page.lines)
                .map(line => { const tag = parseLabel(line); return tag ? tag.content : line; }).join(''));
            const expected = comparison(reference.lines.join(''));
            if (actual !== expected) {
                const complete = coverage(expected, pairs(actual)) >= 0.85 && coverage(actual, pairs(expected)) >= 0.85;
                warnings.push(`參考 ${reference.label} ${complete ? '有字詞差異' : '可能缺少部分歌詞或有內容差異'}；保留投影片原文，請核對。`);
            }
        });
        if (!explicit && !unmatched) {
            const sections = [];
            const firstAppearance = [...new Set(matches.map(item => item.index))];
            firstAppearance.forEach(index => {
                sections.push(section(references[index].label, pages.filter((_, pageIndex) => matches[pageIndex].index === index)));
            });
            result = resultFromSections(sections, slides, 'reference');
            if (firstAppearance.some((value, index) => index && value < firstAppearance[index - 1])) {
                warnings.push('投影片段落順序與參考不同，已保留投影片首次出現的順序。');
            }
            warnings.unshift('依參考歌詞對應段落；歌詞保留投影片原文，沒有自動補字。');
        } else if (explicit) {
            warnings.unshift('參考歌詞僅用於比對；優先依投影片已有標記分段，匯出主歌會連續編號。');
            result.sections.forEach(item => {
                const related = new Set(pages.flatMap((page, pageIndex) => (
                    matches[pageIndex].index >= 0 && page.slideIndices.some(index => item.slideIndices.includes(index))
                        ? [references[matches[pageIndex].index].label] : []
                )));
                if (related.size === 1 && !related.has(item.label)) {
                    warnings.push(`投影片 ${item.label} 內容較接近參考 ${[...related][0]}；保留投影片分段，請核對。`);
                }
            });
        }
        return forExport({ ...result, missingSections: missing, warnings: [...result.warnings, ...warnings] });
    }

    return { parseLabel, parseReference, consolidateSlides };
});
