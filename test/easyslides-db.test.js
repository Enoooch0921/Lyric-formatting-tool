const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const initSqlJs = require('../vendor/sql-wasm-1.17.0.js');
const ES = require('../easyslides-db.js');

// The items table exactly as EasySlides creates it.
const ITEMS_SCHEMA = `CREATE TABLE 'items' (itemid INTEGER, title1 TEXT NOT NULL COLLATE NOCASE , title2 TEXT,
    titlesnormalized TEXT, songnumber INTEGER, folderno INTEGER, oldfolderno INTEGER, contents TEXT,
    contentsnormalized TEXT, sequence TEXT, author TEXT NOT NULL COLLATE NOCASE , authornormalized TEXT,
    copyright TEXT, copyrightnormalized TEXT, capo INTEGER, timing TEXT, songkey TEXT, notations TEXT,
    category TEXT, cjkwordcount TEXT, cjkstrokecount TEXT, licenceadmin1 TEXT, licenceadmin2 TEXT,
    bookreference TEXT, userreference TEXT, cclisongnumber TEXT, rotatepattern TEXT, formatdata TEXT,
    lastmodified TEXT NOT NULL , foldername TEXT, t1 TEXT, PRIMARY KEY (title1, author))`;

let SQL;
test.before(async () => {
    SQL = await initSqlJs({ locateFile: file => path.join(__dirname, '..', 'vendor', file.replace('sql-wasm.wasm', 'sql-wasm-1.17.0.wasm')) });
});

function songsDb() {
    const db = new SQL.Database();
    db.run(ITEMS_SCHEMA);
    // Sort keys as EasySlides wrote them for these titles.
    db.run(`INSERT INTO items (title1, author, contents, folderno, cjkwordcount, cjkstrokecount, lastmodified)
        VALUES ('新酒', '', '[1]\n新酒', 1, '02', '13260321037202', '2026-01-01'),
               ('祂是主', '', '[1]\n祂是主', 1, '03', '083104209261590520027', '2026-01-02')`);
    return db;
}

test('sort keys match what EasySlides stores', () => {
    const strokes = new Map([['新', 13], ['酒', 10], ['祂', 8], ['是', 9], ['主', 5], ['恩', 10], ['典', 8], ['之', 4], ['洋', 9]]);
    assert.deepEqual(ES.titleSortKeys('新酒', strokes), { cjkwordcount: '02', cjkstrokecount: '13260321037202' });
    assert.deepEqual(ES.titleSortKeys('祂是主', strokes), { cjkwordcount: '03', cjkstrokecount: '083104209261590520027' });
    assert.deepEqual(ES.titleSortKeys('Fall Afresh'), { cjkwordcount: '00', cjkstrokecount: '000fall afresh' });
    assert.deepEqual(ES.titleSortKeys('恩典之洋 Oceans', strokes),
        { cjkwordcount: '03', cjkstrokecount: '10246810820856042004309279150000032000011100000990000101ans' });
});

test('stroke counts are learnt from existing sort keys', () => {
    const strokes = ES.learnStrokes([{ title1: '新酒', cjkstrokecount: '13260321037202' }, { title1: 'Holy', cjkstrokecount: '000holy' }]);
    assert.equal(strokes.get('新'), 13);
    assert.equal(strokes.get('酒'), 10);
    assert.equal(strokes.size, 2);
});

test('lyrics are stored the way EasySlides keeps them', () => {
    assert.equal(ES.normalizeContents('[1]\r\n普世歡騰\r\n\r\n大地接祂君王\r\n\r\n[Chorus]\r\n\r\n叮叮噹  \r\n\r\n'),
        '[1]\n普世歡騰\n\n大地接祂君王\n[chorus]\n叮叮噹');
});

test('a new song is added with sort keys learnt from the database', () => {
    const db = songsDb();
    const result = ES.saveSong(db, { title: '主是酒', contents: '[1]\n第一句\n\n[chorus]\n副歌', today: '2026-12-20' });
    assert.equal(result.status, 'created');
    const row = db.exec("SELECT contents, folderno, capo, cjkwordcount, cjkstrokecount, lastmodified, author FROM items WHERE title1 = '主是酒'")[0].values[0];
    assert.deepEqual(row, ['[1]\n第一句\n[chorus]\n副歌', 1, -1, '03', '052002709261591037202', '2026-12-20', '']);
});

test('a new song takes the layout most active songs share, without media or key settings', () => {
    const db = songsDb();
    const look = size => `<FontSize1>${size}</FontSize1>\r\n<MediaVolume>80</MediaVolume>\r\n<BackgroundPicture>C:\\bg.jpg</BackgroundPicture>\r\n<KeyTransposeOffset>2</KeyTransposeOffset>`;
    db.run(`UPDATE items SET formatdata = ? WHERE title1 IN ('新酒', '祂是主')`, [look(42)]);
    // A newer layout used by one song, one used only by songs outside any folder, and a test song.
    db.run(`INSERT INTO items (title1, author, folderno, formatdata, lastmodified) VALUES
        ('最新', '', 1, ?, '2026-12-01'), ('停用一', '', 0, ?, '2026-12-02'), ('停用二', '', 0, ?, '2026-12-02'),
        ('停用三', '', 0, ?, '2026-12-02'), ('測試歌曲（請刪除）', '', 1, ?, '2026-12-03'), ('測試二', '', 1, ?, '2026-12-03'), ('測試三', '', 1, ?, '2026-12-03')`,
    [look(30), look(20), look(20), look(20), look(10), look(10), look(10)]);
    ES.saveSong(db, { title: '新歌', contents: '歌詞' });
    assert.equal(db.exec("SELECT formatdata FROM items WHERE title1 = '新歌'")[0].values[0][0],
        '<FontSize1>42</FontSize1>\r\n<MediaVolume>50</MediaVolume>\r\n<BackgroundPicture />\r\n<KeyTransposeOffset>0</KeyTransposeOffset>');
});

test('a database with no layouts gives new songs EasySlides defaults', () => {
    const db = songsDb();
    ES.saveSong(db, { title: '新歌', contents: '歌詞' });
    assert.equal(db.exec("SELECT formatdata FROM items WHERE title1 = '新歌'")[0].values[0][0], '');
});

test('an existing title is reported, then replaced only when asked', () => {
    const db = songsDb();
    const first = ES.saveSong(db, { title: '新酒', contents: '新的歌詞' });
    assert.equal(first.status, 'exists');
    assert.equal(first.song.contents, '[1]\n新酒');
    const second = ES.saveSong(db, { title: '新酒', contents: '新的歌詞', overwrite: true, today: '2026-12-20' });
    assert.equal(second.status, 'updated');
    assert.deepEqual(db.exec("SELECT contents, lastmodified, cjkstrokecount FROM items WHERE title1 = '新酒'")[0].values[0],
        ['新的歌詞', '2026-12-20', '13260321037202']);
    assert.equal(db.exec('SELECT count(*) FROM items')[0].values[0][0], 2);
});

test('search finds titles first, then lyrics', () => {
    const db = songsDb();
    ES.saveSong(db, { title: '另一首', contents: '這裡有新酒' });
    assert.deepEqual(ES.searchSongs(db, '新酒').map(song => song.title), ['新酒', '另一首']);
    assert.deepEqual(ES.searchSongs(db, '100%').map(song => song.title), []);
});

test('empty title or lyrics are refused', () => {
    const db = songsDb();
    assert.throws(() => ES.saveSong(db, { title: ' ', contents: 'x' }), /歌名/);
    assert.throws(() => ES.saveSong(db, { title: '歌', contents: '\n\n' }), /歌詞/);
});

// A song with an author, one hidden in no folder, and one listed song: as in a real database.
function authoredDb() {
    const db = songsDb();
    db.run(`INSERT INTO items (title1, author, contents, folderno, lastmodified) VALUES
        ('奇異恩典', 'John Newton', '[1]\n舊歌詞', 1, '2026-02-01'),
        ('隱藏的歌', '', '[1]\n隱藏', 0, '2026-02-02')`);
    return db;
}
const count = db => db.exec('SELECT count(*) FROM items')[0].values[0][0];

test('the author goes with a save only to the same database and title', () => {
    const opened = { file: 'a.db', title: '奇異恩典', author: 'John Newton' };
    assert.equal(ES.authorForSave(opened, 'a.db', '奇異恩典'), 'John Newton');
    assert.equal(ES.authorForSave(opened, 'a.db', '  奇異恩典 '), 'John Newton');
    assert.equal(ES.authorForSave({ ...opened, title: 'Amazing Grace' }, 'a.db', 'amazing grace'), 'John Newton');
    assert.equal(ES.authorForSave(opened, 'a.db', '奇異恩典（新版）'), '', 'renamed');
    assert.equal(ES.authorForSave(opened, 'b.db', '奇異恩典'), '', 'other database');
    assert.equal(ES.authorForSave(null, 'a.db', '奇異恩典'), '', 'cleared or new song');
});

test('a song opened with an author is saved back over itself after confirmation', () => {
    const db = authoredDb();
    const opened = ES.findListedSong(db, '奇異恩典', 'John Newton');
    const author = ES.authorForSave({ file: 'a.db', ...opened }, 'a.db', '奇異恩典');
    const first = ES.saveSong(db, { title: '奇異恩典', author, contents: '[1]\n新歌詞' });
    assert.equal(first.status, 'exists');
    assert.equal(first.song.author, 'John Newton');
    const before = count(db);
    assert.equal(ES.saveSong(db, { title: '奇異恩典', author, contents: '[1]\n新歌詞', overwrite: true }).status, 'updated');
    assert.equal(count(db), before, 'no second record');
    assert.deepEqual(db.exec("SELECT author, contents FROM items WHERE title1 = '奇異恩典'")[0].values, [['John Newton', '[1]\n新歌詞']]);
});

test('a renamed song is a new record with no author', () => {
    const db = authoredDb();
    const author = ES.authorForSave({ file: 'a.db', title: '奇異恩典', author: 'John Newton' }, 'a.db', '奇異恩典 2');
    assert.equal(ES.saveSong(db, { title: '奇異恩典 2', author, contents: '歌詞' }).status, 'created');
    assert.equal(db.exec("SELECT author FROM items WHERE title1 = '奇異恩典 2'")[0].values[0][0], '');
    assert.equal(db.exec("SELECT contents FROM items WHERE title1 = '奇異恩典'")[0].values[0][0], '[1]\n舊歌詞');
});

test('a hidden record is never changed, even when overwriting', () => {
    const db = authoredDb();
    const before = db.export();
    for (const overwrite of [false, true]) {
        const result = ES.saveSong(db, { title: '隱藏的歌', contents: '新的', overwrite });
        assert.equal(result.status, 'hidden');
    }
    assert.deepEqual(db.export(), before);
});

test('search and open skip songs in no folder', () => {
    const db = authoredDb();
    assert.deepEqual(ES.searchSongs(db, '隱藏'), []);
    assert.equal(ES.findListedSong(db, '隱藏的歌'), null);
    assert.equal(ES.findListedSong(db, '奇異恩典', 'John Newton').author, 'John Newton');
    assert.deepEqual(ES.searchSongs(db, '奇異').map(song => [song.title, song.author]), [['奇異恩典', 'John Newton']]);
});
test('search finds 祢 when 你 is typed, and 祂 for 他', () => {
    const db = songsDb();
    db.run(`INSERT INTO items (title1, author, contents, folderno, lastmodified) VALUES
        ('主我仰望祢', '', '[1]\n主我仰望祢 我全然信靠祢', 1, '2024-01-01'),
        ('高舉十架', '', '[1]\n祂賜給我喜樂', 1, '2024-01-01'),
        ('舊寫法', '', '[1]\n袮是我的力量', 1, '2024-01-01')`);
    assert.deepEqual(ES.searchSongs(db, '仰望你').map(song => song.title), ['主我仰望祢']);
    assert.deepEqual(ES.searchSongs(db, '他賜給我').map(song => song.title), ['高舉十架']);
    assert.deepEqual(ES.searchSongs(db, '你是我的力量').map(song => song.title), ['舊寫法']);
    assert.deepEqual(ES.searchSongs(db, '祢是我的力量').map(song => song.title), ['舊寫法']);
});

// Two versions of one Christmas song, as in the 國語堂 database.
function versionsDb() {
    const db = songsDb();
    db.run(`INSERT INTO items (title1, author, contents, folderno, lastmodified, cjkstrokecount) VALUES
        ('普世歡騰', '', '[1]\n普世歡騰 救主降臨 全地接祂為王\n\n萬心為主預備地方 宇宙萬物歌唱', 1, '2023-12-24', ''),
        ('普世歡藤', '', '[1]\n普世歡騰 救主下降 大地接祂君王\n\n惟願眾心預備地方 諸天萬物歌唱', 1, '2026-12-20', ''),
        ('願你崇高', '', '[1]\n願你崇高', 1, '2025-01-01', ''),
        ('隱藏版', '', '隱藏', 0, '2025-01-01', '')`);
    return db;
}

test('version names continue the numbers already used', () => {
    const db = versionsDb();
    assert.equal(ES.nextVersionTitle(db, '普世歡騰'), '普世歡騰 (2)');
    db.run(`INSERT INTO items (title1, author, contents, folderno, lastmodified) VALUES ('普世歡騰 (2)', '', 'x', 1, '2026-01-01'), ('普世歡騰（4）', '', 'x', 0, '2026-01-01')`);
    assert.equal(ES.nextVersionTitle(db, '普世歡騰'), '普世歡騰 (5)', 'hidden records and full-width brackets count too');
    assert.equal(ES.nextVersionTitle(db, '普世歡騰 (2)'), '普世歡騰 (5)');
    assert.equal(ES.baseTitle('祢是我的平安 (1)'), '祢是我的平安');
});

test('look-alike titles: one character off, 你/祢, spacing and version numbers', () => {
    const db = versionsDb();
    const titles = name => ES.similarSongs(db, name).map(song => song.title).sort();
    assert.deepEqual(titles('普世歡騰'), ['普世歡藤']);
    assert.deepEqual(titles('普世歡騰 (3)'), ['普世歡藤', '普世歡騰']);
    assert.deepEqual(titles('願祢崇高'), ['願你崇高']);
    assert.deepEqual(titles('願 你 崇 高！'), ['願你崇高']);
    assert.deepEqual(titles('奇異恩典'), []);
    assert.deepEqual(titles('隱藏板'), [], 'songs in no folder are not offered');
    assert.equal(ES.similarSongs(db, '普世歡騰')[0].versionTitle, '普世歡藤 (2)');
});

test('a new look-alike title asks first; allowSimilar saves it anyway', () => {
    const db = versionsDb();
    const before = db.export();
    const result = ES.saveSong(db, { title: '願祢崇高', contents: '[1]\n願祢崇高' });
    assert.equal(result.status, 'similar');
    assert.deepEqual(result.songs.map(song => song.title), ['願你崇高']);
    assert.deepEqual(db.export(), before, 'nothing written');
    assert.equal(ES.saveSong(db, { title: '願祢崇高', contents: '[1]\n願祢崇高', allowSimilar: true }).status, 'created');
});

test('an existing title offers the next version name, and the new version is a separate song', () => {
    const db = versionsDb();
    const result = ES.saveSong(db, { title: '普世歡騰', contents: '[1]\n新的版本' });
    assert.equal(result.status, 'exists');
    assert.equal(result.versionTitle, '普世歡騰 (2)');
    assert.equal(ES.saveSong(db, { title: result.versionTitle, contents: '[1]\n新的版本', allowSimilar: true }).status, 'created');
    assert.equal(db.exec("SELECT contents FROM items WHERE title1 = '普世歡騰'")[0].values[0][0].includes('救主降臨'), true, 'original untouched');
});

test('lyric similarity tells a re-formatted song from another version', () => {
    const old = '[1]\n普世歡騰 救主降臨 全地接祂為王\n\n萬心為主預備地方 宇宙萬物歌唱';
    const reformatted = '[1]\n普世歡騰\n救主降臨\n\n全地接祂為王\n\n[chorus]\n萬心為主預備地方\n\n宇宙萬物歌唱';
    const other = '[1]\n普世歡騰 救主下降 大地接祂君王\n\n惟願眾心預備地方 諸天萬物歌唱';
    assert.equal(ES.lyricSimilarity(old, reformatted), 1);
    assert.ok(ES.lyricSimilarity(old, other) < 0.8, String(ES.lyricSimilarity(old, other)));
    assert.equal(ES.lyricSimilarity('', ''), 1);
    assert.equal(ES.lyricSimilarity('[1]\n願你崇高 耶和華', '[1]\n願祢崇高 耶和華'), 1, '你/祢 is the same wording');
});

test('renaming a song moves it to the new title with new sort keys', () => {
    const db = versionsDb();
    assert.throws(() => ES.renameSong(db, { title: '普世歡藤', newTitle: '普世歡騰' }), /已經有/);
    assert.equal(ES.renameSong(db, { title: '普世歡藤', newTitle: '普世歡騰 (2)', today: '2026-12-20' }).status, 'renamed');
    const row = db.exec("SELECT contents, cjkwordcount, cjkstrokecount FROM items WHERE title1 = '普世歡騰 (2)'")[0].values[0];
    assert.equal(row[0].includes('救主下降'), true);
    assert.equal(row[1], '03', 'characters before the first space, minus one');
    assert.deepEqual(ES.titleSortKeys('普世歡騰 (2)', ES.learnStrokes([])).cjkwordcount, '03');
    assert.equal(db.exec("SELECT count(*) FROM items WHERE title1 = '普世歡藤'")[0].values[0][0], 0);
});
// A schedule file as EasySlides writes it (CRLF, a header, one song and one Bible passage).
const SCHEDULE = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Easyslides>',
    '  <ListItem>',
    '    <ListHeader>',
    '      <FormatData>',
    '        <ShowSongHeadings>3</ShowSongHeadings>',
    '      </FormatData>',
    '    </ListHeader>',
    '    <Item>',
    '      <ItemID>DExport_20230629-1-1.db;4;普世歡騰;</ItemID>',
    '      <Title1>普世歡騰</Title1>',
    '      <Folder>國語堂</Folder>',
    '      <FormatData><FontSize1>42</FontSize1>',
    '<FontName1>微软雅黑</FontName1></FormatData>',
    '    </Item>',
    '    <Item>',
    '      <ItemID>B1;約翰福音 3:16</ItemID>',
    '      <Title1>約翰福音 3:16</Title1>',
    '    </Item>',
    '  </ListItem>',
    '</Easyslides>'
].join('\r\n');

test('a schedule file reads into songs and other entries, and writes back unchanged', () => {
    const parsed = ES.parseSchedule(SCHEDULE);
    assert.equal(parsed.eol, '\r\n');
    assert.deepEqual(parsed.items.map(item => [item.kind, item.title, item.file, item.folder]), [
        ['song', '普世歡騰', 'Export_20230629-1-1.db', '國語堂'],
        ['other', '約翰福音 3:16', undefined, undefined]
    ]);
    assert.equal(ES.buildSchedule(parsed, parsed.items), SCHEDULE);
});

test('a schedule can be reordered, emptied and given new songs', () => {
    const parsed = ES.parseSchedule(SCHEDULE);
    const [song, verse] = parsed.items;
    const added = { kind: 'song', file: 'b.db', folder: '台語堂', title: 'A & B <新>', formatdata: '<FontSize1>40</FontSize1>\n<X>1</X>' };
    const xml = ES.buildSchedule(parsed, [verse, added, song]);
    const again = ES.parseSchedule(xml);
    assert.deepEqual(again.items.map(item => item.title), ['約翰福音 3:16', 'A & B <新>', '普世歡騰']);
    assert.match(xml, /<ItemID>Db\.db;9;A &amp; B &lt;新&gt;;<\/ItemID>\r\n      <Title1>A &amp; B &lt;新&gt;<\/Title1>/);
    assert.match(xml, /<FontSize1>40<\/FontSize1>\r\n<X>1<\/X>/, 'layout lines use the file\'s line ends');
    const emptied = ES.buildSchedule(parsed, []);
    assert.deepEqual(ES.parseSchedule(emptied).items, []);
    assert.match(emptied, /<\/ListHeader>\r\n  <\/ListItem>\r\n<\/Easyslides>$/);
});

test('a schedule entry uses the song\'s own layout, else the common one; hidden songs are refused', () => {
    const db = songsDb();
    db.run("UPDATE items SET formatdata = '<FontSize1>42</FontSize1>' WHERE title1 IN ('新酒', '祂是主')");
    db.run(`INSERT INTO items (title1, author, contents, folderno, lastmodified, formatdata) VALUES
        ('自訂', '', 'x', 1, '2026-01-01', '<FontSize1>30</FontSize1>'), ('沒版面', '', 'x', 1, '2026-01-01', ''), ('隱藏', '', 'x', 0, '2026-01-01', '')`);
    const database = { file: 'a.db', name: '國語堂' };
    assert.deepEqual(ES.scheduleItem(db, database, '自訂'), { kind: 'song', file: 'a.db', folder: '國語堂', title: '自訂', formatdata: '<FontSize1>30</FontSize1>' });
    assert.equal(ES.scheduleItem(db, database, '沒版面').formatdata, '<FontSize1>42</FontSize1>');
    assert.throws(() => ES.scheduleItem(db, database, '隱藏'), /找不到/);
});