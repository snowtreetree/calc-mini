'use strict';

/* 云函数 rank · 小红花跨用户周榜（脱敏聚合）

   集合 qqks_rank：_id = openid + '_' + weekKey
     字段 openid / weekKey / flowers / nickname / avatarFileId / updatedAt
   权限：控制台设为「仅管理端可读写」；建议给 (weekKey, flowers) 建组合索引。

   设计要点：
   - 只接收「本周聚合花数」这一个数字，绝不接收逐题答案、错因、耗时、分数。
   - 服务端做 0..105 的上限裁剪与只增不减保护，客户端伪造超过封顶无效。
   - list 只返回 nickname / avatarFileId / flowers / rank，不把 openid 下发；
     isMe 由云函数内部比对后给布尔值。
   - 每周一自动换 weekKey，旧的周记录不参与排名，可按需定期清理。
   - 这是「轻防误报」，不是反作弊：真要防恶意刷榜需服务端逐题校验，
     与「不计时、不鼓励加量」的产品定位冲突，暂不做。 */

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database({ throwOnNotFound: false });
const COLL_RANK = 'qqks_rank';
const COLL_PROFILE = 'qqks_profile';
const WEEK_CAP = 105;   // 与 utils/config.js 的 weeklyFlowerCap 保持一致
const LIST_LIMIT = 20;

function clean(value, max) {
    return String(value === undefined || value === null ? '' : value).trim().slice(0, max);
}

function safeFlowers(value) {
    const n = Math.floor(Number(value) || 0);
    return Math.max(0, Math.min(WEEK_CAP, n));
}

/* 云函数运行环境通常是 UTC，按北京时间 UTC+8 取本周一，
   与客户端 utils/week.js（设备本地时间，国内同为 UTC+8）对齐。 */
function weekKeyNow() {
    const d = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const day = (d.getUTCDay() + 6) % 7; // 周一 = 0
    d.setUTCDate(d.getUTCDate() - day);
    return d.toISOString().slice(0, 10);
}

exports.main = async function (event) {
    const openid = cloud.getWXContext().OPENID;
    if (!openid) return { ok: false, code: 'NO_OPENID' };

    const action = event && event.action;
    const weekKey = weekKeyNow();
    const docId = openid + '_' + weekKey;

    if (action === 'report') {
        if (event.weekKey !== undefined && event.weekKey !== weekKey) return { ok: false, code: 'WEEK_CHANGED' };
        return db.runTransaction(async tx => {
            const profile = (await tx.collection(COLL_PROFILE).doc(openid).get()).data;
            if (!profile || profile.consent !== true) return { ok: false, code: 'NOT_CONSENTED' };
            if (event.consentVersion !== undefined && event.consentVersion !== (profile.consentVersion || 0)) {
                return { ok: false, code: 'CONSENT_CHANGED', granted: true, consentVersion: profile.consentVersion || 0 };
            }
            const ref = tx.collection(COLL_RANK).doc(docId);
            const old = (await ref.get()).data;
            const flowers = Math.max(safeFlowers(old && old.flowers), safeFlowers(event.flowers));
            await ref.set({ data: {
                openid, weekKey, flowers,
                nickname: clean(profile.nickname, 12) || '小朋友',
                avatarFileId: clean(profile.avatarFileId, 300),
                updatedAt: db.serverDate(),
            } });
            return { ok: true, flowers, weekKey };
        });
    }

    if (action === 'list') {
        const res = await db.collection(COLL_RANK).where({ weekKey })
            .orderBy('flowers', 'desc').limit(LIST_LIMIT).get();
        const rows = res.data;
        const list = rows.map(function (item, index) {
            return {
                rank: index + 1,
                nickname: clean(item.nickname, 12) || '小朋友',
                avatarFileId: clean(item.avatarFileId, 300),
                flowers: safeFlowers(item.flowers),
                isMe: item.openid === openid,
            };
        });
        const me = list.filter(function (item) { return item.isMe; })[0] || null;
        return {
            ok: true,
            weekKey: weekKey,
            list: list,
            myRank: me ? me.rank : 0, // 0 = 本周没进前 20，不强调名次
        };
    }

    if (action === 'withdraw' || action === 'grant') {
        const granted = action === 'grant';
        const result = await db.runTransaction(async tx => {
            const ref = tx.collection(COLL_PROFILE).doc(openid);
            const profile = (await ref.get()).data;
            let version = (profile && profile.consentVersion) || 0;
            if (granted && event.consentVersion !== version) {
                return { ok: false, code: 'CONSENT_CHANGED', granted: !!(profile && profile.consent), consentVersion: version };
            }
            const rank = tx.collection(COLL_RANK).doc(docId);
            const currentRank = !granted && (await rank.get()).data;
            if (!version || profile.consent !== granted) {
                version += 1;
                const data = { consent: granted, consentVersion: version, updatedAt: db.serverDate() };
                if (profile) await ref.update({ data });
                else await ref.set({ data });
            }
            if (currentRank) await rank.remove();
            return { ok: true, consentVersion: version };
        });
        if (!granted) {
            // 当前周已与授权一并撤下。只清理历史周，允许其他设备随后明确重新授权。
            await db.collection(COLL_RANK).where({ openid, weekKey: db.command.lt(weekKey) }).remove();
        }
        return result;
    }

    return { ok: false, code: 'UNKNOWN_ACTION' };
};
