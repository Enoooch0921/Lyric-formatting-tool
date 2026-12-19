(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.DocLyricImporter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    // Reads the main text of a legacy Word 97–2003 .doc file (Word Binary Format).
    // Only the document body is read: headers, footnotes, comments and text boxes are skipped.
    const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    const MAX_BYTES = 50 * 1024 * 1024;
    const ANSI = typeof TextDecoder === 'function' ? new TextDecoder('windows-1252') : null;

    function isLegacyDoc(bytes) {
        return SIGNATURE.every((value, index) => bytes[index] === value);
    }

    function readPieces(table, fcClx, lcbClx, malformed) {
        const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
        let offset = fcClx;
        const end = fcClx + lcbClx;
        if (end > table.length) throw malformed();
        // Skip Prc entries (formatting) until the piece table (Pcdt) starts.
        while (offset < end && table[offset] === 0x01) offset += 3 + view.getUint16(offset + 1, true);
        if (table[offset] !== 0x02) throw malformed();
        const lcb = view.getUint32(offset + 1, true);
        const start = offset + 5;
        if (start + lcb > table.length || (lcb - 4) % 12) throw malformed();
        const count = (lcb - 4) / 12;
        const pieces = [];
        for (let index = 0; index < count; index++) {
            const cpStart = view.getUint32(start + index * 4, true);
            const cpEnd = view.getUint32(start + (index + 1) * 4, true);
            const fcValue = view.getUint32(start + (count + 1) * 4 + index * 8 + 2, true);
            const compressed = Boolean(fcValue & 0x40000000);
            const fc = fcValue & 0x3fffffff;
            pieces.push({ cpStart, cpEnd, compressed, fc: compressed ? fc / 2 : fc });
        }
        return pieces;
    }

    function pieceText(wordDocument, piece) {
        const length = piece.cpEnd - piece.cpStart;
        if (piece.compressed) {
            const bytes = wordDocument.subarray(piece.fc, piece.fc + length);
            return ANSI ? ANSI.decode(bytes) : String.fromCharCode(...bytes);
        }
        const bytes = wordDocument.subarray(piece.fc, piece.fc + length * 2);
        let text = '';
        for (let index = 0; index + 1 < bytes.length; index += 2) text += String.fromCharCode(bytes[index] | (bytes[index + 1] << 8));
        return text;
    }

    // Keep a field's displayed result and drop its instructions (0x13 code 0x14 result 0x15).
    function removeFieldCodes(text) {
        let output = '';
        const stack = [];
        for (const character of text) {
            if (character === '\u0013') stack.push(true);
            else if (character === '\u0014') { if (stack.length) stack[stack.length - 1] = false; }
            else if (character === '\u0015') stack.pop();
            else if (!stack.length || !stack[stack.length - 1]) output += character;
        }
        return output;
    }

    function parseDocBytes(input, explicitCfb) {
        const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
        if (bytes.byteLength > MAX_BYTES) throw new Error('DOC 超過 50 MB，請拆分檔案後再試。');
        if (!isLegacyDoc(bytes)) throw new Error('檔案不是有效的舊版 Word DOC。請用 Word 另存為 DOCX 後再試。');
        const cfbApi = explicitCfb || root.CFB || (typeof require === 'function' && require('./vendor/cfb-1.2.2.min.js'));
        const malformed = () => new Error('DOC 結構損壞或使用不支援的格式，請用 Word 另存為 DOCX 後再試。');
        let cfb;
        try { cfb = cfbApi.read(bytes, { type: 'array' }); }
        catch (_error) { throw new Error('無法讀取 DOC，檔案可能損壞。請用 Word 另存為 DOCX。'); }
        const stream = name => {
            const entry = cfbApi.find(cfb, name);
            return entry?.content ? Uint8Array.from(entry.content) : null;
        };
        const wordDocument = stream('WordDocument');
        if (!wordDocument || wordDocument.length < 0x200) throw malformed();
        const view = new DataView(wordDocument.buffer, wordDocument.byteOffset, wordDocument.byteLength);
        if (view.getUint16(0, true) !== 0xa5ec) throw malformed();
        const flags = view.getUint16(0x0a, true);
        if (flags & 0x0100) throw new Error('這份 DOC 有密碼保護，請在 Word 解除保護並另存為 DOCX。');
        const table = stream(flags & 0x0200 ? '1Table' : '0Table');
        if (!table) throw malformed();

        // FIB: base (32 bytes), fibRgW, fibRgLw, then the FC/LCB pairs.
        const csw = view.getUint16(32, true);
        const lwStart = 34 + csw * 2;
        const cslw = view.getUint16(lwStart, true);
        const ccpText = view.getUint32(lwStart + 2 + 3 * 4, true);
        const fcLcbStart = lwStart + 2 + cslw * 4 + 2;
        const fcClx = view.getUint32(fcLcbStart + 33 * 8, true);
        const lcbClx = view.getUint32(fcLcbStart + 33 * 8 + 4, true);
        if (!lcbClx) throw malformed();

        let text = '';
        for (const piece of readPieces(table, fcClx, lcbClx, malformed)) {
            if (piece.cpStart >= ccpText) break;
            const part = pieceText(wordDocument, piece);
            text += part.slice(0, Math.max(0, ccpText - piece.cpStart));
        }
        text = removeFieldCodes(text)
            .replace(/\u0007/g, '\r')            // table cell and row ends
            .replace(/[\u0001\u0008]/g, '');     // pictures and drawn objects

        const warnings = new Set();
        if (/[\u0001\u0008]/.test(text)) warnings.add('圖片與文字方塊未匯入，請核對是否有遺漏歌詞。');
        const paragraphs = [];
        let pageBreakBefore = false;
        for (const raw of text.split('\r')) {
            const hasPageBreak = raw.includes('\u000c');
            const lines = raw.split(/[\u000b\u000c]/)
                .map(line => line.replace(/[\t\u00a0\u001e\u001f ]+/g, ' ').replace(/[\u0000-\u0008\u000e-\u001f]/g, '').trim());
            paragraphs.push({
                index: paragraphs.length + 1,
                lines,
                text: lines.join('\n').trim(),
                fontSize: 0,
                isHeading: false,
                pageBreakBefore,
                hasPageBreak
            });
            pageBreakBefore = hasPageBreak;
        }
        while (paragraphs.length && !paragraphs[paragraphs.length - 1].text) paragraphs.pop();
        if (!paragraphs.some(paragraph => paragraph.text)) {
            throw new Error('DOC 裡找不到可匯入的文字。圖片或掃描歌詞目前不支援。');
        }
        return { paragraphs, warnings: [...warnings] };
    }

    async function parseDocFile(file) {
        if (!file) throw new Error('請選擇 Word DOC 檔案。');
        if (file.size > MAX_BYTES) throw new Error('DOC 超過 50 MB，請拆分檔案後再試。');
        return parseDocBytes(await file.arrayBuffer());
    }

    return { parseDocBytes, parseDocFile };
});
