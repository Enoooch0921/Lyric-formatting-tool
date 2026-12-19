const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { parseDocBytes } = require('../doc-importer.js');
const { detectSongs, consolidateSong } = require('../docx-importer.js');

// Synthetic Word 97–2003 file made with LibreOffice from made-up lyrics.
const sample = fs.readFileSync(path.join(__dirname, 'fixtures', 'legacy-word-sample.doc'));

test('reads paragraphs, line breaks and apostrophes from a legacy Word DOC', () => {
    const { paragraphs } = parseDocBytes(sample);
    assert.deepEqual(paragraphs.map(item => item.lines), [
        ['奇異恩典'], [''], ['Verse 1'], ['奇異恩典 何等甘甜', '我罪已得赦免'], ['Chorus'],
        ["Amazing grace how sweet the sound, it's you"]
    ]);
});

test('legacy DOC songs use the same song detection as DOCX', () => {
    const songs = detectSongs(parseDocBytes(sample).paragraphs);
    assert.equal(songs.length, 1);
    assert.equal(songs[0].title, '奇異恩典');
    assert.equal(consolidateSong(songs[0].paragraphs).text,
        "[1]\n奇異恩典 何等甘甜\n我罪已得赦免\n\n[chorus]\nAmazing grace how sweet the sound, it's you");
});

test('rejects files that are not legacy Word documents', () => {
    assert.throws(() => parseDocBytes(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), /不是有效的舊版 Word DOC/);
});
