'use strict';

/* 圈圈口算 · 云开发客户端封装
   【文案分层】家长和孩子看到的界面只讲结果与功能，不出现
   「云开发 / 云函数 / 环境 / 本机 / 部署 / 同步失败」这类实现语言。
   调用失败时资料照常保存在设备上、练习与打印完全不受影响；
   具体原因只写开发者工具控制台，供开发阶段排查。

   【重要】wx.cloud.init() 成功 ≠ 云端可用。没开通环境、没选环境、云函数没部署时，
   init 通常照样不报错，只有真正 callFunction 才会失败。因此 available() 只表示
   SDK 就绪，是否真的连上要看每次调用返回的 ok / code，不能拿它当「已上云」的证据。

   集合与权限（需在云开发控制台配置，全部读写走云函数，客户端不直连数据库）：
   - qqks_profile  资料，_id = openid；权限「仅管理端可读写」
   - qqks_rank     周榜，_id = openid + '_' + weekKey；权限「仅管理端可读写」
   - 云存储 avatars/ 头像文件：头像本来要在榜单公开，故可读；删除由云函数管理端执行。

   注意：儿童个人信息上云前必须取得监护人同意，且需在小程序后台
   发布《用户隐私保护指引》并声明头像、昵称的收集与使用目的。 */

const CONFIG = require('./config');

let initialized = false;
let lastError = '云环境未就绪';
let lastFailureCode = '';
let lastFailureMessage = '';

function init() {
    if (!wx.cloud) {
        lastError = '当前基础库不支持云开发';
        recordFailure('CLOUD_UNAVAILABLE', lastError);
        return false;
    }
    try {
        wx.cloud.init({
            env: CONFIG.cloud.env,
            traceUser: false, // 不自动记录用户访问，最小必要
        });
        initialized = true;
        return true;
    } catch (err) {
        lastError = '云环境未开通或初始化失败';
        recordFailure('CLOUD_UNAVAILABLE', lastError);
        return false;
    }
}

function available() {
    return initialized;
}

function reason() {
    return lastError;
}

/* 记录最近一次云端失败：只留控制台日志，不产生任何界面文案。成功即清空。 */
function recordFailure(code, message) {
    lastFailureCode = code || 'CLOUD_CALL_FAILED';
    lastFailureMessage = message || '';
    // 仅开发者工具控制台可见，家长与孩子端不会出现这一行
    console.warn('[圈圈口算] 云调用未成功：' + devNote(lastFailureCode)
        + (lastFailureMessage ? ' · ' + lastFailureMessage : ''));
}

function clearFailure() {
    lastFailureCode = '';
    lastFailureMessage = '';
}

function lastFailure() {
    return { code: lastFailureCode, message: lastFailureMessage };
}

/* 仅供开发者控制台排查，禁止用于任何用户可见文案 */
function devNote(code) {
    switch (code) {
        case 'CLOUD_UNAVAILABLE':
            return '云开发未开通 / 基础库不支持 / init 失败';
        case 'CLOUD_CALL_FAILED':
            return 'callFunction 失败：检查是否已选环境、profile 与 rank 是否已部署';
        case 'UPLOAD_FAILED':
            return 'uploadFile 失败：检查云存储与网络';
        case 'NO_FILE':
            return '未读到待上传头像';
        case 'NEED_GUARDIAN_CONSENT':
            return '服务端要求 guardianConsent';
        case 'NO_OPENID':
            return '云函数未取得 openid';
        case 'BAD_RESULT':
            return '云函数返回异常，确认部署的是最新版本';
        default:
            return '未知云端错误';
    }
}

/* 统一返回 { ok, ... }，不 reject，页面无需写 catch */
function call(name, action, data) {
    if (!initialized) {
        recordFailure('CLOUD_UNAVAILABLE', lastError);
        return Promise.resolve({ ok: false, code: 'CLOUD_UNAVAILABLE', message: lastError });
    }
    const payload = Object.assign({ action: action }, data || {});
    return wx.cloud.callFunction({ name: name, data: payload })
        .then(function (res) {
            const result = res && res.result;
            if (!result || result.ok !== true) {
                const code = (result && result.code) || 'BAD_RESULT';
                recordFailure(code, (result && result.message) || '');
                const failure = {
                    ok: false,
                    code: code,
                    message: (result && result.message) || '',
                };
                if (code === 'CONSENT_CHANGED' && Number.isSafeInteger(result.consentVersion)) {
                    failure.consentVersion = result.consentVersion;
                    failure.granted = result.granted === true;
                }
                return failure;
            }
            clearFailure();
            return result;
        })
        .catch(function (err) {
            const message = (err && err.errMsg) || '云函数调用失败';
            recordFailure('CLOUD_CALL_FAILED', message);
            return { ok: false, code: 'CLOUD_CALL_FAILED', message: message };
        });
}

function profile(action, data) {
    return call(CONFIG.cloud.profileFunction, action, data);
}

function rank(action, data) {
    return call(CONFIG.cloud.rankFunction, action, data);
}

/* chooseAvatar 给的是临时路径，直接传云存储；fileID 存数据库。
   不把 openid 拼进路径，避免路径泄露身份；随机名足够防撞。 */
function uploadAvatar(filePath) {
    if (!initialized) {
        recordFailure('CLOUD_UNAVAILABLE', lastError);
        return Promise.resolve({ ok: false, code: 'CLOUD_UNAVAILABLE' });
    }
    if (!filePath) {
        recordFailure('NO_FILE');
        return Promise.resolve({ ok: false, code: 'NO_FILE' });
    }
    const nonce = Math.random().toString(36).slice(2, 10);
    const cloudPath = CONFIG.cloud.avatarDir + '/' + Date.now() + '-' + nonce + '.png';
    return wx.cloud.uploadFile({ cloudPath: cloudPath, filePath: filePath })
        .then(function (res) {
            clearFailure();
            return { ok: true, fileID: res.fileID };
        })
        .catch(function (err) {
            const message = (err && err.errMsg) || '头像上传失败';
            recordFailure('UPLOAD_FAILED', message);
            return { ok: false, code: 'UPLOAD_FAILED', message: message };
        });
}

/* 云文件 ID 换成可显示的临时 https 地址（一次最多 50 个，榜单只用 20 个）。
   image 组件虽支持 cloud://，但临时 URL 在列表和不同基础库上更稳。 */
function tempUrls(fileIDs) {
    const list = (fileIDs || []).filter(function (id) {
        return typeof id === 'string' && id.indexOf('cloud://') === 0;
    });
    if (!initialized || !list.length) return Promise.resolve({});
    return wx.cloud.getTempFileURL({ fileList: list })
        .then(function (res) {
            const map = {};
            (res.fileList || []).forEach(function (item) {
                if (item.tempFileURL) map[item.fileID] = item.tempFileURL;
            });
            return map;
        })
        .catch(function () {
            return {};
        });
}

module.exports = {
    init: init,
    available: available,
    reason: reason,
    profile: profile,
    rank: rank,
    uploadAvatar: uploadAvatar,
    tempUrls: tempUrls,
    recordFailure: recordFailure,
    clearFailure: clearFailure,
    lastFailure: lastFailure,
    devNote: devNote,
};
