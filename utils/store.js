'use strict';

/* 圈圈口算 · 本地存储
   只存聚合进度：每天题数、组数、花数、三类错因计数、掌握度，
   以及本机缓存的头像昵称（云端另有副本，见 utils/cloud.js）。
   【红线】绝不存逐题答案、选项、错因明细、耗时、真实姓名等；
   逐题数据只在内存会话里，退出即丢弃，也不上传。 */

const CONFIG = require('./config');
const week = require('./week');

const KEY = 'qqks_local_v1';
let pendingPractice;

function dateKey(date) {
    const y = date.getFullYear();
    const m = ('0' + (date.getMonth() + 1)).slice(-2);
    const d = ('0' + (date.getDate())).slice(-2);
    return y + '-' + m + '-' + d;
}

function today() {
    return dateKey(new Date());
}

function emptyState() {
    return {
        version: 1,
        days: {},
        flowerTotal: 0,
        consent: { granted: false, updatedAt: '' },
        /* 家长主动填写的资料：本机一份用于离线秒开，云端一份用于跨设备与榜单。
           avatar 是本机路径 / 临时路径，avatarFileId 是云存储 fileID；
           guardianConsent 记录家长已勾选同意，用于之后静默补传，不重复打扰。 */
        profile: {
            nickname: '',
            avatar: '',
            avatarFileId: '',
            cloudSynced: false,
            guardianConsent: false,
            updatedAt: '',
        },
    };
}

function read() {
    // 页面和同步任务分别修改自己的快照；失败的非练习写入不能污染待补写的数据。
    if (pendingPractice) return JSON.parse(JSON.stringify(pendingPractice));
    try {
        const raw = wx.getStorageSync(KEY);
        if (raw && typeof raw === 'object' && raw.days) return raw;
    } catch (err) {
        // 存储不可用时退化为内存态，不影响练习
    }
    return emptyState();
}

function write(state, keepPractice = true) {
    try {
        wx.setStorageSync(KEY, state);
        pendingPractice = null;
        return true;
    } catch (err) {
        if (keepPractice) pendingPractice = state;
        return false;
    }
}

function retryPracticeWrite() {
    return !pendingPractice || write(pendingPractice);
}

function slot(state, key) {
    if (!state.days[key]) {
        state.days[key] = {
            questions: 0,
            groups: 0,
            flowers: 0,
            cause: { addFirst: 0, bracket: 0, calc: 0, mixed: 0 },
        };
    }
    return state.days[key];
}

function ensureToday() {
    const state = read();
    const date = today();
    if (!state.days[date]) {
        slot(state, date);
        write(state);
    }
    return state;
}

function getToday() {
    return slot(ensureToday(), today());
}

function getFlowerTotal() {
    return read().flowerTotal;
}

/* 本周（周一起）攒到的花，用于周榜上报。
   本地仍是唯一计数源，云端只做脱敏聚合，不接收逐题数据。 */
function getWeekFlowers() {
    const state = ensureToday();
    const start = week.weekKey();
    const end = today();
    let total = 0;
    Object.keys(state.days).forEach(function (key) {
        if (key >= start && key <= end) {
            total += Number(state.days[key].flowers) || 0;
        }
    });
    return total;
}

/* 当天还能不能再来一组（防止榜单变成刷题榜） */
function canStartAnotherGroup() {
    return getToday().groups < CONFIG.maxGroupsPerDay;
}

/* 只存每类题的首次作答计数，不保存题目、答案或选择。 */
function recordAttempt(date, question, result, groupId, position) {
    const state = read();
    const day = slot(state, date);
    if (groupId) {
        // 每组只留最新已统计的位置。重试、换同类题或重启后续练都属于同一题位。
        if (!day.lastAttemptAt) day.lastAttemptAt = {};
        if (day.lastAttemptAt[groupId] >= position) return;
        day.lastAttemptAt[groupId] = position;
    }
    const skill = question.mode === 'step'
        ? (question.structureKey === 'bracket' ? 'bracket' : 'order')
        : (['add', 'sub'].includes(question.type) ? 'addsub' : 'muldiv');
    if (!day.skills) day.skills = {};
    if (!day.skills[skill]) day.skills[skill] = { seen: 0, right: 0 };
    day.skills[skill].seen += 1;
    if (result.ok) day.skills[skill].right += 1;
    if (result.cause) day.cause[result.cause] = (day.cause[result.cause] || 0) + 1;
    write(state);
}

function weeklySummary() {
    const state = ensureToday();
    const out = [];
    for (let i = 6; i >= 0; i -= 1) {
        const date = new Date();
        date.setDate(date.getDate() - i);
        const key = dateKey(date);
        const item = state.days[key] || { questions: 0, groups: 0, flowers: 0, cause: {} };
        out.push({
            key: key,
            label: (date.getMonth() + 1) + '.' + ('0' + date.getDate()).slice(-2),
            questions: item.questions,
            groups: item.groups,
            flowers: item.flowers,
            cause: item.cause,
            skills: item.skills || {},
        });
    }
    return out;
}

function getConsent() {
    const saved = read().consent || {};
    return {
        granted: saved.granted === true,
        version: Number.isSafeInteger(saved.version) ? saved.version : 0,
        pending: saved.pending || '',
        updatedAt: saved.updatedAt || '',
    };
}

/* 监护人授权标记（本机）。真正上榜还要云端 profile.consent 同步成功，
   两者不一致时以「未上榜」为安全默认。 */
function setConsent(granted, version = getConsent().version, pending = '') {
    const state = read();
    if (state.profileRemoval) return getConsent();
    state.consent = { granted: !!granted, version, pending, updatedAt: today() };
    write(state, false);
    return state.consent;
}

function getProfile() {
    const raw = read().profile;
    if (raw && typeof raw === 'object') {
        return {
            nickname: typeof raw.nickname === 'string' ? raw.nickname : '',
            avatar: typeof raw.avatar === 'string' ? raw.avatar : '',
            avatarFileId: typeof raw.avatarFileId === 'string' ? raw.avatarFileId : '',
            cloudSynced: raw.cloudSynced === true,
            guardianConsent: raw.guardianConsent === true,
            updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
        };
    }
    return {
        nickname: '', avatar: '', avatarFileId: '',
        cloudSynced: false, guardianConsent: false, updatedAt: '',
    };
}

function saveProfile(info) {
    const state = read();
    if (state.profileRemoval) return null;
    const previous = getProfile();
    state.profile = {
        nickname: String(info.nickname || '').trim().slice(0, 12),
        avatar: info.avatar || '',
        // 未传时保留已有 fileID，避免换昵称把云端头像弄丢
        avatarFileId: info.avatarFileId !== undefined ? info.avatarFileId : previous.avatarFileId,
        cloudSynced: info.cloudSynced !== undefined ? !!info.cloudSynced : previous.cloudSynced,
        guardianConsent: info.guardianConsent !== undefined
            ? !!info.guardianConsent : previous.guardianConsent,
        updatedAt: today(),
    };
    return write(state, false) ? state.profile : null;
}

function markCloudSynced(flag, fileId) {
    const state = read();
    if (state.profileRemoval) return null;
    const previous = getProfile();
    state.profile = {
        nickname: previous.nickname,
        avatar: previous.avatar,
        avatarFileId: fileId !== undefined ? fileId : previous.avatarFileId,
        cloudSynced: !!flag,
        guardianConsent: previous.guardianConsent,
        updatedAt: previous.updatedAt,
    };
    return write(state, false) ? state.profile : null;
}

function queueProfileRemoval() {
    const state = read();
    if (state.profileRemoval) return;
    state.profileRemoval = { avatar: getProfile().avatar };
    delete state.profile;
    delete state.consent;
    delete state.rankReport;
    write(state);
}

function removeLocalAvatar(path) {
    if (!path || !path.startsWith('wxfile://')) return;
    try {
        wx.getFileSystemManager().removeSavedFile({ filePath: path, fail() {} });
    } catch (err) {
        // 临时路径或已回收的文件无需再清理。
    }
}

function clearProfile() {
    const state = read();
    state.profile = {
        nickname: '', avatar: '', avatarFileId: '',
        cloudSynced: false, guardianConsent: false, updatedAt: '',
    };
    write(state, false);
    return state.profile;
}

/* 清空本机全部记录：练习进度、小红花、授权标记、头像昵称 */
function clearAll(profileRemoval) {
    const empty = emptyState();
    if (profileRemoval) empty.profileRemoval = profileRemoval;
    slot(empty, today());
    return write(empty);
}

module.exports = {
    today: today,
    ensureToday: ensureToday,
    getToday: getToday,
    getFlowerTotal: getFlowerTotal,
    getWeekFlowers: getWeekFlowers,
    canStartAnotherGroup: canStartAnotherGroup,
    read, write, slot, retryPracticeWrite,
    hasUnsavedPractice: () => !!pendingPractice,
    recordAttempt,
    weeklySummary: weeklySummary,
    getConsent: getConsent,
    setConsent: setConsent,
    getProfile: getProfile,
    saveProfile: saveProfile,
    markCloudSynced: markCloudSynced,
    queueProfileRemoval, removeLocalAvatar,
    clearProfile: clearProfile,
    clearAll: clearAll,
};
