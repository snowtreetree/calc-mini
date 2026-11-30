'use strict';

const store = require('./store');
const cloud = require('./cloud');
const rankConsent = require('./rank-consent');
const CONFIG = require('./config');

let running;
let requested = false;
let restore = true;
let stateLabel = '正在读取账号记录';
let clearing = false;
let accountDay;
const listeners = new Set();

function notify(label) {
    stateLabel = label;
    listeners.forEach(fn => fn());
}

function state() {
    const s = store.read();
    if (!s.backup) {
        s.backup = { epoch: '', pending: {}, rows: {} };
        const id = 'legacy-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
        // Old versions only had daily aggregates. Import each existing device once.
        Object.keys(s.days).forEach(date => {
            const d = s.days[date];
            if (!d.flowers && !d.questions && !d.groups) return;
            const row = { id, date, started: 0, level: 'mixed', difficulty: 'medium', size: 10,
                length: d.questions, done: d.questions, groups: d.groups, flowers: d.flowers, status: 'finished' };
            s.backup.rows[date] = { [id]: row };
            s.backup.pending[date + '/' + id] = row;
        });
        store.write(s);
    } else if ('agreed' in s.backup) {
        // Earlier versions kept dismissed=true even after the user enabled backup.
        if (s.backup.agreed) delete s.backup.dismissed;
        delete s.backup.agreed;
        store.write(s);
    }
    return s;
}

function newer(incoming, old) {
    if (!old) return true;
    if (incoming.done !== old.done) return incoming.done > old.done;
    const priority = { active: 0, ended: 1, finished: 2 };
    if (incoming.status !== old.status) return priority[incoming.status] > priority[old.status];
    return incoming.length > old.length;
}

function apply(s, date, incoming) {
    const rows = s.backup.rows[date] || {};
    Object.keys(incoming).forEach(id => {
        if (newer(incoming[id], rows[id])) rows[id] = incoming[id];
    });
    s.backup.rows[date] = rows;
    const day = store.slot(s, date);
    const previousFlowers = day.flowers;
    day.questions = day.groups = day.flowers = 0;
    Object.keys(rows).forEach(id => {
        const row = rows[id];
        day.questions += row.done;
        day.groups += row.groups;
        day.flowers += row.flowers;
    });
    day.flowers = Math.min(CONFIG.dailyFlowerCap, day.flowers);
    s.flowerTotal += day.flowers - previousFlowers;
}

function checkpoint(session, status) {
    const s = state();
    const g = session.group;
    const row = { id: g.id, date: session.date, started: session.started, level: g.level,
        difficulty: g.difficulty, size: g.size, length: g.questions.length, done: session.index,
        flowers: session.index, groups: status === 'finished' ? 1 : 0, status };
    if (g.topic) row.topic = g.topic;
    const key = row.date + '/' + row.id;
    const old = s.backup.rows[row.date] && s.backup.rows[row.date][row.id];
    if (!newer(row, old)) return 0;
    const before = s.flowerTotal;
    apply(s, row.date, { [row.id]: row });
    s.backup.pending[key] = row;
    store.write(s);
    if (!s.backup.dismissed) notify('正在保存练习记录');
    sync();
    return s.flowerTotal - before;
}

function unfinished(id) {
    const rows = state().backup.rows[store.today()] || {};
    return Object.values(rows).filter(row => (!id || row.id === id) && row.status === 'active' && row.done < row.length)
        .sort((a, b) => b.started - a.started)[0] || null;
}

async function call(action, data) {
    const result = await cloud.profile(action, data);
    if (!result.ok) throw new Error(result.code);
    return result;
}

// 开练与后台同步共用一次按日期读取。历史分页慢时，当天的进度仍可先使用。
function readAccountDay() {
    const s = state();
    if (s.backup.dismissed) return Promise.resolve({ epoch: '' });
    const date = store.today();
    const create = !s.backup.epoch && Object.keys(s.backup.pending).length > 0;
    if (accountDay && accountDay.date === date && (!create || accountDay.create)) return accountDay.promise;
    const request = { date, create, loading: true };
    accountDay = request;
    request.promise = (async () => {
        const opened = await call('backupOpen', { create, date });
        if (typeof opened.epoch !== 'string' || (create && !opened.epoch)) throw new Error('账号存档暂不可用');
        let rows = opened.todayRows;
        // 旧云函数只返回 epoch。已有日期索引也可以单独读取今天。
        if (opened.epoch && !rows) {
            const yesterday = new Date(Date.parse(date + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
            const page = await call('backupRead', { epoch: opened.epoch, after: yesterday });
            const day = page.days.find(item => item.date === date);
            rows = day ? day.rows : {};
        }
        if (clearing || accountDay !== request) return opened;
        let latest = state();
        if (latest.backup.epoch && latest.backup.epoch !== opened.epoch) {
            store.clearAll();
            latest = state();
        }
        if (opened.epoch) {
            latest.backup.epoch = opened.epoch;
            apply(latest, date, rows);
            store.write(latest);
            notify(stateLabel);
        }
        return opened;
    })().catch(err => {
        if (accountDay === request) accountDay = null;
        throw err;
    }).finally(() => { request.loading = false; });
    return request.promise;
}

async function prepareToday() {
    try {
        if (wx.getNetworkType && !(accountDay && !accountDay.loading && accountDay.date === store.today())) {
            const offline = await new Promise(resolve => wx.getNetworkType({
                success: res => resolve(res.networkType === 'none'),
                fail: () => resolve(false),
            }));
            if (offline) return;
        }
        await readAccountDay();
    } catch (err) {
        // 离线仍可按本机的组数和进度练习，恢复网络时由 sync(true) 对账。
    }
}

async function uploadPendingProfile() {
    const profile = store.getProfile();
    if (!profile.guardianConsent || profile.cloudSynced) return;
    let fileId = profile.avatarFileId;
    if (profile.avatar && !fileId) {
        const upload = await cloud.uploadAvatar(profile.avatar);
        if (!upload.ok) return;
        fileId = upload.fileID;
    }
    const result = await cloud.profile('save', { nickname: profile.nickname, avatarFileId: fileId,
        guardianConsent: true });
    const current = store.getProfile();
    if (!result.ok || clearing || current.nickname !== profile.nickname || current.avatar !== profile.avatar) return;
    store.markCloudSynced(true, fileId);
    if (store.getConsent().granted) cloud.rank('report', { flowers: store.getWeekFlowers() });
}

async function reconcile() {
    await rankConsent.sync();
    let s = state();
    const needsAccount = !s.backup.dismissed && Object.keys(s.backup.pending).length > 0;
    if (restore || (needsAccount && !s.backup.epoch)) {
        restore = false;
        const opened = await readAccountDay();
        const profileResult = await call('get', {});
        if (clearing) return;
        const remote = profileResult.profile;
        const local = store.getProfile();
        if (remote && (local.cloudSynced || (!local.guardianConsent && !local.nickname && !local.avatar))) {
            store.saveProfile({ nickname: remote.nickname, avatarFileId: remote.avatarFileId,
                avatar: local.avatarFileId === remote.avatarFileId ? local.avatar : '',
                cloudSynced: true, guardianConsent: true });
        }
        if (remote) rankConsent.restore(remote.consent, remote.consentVersion);
        if (!remote && local.cloudSynced) {
            store.clearProfile();
            if (!store.getConsent().pending) store.setConsent(false, 0);
        }
        if (opened.epoch) {
            let after = '';
            do {
                const page = await call('backupRead', { epoch: opened.epoch, after });
                if (clearing) return;
                s = state();
                if (s.backup.epoch !== opened.epoch) return;
                page.days.forEach(day => apply(s, day.date, day.rows));
                store.write(s);
                after = page.next;
            } while (after);
        }
    }
    await uploadPendingProfile();
    s = state();
    if (s.backup.dismissed || !s.backup.epoch) {
        notify(s.backup.dismissed ? '练习记录仅保存在这台设备' : '练习进度会自动保存');
        return;
    }
    for (const key of Object.keys(s.backup.pending)) {
        if (clearing) return;
        const row = state().backup.pending[key];
        if (!row) continue;
        const result = await call('backupWrite', { epoch: s.backup.epoch, row });
        if (clearing) return;
        const latest = state();
        if (latest.backup.epoch !== s.backup.epoch) return;
        apply(latest, result.date, result.rows);
        const pending = latest.backup.pending[key];
        if (pending && pending.done === row.done && pending.status === row.status && pending.length === row.length) {
            delete latest.backup.pending[key];
        }
        store.write(latest);
    }
    notify(Object.keys(state().backup.pending).length ? '正在保存练习记录' : '练习记录已存到微信账号');
}

function sync(reload) {
    if (clearing) return Promise.resolve();
    if (reload) {
        restore = true;
        if (!accountDay || !accountDay.loading) accountDay = null;
    }
    requested = true;
    if (!running) {
        running = Promise.resolve().then(async () => {
            do {
                requested = false;
                await reconcile();
            } while (requested && !clearing);
        }).catch(() => {
            restore = true;
            notify('暂未连上账号，点此重试');
        }).finally(() => { running = null; });
    }
    return running;
}

function enable() {
    const s = state();
    delete s.backup.dismissed;
    store.write(s);
    notify('正在保存练习记录');
    return sync(true);
}

async function clear(all) {
    if (clearing) return false;
    clearing = true;
    try {
        await running;
        await call(all ? 'clearAll' : 'clear', {});
        if (all) store.clearAll();
        else { store.clearProfile(); store.setConsent(false, 0); }
        restore = true;
        return true;
    } catch (err) {
        return false;
    } finally {
        clearing = false;
        sync(true);
    }
}

module.exports = {
    sync, enable, clear, checkpoint, unfinished, prepareToday,
    status: () => stateLabel,
    enabled: () => !state().backup.dismissed,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
