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
    const esChoice = document.getElementById('esChoice');
    const choiceEl = id => document.getElementById(id);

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

    // True once the user has picked (or saved to) the database now selected.
    function destinationChosen() {
        return Boolean(esDatabase.value) && localStorage.getItem(DB_KEY) === esDatabase.value;
    }

    function render() {
        const ready = linkState === 'ready';
        esOpen.hidden = !ready;
        const scheduleButton = document.getElementById('esScheduleOpen');
        if (scheduleButton) scheduleButton.hidden = !ready;
        // Until the folder is linked, the way in is always visible: 連接 the first time,
        // 重新連接 when the browser's permission has lapsed.
        esConnect.hidden = ready;
        // Never linked: the button stands where the database list will be. Lapsed: the list
        // (cached from last time) stays visible so the user sees where songs go.
        esDatabase.hidden = linkState === 'none';
        esConnect.textContent = linkState === 'needs-permission' ? '重新連接' : '連接 EasySlides';
        esConnect.title = linkState === 'needs-permission'
            ? '瀏覽器需要再次允許存取 EasyslidesData 資料夾'
            : '選擇「文件」裡的 EasyslidesData 資料夾，載入國語堂、台語堂等資料庫';
        esDatabase.title = ready ? '要存進哪一個 EasySlides 資料庫' : '請先按「連接 EasySlides」';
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

    // ---------- Same or look-alike title: replace, keep as a new version, or cancel ----------

    // Lyrics this much alike are the same version re-formatted; less alike, another version.
    const SAME_VERSION = 0.8;

    // Shows the song already in EasySlides beside the one being saved and resolves with the
    // save to make next ({ title, author, overwrite?, allowSimilar? }) or null to cancel.
    function askChoice(result, request, dbName) {
        const similar = result.status === 'similar';
        const songs = (similar ? result.songs : [{ ...result.song, versionTitle: result.versionTitle }])
            .map(song => ({ ...song, score: EasySlidesDB.lyricSimilarity(song.contents || '', request.contents) }))
            .sort((a, b) => b.score - a.score); // the closest lyrics first
        const pickSelect = choiceEl('esChoiceSong');
        const versionInput = choiceEl('esVersionTitle');
        const buttons = { replace: choiceEl('esChoiceReplace'), version: choiceEl('esChoiceVersion'), asis: choiceEl('esChoiceAsIs') };
        const name = song => `《${song.title}》${song.author ? `（${song.author}）` : ''}`;

        choiceEl('esChoiceTitle').textContent = similar
            ? `「${dbName}」裡有很像的歌名`
            : `「${dbName}」裡已經有${name(songs[0])}`;
        choiceEl('esNewText').textContent = request.contents;
        choiceEl('esChoicePick').hidden = songs.length < 2;
        pickSelect.replaceChildren(...songs.map((song, i) => new Option(`${song.title}${song.author ? `（${song.author}）` : ''}　${song.lastmodified || ''}`, String(i))));
        buttons.asis.hidden = !similar;
        buttons.asis.textContent = `照原名${name(request)}新增`;

        function show(index) {
            const song = songs[index];
            const score = song.score;
            const percent = Math.round(score * 100);
            choiceEl('esOldCaption').textContent = `EasySlides 裡的${name(song)}${song.lastmodified ? `　${song.lastmodified}` : ''}`;
            choiceEl('esOldText').textContent = song.contents || '';
            buttons.replace.textContent = similar ? `存回${name(song)}` : `取代${name(song)}`;
            versionInput.value = song.versionTitle;
            const sameVersion = score >= SAME_VERSION;
            choiceEl('esChoiceAdvice').textContent = sameVersion
                ? `歌詞有 ${percent}% 相同，看起來是同一個版本重新排版：建議${similar ? '存回' : '取代'}原本的歌。`
                : `歌詞只有 ${percent}% 相同，看起來是不同的版本：建議另存成新版本，原本的歌保留不動。`;
            buttons.replace.classList.toggle('is-recommended', sameVersion);
            buttons.version.classList.toggle('is-recommended', !sameVersion);
            return sameVersion ? buttons.replace : buttons.version;
        }

        let index = 0;
        const recommended = show(index);
        pickSelect.onchange = () => { index = Number(pickSelect.value); show(index); };
        versionInput.onkeydown = event => {
            if (event.key === 'Enter') { event.preventDefault(); esChoice.close('version'); }
        };

        return new Promise(resolve => {
            esChoice.addEventListener('close', () => {
                const song = songs[index];
                switch (esChoice.returnValue) {
                    case 'replace': resolve({ title: song.title, author: song.author || '', overwrite: true }); break;
                    case 'version': {
                        const title = versionInput.value.trim();
                        resolve(title ? { title, author: '', allowSimilar: true } : null);
                        break;
                    }
                    case 'asis': resolve({ title: request.title, author: request.author, allowSimilar: true }); break;
                    default: resolve(null);
                }
            }, { once: true });
            esChoice.returnValue = 'cancel';
            esChoice.showModal();
            recommended.focus();
        });
    }

    // ---------- Save the result into EasySlides ----------

    // The song last opened from EasySlides: { file, title, author }. Its author goes with
    // a save only back to the same database under the same title (EasySlidesDB.authorForSave).
    let openedSong = null;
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
        if (linkState !== 'ready') {
            if (!await connect()) return;
            // Linked just now from this button: write only once the user has seen where it goes.
            if (!destinationChosen()) {
                setStatus(`已連接 EasySlides。請確認「存到」是要存入的資料庫（目前：${esDatabase.selectedOptions[0]?.text || ''}），再按一次「存入 EasySlides」。`);
                esDatabase.focus();
                return;
            }
        }

        saving = true;
        esSave.disabled = true;
        const dbName = esDatabase.selectedOptions[0]?.text || '';
        const file = esDatabase.value;
        const author = EasySlidesDB.authorForSave(openedSong, file, title);
        try {
            setStatus('存入中…');
            await getLibrary();
            let request = { title, author, contents };
            let result;
            // Each answer in the dialog is one more try; a few at most (each re-reads the database).
            for (let attempt = 0; ; attempt++) {
                result = await library.save(file, request);
                if (result.status === 'hidden') {
                    const byline = result.song.author ? `（${result.song.author}）` : '';
                    setStatus(`沒有存入：「${dbName}」裡已有同名的《${result.song.title}》${byline}，但它不在任何資料夾，EasySlides 清單看不到。請改用別的歌名，或先在 EasySlides 處理那首歌。`, true);
                    return;
                }
                if (result.status !== 'exists' && result.status !== 'similar') break;
                if (attempt >= 4) {
                    setStatus('沒有存入，請再按一次「存入 EasySlides」。', true);
                    return;
                }
                setStatus('');
                const choice = await askChoice(result, request, dbName);
                if (!choice) {
                    setStatus('沒有變更。');
                    return;
                }
                request = { ...choice, contents };
                setStatus('存入中…');
            }
            esTitle.value = result.title;
            window.EasySlidesSchedule?.songSaved({ file, title: result.title });
            openedSong = { file, title: result.title, author: request.author };
            localStorage.setItem(DB_KEY, file);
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
        if (!full) {
            esDialogStatus.textContent = '這首歌已不在清單中，請重新搜尋。';
            return;
        }
        esDialog.close();
        importLyrics(full.contents, `已從 EasySlides 開啟《${full.title}》。`);
        if (editorState.text !== full.contents) return; // the user kept the current lyrics
        esTitle.value = full.title;
        openedSong = { file: esDatabase.value, title: full.title, author: full.author || '' };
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
        },
        // New lyrics in the editor (import, paste, clear): no longer the song opened from EasySlides.
        forgetSong() {
            openedSong = null;
        },
        setStatus,
        database: () => ({ file: esDatabase.value, name: esDatabase.selectedOptions[0]?.text || '' }),
        // The linked library with sql.js loaded, linking first if needed (must run from a click); null if not linked.
        async library() {
            if (linkState !== 'ready' && !await connect()) return null;
            return getLibrary();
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
