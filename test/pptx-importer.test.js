const test = require('node:test');
const assert = require('node:assert/strict');

const fflate = require('../vendor/fflate-0.8.2.min.js');
const { consolidateSlides } = require('../slide-sections.js');
const {
    parsePptxBytes,
    buildSong,
    detectSongs,
    consolidateSong
} = require('../pptx-importer.js');

function slideXml(lines, counter = '') {
    const runs = lines.map((line, index) => (
        `${index ? '<a:br/>' : ''}<a:r><a:t>${line}</a:t></a:r>`
    )).join('');
    const footer = counter
        ? `<p:sp><p:spPr><a:xfrm><a:off x="0" y="6000000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>${counter}</a:t></a:r></a:p></p:txBody></p:sp>`
        : '';
    return `<p:sld xmlns:p="p" xmlns:a="a"><p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/></a:xfrm></p:spPr><p:txBody><a:p>${runs}</a:p></p:txBody></p:sp>${footer}</p:sld>`;
}

function createTinyPptx() {
    const files = {
        'ppt/presentation.xml': fflate.strToU8('<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId r:id="rId2"/><p:sldId r:id="rId1"/></p:sldIdLst></p:presentation>'),
        'ppt/_rels/presentation.xml.rels': fflate.strToU8('<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>'),
        'ppt/slides/slide1.xml': fflate.strToU8(slideXml(['第二張歌詞'], '2/2')),
        'ppt/slides/slide2.xml': fflate.strToU8(slideXml(['#第一張歌詞', '下一行*'], '1/2')),
        'ppt/slides/_rels/slide1.xml.rels': fflate.strToU8('<Relationships><Relationship Id="rId1" Type="x/image" Target="../media/image1.png"/></Relationships>'),
        'ppt/slides/_rels/slide2.xml.rels': fflate.strToU8('<Relationships><Relationship Id="rId1" Type="x/image" Target="../media/image1.png"/></Relationships>'),
        'ppt/media/ignored-large-image.png': new Uint8Array(1000)
    };
    return fflate.zipSync(files);
}

function makeSlide(index, lines, pageCounter = null, backgroundSignature = '') {
    return { index, lines, pageCounter, backgroundSignature };
}

test('parses PPTX slide order, line breaks, counters, and image signatures', () => {
    const slides = parsePptxBytes(createTinyPptx(), fflate);
    assert.equal(slides.length, 2);
    assert.deepEqual(slides[0].lines, ['第一張歌詞', '下一行']);
    assert.deepEqual(slides[0].pageCounter, { current: 1, total: 2 });
    assert.equal(slides[0].backgroundSignature, 'ppt/media/image1.png');
    assert.deepEqual(slides[1].lines, ['第二張歌詞']);
});

test('detects song boundaries when embedded page numbers restart', () => {
    const songs = detectSongs([
        makeSlide(1, ['第一首甲'], { current: 1, total: 2 }, 'a'),
        makeSlide(2, ['第一首乙'], { current: 2, total: 2 }, 'a'),
        makeSlide(3, ['第二首甲'], { current: 1, total: 2 }, 'b'),
        makeSlide(4, ['第二首乙'], { current: 2, total: 2 }, 'b')
    ]);
    assert.deepEqual(songs.map(song => [song.startSlide, song.endSlide]), [[1, 2], [3, 4]]);
});

test('detects and excludes one-line title slides without page numbers', () => {
    const songs = detectSongs([
        makeSlide(1, ['咱攏成作一家人']),
        makeSlide(2, ['咱攏成作一家人', '第一首歌詞']),
        makeSlide(3, ['其他第一首歌詞']),
        makeSlide(4, ['願']),
        makeSlide(5, ['為這塊土地', '願主真理遍照']),
        makeSlide(6, ['第二首其他歌詞'])
    ]);
    assert.equal(songs.length, 2);
    assert.equal(songs[0].title, '咱攏成作一家人');
    assert.equal(songs[0].contentSlides[0].index, 2);
    assert.equal(songs[1].title, '願');
    assert.equal(songs[1].contentSlides[0].index, 5);
});

test('turns a frequently repeated slide into one chorus and removes contained copies', () => {
    const verse = ['主歌第一行', '主歌第二行'];
    const chorus = ['副歌第一行', '副歌第二行', '副歌第三行'];
    const slides = [verse, chorus, verse, chorus, chorus.slice(1), chorus]
        .map((lines, index) => makeSlide(index + 1, lines));

    const result = consolidateSong(slides);
    assert.deepEqual(result.sections.map(section => section.label), ['[1]', '[chorus]']);
    assert.deepEqual(result.sections[0].lines, verse);
    assert.deepEqual(result.sections[1].lines, chorus);
});

test('keeps Verse heading slides with their lyrics across a background change', () => {
    const songs = detectSongs([
        makeSlide(1, ['Verse'], null, 'a'),
        makeSlide(2, ['第一段歌詞'], null, 'a'),
        makeSlide(3, ['Verse Two', '第二段歌詞'], null, 'b'),
        makeSlide(4, ['第二段最後一行'], null, 'b')
    ]);
    assert.equal(songs.length, 1);
    assert.equal(songs[0].title, '');
    const result = consolidateSlides(songs[0].contentSlides, { pagesPerSection: 1 });
    assert.equal(result.mode, 'explicit');
    assert.equal(result.text, '[1]\n第一段歌詞\n\n[2]\n第二段歌詞\n第二段最後一行');
});

test('groups repeated adjacent slide pairs and merges repeated ending lines', () => {
    const a = ['A1', 'A2'];
    const b = ['B1', 'B2'];
    const c = ['C1', 'C2'];
    const d = ['D1', 'D2'];
    const sequence = [a, b, a, b, c, d, c, d, a, b, c, d, c, d, c, d, [...d, 'D2']];
    const result = consolidateSong(sequence.map((lines, index) => makeSlide(index + 1, lines)));

    assert.deepEqual(result.sections.map(section => section.label), ['[1]', '[chorus]']);
    assert.deepEqual(result.sections[0].lines, [...a, ...b]);
    assert.deepEqual(result.sections[1].lines, [...c, ...d]);
});

test('keeps a song with no repetition as one conservative section', () => {
    const result = consolidateSong([
        makeSlide(1, ['第一頁']),
        makeSlide(2, ['第二頁']),
        makeSlide(3, ['第三頁'])
    ]);
    assert.equal(result.sections.length, 1);
    assert.equal(result.sections[0].label, '[1]');
    assert.deepEqual(result.sections[0].lines, ['第一頁', '第二頁', '第三頁']);
});

test('treats the opening repeated section as a verse instead of guessing chorus', () => {
    const opening = ['開頭主歌甲乙丙'];
    const result = consolidateSong([
        opening,
        opening,
        opening,
        ['後續段落甲乙丙'],
        ['結尾段落甲乙丙']
    ].map((lines, index) => makeSlide(index + 1, lines)));

    assert.deepEqual(result.sections.map(section => section.label), ['[1]', '[2]', '[3]']);
});

test('infers a repeated lead-in before chorus as prechorus', () => {
    const verse = ['主歌甲乙丙'];
    const verseTwo = ['第二段主歌甲乙丙'];
    const prechorus = ['進副歌前甲乙丙'];
    const chorus = ['副歌甲乙丙'];
    const sequence = [verse, prechorus, chorus, verseTwo, prechorus, chorus, chorus, chorus];
    const result = consolidateSong(sequence.map((lines, index) => makeSlide(index + 1, lines)));

    assert.deepEqual(
        result.sections.map(section => section.label),
        ['[1]', '[prechorus]', '[chorus]', '[2]']
    );
});

test('infers a unique late section between choruses as bridge', () => {
    const verse = ['主歌甲乙丙'];
    const verseTwo = ['第二段主歌甲乙丙'];
    const chorus = ['副歌甲乙丙'];
    const bridge = ['橋段甲乙丙'];
    const sequence = [verse, chorus, verseTwo, chorus, bridge, chorus];
    const result = consolidateSong(sequence.map((lines, index) => makeSlide(index + 1, lines)));

    assert.deepEqual(
        result.sections.map(section => section.label),
        ['[1]', '[chorus]', '[2]', '[bridge]']
    );
});

test('never creates verse labels above eight', () => {
    const verses = Array.from({ length: 9 }, (_, index) => [`唯一段落${index + 1}甲乙丙`]);
    const chorus = ['共同副歌甲乙丙'];
    const sequence = [...verses, chorus, verses[0], chorus, chorus];
    const result = consolidateSong(sequence.map((lines, index) => makeSlide(index + 1, lines)));

    assert.deepEqual(
        result.sections.map(section => section.label),
        ['[1]', '[2]', '[3]', '[4]', '[5]', '[6]', '[7]', '[8]', '[chorus]']
    );
    assert.deepEqual(result.sections[7].lines, [...verses[7], ...verses[8]]);
});

test('merges repeated hymn endings without guessing chorus', () => {
    const verses = Array.from({ length: 8 }, (_, index) => [`獨立詩節${index + 1}甲乙丙`]);
    const result = consolidateSong([...verses, verses[7]].map((lines, index) => makeSlide(index + 1, lines)));
    assert.deepEqual(result.sections.map(section => section.label), verses.map((_, index) => `[${index + 1}]`));
    assert.equal(result.sections[7].repeatCount, 2);
    assert.deepEqual(result.sections[7].lines, verses[7]);
});

test('recognizes a two-line hymn title but not numbered lyric pages', () => {
    const songs = detectSongs([
        makeSlide(1, ['詩歌標題上行', '詩歌標題下行']),
        makeSlide(2, ['詩歌標題上行', '詩歌標題下行', '主歌甲', '主歌乙'], { current: 1, total: 2 }),
        makeSlide(3, ['另一節甲', '另一節乙'], { current: 2, total: 2 })
    ]);
    assert.equal(songs.length, 1);
    assert.equal(songs[0].title, '詩歌標題上行 詩歌標題下行');
    assert.deepEqual(songs[0].contentSlides.map(slide => slide.index), [2, 3]);
});

test('does not mistake repeated two-line lyric pages for song titles', () => {
    const a = ['重複主歌甲', '重複主歌乙'];
    const b = ['重複副歌甲', '重複副歌乙'];
    const slides = [a, b, a, b, a, a].map((lines, index) => makeSlide(index + 1, lines));
    const songs = detectSongs(slides);
    assert.equal(songs.length, 1);
    assert.equal(songs[0].title, '');
    assert.equal(songs[0].contentSlides.length, slides.length);
});

test('ignores artwork changes on short lyric pages and retains a distinct title at the real boundary', () => {
    const opening = ['迎接清晨的光', '同行直到深夜'];
    const different = ['留在山谷深處', '看見新的道路'];
    const pages = [
        [['迎接清晨的光'], 'a', 8000],
        [[...opening, '迎接清晨的光', '同行經過深夜2'], 'a', 6000],
        [[...different, '放下所有憂愁'], 'b', 6000],
        [[opening[0], `${opening[1]}↑2`], 'c', 6600],
        [[...different, '放下所有憂愁'], 'd', 6600],
        [[opening[0], `${opening[1]}↓3`], 'e', 6600],
        [['第二首歌名'], 'f', 9600],
        [['完全不同的旋律', '沿著海岸', '一起向前走'], 'f', 6600],
        [['穿過安靜的城市', '有人在這裡等候'], 'g', 6600]
    ];
    const slides = pages.map(([lines, background, largestFontSize], index) => ({
        ...makeSlide(index + 1, lines, null, background), largestFontSize
    }));
    const songs = detectSongs(slides);
    assert.deepEqual(songs.map(song => [song.title, song.startSlide, song.endSlide]), [
        ['迎接清晨的光', 1, 6], ['第二首歌名', 7, 9]
    ]);
    assert.deepEqual(songs[1].contentSlides.map(slide => slide.index), [8, 9]);
    assert.equal(buildSong(songs[1].slides, 1, { hasTitle: false }).contentSlides[0].index, 7);
    assert.equal(buildSong(songs[0].contentSlides.slice(0, 2), 0, { hasTitle: true }).contentSlides[0].index, 3);
});

test('removes fields, footer placeholders and bottom counters, not lyric numbers', () => {
    const textShape = (content, y, placeholder = '') => `<p:sp><p:nvSpPr><p:nvPr>${placeholder}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="${y}"/></a:xfrm></p:spPr><p:txBody><a:p>${content}</a:p></p:txBody></p:sp>`;
    const run = text => `<a:r><a:t>${text}</a:t></a:r>`;
    const bytes = fflate.zipSync({
        'ppt/presentation.xml': fflate.strToU8('<p:presentation><p:sldSz cx="10000" cy="10000"/></p:presentation>'),
        'ppt/slides/slide1.xml': fflate.strToU8(`<p:sld>
            ${textShape(run('I’m standing on Your faithfulness'), 100)}
            ${textShape(run('9-1'), 300)}
            ${textShape(run('123'), 400)}
            ${textShape(run('歌詞中的數字 9-1'), 8500)}
            ${textShape(run('9-1'), 9000)}
            ${textShape(run('12'), 9500)}
            ${textShape(run('內部頁尾資訊'), 200, '<p:ph type="ftr"/>')}
            ${textShape('<a:fld type="slidenum"><a:t>&lt;number&gt;</a:t></a:fld>', 1000)}
            ${textShape('<a:fld type="datetime1"><a:t>2026/10/11</a:t></a:fld>' + run('保留同一框的歌詞'), 1100)}
        </p:sld>`),
        'ppt/notesSlides/notesSlide1.xml': fflate.strToU8(slideXml(['不匯入的備註'])),
        'ppt/slideMasters/slideMaster1.xml': fflate.strToU8(slideXml(['不匯入的母片']))
    });
    const [slide] = parsePptxBytes(bytes);
    assert.deepEqual(slide.lines, ['I’m standing on Your faithfulness', '9-1', '123', '保留同一框的歌詞', '歌詞中的數字 9-1']);
    assert.deepEqual(slide.pageCounter, { current: 1, total: 9 });
});

test('rejects legacy bytes mislabeled as PPTX with an actionable error', () => {
    assert.throws(() => parsePptxBytes(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0])), /舊版 PPT/);
});

test('a "song title 1/2" line on every slide becomes the title and leaves the lyrics', () => {
    const song = buildSong([
        makeSlide(1, ['恩典真正大1/2', '第一頁第一行', '第一頁第二行']),
        makeSlide(2, ['第二頁第一行', '第二頁第二行', '恩典真正大 2/2'])
    ], 0, { hasTitle: false });
    assert.equal(song.title, '恩典真正大');
    assert.deepEqual(song.contentSlides.map(slide => slide.lines), [['第一頁第一行', '第一頁第二行'], ['第二頁第一行', '第二頁第二行']]);
});
