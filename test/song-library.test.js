const test = require('node:test');
const assert = require('node:assert/strict');
const { fingerprint, matchPages, labelText, normalize } = require('../song-library.js');
const { consolidateSlides } = require('../slide-sections.js');

// Synthetic lyrics: the library holds hashes of them, not the text.
const verse = ['清晨我來到祢的面前尋求', '安靜等候聆聽祢的聲音', '祢的話語是我腳前的明燈', '引導我走每一步的道路'];
const chorus = ['我要一生跟隨主耶穌不回頭', '高舉祢的聖名在萬民之中', '直到地極都聽見祢的福音'];
const bridge = ['哈利路亞哈利路亞', '榮耀歸給坐寶座的羔羊直到永遠'];
const library = [
    fingerprint('一生跟隨', [{ label: '[1]', lines: verse }, { label: '[chorus]', lines: chorus }, { label: '[bridge]', lines: bridge }]),
    fingerprint('別的歌', [{ label: '[1]', lines: ['完全不同的另一首歌第一句', '完全不同的另一首歌第二句'] },
        { label: '[chorus]', lines: ['另一首歌的副歌也不一樣', '另一首歌副歌最後一句'] }])
];
const slides = pages => pages.map((lines, index) => ({ index: index + 1, lines }));

test('the library keeps hashes only, never the lyrics', () => {
    const stored = JSON.stringify(library.map(song => song.s));
    for (const line of [...verse, ...chorus]) {
        for (let start = 0; start + 3 <= line.length; start++) assert.ok(!stored.includes(line.slice(start, start + 3)));
    }
});

test('a known song keeps its sections whatever the line breaks, 你／祢 and repeats', () => {
    const merged = lines => lines.join(' ').replace(/祢/g, '你').split(/(?<=尋求|聲音|明燈|不回頭|萬民之中)\s*/);
    const pages = [merged(verse), merged(chorus), merged(verse), merged(chorus), bridge, merged(chorus), merged(chorus)];
    const result = consolidateSlides(slides(pages), { library });
    assert.equal(result.mode, 'library');
    assert.deepEqual(result.sections.map(item => item.label), ['[1]', '[chorus]', '[bridge]']);
    assert.match(result.warnings.join(' '), /一生跟隨/);
    // 不比對歌庫 falls back to inference.
    assert.notEqual(consolidateSlides(slides(pages), { library, pagesPerSection: 'infer' }).mode, 'library');
});

test('unknown lyrics and a few shared phrases never pick a song', () => {
    assert.equal(matchPages([{ lines: ['奇異恩典何等甘甜', '我罪已得赦免'] }, { lines: ['前我失喪今被尋回', '瞎眼今得看見'] }], library), null);
    assert.equal(matchPages([{ lines: ['哈利路亞哈利路亞'] }, { lines: ['這是一首全新的歌', '歌詞跟歌庫完全不一樣的內容'] },
        { lines: ['再來一段完全不一樣的', '新的歌詞內容不在歌庫'] }], library), null);
});

test('pasted lyrics without tags get the known sections, and repeats are dropped', () => {
    const pasted = [...verse, '', ...chorus, '', ...verse, '', ...chorus, '', ...bridge, '', ...chorus].join('\n');
    const result = labelText(pasted, library);
    assert.equal(result.title, '一生跟隨');
    assert.equal(result.removedRepeats, 3);
    assert.equal(result.text, ['[1]', ...verse, '', '[chorus]', ...chorus, '', '[bridge]', ...bridge].join('\n'));
    assert.equal(labelText('一段不在歌庫的歌詞第一句\n第二句也完全不一樣的內容', library), null);
});

test('normalize joins spellings that differ between sources', () => {
    assert.equal(normalize('你 祢 妳，他／祂。裏'), normalize('祢祢祢祂祂裡'));
});
