const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLabel, parseReference, consolidateSlides } = require('../slide-sections.js');
const slides = pages => pages.map((lines, index) => ({ index: index + 2, lines }));

// Synthetic text mirrors split hymn stanzas without publishing the user's lyrics.
const hymn = Array.from({ length: 5 }, (_, index) => [
    [`第${index + 1}節開頭甲乙丙丁`, `第${index + 1}節前半戊己庚辛`],
    [`第${index + 1}節後半壬癸子丑`, `第${index + 1}節結尾寅卯辰巳`]
]);
const reference = hymn.map((pages, index) => `${index + 1}.\n${pages.flat().join('，')}`).join('\n\n');

test('automatic mode groups eight hymn pages into four two-page stanzas, not eight verses', () => {
    const pages = [hymn[0], hymn[1], hymn[2], hymn[4]].flat();
    const result = consolidateSlides(slides([...pages, pages[7]]));
    assert.equal(result.mode, 'auto');
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[2]', '[3]', '[4]']);
    assert.deepEqual(result.sections.map(item => item.lines), [hymn[0], hymn[1], hymn[2], hymn[4]].map(item => item.flat()));
    assert.match(result.warnings.join(' '), /分節詩歌/);
});

test('verses separated by a repeated chorus: one verse between choruses, however many slides', () => {
    const verse = n => [[`第${n}節第一句歌詞內容`, `第${n}節第二句歌詞內容`], [`第${n}節第三句歌詞內容`, `第${n}節第四句歌詞內容`]];
    const chorus = [['副歌第一句 讚美主', '副歌第二句 哈利路亞']];
    const result = consolidateSlides(slides([...verse(1), ...chorus, ...verse(2), ...chorus, ...verse(3), ...chorus, ...verse(4), ...chorus]));
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]', '[2]', '[3]', '[4]']);
});

test('a hymn that repeats its first stanza at the end keeps verse 1 and finds the chorus', () => {
    const verse = n => [[`第${n}節第一句歌詞內容`, `第${n}節第二句歌詞內容`], [`第${n}節第三句歌詞內容`, `第${n}節第四句歌詞內容`]];
    const chorus = [['副歌第一句 讚美主', '副歌第二句 哈利路亞']];
    const result = consolidateSlides(slides([...verse(1), ...chorus, ...verse(2), ...chorus, ...verse(1), ...chorus]));
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]', '[2]']);
});

test('stanzas sharing an opening line are split at that line', () => {
    const stanza = n => [['每節開頭都相同的一句', `第${n}節第二句歌詞內容`], [`第${n}節第三句歌詞內容`, `第${n}節第四句歌詞內容`]];
    const result = consolidateSlides(slides([...stanza(1), ...stanza(2), ...stanza(3)]));
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[2]', '[3]']);
});

test('automatic mode retains existing verse/chorus inference using the full performance sequence', () => {
    const a = ['開頭主歌第一行甲乙丙', '開頭主歌第二行丁戊己'];
    const b = ['重複副歌第一行庚辛壬', '重複副歌第二行癸子丑'];
    const result = consolidateSlides(slides([a, b, a, b, b, b]));
    assert.equal(result.mode, 'auto');
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]']);
    assert.deepEqual(result.sections.map(item => item.lines), [a, b]);
    assert.deepEqual(result.sections.map(item => item.slideIndices), [[2, 4], [3, 5, 6, 7]]);
});

test('removes marked performance arrows without removing other numbers', () => {
    const source = slides([['在晨光中同行↑2', '沿著海岸行走 ↓ 3', '這條道路7', '三點鐘3.5', '↑2']]);
    const result = consolidateSlides(source);
    assert.deepEqual(result.sections[0].lines, ['在晨光中同行', '沿著海岸行走', '這條道路7', '三點鐘3.5']);
    assert.match(result.warnings.join(' '), /投影片 2/);
    assert.equal(source[0].lines[0], '在晨光中同行↑2');
});

test('two-page rule creates four stanzas after removing the consecutive ending copy', () => {
    const pages = [hymn[0], hymn[1], hymn[2], hymn[4]].flat();
    const result = consolidateSlides(slides([...pages, pages[7]]), { pagesPerSection: '2' });
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[2]', '[3]', '[4]']);
    assert.deepEqual(result.sections.map(item => item.lines), [hymn[0], hymn[1], hymn[2], hymn[4]].map(item => item.flat()));
    assert.deepEqual(result.sections[3].slideIndices, [8, 9, 10]);
    assert.equal(result.sourceSlideCount, 9);
});

test('keeps a partial final group and every stanza beyond verse eight', () => {
    const pages = Array.from({ length: 19 }, (_, index) => [`獨立歌詞頁 ${index + 1}`]);
    const result = consolidateSlides(slides(pages), { pagesPerSection: 2 });
    assert.deepEqual(result.sections.map(item => item.label), Array.from({ length: 8 }, (_, index) => `[${index + 1}]`));
    assert.deepEqual(result.sections.flatMap(item => item.lines), pages.flat());
});

test('deduplicates complete repeated groups, not a common page from different stanzas', () => {
    const [a, b] = hymn[0];
    const c = hymn[1][1];
    const result = consolidateSlides(slides([a, b, a, b, a, c]), { pagesPerSection: 2 });
    assert.deepEqual(result.sections.map(item => item.lines), [[...a, ...b], [...a, ...c]]);
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[2]']);
});

test('explicit markers determine grouping without a reference, but exported verses never skip numbers', () => {
    const result = consolidateSlides(slides([
        ['Verse 1', ...hymn[0][0]], hymn[0][1],
        ['Chorus', ...hymn[1][0]], hymn[1][1],
        ['主歌五', ...hymn[4][0]], hymn[4][1]
    ]), { pagesPerSection: 1 });
    assert.equal(result.mode, 'explicit');
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]', '[2]']);
    assert.deepEqual(result.sections.map(item => item.sourceLabel), ['[1]', '[chorus]', '[5]']);
    assert.deepEqual(result.sections[0].lines, hymn[0].flat());
    assert.deepEqual(result.sections[2].lines, hymn[4].flat());
});

test('joins repeated same-label continuations and deduplicates complete page cycles', () => {
    const result = consolidateSlides(slides([
        ['V1', ...hymn[0][0]], ['V1', ...hymn[0][1]],
        ['V1', ...hymn[0][0]], ['V1', ...hymn[0][1]],
        ['C', ...hymn[1][0]], ['C', ...hymn[1][1]],
        ['V1', ...hymn[0][0]], ['V1', ...hymn[0][1]]
    ]));
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]']);
    assert.deepEqual(result.sections[0].lines, hymn[0].flat());
});

test('keeps distinctly worded sections with the same explicit label', () => {
    const result = consolidateSlides(slides([
        ['V1', ...hymn[0][0]], ['C', ...hymn[1][0]], ['V1', ...hymn[2][0]]
    ]));
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]', '[2]']);
    assert.deepEqual(result.sections[2].lines, hymn[2][0]);
});

test('missing reference verse 4 is advisory only: four actual verses export as 1 through 4', () => {
    const pages = [hymn[0], hymn[1], hymn[2], hymn[4]].flat();
    const result = consolidateSlides(slides([...pages, pages[7]]), { referenceText: `台語\n${reference}` });
    assert.equal(result.mode, 'reference');
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[2]', '[3]', '[4]']);
    assert.deepEqual(result.sections.map(item => item.sourceLabel), ['[1]', '[2]', '[3]', '[5]']);
    assert.deepEqual(result.missingSections, ['[4]']);
    assert.deepEqual(result.sections.flatMap(item => item.lines), pages.flat());
    assert.doesNotMatch(result.text, /第4節/);
    assert.match(result.warnings.join(' '), /未自動補入/);
    assert.match(result.warnings.join(' '), /匯出 \[4\] 對應參考 \[5\]/);
    assert.doesNotMatch(result.text, /^\[5\]$/m);
});

test('reference comparison ignores punctuation and line wrapping, preserving source contractions', () => {
    const original = ["I’m standing on Your faithfulness", 'You are always faithful to me'];
    const result = consolidateSlides(slides([[original[0]], [original[1]]]), {
        referenceText: "1.\nI'm standing on Your faithfulness, You are always faithful to me."
    });
    assert.equal(result.mode, 'reference');
    assert.deepEqual(result.sections[0].lines, original);
    assert.doesNotMatch(result.warnings.join(' '), /字詞差異/);
});

test('complete reference sections resolve shared pages in order and preserve intentional wording changes', () => {
    const refrain = ['迎接清晨的光', '同行直到深夜'];
    const verse = [...refrain, refrain[0], '同行經過深夜'];
    const middle = ['穿過安靜的城市', '呼吸新的空氣', '沿著長長的海岸', '迎向遠方的風'];
    const chorus = [middle.slice(0, 2).join(''), middle.slice(2, 4).join(''), ...refrain];
    const referenceText = ['[1]', ...verse, '[chorus]', ...chorus].join('\n');
    const source = slides([
        [...verse.slice(0, 3), `${verse[3]}2`], middle, [refrain[0], `${refrain[1]}↑2`],
        middle, [refrain[0], `${refrain[1]}↓3`], [`${refrain[1]}3`, refrain[1]]
    ]);
    const result = consolidateSlides(source, { referenceText, useReferenceLineBreaks: true });
    assert.equal(result.mode, 'reference');
    assert.deepEqual(result.sections.map(section => section.label), ['[1]', '[chorus]']);
    assert.deepEqual(result.sections.map(section => section.lines), [verse, chorus]);
    assert.deepEqual(result.sections.map(section => section.slideIndices), [[2], [3, 4, 5, 6, 7]]);
    assert.match(result.warnings.join(' '), /移除句尾數字提示.*投影片 2、7/);
    assert.match(result.warnings.join(' '), /重唱已對應段落的尾句/);

    const differentEnding = slides([[...verse], middle, refrain, ['另一句實際演唱的尾聲']]);
    const fallback = consolidateSlides(differentEnding, { referenceText, useReferenceLineBreaks: true });
    assert.notEqual(fallback.mode, 'reference');
    assert.match(fallback.text, /另一句實際演唱的尾聲/);
});

test('minor word differences are only reported, not substituted from the reference', () => {
    const original = ['這是一段很長的台語歌詞其中用惦表示所在位置', '後面還有原始詩節內容應該完整保留'];
    const result = consolidateSlides(slides(original.map(line => [line])), {
        referenceText: `1.\n${original.join('，').replace('惦', 'tiàm')}`
    });
    assert.equal(result.mode, 'reference');
    assert.deepEqual(result.sections[0].lines, original);
    assert.match(result.warnings.join(' '), /字詞差異/);
    assert.doesNotMatch(result.text, /tiàm/);
});

test('flags incomplete reference stanzas instead of filling the missing half', () => {
    const result = consolidateSlides(slides([hymn[0][0]]), { referenceText: reference });
    assert.equal(result.mode, 'reference');
    assert.deepEqual(result.sections[0].lines, hymn[0][0]);
    assert.match(result.warnings.join(' '), /可能缺少部分歌詞/);
    assert.doesNotMatch(result.text, /後半/);
});

test('ambiguous common pages keep the selected page grouping and do not guess a reference stanza', () => {
    const common = ['共同出現的歌詞甲乙丙丁'];
    const result = consolidateSlides(slides([common]), {
        pagesPerSection: 2,
        referenceText: `1.\n${common[0]}\n獨特第一段內容\n\n2.\n${common[0]}\n獨特第二段內容`
    });
    assert.equal(result.mode, 'pages');
    assert.deepEqual(result.missingSections, []);
    assert.match(result.warnings.join(' '), /無法可靠對應/);
    assert.deepEqual(result.sections[0].lines, common);
});

test('unknown pages remain in the output and reference mode falls back without partial relabeling', () => {
    const unknown = ['完全不同的未確認文字不能丟失'];
    const result = consolidateSlides(slides([...hymn[0], unknown]), { referenceText: reference, pagesPerSection: 2 });
    assert.equal(result.mode, 'pages');
    assert.deepEqual(result.sections.flatMap(item => item.lines), [...hymn[0].flat(), ...unknown]);
    assert.match(result.warnings.join(' '), /無法可靠對應/);
});

test('reference cannot override explicit slide labels or reorder the presentation silently', () => {
    const explicit = consolidateSlides(slides([['V4', ...hymn[4].flat()]]), { referenceText: reference });
    assert.equal(explicit.mode, 'explicit');
    assert.equal(explicit.sections[0].label, '[1]');
    assert.equal(explicit.sections[0].sourceLabel, '[4]');
    assert.match(explicit.warnings.join(' '), /優先依投影片已有標記分段/);
    assert.match(explicit.warnings.join(' '), /\[4\] 內容較接近參考 \[5\]/);
    const reordered = consolidateSlides(slides([...hymn[1], ...hymn[0]]), { referenceText: reference });
    assert.deepEqual(reordered.sections.map(item => item.label), ['[1]', '[2]']);
    assert.deepEqual(reordered.sections.map(item => item.sourceLabel), ['[2]', '[1]']);
    assert.match(reordered.warnings.join(' '), /順序與參考不同/);
});

test('short shared text stays uncertain rather than being falsely reported as missing', () => {
    const result = consolidateSlides(slides([['哈利路亞']]), { referenceText: '1.\n哈利路亞，主的恩典豐盛。' });
    assert.equal(result.mode, 'auto');
    assert.deepEqual(result.missingSections, []);
    assert.match(result.warnings.join(' '), /無法可靠對應/);
});

test('clearing the reference restores the chosen page rule', () => {
    const pages = [hymn[0], hymn[1], hymn[2], hymn[4]].flat();
    assert.deepEqual(consolidateSlides(slides(pages), { referenceText: reference, pagesPerSection: 2 }).sections.map(item => item.label), ['[1]', '[2]', '[3]', '[4]']);
    assert.deepEqual(consolidateSlides(slides(pages), { referenceText: '', pagesPerSection: 2 }).sections.map(item => item.label), ['[1]', '[2]', '[3]', '[4]']);
});

test('a single explicitly numbered verse exports as verse 1 even without any reference', () => {
    const result = consolidateSlides(slides([['Verse 5', ...hymn[4].flat()]]));
    assert.equal(result.text, `[1]\n${hymn[4].flat().join('\n')}`);
    assert.equal(result.sections[0].sourceLabel, '[5]');
});

test('more than eight distinct explicit verses keep all lyrics without exporting verse 9', () => {
    const pages = Array.from({ length: 10 }, (_, index) => [`V${index % 8 + 1}`, `獨立歌詞 ${index + 1}`]);
    const result = consolidateSlides(slides(pages));
    assert.deepEqual(result.sections.map(item => item.label), Array.from({ length: 8 }, (_, index) => `[${index + 1}]`));
    assert.deepEqual(result.sections.flatMap(item => item.lines), pages.map(item => item[1]));
    assert.match(result.warnings.join(' '), /超過八段/);
});

test('changing rules and references never mutates source slides', () => {
    const source = slides([...hymn[0], ...hymn[1], hymn[1][1]]);
    const original = structuredClone(source);
    consolidateSlides(source, { pagesPerSection: 2 });
    consolidateSlides(source, { referenceText: reference });
    consolidateSlides(source);
    assert.deepEqual(source, original);
});

test('parses supported labels and rejects invalid references and grouping options', () => {
    assert.deepEqual(parseLabel('主歌八：原始內容'), { label: '[8]', content: '原始內容' });
    assert.deepEqual(parseLabel('副歌'), { label: '[chorus]', content: '' });
    assert.deepEqual(parseLabel('前副歌'), { label: '[prechorus]', content: '' });
    assert.deepEqual(parseLabel('Pro Chorus'), { label: '[prechorus]', content: '' });
    assert.equal(parseLabel('副歌聲音真好聽'), null);
    assert.equal(parseReference(`台語\n${reference}`).length, 5);
    assert.throws(() => parseReference('無編號的文字'), /加入/);
    assert.throws(() => parseReference('9.\n歌詞'), /1 到 8/);
    assert.throws(() => parseReference('1.\n甲\n1.\n乙'), /不同內容/);
    assert.throws(() => parseReference('字'.repeat(20001)), /20,000/);
    assert.throws(() => consolidateSlides(slides(hymn[0]), { pagesPerSection: 5 }), /1 到 4/);
    assert.throws(() => consolidateSlides([]), /沒有可匯入/);
});

test('slide markers such as V_01, C_03 and B_06 define sections and are removed from the lyrics', () => {
    const verseA = ['第一段甲', '第一段乙'];
    const verseB = ['第二段甲', '第二段乙'];
    const chorus = ['副歌甲', '副歌乙'];
    const bridge = ['橋段甲'];
    const result = consolidateSlides(slides([
        [...verseA, 'V_01'], [...verseA, 'V_02'], [...chorus, 'C_03'], [...verseB, 'V_04'],
        [...chorus, 'C_05'], [...bridge, 'B_06'], [...bridge, 'B_07'], [...chorus, 'C_08'], [...chorus, 'C-09']
    ]));
    assert.equal(result.text, '[1]\n第一段甲\n第一段乙\n\n[chorus]\n副歌甲\n副歌乙\n\n[2]\n第二段甲\n第二段乙\n\n[bridge]\n橋段甲');
});

test('without labels or repeats, the opening verse and same-shaped pages are verses and the rest is chorus', () => {
    const verse1 = ['主歌一第一句歌詞長', '主歌一第二句歌詞長'];
    const verse2 = ['主歌二第一句歌詞長', '主歌二第二句歌詞長'];
    const chorus = ['副歌短', '副歌第二句比較長很多很多', '副歌三'];
    let result = consolidateSlides(slides([verse1, verse2, chorus]));
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[2]', '[chorus]']);
    assert.match(result.warnings.join(' '), /推測的段落/);
    // A page containing the song title is the chorus.
    result = consolidateSlides(slides([['開頭主歌的第一句', '主歌第二句'], ['我愛祢耶穌', '再一句', '再兩句']]), { title: '我愛祢耶穌' });
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]']);
});

test('a hymn that writes its chorus once after verse 1 labels that block as the chorus', () => {
    const verse = n => [`第${n}節開頭的歌詞甲乙丙丁，`, `第${n}節第二句戊己庚辛，`, `第${n}節第三句壬癸子丑，`, `第${n}節結尾寅卯辰巳。`];
    const chorus = ['副歌只寫一次的第一句歌詞，', '副歌結尾的一句也很長很長很長很長。'];
    const result = consolidateSlides(slides([verse(1), chorus, verse(2), verse(3)]));
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]', '[2]', '[3]']);
});

test('a worship song: bridge next to a doubled chorus, prechorus sung fewer times than the chorus', () => {
    const v1 = ['第一段主歌的第一句', '第一段主歌的第二句'];
    const v2 = ['第二段主歌的第一句', '第二段主歌的第二句'];
    const pre = ['前副歌的一句歌詞'];
    const chorus = ['副歌的第一句歌詞', '副歌的第二句歌詞'];
    const bridge = ['橋段的一句歌詞'];
    const result = consolidateSlides(slides([v1, pre, chorus, v2, pre, chorus, bridge, chorus, chorus]));
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[prechorus]', '[chorus]', '[2]', '[bridge]']);
});

test('a song written once: the page with the title starts the chorus', () => {
    const result = consolidateSlides(slides([
        ['不論是在高山低谷', '我心仍然要來讚美'], ['不論傷心難過時候', '我知祂愛我'],
        ['不需要理由時時刻刻讚美', '我充滿感謝跳舞敬拜祂'], ['不需要理由時時刻刻讚美', '我要高舉雙手敬拜祂']
    ]), { title: '不需要理由' });
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]']);
    assert.match(result.warnings.join(' '), /含歌名/);
});
