'use strict';

const store = require('./store');
const cloud = require('./cloud');

let running;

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
        if (granted) await cloud.rank('report', { flowers: store.getWeekFlowers() });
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

module.exports = { request, sync, restore };
