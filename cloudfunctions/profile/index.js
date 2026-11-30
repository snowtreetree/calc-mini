'use strict';

/* 云函数 profile · 儿童资料的云端副本（头像昵称）

   集合 qqks_profile：_id = openid
     字段 nickname / avatarFileId / consent / updatedAt
   权限：控制台设为「仅管理端可读写」，客户端一律走本云函数，不直连数据库。
   avatars/ 云存储头像需可读（榜单要展示）；删除由云函数管理端执行。

   合规要点：save 强制要求 guardianConsent === true（监护人口径），
   昵称截断 12 字，头像只存 fileID 不存真实姓名等字段；
   clear 会一并删除云文件与该用户全部周榜记录，做到「撤回即删干净」。 */

const cloud = require('wx-server-sdk');
const backup = require('./practice');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database({ throwOnNotFound: false });
const COLL_PROFILE = 'qqks_profile';
const COLL_RANK = 'qqks_rank';

function clean(value, max) {
    return String(value === undefined || value === null ? '' : value).trim().slice(0, max);
}

function isCloudFile(value) {
    return typeof value === 'string' && value.indexOf('cloud://') === 0;
}

async function readProfile(openid) {
    return backup.optional(db.collection(COLL_PROFILE).doc(openid));
}

async function removeCloudFile(fileID) {
    if (!isCloudFile(fileID)) return;
    try {
        await cloud.deleteFile({ fileList: [fileID] });
    } catch (err) {
        // 文件已不存在或权限问题不阻塞主流程
    }
}

async function handle(event) {
    const openid = cloud.getWXContext().OPENID;
    if (!openid) return { ok: false, code: 'NO_OPENID' };

    const action = event && event.action;
    const ref = db.collection(COLL_PROFILE).doc(openid);

    if (['backupOpen', 'backupRead', 'backupWrite'].includes(action)) return backup.practice(db, openid, event);

    if (action === 'get') {
        const profile = await readProfile(openid);
        if (!profile) return { ok: true, profile: null };
        return {
            ok: true,
            profile: {
                nickname: clean(profile.nickname, 12),
                avatarFileId: clean(profile.avatarFileId, 300),
                consent: profile.consent === true,
                consentVersion: profile.consentVersion || 0,
            },
        };
    }

    if (action === 'save') {
        // 服务端不信任客户端的其它字段，只认监护人同意标记
        if (event.guardianConsent !== true) {
            return { ok: false, code: 'NEED_GUARDIAN_CONSENT' };
        }
        const nextFile = clean(event.avatarFileId, 300);
        const data = {
            nickname: clean(event.nickname, 12),
            avatarFileId: isCloudFile(nextFile) ? nextFile : '',
            updatedAt: db.serverDate(),
        };
        const saved = await db.runTransaction(async tx => {
            const txRef = tx.collection(COLL_PROFILE).doc(openid);
            const existing = await backup.optional(txRef);
            const consentVersion = (existing && existing.consentVersion) || 0;
            // Legacy clients sent consent together with profile edits. Once a
            // family has changed consent explicitly, only grant/withdraw owns it.
            const consent = !!(existing && existing.consent) || (!consentVersion && event.consent === true);
            const update = Object.assign({}, data, { consent, consentVersion });
            if (existing) await txRef.update({ data: update });
            else await txRef.set({ data: update });
            return { oldFile: existing && existing.avatarFileId, consent };
        });
        // 换了头像就删掉旧文件，避免云端留存孩子不用的照片
        if (saved.oldFile && saved.oldFile !== data.avatarFileId) await removeCloudFile(saved.oldFile);
        return {
            ok: true,
            profile: {
                nickname: data.nickname,
                avatarFileId: data.avatarFileId,
                consent: saved.consent,
            },
        };
    }

    if (action === 'clear' || action === 'clearAll') {
        const existing = await readProfile(openid);
        if (action === 'clearAll') await backup.clearPractice(db, openid);
        if (existing) await ref.remove();
        if (existing && existing.avatarFileId) await removeCloudFile(existing.avatarFileId);
        await db.collection(COLL_RANK).where({ openid: openid }).remove();
        return { ok: true };
    }

    return { ok: false, code: 'UNKNOWN_ACTION' };
}

// Provision the two existing app collections on a fresh environment. With no
// client owner field, private account documents are only served by functions.
let ready;
async function ensureCollections() {
    for (const name of [COLL_PROFILE, COLL_RANK]) {
        try {
            await db.collection(name).where({ _id: '__schema_probe__' }).get();
        } catch (err) {
            if (!/collection.*(not exist|not found)|DATABASE_COLLECTION_NOT_EXIST/i.test(String(err))) throw err;
            try { await db.createCollection(name); }
            catch (createErr) { if (!/already exist|DATABASE_COLLECTION_EXIST/i.test(String(createErr))) throw createErr; }
        }
    }
}
exports.main = async function (event) {
    if (!ready) ready = ensureCollections().catch(err => { ready = null; throw err; });
    await ready;
    return handle(event);
};
