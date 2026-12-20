// EasySlides tools beside the result: section-tag buttons, and saving to / opening from
// the EasySlides databases on this computer (see easyslides-db.js).
(function () {
    const esTitle = document.getElementById('esTitle');
    const esDatabase = document.getElementById('esDatabase');
    const esConnect = document.getElementById('esConnect');
    const esOpen = document.getElementById('esOpen');
    const esSave = document.getElementById('esSave');
    const esStatus = document.getElementById('esStatus');
    const esDialog = document.getElementById('esDialog');
    const esSearch = document.getElementById('esSearch');
    const esResults = document.getElementById('esResults');
    const esDialogStatus = document.getElementById('esDialogStatus');
    const DB_KEY = 'easyslides-database';

    // ---------- Section tags: added in front of the line the caret is on (left panel) ----------

    function insertSectionTag(tag) {
        const text = inputLyrics.value;
        const caret = inputLyrics.selectionStart ?? text.length;
        const start = text.lastIndexOf('\n', caret - 1) + 1;
        let end = text.indexOf('\n', caret);
        if (end < 0) end = text.length;
        const line = text.slice(start, end);
        let next;
        let caretAfter;
        if (!line.trim() || LyricFormatter.classifyLyricLine(line) === 'section') {
            // An empty line or an existing tag becomes this tag.
            next = text.slice(0, start) + tag + text.slice(end);
            caretAfter = start + tag.length + (text[end] === '\n' ? 1 : 0);
        } else {
            next = text.slice(0, start) + tag + '\n' + text.slice(start);
            caretAfter = start + tag.length + 1;
        }
        updateEditor({ text: next });
        inputLyrics.focus({ preventScroll: true });
        inputLyrics.setSelectionRange(caretAfter, caretAfter);
    }

    document.querySelector('.es-tags').addEventListener('click', event => {
        const button = event.target.closest('[data-tag]');
        if (button) insertSectionTag(button.dataset.tag);
    });

    // ---------- Linking to the EasySlides data folder ----------

    let library = null;
    let linkState = 'none'; // none | needs-permission | ready

    function setStatus(message, isError = false) {
        esStatus.textContent = message;
        esStatus.classList.toggle('is-error', isError);
    }

    let sqlReady = null;
    function loadSql() {
        sqlReady ||= new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'vendor/sql-wasm-1.17.0.js';
            script.onload = () => initSqlJs({ locateFile: () => 'vendor/sql-wasm-1.17.0.wasm' }).then(resolve, reject);
            script.onerror = () => reject(new Error('無法載入資料庫元件，請重新整理網頁。'));
            document.head.append(script);
        }).catch(error => { sqlReady = null; throw error; });
        return sqlReady;
    }

    // sql.js (about 700 KB) loads only when a database is actually opened.
    async function getLibrary({ withSql = true } = {}) {
        library ||= new EasySlidesDB.Library(null);
        if (withSql) library.SQL ||= await loadSql();
        return library;
    }

    const LIST_KEY = 'easyslides-databases';

    // The destination stays visible: before linking, the list seen last time.
    function fillDatabases(databases) {
        const saved = localStorage.getItem(DB_KEY);
        esDatabase.replaceChildren(...databases.map(db => new Option(db.name, db.file)));
        if (databases.some(db => db.file === saved)) esDatabase.value = saved;
    }

    function render() {
        const ready = linkState === 'ready';
        esOpen.hidden = !ready;
        // 存入 links the folder by itself the first time; this button is only for renewing access.
        esConnect.hidden = linkState !== 'needs-permission';
        esConnect.textContent = '重新連接';
    }

    async function loadDatabases() {
        const lib = await getLibrary();
        const databases = await lib.databases();
        if (!databases.length) throw new Error('EasySlides 資料夾裡沒有資料庫。');
        const chosen = esDatabase.value;
        fillDatabases(databases);
        if (databases.some(db => db.file === chosen)) esDatabase.value = chosen;
        localStorage.setItem(LIST_KEY, JSON.stringify(databases.map(({ name, file }) => ({ name, file }))));
    }

    // Must run from a click: the browser asks the user for permission here.
    async function connect() {
        if (!EasySlidesDB.Library.supported()) {
            setStatus('這個瀏覽器不能存取電腦上的檔案，請用 Chrome 或 Edge 開啟這個網頁。', true);
            return false;
        }
        try {
            const lib = await getLibrary();
            if (linkState === 'needs-permission' && await lib.reconnect()) {
                linkState = 'ready';
            } else {
                setStatus('請選擇「文件」裡的 EasyslidesData 資料夾，並允許編輯。');
                await lib.pick();
                linkState = 'ready';
            }
            await loadDatabases();
            render();
            setStatus(`已連接 EasySlides：${[...esDatabase.options].map(option => option.text).join('、')}`);
            return true;
        } catch (error) {
            if (error.name === 'AbortError') setStatus('');
            else setStatus(error.message, true);
            if (linkState === 'ready') {
                linkState = 'none';
                await library?.forget();
            }
            render();
            return false;
        }
    }

    async function ensureConnected() {
        return linkState === 'ready' || connect();
    }

    esConnect.addEventListener('click', connect);
    esDatabase.addEventListener('change', () => { if (esDatabase.value) localStorage.setItem(DB_KEY, esDatabase.value); });

    // ---------- Save the result into EasySlides ----------

    let saving = false;
    esSave.addEventListener('click', async () => {
        if (saving) return;
        formatLyrics();
        const contents = outputLyrics.value;
        if (!contents.trim()) {
            setStatus('右邊還沒有排版結果。', true);
            return;
        }
        const title = esTitle.value.trim();
        if (!title) {
            const guess = typeof guessSongTitle === 'function' ? guessSongTitle() : '';
            if (guess) esTitle.value = guess;
            setStatus(guess ? '已帶入歌名，確認或修改後再按一次「存入 EasySlides」。' : '請先輸入歌名。', !guess);
            esTitle.focus();
            esTitle.select();
            return;
        }
        if (!await ensureConnected()) return;

        saving = true;
        esSave.disabled = true;
        const dbName = esDatabase.selectedOptions[0]?.text || '';
        try {
            setStatus('存入中…');
            await getLibrary();
            let result = await library.save(esDatabase.value, { title, contents });
            if (result.status === 'exists') {
                if (!confirm(`「${dbName}」裡已經有《${result.song.title}》。\n\n要用目前的排版結果取代原本的歌詞嗎？\n（今天第一次寫入前會自動備份資料庫）`)) {
                    setStatus('沒有變更。');
                    return;
                }
                result = await library.save(esDatabase.value, { title, contents, overwrite: true });
            }
            editorDirty = false;
            setStatus(`${result.status === 'updated' ? '已更新' : '已新增'}《${result.title}》到「${result.database}」。回到 EasySlides 重新整理歌曲清單就會看到。`);
        } catch (error) {
            setStatus(error.message, true);
            if (error.name === 'NotAllowedError' || error.name === 'NotFoundError') {
                linkState = 'needs-permission';
                render();
            }
        } finally {
            saving = false;
            esSave.disabled = false;
        }
    });

    // ---------- Open a song from EasySlides into the editor ----------

    let searchTimer = 0;
    let searchToken = 0;

    async function runSearch() {
        const token = ++searchToken;
        try {
            const songs = await library.search(esDatabase.value, esSearch.value);
            if (token !== searchToken) return;
            esResults.replaceChildren(...songs.map(song => {
                const item = document.createElement('li');
                const button = document.createElement('button');
                button.type = 'button';
                const name = document.createElement('span');
                name.textContent = song.title + (song.author ? `（${song.author}）` : '');
                const date = document.createElement('small');
                date.textContent = song.lastmodified || '';
                button.append(name, date);
                button.addEventListener('click', () => openSong(song));
                item.append(button);
                return item;
            }));
            esDialogStatus.textContent = songs.length ? '' : '找不到符合的歌曲。';
        } catch (error) {
            esDialogStatus.textContent = error.message;
        }
    }

    async function openSong(song) {
        const full = await library.song(esDatabase.value, song.title, song.author);
        if (!full) return;
        esDialog.close();
        importLyrics(full.contents, `已從 EasySlides 開啟《${full.title}》。`);
        esTitle.value = full.title;
    }

    esOpen.addEventListener('click', async () => {
        if (!await ensureConnected()) return;
        esDialogStatus.textContent = `資料庫：${esDatabase.selectedOptions[0]?.text || ''}`;
        esDialog.showModal();
        esSearch.select();
        runSearch();
    });
    esSearch.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(runSearch, 200);
    });

    // ---------- On load: reuse the folder linked last time ----------

    window.EasySlidesPanel = {
        setTitle(title) {
            if (title) esTitle.value = String(title).trim();
        }
    };

    try {
        const cached = JSON.parse(localStorage.getItem(LIST_KEY) || '[]');
        if (cached.length) fillDatabases(cached);
    } catch { /* no list yet */ }
    render();
    if (EasySlidesDB.Library.supported()) {
        (async () => {
            try {
                const lib = await getLibrary({ withSql: false });
                linkState = await lib.restore();
                if (linkState === 'ready') await loadDatabases();
            } catch {
                linkState = 'none';
            }
            render();
        })();
    }
})();
