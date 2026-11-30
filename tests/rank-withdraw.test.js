'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const store = require('../utils/store');
const cloud = require('../utils/cloud');
const consent = require('../utils/rank-consent');

function useStorage() {
    let saved;
    global.wx = {
        getStorageSync() { return structuredClone(saved); },
        setStorageSync(key, value) { saved = structuredClone(value); },
    };
}

test('弱网撤回立即停止本机上报，重启保留待办，旧授权不能覆盖撤回', async t => {
    useStorage();
    store.setConsent(true, 3);
    store.saveProfile({ nickname: '圆圆', guardianConsent: true, cloudSynced: true });
    const stub = t.mock.method(cloud, 'rank', async () => ({ ok: false }));
    assert.equal(await consent.request(false), false);
    assert.equal(store.getConsent().granted, false);
    assert.equal(store.getConsent().pending, 'withdraw');
    consent.restore(true, 3);
    assert.equal(store.getConsent().granted, false);

    delete require.cache[require.resolve('../utils/rank-consent')];
    const restarted = require('../utils/rank-consent');
    // 旧云函数只回 ok，不能据此宣布完成。
    stub.mock.mockImplementation(async () => ({ ok: true }));
    assert.equal(await restarted.sync(), false);
    stub.mock.mockImplementation(async action => {
        assert.equal(action, 'withdraw');
        return { ok: true, consentVersion: 4 };
    });
    const backup = require('../utils/backup');
    t.mock.method(cloud, 'profile', async action => action === 'get'
        ? { ok: true, profile: { nickname: '圆圆', consent: true, consentVersion: 3 } }
        : { ok: true, epoch: '' });
    await backup.sync(true);
    assert.equal(store.getConsent().pending, '');
    assert.equal(store.getConsent().version, 4);
    assert.equal(store.getConsent().granted, false);
    assert.equal(store.getProfile().nickname, '圆圆');
});

test('上榜请求飞行中撤回，迟到的成功响应不会触发上报', async t => {
    useStorage();
    let completeGrant;
    const actions = [];
    t.mock.method(cloud, 'rank', async action => {
        actions.push(action);
        if (action === 'grant') return new Promise(resolve => { completeGrant = resolve; });
        return { ok: true, consentVersion: 2 };
    });
    const joining = consent.request(true);
    const leaving = consent.request(false);
    completeGrant({ ok: true, consentVersion: 1 });
    await Promise.all([joining, leaving]);
    assert.deepEqual(actions, ['grant', 'withdraw']);
    assert.equal(store.getConsent().granted, false);
});

function loadCloudFunction(file, sdk) {
    const filename = require.resolve(file);
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.require = name => name === 'wx-server-sdk' ? sdk : Module.createRequire(filename)(name);
    loaded._compile(readFileSync(filename, 'utf8'), filename);
    return loaded.exports.main;
}

// 序列化事务模拟两种合法的提交顺序，数据库故障只注入历史清理一步。
function server() {
    const profiles = new Map([['family', { nickname: '小花', avatarFileId: '', consent: true }]]);
    const ranks = new Map();
    let failCleanup = false;
    let tail = Promise.resolve();
    function collection(name) {
        const records = name === 'qqks_profile' ? profiles : ranks;
        return {
            doc(id) { return {
                async get() { return { data: structuredClone(records.get(id)) || null }; },
                async set({ data }) { records.set(id, structuredClone(data)); },
                async update({ data }) { Object.assign(records.get(id), data); },
                async remove() { records.delete(id); },
            }; },
            where(filter) { return {
                async get() { return { data: [] }; },
                async remove() {
                    if (failCleanup) throw new Error('network unavailable');
                    for (const [id, row] of records.entries()) {
                        if (row.openid === filter.openid && row.weekKey < filter.weekKey.lt) records.delete(id);
                    }
                },
            }; },
        };
    }
    const db = {
        collection, serverDate: () => new Date(), command: { lt: value => ({ lt: value }) },
        runTransaction(run) {
            const result = tail.then(() => run({ collection }));
            tail = result.catch(() => {});
            return result;
        },
    };
    const sdk = { init() {}, database: () => db, getWXContext: () => ({ OPENID: 'family' }) };
    return {
        rank: loadCloudFunction('../cloudfunctions/rank/index', sdk),
        profile: loadCloudFunction('../cloudfunctions/profile/index', sdk),
        profiles, ranks, failCleanup(value) { failCleanup = value; },
    };
}

test('撤回清除本周与历史榜单；并发上报、改资料和旧客户端存档不能恢复授权', async () => {
    const env = server();
    env.ranks.set('previous', { openid: 'family', weekKey: '2020-01-06' });
    env.ranks.set('other', { openid: 'other', weekKey: '2020-01-06' });
    await env.rank({ action: 'report', flowers: 5 });
    const [report, result] = await Promise.all([
        env.rank({ action: 'report', flowers: 8 }),
        env.rank({ action: 'withdraw' }),
        env.profile({ action: 'save', guardianConsent: true, nickname: '新昵称', consent: true }),
    ]);
    assert.equal(report.ok, true);
    assert.equal(result.ok, true);
    assert.deepEqual([...env.ranks.keys()], ['other']);
    assert.equal(env.profiles.get('family').consent, false);
    assert.equal(env.profiles.get('family').nickname, '新昵称');
    assert.equal((await env.rank({ action: 'report', flowers: 9 })).code, 'NOT_CONSENTED');
    assert.equal((await env.rank({ action: 'grant', consentVersion: 0 })).code, 'CONSENT_CHANGED');
    assert.equal((await env.rank({ action: 'grant', consentVersion: result.consentVersion })).ok, true);
    assert.equal((await env.rank({ action: 'report', flowers: 9 })).ok, true);
});

test('历史清理中断可重试，当前周立即下榜，重试保留头像昵称', async () => {
    const env = server();
    env.ranks.set('previous', { openid: 'family', weekKey: '2020-01-06' });
    await env.rank({ action: 'report', flowers: 7 });
    env.failCleanup(true);
    await assert.rejects(env.rank({ action: 'withdraw' }), /network unavailable/);
    assert.deepEqual([...env.ranks.keys()], ['previous']);
    assert.equal(env.profiles.get('family').consent, false);
    env.failCleanup(false);
    assert.equal((await env.rank({ action: 'withdraw' })).ok, true);
    assert.equal(env.ranks.size, 0);
    assert.equal(env.profiles.get('family').nickname, '小花');
});

test('本机记录写入失败时，退出页面提示重试', async t => {
    useStorage();
    store.setConsent(true);
    global.Page = page => { global.minePage = page; };
    delete require.cache[require.resolve('../pages/mine/mine')];
    require('../pages/mine/mine');
    t.after(() => { delete global.Page; delete global.minePage; });
    const messages = [];
    wx.showToast = ({ title }) => messages.push(title);
    wx.setStorageSync = () => { throw new Error('storage unavailable'); };
    await global.minePage.withdraw.call({ refresh() {} });
    assert.deepEqual(messages, ['退出未完成，请重试']);
    assert.equal(store.getConsent().granted, true);
});
