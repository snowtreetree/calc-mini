'use strict';

const store = require('./store');
const cloud = require('./cloud');
const week = require('./week');

let running;
let reporting;

function markReport(state, date = store.today()) {
    const weekKey = week.weekKey();
    const consent = state.consent;
    if (!consent || !consent.granted || consent.pending || date < weekKey || date > store.today()) return false;
    const previous = state.rankReport;
    state.rankReport = { weekKey, consentVersion: consent.version || 0, revision: previous ? previous.revision + 1 : 1 };
    return true;
}

async function flushReports() {
    for (;;) {
        const state = store.read();
        const report = state.rankReport;
        if (!report) return;
        const consent = store.getConsent();
        if (!consent.granted || consent.version !== report.consentVersion || week.weekKey() !== report.weekKey) {
            delete state.rankReport;
            store.write(state);
            return;
        }
        // 先等本周进度与其他设备合并，退出账号存档的设备仅使用自己的花数。
        const backup = state.backup;
        if (backup && !backup.dismissed && Object.values(backup.pending).some(row => row.date >= report.weekKey)) return;
        const flowers = store.getWeekFlowers();
        const result = await cloud.rank('report', { weekKey: report.weekKey, consentVersion: consent.version, flowers });
        if (!result || !result.ok || result.weekKey !== report.weekKey ||
            !Number.isSafeInteger(result.flowers) || result.flowers < flowers) return;
        const latest = store.read();
        const pending = latest.rankReport;
        if (!pending) return;
        if (pending.revision !== report.revision || pending.weekKey !== report.weekKey || pending.consentVersion !== consent.version) continue;
        delete latest.rankReport;
        store.write(latest);
        return;
    }
}

function reportWeek() {
    if (!reporting) reporting = flushReports().finally(() => { reporting = null; });
    return reporting;
}

function restore(granted, version = 0) {
    const local = store.getConsent();
    if (!local.pending && version >= local.version) store.setConsent(granted, version);
}

async function flush() {
    while (store.getConsent().pending) {
        const intent = store.getConsent();
        const result = await cloud.rank(intent.pending, { consentVersion: intent.version });
        if (store.getConsent().pending !== intent.pending) continue;
        // An older function returned ok even if deletion failed. Only the new
        // protocol acknowledges that the account's consent actually changed.
        if (!result || !Number.isSafeInteger(result.consentVersion)) return false;
        const alreadyGranted = intent.pending === 'grant' && result.code === 'CONSENT_CHANGED' && result.granted;
        if (!result.ok && !alreadyGranted) {
            if (result.code === 'CONSENT_CHANGED') store.setConsent(false, result.consentVersion);
            return false;
        }
        const granted = intent.pending === 'grant';
        store.setConsent(granted, result.consentVersion);
        if (store.getConsent().pending) return false;
        if (granted) {
            const state = store.read();
            if (markReport(state)) store.write(state);
            await reportWeek();
        }
    }
    return true;
}

function sync() {
    if (!running && store.getConsent().pending) {
        running = flush().catch(() => false).finally(() => { running = null; });
    }
    return running || Promise.resolve(true);
}

function request(granted) {
    const current = store.getConsent();
    if (granted && current.pending === 'withdraw') return Promise.resolve(false);
    const intent = granted ? 'grant' : 'withdraw';
    store.setConsent(false, current.version, intent);
    if (store.getConsent().pending !== intent) return Promise.resolve(false);
    return sync();
}

module.exports = { request, sync, restore, markReport, reportWeek };
