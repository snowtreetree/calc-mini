'use strict';

const crypto = require('crypto');
const collection = 'qqks_profile';
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const keyPattern = /^(group|legacy)-[a-z0-9-]{4,80}$/;

async function optional(ref) {
    return (await ref.get()).data || null;
}

function validRow(row) {
    if (!row || !keyPattern.test(row.id) || !datePattern.test(row.date)) return false;
    const numeric = ['done', 'groups', 'flowers', 'length'];
    if (row.id.startsWith('group-') && (row.done > row.length || row.done !== row.flowers ||
        row.groups !== (row.status === 'finished' ? 1 : 0) || (row.status === 'finished' && row.done !== row.length))) return false;
    return numeric.every(key => Number.isSafeInteger(row[key]) && row[key] >= 0 && row[key] <= 1000000)
        && (!row.topic || ['addsub', 'muldiv', 'order', 'bracket'].includes(row.topic))
        && ['mixed', 'muldiv', 'addsub'].includes(row.level)
        && ['easy', 'medium', 'hard'].includes(row.difficulty)
        && [5, 10, 15].includes(row.size)
        && ['active', 'ended', 'finished'].includes(row.status)
        && Number.isFinite(row.started);
}

async function practice(db, openid, event) {
    const docs = db.collection(collection);
    const headerId = 'backup_' + openid;
    const header = docs.doc(headerId);
    const action = event.action;
    if (action === 'backupOpen') {
        let account = await optional(header);
        if (!account && (event.create === true || event.agreed === true)) {
            const epoch = crypto.randomBytes(12).toString('hex');
            await db.runTransaction(async tx => {
                const ref = tx.collection(collection).doc(headerId);
                account = await optional(ref);
                if (!account) {
                    account = { epoch };
                    await ref.set({ data: account });
                }
            });
        }
        const epoch = account ? account.epoch : '';
        if (datePattern.test(event.date)) {
            const day = epoch && await optional(docs.doc('day_' + openid + '_' + epoch + '_' + event.date));
            return { ok: true, epoch, todayRows: day ? day.rows : {} };
        }
        return { ok: true, epoch };
    }

    const account = await optional(header);
    if (!account || account.epoch !== event.epoch) return { ok: false, code: 'BACKUP_CHANGED' };
    if (action === 'backupRead') {
        // _id provides stable pagination and an indexed range private to this account.
        const prefix = 'day_' + openid + '_' + account.epoch + '_';
        const after = datePattern.test(event.after) ? event.after : '';
        const bounds = db.command.gt(prefix + after).and(db.command.lt(prefix + ':'));
        const result = await docs.where({ _id: bounds }).orderBy('_id', 'asc').limit(30).get();
        const days = result.data.map(day => ({ date: day.date, rows: day.rows }));
        return { ok: true, days, next: days.length === 30 ? days[29].date : '' };
    }
    if (action === 'backupWrite') {
        const row = event.row;
        if (!validRow(row)) return { ok: false, code: 'BAD_PROGRESS' };
        let saved;
        await db.runTransaction(async tx => {
            const coll = tx.collection(collection);
            const current = await optional(coll.doc(headerId));
            if (!current || current.epoch !== event.epoch) throw new Error('Backup changed');
            const ref = coll.doc('day_' + openid + '_' + current.epoch + '_' + row.date);
            const day = await optional(ref);
            const rows = day ? day.rows : {};
            const old = rows[row.id];
            // A checkpoint is cumulative. Delayed retries and two devices resuming
            // the same group can each credit a given position only once.
            const priority = { active: 0, ended: 1, finished: 2 };
            if (!old || row.done > old.done || (row.done === old.done &&
                (priority[row.status] > priority[old.status] || (row.status === old.status && row.length > old.length)))) {
                const safe = {};
                for (const key of ['id','date','started','level','difficulty','size','length','done','status','groups','flowers']) {
                    safe[key] = row[key];
                }
                if (row.topic) safe.topic = row.topic;
                rows[row.id] = safe;
                await ref.set({ data: { date: row.date, rows, backupOwner: openid, epoch: current.epoch } });
            }
            saved = rows;
        });
        return { ok: true, date: row.date, rows: saved };
    }
    return { ok: false, code: 'UNKNOWN_ACTION' };
}

async function clearPractice(db, openid) {
    const docs = db.collection(collection);
    const header = docs.doc('backup_' + openid);
    const old = await optional(header);
    if (old) await header.remove();
    // Also completes cleanup if a previous clear was interrupted after revocation.
    let removed;
    do {
        const res = await docs.where({ backupOwner: openid }).limit(50).get();
        await Promise.all(res.data.map(doc => docs.doc(doc._id).remove()));
        removed = res.data.length;
    } while (removed === 50);
}

module.exports = { practice, clearPractice, optional };
