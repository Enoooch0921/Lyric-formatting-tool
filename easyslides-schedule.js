// The EasySlides schedules (日程安排, e.g. 第一堂 and 第二堂): pick songs by searching every
// database, or drop song files and let each song be matched to the one already in EasySlides.
// Songs not in EasySlides yet are formatted and saved first, then join the schedule.
(function () {
    const panel = () => window.EasySlidesPanel;
    const $ = id => document.getElementById(id);
    const dialog = $('esSchedule');
    const nameSelect = $('esScheduleName');
    const list = $('esScheduleList');
    const empty = $('esScheduleEmpty');
    const warn = $('esScheduleWarn');
    const search = $('esScheduleSearch');
    const results = $('esScheduleResults');
    const status = $('esScheduleStatus');
    const fileInput = $('esScheduleFiles');
    const NAME_KEY = 'easyslides-schedule';
    // Lyrics this much alike are taken to be the same song (as in the save dialog).
    const SAME_SONG = 0.8;

    let library = null;
    let catalog = null;       // every listed song of every database
    let schedule = null;      // { name, parsed, items, dirty }
    let current = '';         // the schedule EasySlides has open
    let waitingFor = null;    // the entry whose song is being formatted and saved

    function say(message, isError = false) {
        status.textContent = message;
        status.classList.toggle('is-error', isError);
    }

    const key = text => EasySlidesDB.titleKey(text);

    // ---------- The list ----------

    function describe(item) {
        if (item.kind === 'other') return '其他項目';
        if (item.kind === 'pending') return '還沒存進 EasySlides';
        if (item.note) return `${item.folder}・${item.note}`;
        return item.folder;
    }

    function render() {
        list.replaceChildren(...schedule.items.map((item, index) => {
            const row = document.createElement('li');
            row.classList.toggle('is-pending', item.kind === 'pending');
            row.classList.toggle('is-warning', Boolean(item.note));
            const name = document.createElement('span');
            name.className = 'es-song';
            name.textContent = item.title;
            name.title = item.title;
            const where = document.createElement('small');
            where.textContent = describe(item);
            row.append(name, where);
            if (item.kind === 'pending' || item.draft) {
                row.append(button(item.kind === 'pending' ? '排版並存入' : '改存新版本', () => formatSong(item),
                    item.kind === 'pending' ? '把這首歌載入編輯區，排版後按「存入 EasySlides」' : '這首歌詞和 EasySlides 裡的不太一樣：載入編輯區，排版後另存成新版本'));
            }
            row.append(
                button('↑', () => move(index, -1), '往上移', index === 0),
                button('↓', () => move(index, 1), '往下移', index === schedule.items.length - 1),
                button('✕', () => remove(index), '從歌單移除'));
            return row;
        }));
        empty.hidden = schedule.items.length > 0;
        const pending = schedule.items.filter(item => item.kind === 'pending').length;
        $('esScheduleSave').textContent = schedule.dirty ? '存入歌單 *' : '存入歌單';
        if (pending) say(`還有 ${pending} 首沒存進 EasySlides：按「排版並存入」。`);
    }

    function button(text, action, label, disabled = false) {
        const element = document.createElement('button');
        element.type = 'button';
        element.className = 'btn-ghost';
        element.textContent = text;
        element.title = label;
        element.setAttribute('aria-label', label);
        element.disabled = disabled;
        element.addEventListener('click', action);
        return element;
    }

    function changed() {
        schedule.dirty = true;
        render();
    }

    function move(index, step) {
        const items = schedule.items;
        [items[index], items[index + step]] = [items[index + step], items[index]];
        changed();
        list.children[index + step]?.querySelector(step < 0 ? 'button[aria-label="往上移"]' : 'button[aria-label="往下移"]')?.focus();
    }

    function remove(index) {
        if (schedule.items[index] === waitingFor) waitingFor = null;
        schedule.items.splice(index, 1);
        changed();
    }

    // ---------- Opening a schedule ----------

    async function loadSchedule(name) {
        const parsed = await library.readSchedule(name);
        schedule = { name, parsed, items: parsed.items.map(item => ({ ...item })), dirty: false };
        waitingFor = null;
        localStorage.setItem(NAME_KEY, name);
        current = await library.currentSchedule();
        warn.hidden = current !== name;
        warn.textContent = `EasySlides 目前開著「${name}」。EasySlides 會把它開著的版本存回去，蓋掉這裡的變更：存入前，請先在 EasySlides 的日程安排切到另一份歌單，或關閉 EasySlides。`;
        say('');
        render();
    }

    async function open() {
        library = await panel().library();
        if (!library) return;
        try {
            const names = await library.schedules();
            if (!names.length) throw new Error('EasySlides 裡還沒有歌單。請先在 EasySlides 的日程安排新增一份。');
            if (!schedule || !names.includes(schedule.name)) {
                const saved = localStorage.getItem(NAME_KEY);
                await loadSchedule(names.includes(saved) ? saved : names[0]);
            }
            nameSelect.replaceChildren(...names.map(name => new Option(name, name)));
            nameSelect.value = schedule.name;
            render();
            if (!dialog.open) dialog.showModal();
            catalog ||= await library.catalog();
            search.focus();
        } catch (error) {
            panel().setStatus(error.message, true);
            if (dialog.open) say(error.message, true);
        }
    }

    nameSelect.addEventListener('change', async () => {
        if (schedule.dirty && !confirm(`「${schedule.name}」的變更還沒存入，要放棄這些變更嗎？`)) {
            nameSelect.value = schedule.name;
            return;
        }
        await loadSchedule(nameSelect.value);
    });

    // ---------- Adding songs: search ----------

    function matches(query) {
        const q = key(query);
        if (!q || !catalog) return [];
        const plain = text => EasySlidesDB.titleKey(text);
        const byTitle = catalog.filter(song => key(song.title).includes(q));
        const byWords = catalog.filter(song => !byTitle.includes(song) && plain(song.contents || '').includes(q));
        return [...byTitle, ...byWords].slice(0, 30);
    }

    async function add(song) {
        if (song.author) {
            say(`《${song.title}》有作者欄位（${song.author}），請在 EasySlides 裡把它加入歌單。`, true);
            return;
        }
        try {
            schedule.items.push(await library.scheduleItem(song.file, song.title));
            changed();
            say(`已加入《${song.title}》。`);
        } catch (error) {
            say(error.message, true);
        }
    }

    function showResults() {
        const songs = matches(search.value);
        results.replaceChildren(...songs.map(song => {
            const item = document.createElement('li');
            const choose = document.createElement('button');
            choose.type = 'button';
            const name = document.createElement('span');
            name.textContent = song.title + (song.author ? `（${song.author}）` : '');
            const where = document.createElement('small');
            where.textContent = song.database;
            choose.append(name, where);
            choose.addEventListener('click', () => { add(song); search.select(); });
            item.append(choose);
            return item;
        }));
        if (search.value.trim() && !songs.length) say(catalog ? '找不到符合的歌。' : '正在讀取歌曲…');
    }

    search.addEventListener('input', showResults);
    search.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const first = matches(search.value)[0];
        if (first) { add(first); search.select(); }
    });

    // ---------- Adding songs: files ----------

    // The song already in EasySlides for this title and lyrics: the same title (in the database
    // chosen for saving first), else the closest lyrics if they are mostly the same.
    function findInCatalog(title, fileLyrics) {
        // A song file often repeats the title as its first line: that line is not lyrics.
        const lyrics = fileLyrics.split('\n').filter(line => !title || key(line) !== key(title)).join('\n');
        const preferred = panel().database().file;
        const rank = song => (song.file === preferred ? 0 : 1);
        const sameTitle = title && catalog.filter(song => song.title.trim().toLowerCase() === title.trim().toLowerCase() && !song.author)
            .sort((a, b) => rank(a) - rank(b))[0];
        if (sameTitle) return { song: sameTitle, score: EasySlidesDB.lyricSimilarity(sameTitle.contents || '', lyrics) };
        let best = null;
        for (const song of catalog) {
            if (song.author) continue;
            const score = EasySlidesDB.lyricSimilarity(song.contents || '', lyrics);
            if (!best || score > best.score || (score === best.score && rank(song) < rank(best.song))) best = { song, score };
        }
        return best && best.score >= SAME_SONG ? { ...best, byLyrics: true } : null;
    }

    async function addFiles(files) {
        if (!files.length) return;
        catalog ||= await library.catalog();
        let found = 0;
        let missing = 0;
        for (const file of files) {
            say(`讀取 ${file.name}…`);
            let data;
            try {
                data = await readImport(file);
            } catch (error) {
                say(`${file.name}：${error.message}`, true);
                continue;
            }
            for (const song of data.songs) {
                const lyrics = song.draft || '';
                if (!lyrics.trim()) continue;
                const title = (song.title || '').trim() || file.name.replace(/\.[^.]+$/, '');
                const match = findInCatalog(title, lyrics);
                if (match) {
                    const item = await library.scheduleItem(match.song.file, match.song.title);
                    if (match.byLyrics && key(match.song.title) !== key(title)) item.note = `依歌詞找到（檔案寫《${title}》）`;
                    if (match.score < SAME_SONG) {
                        item.note = `歌詞只有 ${Math.round(match.score * 100)}% 相同`;
                        item.draft = lyrics;
                        item.fileTitle = title;
                    }
                    schedule.items.push(item);
                    found++;
                } else {
                    schedule.items.push({ kind: 'pending', title, draft: lyrics });
                    missing++;
                }
            }
        }
        changed();
        const parts = [`找到 ${found} 首 EasySlides 裡已有的歌`];
        if (missing) parts.push(`${missing} 首還沒存進 EasySlides（按「排版並存入」）`);
        say(parts.join('，') + '。');
    }

    fileInput.addEventListener('change', () => {
        addFiles(Array.from(fileInput.files));
        fileInput.value = '';
    });

    // Files dropped on the open dialog go to the schedule, not the editor.
    dialog.addEventListener('dragover', event => {
        if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        dialog.classList.add('is-dropping');
    });
    dialog.addEventListener('dragleave', event => {
        if (!dialog.contains(event.relatedTarget)) dialog.classList.remove('is-dropping');
    });
    dialog.addEventListener('drop', event => {
        if (!event.dataTransfer?.files.length) return;
        event.preventDefault();
        event.stopPropagation();
        dialog.classList.remove('is-dropping');
        document.body.classList.remove('is-dragging-file');
        addFiles(Array.from(event.dataTransfer.files));
    });

    // ---------- Songs not in EasySlides yet ----------

    function formatSong(item) {
        waitingFor = item;
        dialog.close();
        importLyrics(item.draft, `已載入《${item.fileTitle || item.title}》。排版後按「存入 EasySlides」，就會加到「${schedule.name}」歌單。`);
        panel().setTitle(item.fileTitle || item.title);
        panel().setStatus(`排版後按「存入 EasySlides」，這首會加到「${schedule.name}」歌單。`);
    }

    // Called by the save button after a song is written to EasySlides.
    async function songSaved({ file, title }) {
        catalog = null;
        if (!waitingFor || !schedule?.items.includes(waitingFor)) return;
        try {
            const item = await library.scheduleItem(file, title);
            schedule.items[schedule.items.indexOf(waitingFor)] = item;
            waitingFor = null;
            schedule.dirty = true;
            await open();
            say(`《${title}》已加到歌單。整理好後按「存入歌單」。`);
        } catch (error) {
            panel().setStatus(error.message, true);
        }
    }

    // ---------- Saving ----------

    $('esScheduleSave').addEventListener('click', async () => {
        const pending = schedule.items.filter(item => item.kind === 'pending');
        if (pending.length && !confirm(`還有 ${pending.length} 首沒存進 EasySlides（${pending.map(item => `《${item.title}》`).join('、')}），存入歌單時會先略過。要繼續嗎？`)) return;
        current = await library.currentSchedule();
        if (current === schedule.name && !confirm(`EasySlides 目前開著「${schedule.name}」。如果 EasySlides 還開著這份歌單，它會用自己的版本蓋掉這次的變更。\n\n已經在 EasySlides 切到另一份歌單或關閉 EasySlides 了嗎？`)) return;
        try {
            const items = schedule.items.filter(item => item.kind !== 'pending');
            await library.writeSchedule(schedule.name, schedule.parsed, items);
            schedule.parsed = await library.readSchedule(schedule.name);
            schedule.items = [...schedule.parsed.items.map(item => ({ ...item })), ...pending];
            schedule.dirty = false;
            render();
            say(`已存入「${schedule.name}」，共 ${items.length} 項。在 EasySlides 的日程安排選「${schedule.name}」就會看到。`);
        } catch (error) {
            say(error.message, true);
        }
    });

    $('esScheduleClear').addEventListener('click', () => {
        if (!schedule.items.length || !confirm(`清空「${schedule.name}」的 ${schedule.items.length} 項？按「存入歌單」前都還沒寫入。`)) return;
        schedule.items = [];
        waitingFor = null;
        changed();
    });

    $('esScheduleClose').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        results.replaceChildren();
        // While a song is being formatted for the schedule, its own instructions stay on screen.
        if (schedule?.dirty && !waitingFor) panel().setStatus(`「${schedule.name}」歌單有變更還沒存入：按「歌單」再按「存入歌單」。`);
    });

    $('esScheduleOpen').addEventListener('click', open);

    window.EasySlidesSchedule = { songSaved };
})();
