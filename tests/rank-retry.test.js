'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const cloud = require('../utils/cloud');
const week = require('../utils/week');

function restart() {
    for (const path of ['../utils/store', '../utils/rank-consent', '../utils/backup']) delete require.cache[require.resolve(path)];
    return { store: require('../utils/store'), backup: require('../utils/backup'), consent: require('../utils/rank-consent') };
}

function device() {
    let saved;
    global.wx = {
        getStorageSync() { return structuredClone(saved); },
        setStorageSync(key, data) { saved = structuredClone(data); },
    };
    const modules = restart();
    modules.store.setConsent(true, 3);
    return modules;
}

function finish(backup, date, id = 'group-first') {
    backup.checkpoint({ date, started: 1, index: 5, group: {
        id, level: 'addsub', size: 5, difficulty: 'easy', questions: Array(5),
    } }, 'finished');
}

function connect(mockProfile, write) {
    mockProfile.mock.mockImplementation(async (action, params) => {
        if (action === 'backupOpen') return { ok: true, epoch: 'account', todayRows: {} };
        if (action === 'get') return { ok: true, profile: { nickname: '小花', consent: true, consentVersion: 3 } };
        if (action === 'backupRead') return { ok: true, days: [], next: '' };
        assert.equal(action, 'backupWrite');
        return write(params.row);
    });
}

test('离线完成组、重启、存档确认与榜单重试按顺序进行；榜单确认最新周花数才清队列', async t => {
    let { store, backup } = device();
    const date = store.today();
    const profile = t.mock.method(cloud, 'profile', async () => ({ ok: false }));
    const reports = [];
    let reply = () => ({ ok: false });
    t.mock.method(cloud, 'rank', async (action, payload) => {
        assert.equal(action, 'report');
        reports.push(payload);
        return reply(payload);
    });

    finish(backup, date);
    assert.equal(store.read().rankReport.weekKey, week.weekKey());
    await backup.sync();
    assert.equal(reports.length, 0);

    ({ store, backup } = restart());
    let confirmed = false;
    connect(profile, row => confirmed ? {
        ok: true, date, rows: {
            [row.id]: row,
            'group-second': { ...row, id: 'group-second', length: 5, done: 3, flowers: 3, status: 'active', groups: 0 },
        },
    } : { ok: true, date, rows: {} });
    await backup.sync(true);
    assert.equal(reports.length, 0, '空回执不能提前上榜');
    assert.equal(Object.keys(store.read().backup.pending).length, 1);

    confirmed = true;
    await backup.sync(true);
    assert.deepEqual(reports, [{ weekKey: week.weekKey(), consentVersion: 3, flowers: 8 }]);
    assert.equal(Object.keys(store.read().backup.pending).length, 0);
    assert.ok(store.read().rankReport, '榜单单独失败，保留待办');

    ({ store, backup } = restart());
    reply = payload => ({ ok: true, weekKey: payload.weekKey, flowers: 5 });
    await backup.sync(true);
    assert.ok(store.read().rankReport, '过期花数不能作为本次确认');
    reply = payload => ({ ok: true, weekKey: payload.weekKey, flowers: payload.flowers });
    await backup.sync();
    assert.equal(store.read().rankReport, undefined);
    const count = reports.length;
    await backup.sync();
    assert.equal(reports.length, count, '成功后不重复补报');
});

test('旧版本只留下待备份的完成组，也能在确认时补上本周榜单', async t => {
    const { store, backup } = device();
    const date = store.today();
    const profile = t.mock.method(cloud, 'profile', async () => ({ ok: false }));
    finish(backup, date);
    await backup.sync();
    const old = store.read();
    delete old.rankReport;
    store.write(old);

    connect(profile, row => ({ ok: true, date, rows: { [row.id]: row } }));
    const report = t.mock.method(cloud, 'rank', async (action, payload) => ({ ok: true, ...payload }));
    await restart().backup.sync(true);
    assert.equal(report.mock.callCount(), 1);
    assert.equal(report.mock.calls[0].arguments[1].flowers, 5);
    assert.equal(store.read().rankReport, undefined);
});

test('周一丢弃上周待办，家长撤回或重新授权后不重放旧授权的上报', async t => {
    const { store, consent } = device();
    const rank = t.mock.method(cloud, 'rank', () => assert.fail('不应发送上报'));
    const state = store.read();
    state.rankReport = { weekKey: '2020-01-06', consentVersion: 3, revision: 1 };
    store.write(state);
    await consent.reportWeek();
    assert.equal(store.read().rankReport, undefined);
    for (const [granted, version] of [[false, 3], [true, 5]]) {
        const local = store.read();
        local.rankReport = { weekKey: week.weekKey(), consentVersion: 3, revision: 1 };
        store.write(local);
        store.setConsent(granted, version, granted ? '' : 'withdraw');
        await consent.reportWeek();
        assert.equal(store.read().rankReport, undefined);
    }
    assert.equal(rank.mock.callCount(), 0);
});

test('跨周抵达云函数的旧上报不会写进新一周', async () => {
    const file = require.resolve('../cloudfunctions/rank');
    const loaded = new Module(file, module);
    const sdk = { init() {}, database: () => ({}), getWXContext: () => ({ OPENID: 'family' }) };
    loaded.require = name => name === 'wx-server-sdk' ? sdk : Module.createRequire(file)(name);
    loaded._compile(readFileSync(file, 'utf8'), file);
    const result = await loaded.exports.main({ action: 'report', weekKey: '2020-01-06', flowers: 5 });
    assert.deepEqual(result, { ok: false, code: 'WEEK_CHANGED' });
});

test('前一笔上报尚未返回时又完成一组，先前回执不会清掉新组待办', async t => {
    const { store, backup } = device();
    const date = store.today();
    const rows = {};
    const profile = t.mock.method(cloud, 'profile', async () => ({ ok: false }));
    connect(profile, row => {
        rows[row.id] = row;
        return { ok: true, date, rows: structuredClone(rows) };
    });
    let signal, ack;
    const firstReport = new Promise(resolve => { signal = resolve; });
    const flowers = [];
    t.mock.method(cloud, 'rank', async (action, data) => {
        flowers.push(data.flowers);
        if (flowers.length === 1) {
            signal();
            await new Promise(resolve => { ack = resolve; });
        }
        return { ok: true, ...data };
    });
    finish(backup, date);
    await firstReport;
    finish(backup, date, 'group-second');
    ack();
    await backup.sync();
    assert.deepEqual(flowers, [5, 10]);
    assert.equal(store.read().rankReport, undefined);
});

test('榜单停留期间收到补传确认后刷新，先前列表的迟到响应不会覆盖新结果', async t => {
    const backup = require('../utils/backup');
    const store = require('../utils/store');
    const cloud = require('../utils/cloud');
    let pending = true, notify, release;
    t.mock.method(store, 'read', () => ({ rankReport: pending }));
    t.mock.method(store, 'getConsent', () => ({ granted: true }));
    t.mock.method(store, 'getProfile', () => ({ nickname: '' }));
    t.mock.method(store, 'getWeekFlowers', () => 5);
    t.mock.method(store, 'getFlowerTotal', () => 5);
    t.mock.method(backup, 'sync', async () => {});
    t.mock.method(backup, 'subscribe', cb => { notify = cb; return () => { notify = null; }; });
    t.mock.method(cloud, 'tempUrls', async () => ({}));
    let requests = 0;
    t.mock.method(cloud, 'rank', async action => {
        assert.equal(action, 'list');
        if (++requests === 1) return new Promise(resolve => { release = resolve; });
        return { ok: true, list: [{ rank: 1, isMe: true, nickname: '小朋友', flowers: 5 }], myRank: 1 };
    });
    let page;
    global.Page = value => { page = value; };
    delete require.cache[require.resolve('../pages/leaderboard/leaderboard')];
    require('../pages/leaderboard/leaderboard');
    delete global.Page;
    page.setData = data => Object.assign(page.data, data);
    const loading = page.onShow();
    await new Promise(resolve => setImmediate(resolve));
    pending = false;
    notify();
    await new Promise(resolve => setImmediate(resolve));
    release({ ok: true, list: [], myRank: 0 });
    await loading;
    assert.equal(page.data.list[0].flowersText, '5 朵');
    assert.equal(page.data.reportPending, false);
    page.onHide();
    assert.equal(notify, null);
});
