'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bank = require('../utils/question-bank');
const grader = require('../utils/grader');
const store = require('../utils/store');
const cloud = require('../utils/cloud');

function memoryStorage() {
    let storage;
    global.wx = {
        getStorageSync() { return storage && structuredClone(storage); },
        setStorageSync(key, value) { storage = structuredClone(value); },
        removeStorageSync() { storage = undefined; },
    };
}

function freshModules() {
    delete require.cache[require.resolve('../utils/backup')];
    delete require.cache[require.resolve('../utils/practice-session')];
    return { backup: require('../utils/backup'), practice: require('../utils/practice-session') };
}

function page(file) {
    let definition;
    global.Page = options => { definition = options; };
    delete require.cache[require.resolve(file)];
    require(file);
    return { ...definition, data: { ...definition.data }, setData(patch) { Object.assign(this.data, patch); } };
}

test('连续答错、换同类题、退出续练仍只占一个题位和一次首次作答', async t => {
    memoryStorage();
    t.mock.method(cloud, 'profile', async () => ({ ok: false, code: 'OFFLINE' }));
    const { practice, backup } = freshModules();
    let session = practice.start(bank.makeGroup('addsub', 5, 'easy'));
    const groupId = session.group.id;
    const first = session.group.questions[0];
    for (let i = 0; i < 3; i++) {
        const q = session.group.questions[session.index];
        practice.submit(session, grader.judgeNumber(q, q.answer + 1));
        practice.retry(session, i > 0);
        assert.equal(session.index, 0);
        assert.equal(session.group.questions.length, 5);
        if (i === 0) assert.equal(session.group.questions[0].id, first.id);
    }
    assert.notEqual(session.group.questions[0].expr, first.expr);
    assert.deepEqual(store.getToday().skills.addsub, { seen: 1, right: 0 });
    session = practice.resume(backup.unfinished(groupId), null);
    assert.deepEqual(session.group.questions[0], first);
    while (session.index < 5) {
        const q = session.group.questions[session.index];
        practice.submit(session, grader.judgeNumber(q, q.answer));
    }
    const day = store.getToday();
    assert.deepEqual(day.skills.addsub, { seen: 5, right: 4 });
    assert.equal(day.questions, 5);
    assert.equal(day.flowers, 5);
    assert.equal(day.groups, 1);
    assert.equal(backup.unfinished(groupId), null);
    await backup.sync();
});

test('当天查得两组已完成时，开练额度无需等待历史分页', async t => {
    memoryStorage();
    const { backup } = freshModules();
    const date = store.today();
    const rows = {};
    for (const id of ['group-first', 'group-second']) {
        rows[id] = { id, date, done: 5, length: 5, size: 5, status: 'finished', groups: 1, flowers: 5 };
    }
    const calls = [];
    let finishHistory, enterHistory;
    const historyStarted = new Promise(resolve => { enterHistory = resolve; });
    const history = new Promise(resolve => { finishHistory = resolve; });
    t.mock.method(cloud, 'profile', async (action, params) => {
        calls.push(action);
        if (action === 'backupOpen') {
            assert.equal(params.date, date);
            return { ok: true, epoch: 'epoch', todayRows: rows };
        }
        if (action === 'get') return { ok: true, profile: null };
        assert.equal(action, 'backupRead');
        enterHistory();
        return history;
    });
    const syncing = backup.sync(true);
    await historyStarted;
    await backup.prepareToday();
    assert.equal(store.canStartAnotherGroup(), false);
    assert.equal(calls.filter(action => action === 'backupOpen').length, 1);
    finishHistory({ ok: true, days: [{ date, rows }], next: '' });
    await syncing;
    assert.equal(store.getFlowerTotal(), 10);
});

test('离线时保留本机额度，旧云函数按日期补读，续练可指定一组', async t => {
    memoryStorage();
    const { backup } = freshModules();
    let online = false;
    const date = store.today();
    const row = { id: 'group-one', date, size: 10, done: 3, length: 10, flowers: 3, groups: 0,
        started: 1, status: 'active', level: 'mixed', topic: 'order', difficulty: 'medium' };
    const other = { ...row, id: 'group-two', started: 2 };
    t.mock.method(cloud, 'profile', async (action, params) => {
        if (!online) return { ok: false, code: 'OFFLINE' };
        if (action === 'backupOpen') return { ok: true, epoch: 'old' };
        assert.equal(action, 'backupRead');
        assert.ok(params.after < date && params.after);
        return { ok: true, days: [{ date, rows: { [row.id]: row, [other.id]: other } }], next: '' };
    });
    await backup.prepareToday();
    assert.equal(store.canStartAnotherGroup(), true);
    online = true;
    await backup.prepareToday();
    assert.deepEqual(backup.unfinishedToday().map(item => item.id), [other.id, row.id]);
    assert.equal(backup.unfinished().id, other.id);
    assert.equal(backup.unfinished(row.id).topic, 'order');
    assert.equal(backup.unfinished('missing'), null);
});

test('从做题、诊断返回到收工，昵称只通过“我的”里已有的家长设置保存', async t => {
    memoryStorage();
    t.mock.method(cloud, 'profile', async () => ({ ok: false, code: 'OFFLINE' }));
    const { backup } = freshModules();
    const app = { globalData: {} };
    global.getApp = () => app;
    const routes = [];
    wx.navigateTo = wx.switchTab = ({ url }) => routes.push(url);
    wx.navigateBack = () => routes.push('back');
    wx.showToast = ({ title }) => routes.push(title);
    const exercise = page('../pages/practice/practice');
    global.getCurrentPages = () => [exercise];
    await exercise.onLoad({ level: 'mixed', difficulty: 'hard', topic: 'bracket', size: '5' });
    exercise.onShow();
    const q = exercise.data.question;
    exercise.onSelect({ detail: { key: q.options.find(o => !o.correct).key } });
    exercise.submit();
    assert.equal(routes.at(-1), '/pages/diagnosis/diagnosis');
    assert.ok(!exercise.data.offerNickname);
    const diagnosis = page('../pages/diagnosis/diagnosis');
    diagnosis.onLoad();
    assert.equal(diagnosis.data.canTryVariant, true);
    const navigateBack = wx.navigateBack;
    wx.navigateBack = ({ fail }) => fail();
    diagnosis.onBack();
    assert.ok(app.globalData.session.pendingDiagnosis);
    assert.equal(app.globalData.session.group.questions[0].expr, q.expr);
    wx.navigateBack = navigateBack;
    diagnosis.onVariant();
    diagnosis.onUnload();
    exercise.onShow();
    assert.equal(exercise.data.indexText, '1 / 5');
    assert.notEqual(exercise.data.question.expr, q.expr);
    for (let i = 0; i < 5; i++) {
        exercise.onSelect({ detail: { key: exercise.data.question.options.find(o => o.correct).key } });
        exercise.submit();
    }
    assert.equal(exercise.data.finished, true);
    assert.equal(exercise.data.offerNickname, true);
    const switchTab = wx.switchTab;
    wx.switchTab = ({ fail }) => fail();
    exercise.finishPractice();
    assert.equal(app.globalData.session.index, 5);
    assert.equal(exercise.data.finished, true);
    wx.switchTab = switchTab;
    exercise.openFamilySettings();
    assert.equal(routes.at(-1), '/pages/mine/mine');
    const mine = page('../pages/mine/mine');
    mine.onShow();
    assert.equal(mine.data.editing, true);
    assert.equal(mine.data.guardAgreed, false);
    await mine.save();
    assert.equal(store.getProfile().guardianConsent, false);
    exercise.onUnload();
    mine.onUnload();
    await backup.sync();
    global.getCurrentPages = () => [diagnosis];
    diagnosis.onLoad();
    assert.equal(routes.at(-1), '/pages/index/index');
    delete global.getCurrentPages;
});

test('存档云函数按当天文档取回专项，不读取历史列表', async () => {
    const { practice: handle } = require('../cloudfunctions/profile/practice');
    const date = store.today();
    const docs = new Map([['backup_account', { epoch: 'one' }]]);
    const reads = [];
    const db = {
        collection() {
            return { doc(id) { return {
                async get() { reads.push(id); return { data: docs.get(id) }; },
                async set({ data }) { docs.set(id, data); },
            }; } };
        },
        runTransaction(callback) { return callback(db); },
    };
    const group = bank.makeGroup('mixed', 5, 'hard', 'bracket');
    const row = { id: group.id, date, started: 1, level: group.level, topic: group.topic,
        difficulty: group.difficulty, size: 5, length: 5, done: 0, groups: 0, flowers: 0, status: 'active' };
    assert.equal((await handle(db, 'account', { action: 'backupWrite', row, epoch: 'one' })).ok, true);
    reads.length = 0;
    const opened = await handle(db, 'account', { action: 'backupOpen', create: false, date });
    assert.deepEqual(reads, ['backup_account', 'day_account_one_' + date]);
    assert.deepEqual(opened.todayRows[group.id], row);
    assert.deepEqual(bank.restoreGroup(opened.todayRows[group.id]), group);
});

test('系统已确认断网时，开练直接使用本机进度', async t => {
    memoryStorage();
    wx.getNetworkType = ({ success }) => success({ networkType: 'none' });
    const calls = t.mock.method(cloud, 'profile', async () => ({ ok: false }));
    const { backup } = freshModules();
    await backup.prepareToday();
    assert.equal(calls.mock.callCount(), 0);
    assert.equal(store.canStartAnotherGroup(), true);
});

test('诊断推荐的同类题避开整组和已经换走的算式，只替换当前题位', async t => {
    memoryStorage();
    t.mock.method(cloud, 'profile', async () => ({ ok: false, code: 'OFFLINE' }));
    const { practice, backup } = freshModules();
    for (const topic of ['bracket', 'muldiv']) {
        const row = { id: 'group-v3-variant-' + topic, level: 'mixed', topic, difficulty: 'easy', size: 15 };
        const session = practice.start(bank.restoreGroup(row));
        const original = session.group.questions.slice();
        const usedBefore = new Set(original.map(q => q.expr));
        const first = original[0];
        const other = original.find((q, i) => i > 0 && q.type === first.type);
        const wrong = q => q.mode === 'step' ? grader.judgeStep(q, 'wrong') : grader.judgeNumber(q, -1);
        const forceCollision = (q, duplicate) => ({ ...wrong(q), variants: [duplicate] });
        practice.submit(session, forceCollision(first, other));
        const candidate = session.pendingDiagnosis.result.variants[0];
        assert.ok(candidate);
        assert.equal(usedBefore.has(candidate.expr), false);
        assert.equal(candidate.structureKey || candidate.type, first.structureKey || first.type);
        practice.retry(session, true);
        assert.equal(session.group.questions[0].expr, candidate.expr);
        assert.deepEqual(session.group.questions.slice(1), original.slice(1));

        practice.submit(session, { ok: true });
        practice.submit(session, forceCollision(original[1], first));
        const secondCandidate = session.pendingDiagnosis.result.variants[0];
        assert.ok(secondCandidate);
        assert.equal(usedBefore.has(secondCandidate.expr), false);
        assert.notEqual(secondCandidate.expr, candidate.expr);
    }
    await backup.sync();
});

test('旧组已用完整个简单乘法范围时，诊断保留原题重试', async t => {
    memoryStorage();
    t.mock.method(cloud, 'profile', async () => ({ ok: false, code: 'OFFLINE' }));
    const { practice, backup } = freshModules();
    const group = bank.restoreGroup({ id: 'group-v2-easy-multiply', level: 'muldiv', difficulty: 'easy', size: 15 });
    const first = bank.makeNumberQuestion('muldiv', 'easy', 'mul');
    group.questions = [first];
    for (let a = 2; a <= 5; a += 1) {
        for (let b = 2; b <= 5; b += 1) {
            const expr = a + ' × ' + b + ' =';
            if (expr !== first.expr) group.questions.push({ ...first, expr, answer: a * b });
        }
    }
    const original = group.questions.slice();
    const session = practice.start(group);
    practice.submit(session, grader.judgeNumber(first, -1));
    assert.deepEqual(session.pendingDiagnosis.result.variants, []);
    practice.retry(session, true);
    assert.deepEqual(session.group.questions, original);
    await backup.sync();
});

test('从第一题暂停也能当天续练；结束返回失败后仍能原位作答和重试', async t => {
    memoryStorage();
    t.mock.method(cloud, 'profile', async () => ({ ok: false, code: 'OFFLINE' }));
    const { backup } = freshModules();
    const app = { globalData: {} };
    global.getApp = () => app;
    let pages = 1;
    global.getCurrentPages = () => Array(pages);
    t.after(() => { delete global.getCurrentPages; });
    const routes = [];
    const notices = [];
    wx.showToast = ({ title }) => notices.push(title);
    wx.navigateBack = options => routes.push({ route: 'back', ...options });
    wx.switchTab = options => routes.push(options);

    const first = page('../pages/practice/practice');
    await first.onLoad({ level: 'addsub', size: '5' });
    const session = app.globalData.session;
    first.askEnd();
    first.onPause();
    first.onPause();
    assert.equal(routes.length, 1);
    assert.equal(routes[0].url, '/pages/index/index');
    routes[0].success();
    first.onUnload();
    const saved = backup.unfinished(session.group.id);
    assert.equal(saved.done, 0);
    app.globalData.session = null;
    pages = 2;
    const resumed = page('../pages/practice/practice');
    await resumed.onLoad({ resume: saved.id });
    assert.equal(resumed.data.question.expr, first.data.question.expr);
    resumed.askEnd();
    resumed.onEnd();
    assert.equal(routes[1].route, 'back');
    routes[1].fail();
    assert.match(notices.at(-1), /暂时没能返回/);
    assert.equal(backup.unfinished(saved.id).done, 0);
    resumed.onContinue();
    for (const key of String(resumed.data.question.answer)) resumed.onKey({ detail: { key } });
    resumed.submit();
    assert.equal(resumed.data.indexText, '2 / 5');
    resumed.askEnd();
    resumed.onEnd();
    routes[2].success();
    resumed.onUnload();
    assert.equal(app.globalData.session, null);
    assert.equal(backup.unfinished(saved.id), null);
    assert.equal(store.getToday().flowers, 1);
    await backup.sync();
});

test('旧链接直达会重新核对当天账号进度，满两组后不能开组或续练', async t => {
    memoryStorage();
    const { backup } = freshModules();
    const date = store.today();
    const active = { id: 'group-old', date, status: 'active', done: 0, length: 5,
        flowers: 0, groups: 0, started: 1, level: 'mixed', size: 5 };
    const rows = { [active.id]: active };
    t.mock.method(cloud, 'profile', async action => {
        assert.equal(action, 'backupOpen');
        return { ok: true, epoch: 'test', todayRows: rows };
    });
    await backup.prepareToday();
    assert.deepEqual(backup.unfinishedToday().map(row => row.id), [active.id]);
    for (const id of ['group-a', 'group-b']) {
        rows[id] = { ...active, id, status: 'finished', done: 5, flowers: 5, groups: 1 };
    }
    const app = { globalData: { session: null } };
    global.getApp = () => app;
    const routes = [], notices = [];
    wx.switchTab = ({ url }) => routes.push(url);
    wx.showToast = ({ title }) => notices.push(title);
    for (const options of [{}, { resume: active.id }, { resume: 'group-a' }]) {
        const exercise = page('../pages/practice/practice');
        global.getCurrentPages = () => [exercise];
        await exercise.onLoad(options);
        assert.equal(exercise.data.ready, false);
        assert.equal(app.globalData.session, null);
    }
    assert.deepEqual(routes, Array(3).fill('/pages/index/index'));
    assert.match(notices[0], /明天/);
    assert.match(notices[1], /明天/);
    assert.equal(notices[2], '这组练习已结束');
    delete global.getCurrentPages;
});

test('当天续练列表只包含可恢复的组，包括第一题；用户作答前同步满额会收工', async t => {
    memoryStorage();
    const { backup } = freshModules();
    const date = store.today();
    const active = { id: 'group-first', date, done: 0, flowers: 0, groups: 0, length: 5, size: 5,
        started: 2, level: 'addsub', difficulty: 'easy', status: 'active' };
    const other = { ...active, id: 'group-second', started: 3, done: 1, flowers: 1 };
    const ended = { ...active, id: 'group-ended', status: 'ended' };
    const full = { ...active, id: 'group-full', done: 5, flowers: 5 };
    const rows = Object.fromEntries([active, other, ended, full].map(row => [row.id, row]));
    t.mock.method(cloud, 'profile', async () => ({ ok: true, epoch: 'one', todayRows: rows }));
    await backup.prepareToday();
    const state = store.read();
    state.backup.rows['2000-01-01'] = { yesterday: { ...active, id: 'yesterday' } };
    store.write(state);
    assert.deepEqual(backup.unfinishedToday().map(row => row.id), [other.id, active.id]);
    const app = { globalData: {} };
    const exercise = page('../pages/practice/practice');
    global.getApp = () => app;
    global.getCurrentPages = () => [exercise];
    await exercise.onLoad({ resume: active.id });
    assert.equal(app.globalData.session.group.id, active.id);
    assert.equal(exercise.data.indexText, '1 / 5');
    for (const id of ['group-done-a', 'group-done-b']) {
        rows[id] = { ...full, id, groups: 1, status: 'finished' };
    }
    await backup.prepareToday(true);
    const routes = [];
    wx.switchTab = ({ url }) => routes.push(url);
    wx.showToast = () => {};
    for (const key of String(exercise.data.question.answer)) exercise.onKey({ detail: { key } });
    exercise.submit();
    assert.deepEqual(routes, ['/pages/index/index']);
    assert.equal(app.globalData.session.index, 0);
    assert.equal(store.getToday().groups, 2);
    delete global.getCurrentPages;
});
