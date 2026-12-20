// Read and write songs in EasySlides' own SQLite databases, straight from the page.
// The user picks the EasySlides data folder once (File System Access API, Chrome/Edge);
// databases are opened with sql.js in the browser and nothing is uploaded.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.EasySlidesDB = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const SECTION_TAG = /^\[(?:[1-8]|chorus|prechorus|bridge|ending|tag|intro)\]$/i;
    const isCjk = ch => /[㐀-鿿豈-﫿\u{20000}-\u{2fa1f}]/u.test(ch);

    // ---------- Song text as EasySlides stores it ----------

    // "\n" line ends, no blank line at the start, right before or right after a section tag.
    function normalizeContents(text) {
        const lines = String(text).replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/\s+$/, ''));
        const out = [];
        for (const line of lines) {
            if (SECTION_TAG.test(line.trim())) {
                while (out.length && out[out.length - 1] === '') out.pop();
                out.push(line.trim().toLowerCase());
            } else if (line !== '' || (out.length && !SECTION_TAG.test(out[out.length - 1]))) {
                out.push(line);
            }
        }
        while (out.length && out[out.length - 1] === '') out.pop();
        return out.join('\n');
    }

    // ---------- Stroke-order sort keys EasySlides keeps for each title ----------
    // Checked against a real database: a title that starts with CJK has its first 8
    // characters encoded as 2-digit strokes + 5-digit code point (non-CJK: 00 strokes),
    // then the rest lowercased. The count is the title's length, or one less than the
    // characters before its first space. Other titles are "000" + the lowercased title.
    // A leading 6-digit hex prefix, which some songs carry, is skipped.
    function titleSortKeys(title, strokes = new Map()) {
        const chars = Array.from(String(title).trim().replace(/^[0-9a-f]{6}(?=[^\x00-\x7f])/, ''));
        if (!chars.length || !isCjk(chars[0])) {
            return { cjkwordcount: '00', cjkstrokecount: '000' + chars.join('').toLowerCase() };
        }
        const encoded = chars.slice(0, 8).map(ch => {
            const stroke = isCjk(ch) ? Math.min(99, strokes.get(ch) || 0) : 0;
            return String(stroke).padStart(2, '0') + String(ch.toLowerCase().codePointAt(0) % 100000).padStart(5, '0');
        }).join('');
        const space = chars.indexOf(' ');
        const count = space < 0 ? chars.length : Math.max(0, space - 1);
        return {
            cjkwordcount: String(Math.min(99, count)).padStart(2, '0'),
            cjkstrokecount: encoded + chars.slice(8).join('').toLowerCase()
        };
    }

    // The browser cannot read EasySlides' stroke table, so stroke counts are learnt
    // from the sort keys already stored for existing titles.
    function learnStrokes(rows, strokes = new Map()) {
        for (const { title1, cjkstrokecount } of rows) {
            const chars = Array.from(String(title1 || '').trim().replace(/^[0-9a-f]{6}(?=[^\x00-\x7f])/, '')).slice(0, 8);
            const key = String(cjkstrokecount || '');
            if (!chars.length || !isCjk(chars[0]) || !/^\d+/.test(key)) continue;
            chars.forEach((ch, index) => {
                const group = key.slice(index * 7, index * 7 + 7);
                if (!/^\d{7}$/.test(group) || !isCjk(ch)) return;
                if (Number(group.slice(2)) !== ch.codePointAt(0) % 100000) return;
                const stroke = Number(group.slice(0, 2));
                if (stroke > 0) strokes.set(ch, stroke);
            });
        }
        return strokes;
    }

    // For a character no stored title uses: the stroke-order collation places it
    // between known characters; when its neighbours share a stroke count, that is its count.
    function estimateStrokes(chars, strokes) {
        let collator;
        try { collator = new Intl.Collator('zh-Hant-TW-u-co-stroke'); } catch { return strokes; }
        if (!collator.resolvedOptions().collation?.includes('stroke')) return strokes;
        const known = [...strokes.keys()].sort(collator.compare);
        for (const ch of chars) {
            if (!isCjk(ch) || strokes.has(ch) || !known.length) continue;
            let low = 0;
            let high = known.length;
            while (low < high) {
                const mid = (low + high) >> 1;
                if (collator.compare(known[mid], ch) < 0) low = mid + 1; else high = mid;
            }
            const before = strokes.get(known[low - 1]);
            const after = strokes.get(known[low]);
            if (before !== undefined && before === after) strokes.set(ch, before);
        }
        return strokes;
    }

    function localDate(date = new Date()) {
        const pad = n => String(n).padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }

    // ---------- Working on an open sql.js database ----------

    function rows(db, sql, params = []) {
        const statement = db.prepare(sql);
        try {
            statement.bind(params);
            const out = [];
            while (statement.step()) out.push(statement.getAsObject());
            return out;
        } finally {
            statement.free();
        }
    }

    function listDatabases(adminDb) {
        return rows(adminDb, 'SELECT name, filename, use FROM settings ORDER BY displayorder')
            .map(row => ({ name: row.name, file: row.filename, inUse: row.use === 1 }));
    }

    // Songs with folderno 0 are in no folder: EasySlides does not list them, so neither do we.
    // 你/祢/袮, 他/她/祂 and 啊/阿 are the same letter for searching: typing either finds both.
    function sameLetters(text) {
        return String(text).replace(/[你袮]/g, '祢').replace(/[他她]/g, '祂').replace(/啊/g, '阿');
    }
    const SQL_SAME_LETTERS = column => [['你', '祢'], ['袮', '祢'], ['他', '祂'], ['她', '祂'], ['啊', '阿']]
        .reduce((sql, [from, to]) => `REPLACE(${sql}, '${from}', '${to}')`, column);

    function searchSongs(db, query = '', limit = 40) {
        const like = `%${sameLetters(String(query).trim()).replace(/[\\%_]/g, ch => '\\' + ch)}%`;
        const title = SQL_SAME_LETTERS('title1'), contents = SQL_SAME_LETTERS('contents');
        return rows(db, `SELECT title1 AS title, author, lastmodified FROM items
            WHERE folderno <> 0 AND (${title} LIKE ? ESCAPE '\\' OR ${contents} LIKE ? ESCAPE '\\')
            ORDER BY (${title} LIKE ? ESCAPE '\\') DESC, lastmodified DESC, title1 LIMIT ?`, [like, like, like, limit]);
    }

    // Any record with this title and author, listed or hidden (the key is title1 + author).
    function findSong(db, title, author = '') {
        return rows(db, `SELECT title1 AS title, author, folderno, contents, lastmodified FROM items
            WHERE title1 = ? AND author = ?`, [String(title).trim(), String(author).trim()])[0] || null;
    }

    function findListedSong(db, title, author = '') {
        const song = findSong(db, title, author);
        return song && song.folderno !== 0 ? song : null;
    }

    // Saving back keeps the author of the song opened from EasySlides only when it goes to
    // the same database under the same title (EasySlides compares titles without case).
    function authorForSave(opened, file, title) {
        if (!opened || opened.file !== file) return '';
        const same = String(title).trim().toLowerCase() === String(opened.title).trim().toLowerCase();
        return same ? String(opened.author || '') : '';
    }

    // Per-song settings that belong to one song's media or performance, not to the
    // look: they are reset to EasySlides' defaults instead of copied.
    const SONG_SPECIFIC_DEFAULTS = {
        BackgroundPicture: '', MediaOption: '0', MediaVolume: '50', MediaBalance: '0', MediaMute: '0',
        MediaRepeat: '0', MediaWidescreen: '0', MediaCaptureDeviceNumber: '1',
        KeyTransposeOffset: '0', PreviousKeyTransposeOffset: '0', CapoZero: '0', ShowNotations: '0'
    };

    function stripSongSpecific(formatdata) {
        let out = formatdata;
        for (const [field, value] of Object.entries(SONG_SPECIFIC_DEFAULTS)) {
            const pattern = new RegExp(`<${field}\\s*/>|<${field}>[^<]*</${field}>`, 'g');
            out = out.replace(pattern, value === '' ? `<${field} />` : `<${field}>${value}</${field}>`);
        }
        return out;
    }

    // A new song looks like the songs around it: the layout (background colour, fonts,
    // sizes, positions) most songs in active folders share, without test songs, and
    // with media and performance settings reset.
    function commonLayout(db) {
        return rows(db, `SELECT formatdata, count(*) AS n, max(lastmodified) AS latest FROM items
            WHERE folderno <> 0 AND formatdata <> '' AND title1 NOT LIKE '%測試%' AND lower(title1) NOT LIKE '%test%'
            GROUP BY formatdata ORDER BY n DESC, latest DESC LIMIT 1`)[0]?.formatdata || '';
    }

    function layoutForNewSong(db) {
        const common = commonLayout(db);
        return common ? stripSongSpecific(common) : '';
    }

    // ---------- Schedules (日程安排, Admin\Schedules\*.esw) ----------

    // An .esw file is XML: one <ListItem> with a <ListHeader> and an <Item> per entry. A song
    // entry is <ItemID>D{database file};{title length};{title};</ItemID>, <Title1>, <Folder> (the
    // database's name) and <FormatData> (the song's own layout, or the database's usual one).
    // Entries that are not songs (Bible passages, media…) are kept exactly as they were.

    function xmlText(text) {
        return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function xmlUnescape(text) {
        return String(text).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    }

    function parseSchedule(xml) {
        const eol = xml.includes('\r\n') ? '\r\n' : '\n';
        const end = xml.lastIndexOf('</ListItem>');
        if (end < 0) throw new Error('看不懂這個歌單檔');
        const first = xml.indexOf('<Item>');
        const itemsStart = first >= 0 && first < end ? first : end;
        const prefix = xml.slice(0, itemsStart).replace(/\s*$/, '');
        const suffix = xml.slice(end);
        const items = [];
        for (const match of xml.slice(itemsStart, end).matchAll(/<Item>[\s\S]*?<\/Item>/g)) {
            const raw = match[0];
            const field = name => (raw.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`)) || [])[1];
            const id = xmlUnescape(field('ItemID') || '');
            const song = id.match(/^D([^;]*);(\d+);([\s\S]*);$/);
            const title1 = xmlUnescape(field('Title1') || '');
            if (song && Number(song[2]) === song[3].length) {
                items.push({ kind: 'song', file: song[1], title: song[3], folder: xmlUnescape(field('Folder') || ''),
                    formatdata: field('FormatData') ?? '' });
            } else {
                items.push({ kind: 'other', title: title1 || id, raw });
            }
        }
        return { prefix, suffix, eol, items };
    }

    function scheduleItemXml(item, eol) {
        if (item.kind === 'other') return item.raw;
        const formatdata = String(item.formatdata || '').replace(/\r?\n/g, eol);
        return [
            '<Item>',
            `      <ItemID>D${xmlText(item.file)};${item.title.length};${xmlText(item.title)};</ItemID>`,
            `      <Title1>${xmlText(item.title)}</Title1>`,
            `      <Folder>${xmlText(item.folder)}</Folder>`,
            `      <FormatData>${formatdata}</FormatData>`,
            '    </Item>'
        ].join(eol);
    }

    function buildSchedule(parsed, items) {
        const { prefix, suffix, eol } = parsed;
        const body = items.map(item => `    ${scheduleItemXml(item, eol)}${eol}`).join('');
        return `${prefix}${eol}${body}  ${suffix.replace(/^\s*/, '')}`;
    }

    // A schedule entry for one song: its own layout, or the one most songs share (as EasySlides does).
    function scheduleItem(db, database, title) {
        const song = rows(db, 'SELECT title1, formatdata FROM items WHERE title1 = ? AND folderno <> 0', [title])[0];
        if (!song) throw new Error(`「${database.name}」裡找不到《${title}》`);
        return { kind: 'song', file: database.file, folder: database.name, title: song.title1,
            formatdata: song.formatdata || commonLayout(db) };
    }

    // ---------- Versions and look-alike titles ----------

    // Versions of one song are told apart by a number: 普世歡騰, 普世歡騰 (2), 普世歡騰 (3)…
    const VERSION_SUFFIX = /\s*[(（]\s*(\d+)\s*[)）]\s*$/;

    function baseTitle(title) {
        return String(title).trim().replace(VERSION_SUFFIX, '').trim();
    }

    // The next free version name, counting every record (titles are unique across folders).
    function nextVersionTitle(db, title) {
        const base = baseTitle(title);
        const lower = base.toLowerCase();
        let highest = 1;
        for (const row of rows(db, 'SELECT title1 FROM items')) {
            const match = row.title1.trim().match(VERSION_SUFFIX);
            if (match && baseTitle(row.title1).toLowerCase() === lower) highest = Math.max(highest, Number(match[1]));
        }
        return `${base} (${highest + 1})`;
    }

    // Titles compared the way people misread them: no spaces, punctuation or version number,
    // and 你/祢, 他/她/祂, 啊/阿 treated as the same character.
    function titleKey(title) {
        return baseTitle(title).toLowerCase()
            .replace(/[\s\p{P}\p{S}]/gu, '')
            .replace(/[你袮]/g, '祢').replace(/[他她]/g, '祂').replace(/啊/g, '阿');
    }

    function looksAlike(a, b) {
        if (a === b) return Boolean(a);
        const x = Array.from(a);
        const y = Array.from(b);
        if (x.length !== y.length || x.length < 3) return false;
        return x.filter((ch, i) => ch !== y[i]).length === 1;
    }

    // Listed songs whose title looks like this one (not the same title, which is 'exists').
    function similarSongs(db, title, limit = 5) {
        const key = titleKey(title);
        const lower = String(title).trim().toLowerCase();
        return rows(db, `SELECT title1 AS title, author, contents, lastmodified FROM items WHERE folderno <> 0`)
            .filter(song => song.title.trim().toLowerCase() !== lower && looksAlike(titleKey(song.title), key))
            .sort((a, b) => b.lastmodified.localeCompare(a.lastmodified))
            .slice(0, limit)
            .map(song => ({ ...song, versionTitle: nextVersionTitle(db, song.title) }));
    }

    // How much of two lyrics is the same wording (0–1): section tags, spaces and punctuation
    // left out, 你/祢 and 他/祂 taken as the same, compared as pairs of characters.
    function lyricSimilarity(a, b) {
        const pairs = text => {
            const plain = normalizeContents(text).replace(/^\[[^\]]*\]$/gm, '').replace(/[\s\p{P}\p{S}]/gu, '')
                .replace(/[你袮]/g, '祢').replace(/[他她]/g, '祂').replace(/啊/g, '阿');
            const chars = Array.from(plain);
            const counts = new Map();
            for (let i = 0; i < chars.length - 1; i++) {
                const pair = chars[i] + chars[i + 1];
                counts.set(pair, (counts.get(pair) || 0) + 1);
            }
            return { counts, size: Math.max(chars.length - 1, 0) };
        };
        const x = pairs(a);
        const y = pairs(b);
        if (!x.size || !y.size) return x.size === y.size ? 1 : 0;
        let shared = 0;
        for (const [pair, n] of x.counts) shared += Math.min(n, y.counts.get(pair) || 0);
        return (2 * shared) / (x.size + y.size);
    }

    // Adds or replaces one song. Returns { status: 'exists' | 'hidden' | 'similar' | 'created' | 'updated' };
    // 'exists', 'hidden' and 'similar' change nothing. 'similar' (a new title that looks like
    // existing songs) is skipped with allowSimilar.
    function saveSong(db, { title, author = '', contents, folderno = 1, overwrite = false, allowSimilar = false, today = localDate() }) {
        title = String(title || '').trim();
        author = String(author || '').trim();
        contents = normalizeContents(contents || '');
        if (!title) throw new Error('請輸入歌名');
        if (!contents) throw new Error('沒有可匯入的歌詞');

        const existing = findSong(db, title, author);
        // A hidden record (no folder) would be changed without the user ever seeing it.
        if (existing && existing.folderno === 0) return { status: 'hidden', song: existing };
        if (existing && !overwrite) return { status: 'exists', song: existing, versionTitle: nextVersionTitle(db, existing.title) };
        if (!existing && !allowSimilar) {
            const songs = similarSongs(db, title);
            if (songs.length) return { status: 'similar', songs };
        }
        if (existing) {
            db.run(`UPDATE items SET contents = ?, contentsnormalized = '', lastmodified = ?
                WHERE title1 = ? AND author = ?`, [contents, today, title, author]);
            return { status: 'updated', title: existing.title };
        }
        const strokes = estimateStrokes(Array.from(title),
            learnStrokes(rows(db, 'SELECT title1, cjkstrokecount FROM items')));
        const keys = titleSortKeys(title, strokes);
        const layout = layoutForNewSong(db);
        db.run(`INSERT INTO items (itemid, title1, title2, titlesnormalized, songnumber, folderno, oldfolderno,
            contents, contentsnormalized, sequence, author, authornormalized, copyright, copyrightnormalized,
            capo, timing, songkey, notations, category, cjkwordcount, cjkstrokecount, licenceadmin1, licenceadmin2,
            bookreference, userreference, cclisongnumber, rotatepattern, formatdata, lastmodified, foldername, t1)
            VALUES ('', ?, '', '', 0, ?, 0, ?, '', '', ?, '', '', '', -1, '', '', '', '', ?, ?, '', '', '', '', '', '', ?, ?, '', NULL)`,
        [title, folderno, contents, author, keys.cjkwordcount, keys.cjkstrokecount, layout, today]);
        return { status: 'created', title };
    }

    // Renames one song, with the stroke-order keys EasySlides sorts by. The new title must be free.
    function renameSong(db, { title, author = '', newTitle, today = localDate() }) {
        newTitle = String(newTitle || '').trim();
        if (!newTitle) throw new Error('請輸入新的歌名');
        if (!findSong(db, title, author)) throw new Error(`找不到《${title}》`);
        if (findSong(db, newTitle, author)) throw new Error(`已經有《${newTitle}》了`);
        const strokes = estimateStrokes(Array.from(newTitle),
            learnStrokes(rows(db, 'SELECT title1, cjkstrokecount FROM items')));
        const keys = titleSortKeys(newTitle, strokes);
        db.run(`UPDATE items SET title1 = ?, cjkwordcount = ?, cjkstrokecount = ?, lastmodified = ?
            WHERE title1 = ? AND author = ?`, [newTitle, keys.cjkwordcount, keys.cjkstrokecount, today, title, author]);
        return { status: 'renamed', title: newTitle };
    }

    // ---------- The EasySlides data folder on disk (browser only) ----------

    const IDB_NAME = 'easyslides-link';

    function idb(mode, action) {
        return new Promise((resolve, reject) => {
            const open = indexedDB.open(IDB_NAME, 1);
            open.onupgradeneeded = () => open.result.createObjectStore('handles');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
                const tx = open.result.transaction('handles', mode);
                const request = action(tx.objectStore('handles'));
                tx.oncomplete = () => { open.result.close(); resolve(request?.result); };
                tx.onerror = () => { open.result.close(); reject(tx.error); };
            };
        });
    }

    async function childDir(dir, ...names) {
        for (const name of names) dir = await dir.getDirectoryHandle(name);
        return dir;
    }

    async function exists(dir, name) {
        try { await dir.getFileHandle(name); return true; } catch { return false; }
    }

    // Accepts the EasyslidesData folder itself, its Admin folder, or the folder holding it.
    async function resolveDataFolder(picked) {
        for (const path of [[], ['EasyslidesData']]) {
            try {
                const base = await childDir(picked, ...path);
                await childDir(base, 'Admin', 'Settings');
                return base;
            } catch { /* try next */ }
        }
        if (picked.name === 'Admin') {
            try { await childDir(picked, 'Settings'); return { adminOnly: picked }; } catch { /* no */ }
        }
        return null;
    }

    class Library {
        constructor(SQL) {
            this.SQL = SQL;
            this.admin = null; // the Admin folder handle
        }

        static supported() {
            return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
        }

        async restore() {
            const handle = await idb('readonly', store => store.get('admin')).catch(() => null);
            if (!handle) return 'none';
            this.admin = handle;
            return (await handle.queryPermission({ mode: 'readwrite' })) === 'granted' ? 'ready' : 'needs-permission';
        }

        async reconnect() {
            if (!this.admin) return false;
            return (await this.admin.requestPermission({ mode: 'readwrite' })) === 'granted';
        }

        async pick() {
            const picked = await window.showDirectoryPicker({ id: 'easyslides-data', mode: 'readwrite', startIn: 'documents' });
            const found = await resolveDataFolder(picked);
            if (!found) throw new Error('這個資料夾裡找不到 EasySlides 資料。請選「文件」裡的 EasyslidesData 資料夾。');
            this.admin = found.adminOnly || await childDir(found, 'Admin');
            await idb('readwrite', store => store.put(this.admin, 'admin'));
            return true;
        }

        async forget() {
            this.admin = null;
            await idb('readwrite', store => store.delete('admin')).catch(() => {});
        }

        async readDb(dir, name) {
            const file = await (await dir.getFileHandle(name)).getFile();
            return new this.SQL.Database(new Uint8Array(await file.arrayBuffer()));
        }

        async databases() {
            const settings = await childDir(this.admin, 'Settings');
            const adminDb = await this.readDb(settings, 'DatabasesAdmin.db');
            try {
                const dbDir = await childDir(this.admin, 'Databases');
                const list = [];
                for (const db of listDatabases(adminDb)) if (await exists(dbDir, db.file)) list.push(db);
                return list;
            } finally {
                adminDb.close();
            }
        }

        // Only files EasySlides itself lists are opened, by name inside its Databases folder.
        async withDatabase(file, work) {
            const known = (await this.databases()).find(db => db.file === file);
            if (!known) throw new Error('找不到這個 EasySlides 資料庫');
            const dbDir = await childDir(this.admin, 'Databases');
            return work(await this.readDb(dbDir, known.file), dbDir, known);
        }

        search(file, query) {
            return this.withDatabase(file, db => { try { return searchSongs(db, query); } finally { db.close(); } });
        }

        song(file, title, author) {
            return this.withDatabase(file, db => { try { return findListedSong(db, title, author); } finally { db.close(); } });
        }

        async backup(dbDir, file) {
            const dir = await this.admin.getDirectoryHandle('LyricToolBackups', { create: true });
            const name = `${file.replace(/\.db$/i, '')}-${localDate()}.db`;
            if (await exists(dir, name)) return;
            const source = await (await dbDir.getFileHandle(file)).getFile();
            const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
            await writable.write(source);
            await writable.close();
        }

        // ---------- Schedules ----------

        async schedulesDir() {
            return childDir(this.admin, 'Schedules');
        }

        async schedules() {
            const names = [];
            for await (const [name, handle] of (await this.schedulesDir()).entries()) {
                if (handle.kind === 'file' && /\.esw$/i.test(name)) names.push(name.replace(/\.esw$/i, ''));
            }
            return names.sort((a, b) => a.localeCompare(b, 'zh-Hant'));
        }

        async readSchedule(name) {
            const file = await (await (await this.schedulesDir()).getFileHandle(`${name}.esw`)).getFile();
            return parseSchedule(await file.text());
        }

        // The schedule EasySlides has open (it keeps that one in memory and writes it back on close).
        async currentSchedule() {
            try {
                for await (const [name, handle] of (await childDir(this.admin, 'UserProfiles')).entries()) {
                    if (handle.kind !== 'file' || !/\.xml$/i.test(name)) continue;
                    const match = (await (await handle.getFile()).text()).match(/<Current_Schedule>([^<]*)<\/Current_Schedule>/);
                    if (match) return xmlUnescape(match[1]);
                }
            } catch { /* no profile */ }
            return '';
        }

        async writeSchedule(name, parsed, items) {
            const dir = await this.schedulesDir();
            const handle = await dir.getFileHandle(`${name}.esw`);
            const backups = await (await this.admin.getDirectoryHandle('LyricToolBackups', { create: true }))
                .getDirectoryHandle('Schedules', { create: true });
            const backupName = `${name}-${localDate()}.esw`;
            if (!await exists(backups, backupName)) {
                const writable = await (await backups.getFileHandle(backupName, { create: true })).createWritable();
                await writable.write(await handle.getFile());
                await writable.close();
            }
            const writable = await handle.createWritable();
            try {
                await writable.write('\ufeff' + buildSchedule(parsed, items).replace(/^\ufeff/, ''));
                await writable.close();
            } catch (error) {
                await writable.abort().catch(() => {});
                throw new Error(`無法寫入歌單（${error.message}）。`);
            }
        }

        // Every listed song of every database, for searching and matching in the schedule.
        async catalog() {
            const songs = [];
            for (const database of await this.databases()) {
                await this.withDatabase(database.file, db => {
                    try {
                        for (const song of rows(db, `SELECT title1 AS title, author, contents, lastmodified FROM items
                            WHERE folderno <> 0 ORDER BY title1`)) {
                            songs.push({ ...song, file: database.file, database: database.name });
                        }
                    } finally {
                        db.close();
                    }
                });
            }
            return songs;
        }

        scheduleItem(file, title) {
            return this.withDatabase(file, (db, dir, known) => { try { return scheduleItem(db, known, title); } finally { db.close(); } });
        }
        save(file, song) {
            return this.withDatabase(file, async (db, dbDir, known) => {
                try {
                    if (await exists(dbDir, `${known.file}-journal`) || await exists(dbDir, `${known.file}-wal`)) {
                        throw new Error('EasySlides 正在寫入這個資料庫，請稍等幾秒再試。');
                    }
                    const result = saveSong(db, song);
                    if (['exists', 'hidden', 'similar'].includes(result.status)) return { ...result, database: known.name };
                    await this.backup(dbDir, known.file);
                    const bytes = db.export();
                    const writable = await (await dbDir.getFileHandle(known.file)).createWritable();
                    try {
                        await writable.write(bytes);
                        await writable.close();
                    } catch (error) {
                        await writable.abort().catch(() => {});
                        throw new Error(`無法寫入資料庫（${error.message}）。如果 EasySlides 正在使用，請關閉後再試。`);
                    }
                    return { ...result, database: known.name };
                } finally {
                    db.close();
                }
            });
        }
    }

    return { normalizeContents, titleSortKeys, learnStrokes, estimateStrokes, localDate, layoutForNewSong, stripSongSpecific, listDatabases, searchSongs, findSong, findListedSong, authorForSave, saveSong,
        baseTitle, nextVersionTitle, titleKey, similarSongs, lyricSimilarity, renameSong,
        commonLayout, parseSchedule, buildSchedule, scheduleItem, Library };
});
