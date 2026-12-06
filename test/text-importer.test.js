const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTextBytes, parseTextFile } = require('../text-importer.js');
const { formatLyricsText } = require('../lyric-formatter.js');
const parse = (text, name = 'songs.txt') => parseTextBytes(new TextEncoder().encode(text), name);

// Synthetic text mirrors the supplied two-song layout without committing user lyrics.
const song = name => `${name}\n\nVerse1\n第一段第一行\n第一段第二行\n\nVerse2\n第二段第一行\n第二段第二行\n\nVerse3\n第三段第一行\n第三段第二行\n\nChorus\n共同副歌第一行\n共同副歌第二行`;

test('imports two titled TXT songs and retains all Verse1/2/3 and Chorus sections', () => {
    const result = parse(`${song('歌名甲')}\n\n\n${song('歌名乙')}`);
    assert.deepEqual(result.songs.map(s => s.title), ['歌名甲', '歌名乙']);
    for (const s of result.songs) {
        assert.deepEqual(s.result.sections.map(section => section.label), ['[1]', '[2]', '[3]', '[chorus]']);
        assert.equal(s.result.sections.flatMap(section => section.lines).length, 8);
    }
    assert.match(result.text, /歌名乙\n\nVerse1/);
});

test('normalizes Windows and old Mac newlines and supports UTF-8 BOM and TEXT extension', () => {
    const result = parse('\uFEFFVerse1\r\n中文歌詞\r\n\r\nChorus\r另一段', 'SONG.TEXT');
    assert.deepEqual(result.songs[0].result.sections.map(s => s.label), ['[1]', '[chorus]']);
    assert.equal(result.songs[0].title, 'SONG');
    assert.doesNotMatch(result.text, /\r|\uFEFF/);
});

test('reads UTF-16 LE and BE with BOM, and warns when guessing Big5', () => {
    const text = 'Verse1\n中文歌詞';
    const le = Buffer.from('\uFEFF' + text, 'utf16le');
    const be = Buffer.from(le).swap16();
    assert.equal(parseTextBytes(le, 'utf16.txt').text, text);
    assert.equal(parseTextBytes(be, 'utf16.txt').text, text);
    const big5 = parseTextBytes(new Uint8Array([0xa4, 0xa4, 0xa4, 0xe5]), 'big5.txt');
    assert.equal(big5.text, '中文');
    assert.match(big5.warnings[0], /Big5/);
});

test('keeps unlabelled stanzas together as one song and preserves literal text and apostrophes', () => {
    const result = parse("首段一行\n首段二行\n\n\n下一段一行\nI’m here & <script>alert('x')</script>");
    assert.equal(result.songs.length, 1);
    assert.deepEqual(result.songs[0].result.sections.map(s => s.label), ['[1]', '[2]']);
    assert.match(result.text, /<script>/);
    assert.match(result.songs[0].result.text, /I’m here/);
});

test('handles Markdown song headings, bold section labels and fenced lyrics', () => {
    const result = parse('# 歌名甲\n## Verse1\n第一行\n第二行\n\n**Chorus**\n副歌行\n\n# 歌名乙\n```text\nVerse2\n另一行\n```', 'songs.markdown');
    assert.deepEqual(result.songs.map(s => s.title), ['歌名甲', '歌名乙']);
    assert.deepEqual(result.songs[0].result.sections.map(s => s.label), ['[1]', '[chorus]']);
    assert.equal(result.songs[1].result.sections[0].label, '[2]');
    assert.doesNotMatch(result.text, /#|\*\*|```/);
});

test('removes LRC metadata and timestamps without removing section labels or sorting lyrics', () => {
    const result = parse('[ti:歌名]\n[ar:歌手]\n[offset:0]\n[00:00.00]Verse1\n[00:02.30][00:20.30]第一行\n[00:04.30]<00:04.30>第<00:04.80>二行\n\n[00:06.00]Chorus\n[00:07.00]副歌一行', 'song.lrc');
    assert.equal(result.songs[0].title, '歌名');
    assert.deepEqual(result.songs[0].result.sections.map(s => s.lines), [['第一行', '第二行'], ['副歌一行']]);
    assert.doesNotMatch(result.text, /00:|歌手|offset/);
});

test('SRT cue numbers are not verses, timestamps disappear and repeated cues stay intact', () => {
    const result = parse('1\n00:00:01,000 --> 00:00:02,000\n<i>第一行</i>\n\n2\n00:00:02,000 --> 00:00:03,000\n第一行\n第二行\n\n3\n00:00:03,000 --> 00:00:04,000\nChorus\n副歌', 'song.srt');
    assert.deepEqual(result.songs[0].result.sections.map(s => s.label), ['[1]', '[chorus]']);
    assert.deepEqual(result.songs[0].result.sections[0].lines, ['第一行', '第一行', '第二行']);
    assert.doesNotMatch(result.text, /-->|<i>/);
});

test('VTT excludes headers, notes and styling, removes voice tags and decodes entities', () => {
    const result = parse('WEBVTT\nKind: captions\n\nSTYLE\n::cue { color: lime; }\n\nREGION\nid:main\n\nNOTE editor note\nignore\n\ncue-id\n00:01.000 --> 00:02.000 align:start\n<v Singer><c.green>Love &amp; hope</c></v>\n\n00:02.000 --> 00:03.000\n<00:02.300>中文歌詞', 'song.vtt');
    assert.equal(result.songs[0].result.sections.length, 1);
    assert.deepEqual(result.songs[0].result.sections[0].lines, ['Love & hope', '中文歌詞']);
});

test('rejects empty, malformed, binary, renamed RTF, unsupported and oversized files', async () => {
    assert.throws(() => parse(' \n\n'), /找不到/);
    assert.throws(() => parse('[ti:只有歌名]\n[ar:歌手]', 'empty.lrc'), /找不到/);
    assert.throws(() => parse('1\nnot a timestamp\n歌詞', 'broken.srt'), /字幕格式/);
    assert.throws(() => parse('WEBVTT\n\nNOTE no cues', 'empty.vtt'), /找不到/);
    assert.throws(() => parse('\u0000binary'), /非文字/);
    assert.throws(() => parse('{\\rtf1 text}'), /RTF/);
    assert.throws(() => parse('text', 'song.pdf'), /請選擇/);
    assert.throws(() => parseTextBytes(new Uint8Array(4 * 1024 * 1024 + 1), 'big.txt'), /4 MB/);
    assert.throws(() => parseTextBytes(new Uint8Array([0xef, 0xbb, 0xbf, 0xff]), 'bad.txt'), /編碼/);
    await assert.rejects(parseTextFile({ name: 'big.txt', size: 4 * 1024 * 1024 + 1 }), /4 MB/);
    await assert.rejects(parseTextFile({ name: 'song.rtf' }), /請選擇/);
});

test('File import reads the provided bytes and supports upper-case extensions', async () => {
    const bytes = new TextEncoder().encode('Verse1\n歌詞一行');
    const result = await parseTextFile({ name: 'song.TXT', size: bytes.length, arrayBuffer: async () => bytes.buffer });
    assert.equal(result.songs[0].result.sections[0].lines[0], '歌詞一行');
});

test('round-trips EasySlides sections with a repeated lyric, wording variation and screen breaks', () => {
    const verse = ['你是我的力量', '我願安靜等候', '你是我的力量', '我會安靜等候'];
    const chorus = ['我要為你的作為歌唱', '我仍要仰望你的信實', '你是我的力量', '我願安靜等候'];
    const original = '[1]\n' + verse.join('\n\n') + '\n[chorus]\n' + chorus.join('\n\n');
    const result = parse(original, 'song.txt').songs[0].result;
    assert.deepEqual(result.sections.map(section => section.label), ['[1]', '[chorus]']);
    assert.deepEqual(result.sections.map(section => section.lines.filter(Boolean)), [verse, chorus]);
    assert.equal(result.text, original);
    assert.equal(formatLyricsText(result.text, 5, { preserveLineBreaks: true }), original);
});

test('does not treat an unstyled lyric after multiple display breaks as another song', () => {
    const original = '[1]\n歌詞第一句\n\n\n歌詞第二句\n\n歌詞第三句\n\n\n歌詞第四句\n\n[chorus]\n副歌第一句';
    const result = parse(original, 'song.txt');
    assert.equal(result.songs.length, 1);
    assert.equal(result.songs[0].result.text, original);
});

test('continues to recognize a plain text song title before an explicit verse reset', () => {
    const original = '第一首歌名\n\n[1]\n這是第一首歌詞\n\n\n第二首歌名\n\n[1]\n這是第二首歌詞';
    const result = parse(original);
    assert.deepEqual(result.songs.map(song => song.title), ['第一首歌名', '第二首歌名']);
});
