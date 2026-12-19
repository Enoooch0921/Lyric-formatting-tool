// Match imported lyrics against song fingerprints and reuse their known sections.
// A fingerprint holds the title, section labels and hashes of short character runs; it
// holds no lyrics and cannot be turned back into them.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.SongLibrary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const GRAM = 5;
    const WINDOW = 3;
    const HASH_CHARS = 4;
    const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

    // One spelling for words that differ between sources: 你／祢, 他／祂, 裏／裡, punctuation, spacing.
    function normalize(text) {
        return String(text).normalize('NFKC').toLowerCase()
            .replace(/[你妳您]/g, '祢').replace(/[他她它牠]/g, '祂').replace(/裏/g, '裡').replace(/着/g, '著')
            .replace(/[^\p{Script=Han}a-z0-9]/gu, '');
    }

    // 24-bit FNV-1a hash, written as four base64 characters.
    function hash(text) {
        let value = 0x811c9dc5;
        for (const character of text) {
            value ^= character.codePointAt(0);
            value = Math.imul(value, 0x01000193) >>> 0;
        }
        value = (value ^ (value >>> 24)) & 0xffffff;
        let out = '';
        for (let index = 0; index < HASH_CHARS; index++) out = ALPHABET[(value >> (6 * index)) & 63] + out;
        return out;
    }

    function grams(text) {
        const characters = [...normalize(text)];
        const out = [];
        for (let index = 0; index + GRAM <= characters.length; index++) out.push(hash(characters.slice(index, index + GRAM).join('')));
        return out;
    }

    // Winnowing keeps the smallest hash of every window: any shared run of GRAM+WINDOW-1
    // characters still shares a kept hash, with a third of the data.
    function winnow(hashes) {
        const kept = new Set();
        if (hashes.length <= WINDOW) return [...new Set(hashes)];
        for (let index = 0; index + WINDOW <= hashes.length; index++) {
            kept.add(hashes.slice(index, index + WINDOW).reduce((min, item) => (item < min ? item : min)));
        }
        return [...kept];
    }

    // Build one library entry: { t: title, s: [[label, 'hashes…'], …] }.
    function fingerprint(title, sections) {
        return {
            t: title,
            s: sections.map(item => [item.label, winnow(grams(item.lines.join(''))).join('')])
        };
    }

    const indexes = new WeakMap();

    function buildIndex(library) {
        if (indexes.has(library)) return indexes.get(library);
        const index = new Map();
        library.forEach((song, songIndex) => song.s.forEach(([, packed], sectionIndex) => {
            for (let offset = 0; offset < packed.length; offset += HASH_CHARS) {
                const key = packed.slice(offset, offset + HASH_CHARS);
                if (!index.has(key)) index.set(key, []);
                index.get(key).push([songIndex, sectionIndex]);
            }
        }));
        indexes.set(library, index);
        return index;
    }

    // Find the library song for these pages ({ lines }). Returns { song, sectionOf: [section
    // index or -1 per page] } or null. Most of the text must match one song, so a few shared
    // phrases ("哈利路亞", "我愛祢") never pick a song.
    function matchPages(pages, library) {
        if (!library || !library.length || !pages.length) return null;
        const index = buildIndex(library);
        const pageGrams = pages.map(page => grams(page.lines.join('')));
        const total = pageGrams.reduce((sum, list) => sum + list.length, 0);
        if (total < 12) return null;
        const songHits = new Map();
        pageGrams.forEach(list => {
            const seen = new Set();
            list.forEach(key => (index.get(key) || []).forEach(([songIndex]) => {
                const id = `${songIndex}:${key}`;
                if (seen.has(id)) return;
                seen.add(id);
                songHits.set(songIndex, (songHits.get(songIndex) || 0) + 1);
            }));
        });
        const [best, hits] = [...songHits].sort((a, b) => b[1] - a[1])[0] || [];
        // About half the grams of matching text are kept by winnowing.
        if (best === undefined || hits < 0.3 * total) return null;
        const song = library[best];
        const sectionOf = pageGrams.map(list => {
            const votes = new Map();
            list.forEach(key => (index.get(key) || []).forEach(([songIndex, sectionIndex]) => {
                if (songIndex === best) votes.set(sectionIndex, (votes.get(sectionIndex) || 0) + 1);
            }));
            const [section, count] = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] || [-1, 0];
            return count >= Math.max(2, 0.25 * list.length) ? section : -1;
        });
        // Pages outside the song (a different version, or another song in a medley): do not guess.
        const unmatched = pageGrams.reduce((sum, list, page) => sum + (sectionOf[page] < 0 ? list.length : 0), 0);
        if (unmatched > 0.2 * total) return null;
        return { song, sectionOf };
    }

    // Label pasted lyrics without section tags: each line is matched, a tag goes before each
    // section, and later copies of a section already written are dropped (EasySlides needs
    // each section once). Returns { title, text, removedRepeats } or null.
    function labelText(text, library) {
        const lines = String(text).split(/\r\n?|\n/);
        const content = lines.map((line, index) => ({ line, index })).filter(item => item.line.trim());
        const match = matchPages(content.map(item => ({ lines: [item.line] })), library);
        if (!match) return null;
        const sectionOf = [];
        match.sectionOf.forEach((value, index) => { sectionOf[index] = value >= 0 ? value : (index ? sectionOf[index - 1] : -1); });
        const firstKnown = sectionOf.find(value => value >= 0);
        // A run is one section's lines up to a blank line, so a chorus pasted twice in a row
        // shows up as a repeat.
        const runs = [];
        content.forEach((item, index) => {
            const section = sectionOf[index] >= 0 ? sectionOf[index] : firstKnown;
            const last = runs[runs.length - 1];
            const afterBlank = index > 0 && item.index > content[index - 1].index + 1;
            if (last && last.section === section && !afterBlank) last.lines.push(item.line);
            else runs.push({ section, lines: [item.line] });
        });
        const written = new Map();
        let lastSection;
        const out = [];
        let removedRepeats = 0;
        runs.forEach(run => {
            const key = normalize(run.lines.join(''));
            const earlier = written.get(run.section);
            if (earlier !== undefined && earlier.includes(key)) {
                removedRepeats++;
                return;
            }
            written.set(run.section, (earlier || '') + key);
            const label = match.song.s[run.section][0];
            // A section continued after a blank line keeps going without a second tag.
            const continues = lastSection === run.section;
            if (out.length) out.push('');
            out.push(...(continues ? [] : [label]), ...run.lines.map(line => line.trim()));
            lastSection = run.section;
        });
        return { title: match.song.t, text: out.join('\n'), removedRepeats };
    }

    return { normalize, grams, winnow, fingerprint, matchPages, labelText };
});
