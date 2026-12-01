'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cloud = require('../utils/cloud');

function device() {
    let disk;
    const io = { writable: true, notices: [], removed: [], routes: [] };
    global.wx = {
        getStorageSync: () => structuredClone(disk),
        setStorageSync(key, value) {
            if (!io.writable) throw new Error('storage full');
            disk = structuredClone(value);
        },
        getFileSystemManager: () => ({ removeSavedFile: ({ filePath }) => io.removed.push(filePath) }),
        showToast: ({ title }) => io.notices.push(title),
        navigateTo: ({ url }) => io.routes.push(url),
    };
    return io;
}

function restart() {
    for (const name of ['store', 'backup', 'rank-consent']) {
        delete require.cache[require.resolve('../utils/' + name)];
    }
    return { store: require('../utils/store'), backup: require('../utils/backup') };
}

function page(name) {
    let definition;
    global.Page = value => { definition = value; };
    const path = require.resolve('../pages/' + name + '/' + name);
    delete require.cache[path];
    require(path);
    delete global.Page;
    return { ...definition, data: { ...definition.data }, setData(values) { Object.assign(this.data, values); } };
}

const old = { nickname: '原昵称', avatar: 'wxfile://old', guardianConsent: true, cloudSynced: false };

test('空间不足时清除不误报或补传旧资料，恢复后保留小红花并删除头像', async t => {
    const io = device();
    const { store, backup } = restart();
    const state = store.ensureToday();
    state.flowerTotal = 3;
    store.write(state);
    store.saveProfile(old);
    store.setConsent(true, 1);
    const calls = [];
    t.mock.method(cloud, 'profile', async action => {
        calls.push(action);
        if (action === 'backupOpen') return { ok: true, epoch: '', todayRows: {} };
        if (action === 'get') return { ok: true, profile: null };
        assert.equal(action, 'clear');
        return { ok: true };
    });
    io.writable = false;
    assert.equal(await backup.clear(false), false);
    await backup.sync(true);
    assert.equal(store.getConsent().granted, false);
    assert.equal(store.getProfile().nickname, '');
    assert.ok(store.read().profileRemoval);
    assert.ok(!calls.includes('save') && !calls.includes('clear'));
    io.writable = true;
    await backup.sync(true);
    assert.equal(store.read().profileRemoval, undefined);
    assert.deepEqual(io.removed, [old.avatar]);
    assert.equal(store.getFlowerTotal(), 3);
    assert.equal(calls.filter(a => a === 'clear').length, 1);
});

test('断网时记住清除意愿，重启后云端旧资料和授权都不会恢复', async t => {
    const io = device();
    let { store, backup } = restart();
    store.saveProfile(old);
    let offline = true;
    const calls = [];
    t.mock.method(cloud, 'profile', async action => {
        calls.push(action);
        if (action === 'clear') return { ok: !offline };
        if (action === 'get') return { ok: true, profile: null };
        assert.equal(action, 'backupOpen');
        return { ok: true, epoch: '' };
    });
    assert.equal(await backup.clear(false), false);
    ({ store, backup } = restart());
    assert.ok(store.read().profileRemoval);
    await backup.sync(true);
    assert.equal(store.saveProfile(old), null);
    store.setConsent(true, 1, 'grant');
    assert.equal(store.getConsent().pending, '');
    assert.equal(store.getConsent().granted, false);
    assert.ok(!calls.includes('get') && !calls.includes('save'));
    offline = false;
    assert.equal(await backup.clear(false), true);
    assert.deepEqual(io.removed, [old.avatar]);
    assert.equal(store.getProfile().nickname, '');
});

test('云端已清除但本地确认写入失败，保留清除待办，恢复写入才能报告成功', async t => {
    const io = device();
    const { store, backup } = restart();
    store.saveProfile(old);
    let failConfirmation = true;
    t.mock.method(cloud, 'profile', async action => {
        if (action === 'clear') { io.writable = !failConfirmation; return { ok: true }; }
        if (action === 'backupOpen') return { ok: true, epoch: '' };
        assert.equal(action, 'get');
        return { ok: true, profile: null };
    });
    assert.equal(await backup.clear(false), false);
    assert.ok(store.read().profileRemoval);
    assert.deepEqual(io.removed, []);
    failConfirmation = false;
    io.writable = true;
    assert.equal(await backup.clear(false), true);
    assert.deepEqual(io.removed, [old.avatar]);
});

test('新昵称写入失败时保留草稿与原头像，重试只同步已落盘的资料', async t => {
    const io = device();
    const { store, backup } = restart();
    store.saveProfile({ ...old, cloudSynced: true });
    const sync = t.mock.method(backup, 'sync', async () => store.markCloudSynced(true, 'cloud://new'));
    const mine = page('mine');
    mine.openEditor();
    mine.setData({ draftNickname: '新昵称', draftAvatar: 'wxfile://new', guardAgreed: true });
    io.writable = false;
    await mine.save();
    assert.match(io.notices.at(-1), /未保存/);
    assert.equal(sync.mock.callCount(), 0);
    assert.equal(mine.data.editing, true);
    assert.equal(mine.data.draftNickname, '新昵称');
    assert.equal(store.getProfile().nickname, old.nickname);
    assert.equal(store.getProfile().avatar, old.avatar);
    assert.deepEqual(io.removed, []);
    io.writable = true;
    await mine.save();
    assert.equal(sync.mock.callCount(), 1);
    assert.equal(store.getProfile().nickname, '新昵称');
    assert.deepEqual(io.removed, [old.avatar]);
    assert.match(io.notices.at(-1), /已存到账号/);
});

test('换头像后先到的新图保留，清空后迟到的旧图不再覆盖默认图', async t => {
    device();
    const { store } = restart();
    const requests = [];
    t.mock.method(cloud, 'tempUrls', ([id]) => new Promise(resolve => {
        requests.push(() => resolve({ [id]: id + '/preview' }));
    }));
    const mine = page('mine');
    store.saveProfile({ ...old, avatarFileId: 'cloud://one' });
    mine.refresh();
    store.saveProfile({ ...old, avatarFileId: 'cloud://two' });
    mine.refresh();
    requests[1]();
    requests[0]();
    await Promise.resolve();
    assert.equal(mine.data.avatar, 'cloud://two/preview');
    mine.refresh();
    store.clearProfile();
    mine.refresh();
    requests[2]();
    await Promise.resolve();
    assert.equal(mine.data.avatar, '/assets/app-avatar.png');
});

test('监护人授权保留，只有全程停留在授权页才跳转周榜', async t => {
    const io = device();
    const { store } = restart();
    const consent = require('../utils/rank-consent');
    let complete;
    t.mock.method(consent, 'request', () => new Promise(resolve => {
        complete = () => { store.setConsent(true, 1); resolve(true); };
    }));
    for (const mode of ['unload', 'return', 'stay']) {
        const screen = page('consent');
        screen.onShow();
        screen.toggleAgree();
        const waiting = screen.agree();
        if (mode === 'unload') screen.onUnload();
        if (mode === 'return') { screen.onHide(); screen.onShow(); }
        complete();
        await waiting;
        assert.equal(store.getConsent().granted, true);
        assert.equal(io.routes.length, mode === 'stay' ? 1 : 0);
        screen.onUnload();
    }
});

test('旧资料正在上传时点清除，等在途写入结束后再清云端', async t => {
    device();
    const { store, backup } = restart();
    store.saveProfile({ nickname: '待传昵称', guardianConsent: true, cloudSynced: false });
    const writes = [];
    let started, finishUpload;
    let remote = null;
    const uploading = new Promise(resolve => { started = resolve; });
    t.mock.method(cloud, 'profile', async (action, params) => {
        if (action === 'backupOpen') return { ok: true, epoch: '' };
        if (action === 'get') return { ok: true, profile: remote };
        if (action === 'save') {
            await new Promise(resolve => { finishUpload = resolve; started(); });
            remote = { nickname: params.nickname };
        } else {
            assert.equal(action, 'clear');
            remote = null;
        }
        writes.push(action);
        return { ok: true };
    });
    const syncing = backup.sync(true);
    await uploading;
    const clearing = backup.clear(false);
    assert.ok(store.read().profileRemoval);
    finishUpload();
    assert.equal(await clearing, true);
    await syncing;
    assert.equal(remote, null);
    assert.deepEqual(writes, ['save', 'clear']);
    assert.equal(store.getProfile().nickname, '');
});
