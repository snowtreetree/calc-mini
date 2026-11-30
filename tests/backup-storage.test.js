'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cloud = require('../utils/cloud');
const bank = require('../utils/question-bank');

function scenario(t) {
    for (const name of ['store', 'backup', 'practice-session', 'rank-consent']) {
        delete require.cache[require.resolve('../utils/' + name)];
    }
    let disk, writable = true;
    global.wx = {
        getStorageSync() { return structuredClone(disk); },
        setStorageSync(key, value) {
            if (!writable) throw new Error('storage full');
            disk = structuredClone(value);
        },
    };
    const store = require('../utils/store');
    const backup = require('../utils/backup');
    const practice = require('../utils/practice-session');
    const writes = [];
    let online = false;
    let acknowledge = row => ({ [row.id]: row });
    t.mock.method(cloud, 'profile', async (action, options) => {
        if (!online) return { ok: false, code: 'OFFLINE' };
        if (action === 'backupOpen') return { ok: true, epoch: 'test', todayRows: {} };
        if (action === 'get') return { ok: true, profile: null };
        if (action === 'backupRead') return { ok: true, days: [], next: '' };
        assert.equal(action, 'backupWrite');
        writes.push(options.row.done);
        return { ok: true, date: options.row.date, rows: acknowledge(options.row) };
    });
    function finishFive() {
        const session = practice.start(bank.makeGroup('addsub', 5, 'easy'));
        for (let i = 0; i < 5; i++) practice.submit(session, { ok: true });
    }
    return { store, backup, writes, finishFive, disk: () => disk,
        online() { online = true; },
        storage(value) { writable = value; },
        setAck(fn) { acknowledge = fn; } };
}

test('本地写入和网络同时失败，五题留在会话，恢复后只补传一次', async t => {
    const s = scenario(t);
    s.store.ensureToday();
    s.storage(false);
    s.finishFive();
    await s.backup.sync();
    assert.equal(s.store.getToday().questions, 5);
    assert.deepEqual(s.store.getToday().skills.addsub, { seen: 5, right: 5 });
    assert.match(s.backup.status(), /退出前.*重试/);
    assert.equal(s.disk().days[s.store.today()].questions, 0);
    s.online();
    await s.backup.sync(true);
    assert.deepEqual(s.writes, [5]);
    assert.match(s.backup.status(), /进度已存到账号，本机记录待重试/);
    s.storage(true);
    await s.backup.sync(true);
    assert.equal(s.disk().days[s.store.today()].questions, 5);
    assert.equal(s.disk().days[s.store.today()].flowers, 5);
    assert.deepEqual(s.disk().backup.pending, {});
    assert.deepEqual(s.writes, [5]);
    assert.equal(s.backup.status(), '练习记录已存到微信账号');
});

test('成功响应缺本组记录或进度落后时保留待办，确认正确题位后才显示已保存', async t => {
    const s = scenario(t);
    s.finishFive();
    await s.backup.sync();
    s.online();
    for (const makeRows of [
        () => ({}),
        row => ({ [row.id]: { ...row, done: 2, flowers: 2, groups: 0, status: 'active' } }),
        row => ({ [row.id]: { ...row, flowers: 0 } }),
    ]) {
        s.setAck(makeRows);
        await s.backup.sync(true);
        assert.equal(Object.keys(s.store.read().backup.pending).length, 1);
        assert.doesNotMatch(s.backup.status(), /已存到/);
        assert.equal(s.store.getToday().flowers, 5);
    }
    s.setAck(row => ({ [row.id]: row }));
    await s.backup.sync(true);
    assert.deepEqual(s.store.read().backup.pending, {});
    assert.equal(s.backup.status(), '练习记录已存到微信账号');
    assert.equal(s.store.getToday().groups, 1);
});
