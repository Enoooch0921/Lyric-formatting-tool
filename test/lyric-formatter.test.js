const test = require('node:test');
const assert = require('node:assert/strict');

const {
    parseSectionLine,
    getVisualLength,
    cleanLyricContent,
    formatLyricsText,
    classifyLyricLine,
    filterLyricsByLanguage,
    keepOddContentLines
} = require('../lyric-formatter.js');

test('preserves apostrophes inside English contractions', () => {
    assert.equal(cleanLyricContent("You're all I need"), "You're all I need");
    assert.equal(cleanLyricContent('I\u2019m Yours'), 'I\u2019m Yours');
    assert.equal(cleanLyricContent('\u201cYou\u2019re here!\u201d'), 'You\u2019re here');
});

test('keeps a short English lyric together instead of orphaning its last word', () => {
    assert.equal(
        formatLyricsText('I\u2019m standing on Your faithfulness', 13),
        'I\u2019m standing on Your faithfulness'
    );
});

test('removes punctuation that was previously missed', () => {
    assert.equal(
        cleanLyricContent('祢真偉大……永遠掌權—直到萬代！'),
        '祢真偉大 永遠掌權 直到萬代'
    );
});

test('recognizes verse numbers 1 through 8 without matching other numbers or words', () => {
    assert.deepEqual(parseSectionLine('Verse 8: 歌詞'), {
        label: '[8]',
        content: '歌詞'
    });
    assert.deepEqual(parseSectionLine('[7] 歌詞'), {
        label: '[7]',
        content: '歌詞'
    });
    assert.deepEqual(parseSectionLine('6'), {
        label: '[6]',
        content: ''
    });
    assert.deepEqual(parseSectionLine('6 第六段歌詞'), {
        label: '[6]',
        content: '第六段歌詞'
    });
    assert.equal(parseSectionLine('Verse 9'), null);
    assert.equal(parseSectionLine('[9]'), null);
    assert.equal(parseSectionLine('9'), null);
    assert.equal(parseSectionLine('v1ctory belongs to Jesus'), null);
    assert.equal(parseSectionLine('10000 Reasons'), null);
});

test('maps Pro Chorus typo variants to prechorus', () => {
    for (const input of ['Pro Chorus', 'pro-chorus', 'ProChorus', 'PRO C']) {
        assert.deepEqual(parseSectionLine(input), {
            label: '[prechorus]',
            content: ''
        });
    }

    assert.equal(formatLyricsText('Pro Chorus\n祢真偉大', 13), '[prechorus]\n祢真偉大');
});

test('formats Verse and Verse Two as EasySlides sections and preserves inline lyrics', () => {
    assert.equal(formatLyricsText('Verse\n主啊我讚美\nChorus\n哈利路亞\nVerse Two\n恩典夠用', 12),
        '[1]\n主啊我讚美\n\n[chorus]\n哈利路亞\n\n[2]\n恩典夠用');
    for (const heading of ['[Verse] 第一段', 'ＶＥＲＳＥ：第一段', 'Verse One: 第一段']) {
        assert.deepEqual(parseSectionLine(heading), { label: '[1]', content: '第一段' });
    }
    assert.deepEqual(parseSectionLine('[VERSE TWO]第二段'), { label: '[2]', content: '第二段' });
    assert.deepEqual(parseSectionLine('Verse Eight'), { label: '[8]', content: '' });
    for (const lyric of ['Verse by verse', 'Verses of love', 'Verse Nine', 'Verse twofold']) {
        assert.equal(parseSectionLine(lyric), null);
    }
});

test('classifies language conservatively', () => {
    assert.equal(classifyLyricLine('單單仰望祢'), 'chinese');
    assert.equal(classifyLyricLine('I worship You'), 'english');
    assert.equal(classifyLyricLine('Jesus 我愛祢'), 'mixed');
    assert.equal(classifyLyricLine('♪ 123'), 'neutral');
    assert.equal(classifyLyricLine('Pre Chorus'), 'section');
});

test('language filters keep section, mixed, neutral, and blank lines', () => {
    const input = [
        'Verse 8',
        '單單仰望祢',
        'I worship You',
        'Jesus 我愛祢',
        '♪',
        '',
        'Pro Chorus'
    ].join('\n');

    const chinese = filterLyricsByLanguage(input, 'chinese');
    assert.equal(chinese.text, [
        'Verse 8',
        '單單仰望祢',
        'Jesus 我愛祢',
        '♪',
        '',
        'Pro Chorus'
    ].join('\n'));
    assert.deepEqual(chinese.removedLines, [{ lineNumber: 3, text: 'I worship You' }]);
    assert.equal(chinese.ambiguousCount, 2);

    const english = filterLyricsByLanguage(input, 'english');
    assert.equal(english.text, [
        'Verse 8',
        'I worship You',
        'Jesus 我愛祢',
        '♪',
        '',
        'Pro Chorus'
    ].join('\n'));
    assert.deepEqual(english.removedLines, [{ lineNumber: 2, text: '單單仰望祢' }]);
});

test('translation removal keeps structure and drops the English under each Chinese line', () => {
    const input = [
        'Verse 1',
        '中文一',
        'English one',
        '',
        '中文二',
        'English two',
        'Chorus',
        '中文三',
        'English three'
    ].join('\n');

    const result = keepOddContentLines(input);
    assert.equal(result.mode, 'translation');
    assert.equal(result.text, [
        'Verse 1',
        '中文一',
        '',
        '中文二',
        'Chorus',
        '中文三'
    ].join('\n'));
    assert.deepEqual(result.removedLines.map(line => line.lineNumber), [3, 6, 9]);
});

test('blank lines between a line and its translation do not count as lines', () => {
    const result = keepOddContentLines('中文一\n\nEnglish one\n\n中文二\n\nEnglish two');
    assert.equal(result.text, '中文一\n\n中文二');
});

test('English that is sung stays; only the translation under each Chinese line goes', () => {
    const input = [
        '當我睜開我雙眼',
        'When I open up my eyes',
        '憂慮全都mute掉 因祢輕聲呼喚',
        'You mute all of my fears / Your whisper stills my cries',
        'You are so good, so good to me',
        '',
        '我無法停止讚美 You make all things new',
        'I cannot stop praising You / You make all things new',
        'You’re so good, so good, so good, so good to me',
        '',
        '(We sing) 哈利路亞 哈利路亞 哈利路亞',
        '(We sing) Hallelujah, hallelujah, hallelujah'
    ].join('\n');
    assert.equal(keepOddContentLines(input).text, [
        '當我睜開我雙眼',
        '憂慮全都mute掉 因祢輕聲呼喚',
        'You are so good, so good to me',
        '',
        '我無法停止讚美 You make all things new',
        'You’re so good, so good, so good, so good to me',
        '',
        '(We sing) 哈利路亞 哈利路亞 哈利路亞'
    ].join('\n'));
});

test('a sung English chorus in Chinese lyrics is not a translation', () => {
    const input = [
        '1.當向雅各的神來呼求',
        '祂的慈愛為萬代存留',
        '我需要袮此刻再來行拯救',
        '',
        '※O God my God I need You',
        'O God my God I need You now',
        'How I need You now',
        'O Rock O Rock of ages',
        'I’m standing on Your faithfulness',
        '',
        '2.當向瑪利亞的神呼求',
        '◎袮曾垂聽呼求 袮仍垂聽呼求',
        '袮永不改變 袮永不改變'
    ].join('\n');
    const result = keepOddContentLines(input);
    assert.equal(result.mode, 'translation');
    assert.deepEqual(result.removedLines, []);
    assert.equal(result.text, input);
});

test('a few Chinese lines followed by English are not enough to call lyrics translated', () => {
    const input = '中文一\n中文二\n中文三\n中文四\nSung line one\n中文五';
    assert.deepEqual(keepOddContentLines(input).removedLines, []);
});

test('lyrics with no Chinese drop every second line, not counting blank lines', () => {
    const result = keepOddContentLines('[1]\none\n\ntwo\n\nthree\n[chorus]\nfour\n\nfive');
    assert.equal(result.mode, 'alternate');
    assert.equal(result.text, '[1]\none\n\nthree\n[chorus]\nfour');
});

test('formatting clamps the configured character limit', () => {
    const input = 'one two three four five six seven eight nine ten eleven twelve';
    assert.equal(formatLyricsText(input, 2), formatLyricsText(input, 5));
    assert.equal(formatLyricsText(input, 100), formatLyricsText(input, 40));
});

test('preserve mode keeps source line and screen breaks while cleaning punctuation', () => {
    const original = '[1]\r\n光明照亮我們所行走的道路！\r\n同一頁的第二行\r\n\r\n每一天！\r\n[chorus]\r\n再唱一次';
    const expected = '[1]\n光明照亮我們所行走的道路\n同一頁的第二行\n\n每一天\n[chorus]\n再唱一次';
    assert.equal(formatLyricsText(original, 5, { preserveLineBreaks: true }), expected);
});

test('wrap mode fits unspaced Chinese lines without adding spaces to their lyrics', () => {
    const original = '生命裡的每一天有新的恩典𠀋';
    const pages = formatLyricsText(original, 5).split('\n\n');
    assert.ok(pages.length > 1);
    assert.ok(pages.every(page => getVisualLength(page) <= 10));
    assert.equal(pages.join(''), original);
});

test('keeps recognized EasySlides headings out of the displayed lyrics', () => {
    assert.equal(formatLyricsText('Intro\n引言\nChorus 2\n下一段\n[PreChorus3]\n三唱\n[Bridge 4]\n四唱\nTag\n再唱\nEnding\n末句', 13),
        '引言\n\n[chorus 2]\n下一段\n\n[prechorus 3]\n三唱\n\n[bridge 4]\n四唱\n\n[tag]\n再唱\n\n[ending]\n末句');
    assert.equal(parseSectionLine('Tag me later'), null);
    assert.equal(parseSectionLine('Ending with praise'), null);
});

test('typed shortcuts work when written directly before Chinese lyrics', () => {
    assert.equal(formatLyricsText('v1主啊我要讚美你\nc哈利路亞\nP前副歌\nb橋段\n2第二段', 13),
        '[1]\n主啊我要讚美你\n\n[chorus]\n哈利路亞\n\n[prechorus]\n前副歌\n\n[bridge]\n橋段\n\n[2]\n第二段');
    assert.equal(formatLyricsText('Come to me\nBe still', 13), 'Come to me\n\nBe still');
    // Importers stay strict so slide text such as "3天" is not mistaken for a verse tag.
    assert.equal(parseSectionLine('c哈利路亞'), null);
});

test('Chinese EasySlides labels work in the editor without eating lyrics that start with 一', () => {
    assert.equal(formatLyricsText('一、主啊\n(二)讚美\n第三段 恩典\n主歌四:平安\n副歌:哈利路亞\n前副歌\n橋段 祢是\n前奏\n結尾', 13),
        '[1]\n主啊\n\n[2]\n讚美\n\n[3]\n恩典\n\n[4]\n平安\n\n[chorus]\n哈利路亞\n\n[prechorus]\n[bridge]\n祢是\n\n[ending]');
    assert.equal(formatLyricsText('一生跟隨祢\n第一次\n副歌哈利', 13), '一生跟隨祢\n\n第一次\n\n副歌哈利');
});

test('a bilingual label pair such as Chorus then 副歌 yields one EasySlides label', () => {
    assert.equal(formatLyricsText('Chorus\n副歌\n哈利路亞\nVerse 2\n第二段\n恩典', 13), '[chorus]\n哈利路亞\n\n[2]\n恩典');
});

test('EasySlides has no intro section, so Intro and 前奏 headings are dropped', () => {
    assert.equal(formatLyricsText('Intro\n[intro]\n前奏\n[1]\n主啊', 13), '[1]\n主啊');
    assert.equal(formatLyricsText('Intro\n[intro]\n前奏\n[1]\n主啊', 13, { preserveLineBreaks: true }), '[1]\n主啊');
});

test('orphan protection keeps a short last Chinese word on the same line', () => {
    assert.equal(formatLyricsText('我要一生一世讚美祢 哈利路亞', 13), '我要一生一世讚美祢 哈利路亞');
    assert.equal(formatLyricsText('生命裡的每一天有新的恩典與慈愛', 13), '生命裡的每一天有新的恩典與慈愛');
});

test('repeat markers such as (x2), ×2, *2, 2x, (2次) and (重複) are removed', () => {
    assert.equal(formatLyricsText('哈利路亞 (x2)\n讚美歸給祢 ×2\n讚美 *2\n祢配得 2x\n榮耀 (2次)\n平安 （重複）\nChorus x2\n恩典\nx2\n阿們 X3', 13),
        '哈利路亞\n\n讚美歸給祢\n\n讚美\n\n祢配得\n\n榮耀\n\n平安\n\n[chorus]\n恩典\n\n阿們');
    assert.equal(formatLyricsText('我要讚美祢2次\n5x5 很多', 13), '我要讚美祢2次\n\n5x5 很多');
});

test('full-width and other bracketed headings become EasySlides labels', () => {
    assert.equal(formatLyricsText('【副歌】\n榮耀\n〔主歌二〕恩典\n【前副歌】x2\n平安\n(Chorus)\n「橋段」\n喜樂\n【結尾】\n阿們', 13),
        '[chorus]\n榮耀\n\n[2]\n恩典\n\n[prechorus]\n平安\n\n[chorus]\n[bridge]\n喜樂\n\n[ending]\n阿們');
    assert.equal(parseSectionLine('【副歌】').label, '[chorus]');
    assert.equal(parseSectionLine('(祢是我的力量)'), null);
    assert.equal(parseSectionLine('(C) 2020 Worship Music'), null);
    assert.equal(formatLyricsText('【註】這是註解', 13), '註 這是註解');
});

test('headings from published lyrics map to EasySlides tags', () => {
    const input = '[Verse]\n平安聖誕之夜\n\n[Chorus]\n獻上我敬拜\n\n[Rap]\n哈利路亞救主降臨\n\n[Interlude]\n\n[Outro]\n最後一句\n\nRefrain:\n再唱一次';
    assert.equal(formatLyricsText(input, 13, { preserveLineBreaks: true }),
        '[1]\n平安聖誕之夜\n\n[chorus]\n獻上我敬拜\n\n[bridge]\n哈利路亞救主降臨\n\n[ending]\n最後一句\n\n[chorus]\n再唱一次');
});
