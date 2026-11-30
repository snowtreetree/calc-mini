'use strict';

const backup = require('./backup');
const store = require('./store');

function finish(page, token) {
    if (page._entryToken !== token) return;
    page._entryToken = null;
    page.setData({ entryAction: '' });
}

function cancel(page) {
    if (page._entryToken) finish(page, page._entryToken);
}

function query(options) {
    return Object.keys(options).filter(key => options[key] !== undefined && options[key] !== '')
        .map(key => encodeURIComponent(key) + '=' + encodeURIComponent(options[key])).join('&');
}

async function open(page, action, options) {
    if (page._entryToken) return;
    const token = {};
    page._entryToken = token;
    page.setData({ entryAction: action });
    try {
        if (action === 'start') {
            await backup.prepareToday();
            if (page._entryToken !== token) return;
        }
        if (action !== 'print' && !store.canStartAnotherGroup()) {
            wx.showToast({ title: '今天已经练得够啦，明天再来', icon: 'none' });
            return;
        }
        const path = action === 'print' ? '/pages/print/print' : '/pages/practice/practice';
        await new Promise((resolve, reject) => wx.navigateTo({
            url: path + '?' + query(options), success: resolve, fail: reject,
        }));
    } catch (err) {
        if (page._entryToken === token) {
            wx.showToast({ title: '暂时没能打开，请再试一次', icon: 'none' });
        }
    } finally {
        finish(page, token);
    }
}

module.exports = {
    start(page, options) { return open(page, 'start', options); },
    resume(page, id) { return open(page, 'resume', { resume: id }); },
    print(page, options) { return open(page, 'print', options); },
    cancel,
};
