'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const backup = require('../utils/backup');
const store = require('../utils/store');
const bank = require('../utils/question-bank');

function loadPage(file) {
    let definition;
    global.Page = options => { definition = options; };
    delete require.cache[require.resolve(file)];
    require(file);
    delete global.Page;
    return Object.assign({}, definition, {
        data: { ...definition.data },
        setData(values) { Object.assign(this.data, values); },
    });
}

function device() {
    const links = [];
    const notices = [];
    global.wx = {
        navigateTo({ url, success }) {
            links.push(new URL(url, 'https://example.test'));
            success();
        },
        showToast({ title }) { notices.push(title); },
    };
    return { links, notices };
}

function event(data) {
    return { currentTarget: { dataset: data } };
}

function week(skills, questions = 0) {
    return Array.from({ length: 7 }, (_, i) => ({
        key: 'day-' + i, label: String(i), questions: i === 6 ? questions : 0,
        groups: 0, flowers: 0, cause: {}, skills: i === 6 ? skills : {},
    }));
}

test('首页按刚选的关卡新开，可独立恢复指定组，打印题纸沿用关卡', async t => {
    const { links } = device();
    const home = loadPage('../pages/index/index');
    const saved = { id: 'old+group', level: 'mixed', done: 3, length: 10 };
    t.mock.method(backup, 'unfinishedToday', () => [saved]);
    t.mock.method(backup, 'unfinished', () => saved);
    let ready;
    const prepare = t.mock.method(backup, 'prepareToday', async () => {});
    t.mock.method(store, 'canStartAnotherGroup', () => true);
    home.refresh();
    assert.deepEqual(home.data.resumeGroups, [{ id: saved.id, label: '混合 · 中等', progress: '第 4 / 10 题' }]);
    await home.resumePractice(event({ id: saved.id }));
    assert.equal(links[0].searchParams.get('resume'), saved.id);
    assert.equal(prepare.mock.callCount(), 1);

    home.selectDifficulty(event({ key: 'hard' }));
    home.selectLevel(event({ key: 'addsub' }));
    home.selectSize(event({ size: '5' }));
    assert.equal(home.data.difficultyNote, bank.difficultyNote('addsub', 'hard'));
    prepare.mock.mockImplementation(() => new Promise(resolve => { ready = resolve; }));
    const starting = home.startPractice();
    await home.startPractice();
    assert.equal(prepare.mock.callCount(), 2);
    assert.equal(home.data.entryAction, 'start');
    assert.equal(links.length, 1);
    ready();
    await starting;
    assert.equal(home.data.entryAction, '');
    assert.deepEqual(Object.fromEntries(links[1].searchParams), { level: 'addsub', difficulty: 'hard', size: '5' });

    await home.goPrint();
    const print = loadPage('../pages/print/print');
    print.onLoad(Object.fromEntries(links[2].searchParams));
    assert.equal(print.data.scopeLabel, '加减');
    assert.equal(print.data.difficultyLabel, '复杂');
    assert.equal(print.data.questions.length, 12);
    assert.ok(print.data.questions.every(q => /^\d+ [−+] \d+$/.test(q.text)));
    assert.doesNotMatch(print.data.tipText, /括号/);
});

test('首页和报告共用开组限额，页面离开后不会迟到跳转，失败后可重试', async t => {
    const { links, notices } = device();
    const home = loadPage('../pages/index/index');
    const report = loadPage('../pages/report/report');
    const prepare = t.mock.method(backup, 'prepareToday', async () => {});
    const quota = t.mock.method(store, 'canStartAnotherGroup', () => false);
    t.mock.method(backup, 'unfinished', () => ({ id: 'unfinished-group' }));
    await home.startPractice();
    await home.resumePractice(event({ id: 'unfinished-group' }));
    await report.startTopic(event({ key: 'order' }));
    assert.equal(prepare.mock.callCount(), 3);
    assert.equal(home.data.dayComplete, true);
    assert.equal(report.data.dayComplete, true);
    assert.ok(notices.every(title => title.includes('明天')));
    assert.equal(links.length, 0);

    let release;
    prepare.mock.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const pending = home.startPractice();
    home.onHide();
    release();
    await pending;
    assert.equal(links.length, 0);
    assert.equal(home.data.entryAction, '');

    prepare.mock.mockImplementation(async () => {});
    quota.mock.mockImplementation(() => true);
    const navigate = wx.navigateTo;
    wx.navigateTo = ({ fail }) => fail(new Error('navigation'));
    await home.startPractice();
    assert.match(notices.at(-1), /再试/);
    assert.equal(home.data.entryAction, '');
    wx.navigateTo = navigate;
    await home.startPractice();
    assert.equal(links.length, 1);
});

test('低样本和全对时只列事实；达到门槛后展开失误占比最高的题型', t => {
    device();
    const report = loadPage('../pages/report/report');
    const data = t.mock.method(store, 'weeklySummary', () => week({}));
    report.refresh();
    assert.deepEqual(report.data.items, []);
    assert.equal(report.data.focusKey, '');
    data.mock.mockImplementation(() => week({ bracket: { seen: 2, right: 0 }, addsub: { seen: 12, right: 12 } }));
    report.refresh();
    assert.equal(report.data.items.length, 2);
    assert.equal(report.data.focusKey, '');
    data.mock.mockImplementation(() => week({ bracket: { seen: 3, right: 1 }, muldiv: { seen: 20, right: 17 } }));
    report.refresh();
    assert.equal(report.data.focusKey, 'bracket');
    assert.equal(report.data.expandedKey, 'bracket');
    report.toggleTopic(event({ key: 'muldiv' }));
    report.refresh();
    assert.equal(report.data.expandedKey, 'muldiv');
});

test('报告中四类专项传入实际题库，纸面预览与两张导出标题沿用对应专项', async t => {
    const { links } = device();
    const report = loadPage('../pages/report/report');
    const print = loadPage('../pages/print/print');
    t.mock.method(backup, 'prepareToday', async () => {});
    t.mock.method(store, 'canStartAnotherGroup', () => true);
    for (const [topic, level, expected] of [
        ['addsub', 'addsub', /^\d+ [−+] \d+$/],
        ['muldiv', 'muldiv', /^\d+ [×÷] \d+$/],
        ['order', 'mixed', /^\d+ [×÷+−] \d+ [×÷+−] \d+$/],
        ['bracket', 'mixed', /\(.+\)/],
    ]) {
        const difficulty = topic === 'bracket' ? 'hard' : 'medium';
        await report.startTopic(event({ key: topic }));
        assert.deepEqual(Object.fromEntries(links.at(-1).searchParams), { level, size: '5', topic, difficulty });
        await report.printTopic(event({ key: topic }));
        print.onLoad(Object.fromEntries(links.at(-1).searchParams));
        assert.equal(print.data.questions.length, 12);
        assert.ok(print.data.questions.every(q => expected.test(q.text)), topic);
        assert.match(print.data.scopeLabel, /专项$/);
        for (const kind of ['questions', 'answers']) {
            const texts = [];
            const ctx = new Proxy({ fillText: value => texts.push(value), measureText: () => ({ width: 50 }) },
                { get: (target, key) => target[key] || (() => {}) });
            print.draw(ctx, 794, 1123, kind);
            assert.ok(texts.some(text => text.includes(print.data.scopeLabel)), kind);
        }
    }
    print.onLoad({});
    assert.equal(print.data.scopeLabel, '综合');
    assert.equal(print.data.questions.length, 12);
    assert.equal(print.data.difficultyLabel, '中等');
});

test('首页展开多组后按 ID 续练，账号同步结束该组后刷新并留在首页', async t => {
    const { links, notices } = device();
    const home = loadPage('../pages/index/index');
    const older = { id: 'older', done: 0, length: 5, level: 'addsub', difficulty: 'easy' };
    const recent = { id: 'recent', done: 2, length: 10, level: 'mixed', topic: 'order', difficulty: 'hard' };
    let rows = [recent, older];
    t.mock.method(backup, 'unfinishedToday', () => rows);
    t.mock.method(backup, 'unfinished', id => rows.find(row => row.id === id));
    t.mock.method(store, 'canStartAnotherGroup', () => true);
    const prepare = t.mock.method(backup, 'prepareToday', async () => {});
    home.onShow();
    assert.equal(home.data.expanded, false);
    assert.deepEqual(home.data.resumeGroups.map(row => row.progress), ['第 3 / 10 题', '第 1 / 5 题']);
    assert.match(home.data.resumeGroups[0].label, /专项 · 复杂/);
    home.toggleGroups();
    assert.equal(home.data.expanded, true);
    await home.resumePractice(event({ id: older.id }));
    assert.equal(links[0].searchParams.get('resume'), older.id);
    prepare.mock.mockImplementation(async refresh => {
        assert.equal(refresh, true);
        rows = [recent];
    });
    await home.resumePractice(event({ id: older.id }));
    assert.equal(links.length, 1);
    assert.equal(notices.at(-1), '这组练习已结束');
    assert.deepEqual(home.data.resumeGroups.map(row => row.id), [recent.id]);
    assert.equal(home.data.expanded, false);
    home.onHide();
});

test('逐日报告分别展示首次答错、同步汇总和空日期，刷新保留所选日期和周样本', t => {
    device();
    const report = loadPage('../pages/report/report');
    const days = week({ addsub: { seen: 2, right: 2 } }, 2);
    Object.assign(days[1], { skills: { order: { seen: 2, right: 0 } }, cause: { addFirst: 1, mixed: 1 } });
    Object.assign(days[2], { questions: 5, flowers: 5, groups: 1 });
    t.mock.method(store, 'weeklySummary', () => days);
    report.refresh();
    assert.equal(report.data.selectedKey, 'day-6');
    assert.equal(report.data.days.length, 7);
    const weeklyItems = report.data.items;
    report.selectDay(event({ key: 'day-1' }));
    assert.match(report.data.dayNote, /还没有完成第一题/);
    assert.equal(report.data.notice.hasNotice, true);
    assert.match(report.data.notice.title, /1 题先算了加法或减法.*1 题把两块凑在一起了/);
    days[6].questions++;
    report.refresh();
    assert.equal(report.data.selectedKey, 'day-1');
    assert.equal(report.data.total, 8);
    assert.deepEqual(report.data.items, weeklyItems);
    report.selectDay(event({ key: 'day-2' }));
    assert.match(report.data.dayNote, /这台设备没有/);
    assert.match(report.data.dayStats, /1 组.*5 朵/);
    assert.equal(report.data.notice.hasNotice, false);
    report.selectDay(event({ key: 'day-0' }));
    assert.match(report.data.dayNote, /暂无作答记录/);
    days.shift();
    days.push({ ...days[0], key: 'day-7' });
    report.refresh();
    assert.equal(report.data.selectedKey, 'day-7');

    report.selectDay(event({ key: 'day-1' }));
    const app = { globalData: {} };
    global.getApp = () => app;
    wx.switchTab = ({ url }) => assert.equal(url, '/pages/report/report');
    loadPage('../pages/index/index').openTodayReport();
    report.onShow();
    assert.equal(report.data.selectedKey, 'day-7');
    assert.equal(app.globalData.showTodayReport, false);
    report.onHide();
});
