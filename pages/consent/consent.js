'use strict';

/* 08 家长授权 · 上榜确认
   监护人勾选后，把资料与授权状态写入云端 profile，
   再上报「本周聚合花数」一个数字；逐题答案 / 错因 / 耗时一律不上传。
   云端不可用时只记录本机意愿，界面不给技术性解释，练习闭环不受影响。 */

const store = require('../../utils/store');
const rankConsent = require('../../utils/rank-consent');
const backup = require('../../utils/backup');
const nav = require('../../utils/nav');

Page({
    data: {
        agreed: false,
        granted: false,
        previewName: '小朋友',
        hasProfile: false,
        cloudNote: '上榜完全自愿，随时可以退出，不会影响练习、打印和攒小红花。',
    },

    onShow() {
        this._visit = {};
        this.refresh();
        if (!this.unsubscribe) this.unsubscribe = backup.subscribe(() => this.refresh());
    },

    onHide() {
        this._visit = null;
        if (this.unsubscribe) this.unsubscribe();
        this.unsubscribe = null;
    },
    onUnload() { this.onHide(); },

    refresh() {
        const profile = store.getProfile();
        this.setData({
            granted: store.getConsent().granted,
            pending: store.getConsent().pending,
            previewName: profile.nickname || '小朋友',
            hasProfile: !!(profile.nickname || profile.avatarFileId),
        });
    },

    goBack() {
        nav.backOrHome();
    },

    toggleAgree() {
        this.setData({ agreed: !this.data.agreed });
    },

    async agree() {
        if (store.getConsent().pending === 'withdraw' || this._agreeing) return;
        if (!this.data.agreed) {
            wx.showToast({ title: '请先勾选监护人确认', icon: 'none' });
            return;
        }
        this._agreeing = true;
        const visit = this._visit;
        try {
            const done = rankConsent.request(true);
            this.refresh();
            await done;
            if (!visit || this._visit !== visit) return;
            this.refresh();
            if (store.getConsent().granted) {
                wx.navigateTo({ url: '/pages/leaderboard/leaderboard' });
            } else {
                wx.showToast({ title: store.getConsent().pending ? '等待联网确认' : '授权已更新，请重新确认', icon: 'none' });
            }
        } finally {
            this._agreeing = false;
        }
    },

    async retryWithdraw() {
        const visit = this._visit;
        await rankConsent.sync();
        if (!visit || this._visit !== visit) return;
        this.refresh();
        wx.showToast({ title: store.getConsent().pending ? '待联网确认退出' : '已退出排行榜', icon: 'none' });
    },

    decline() {
        const consent = store.getConsent();
        if (consent.granted || consent.pending === 'grant') rankConsent.request(false);
        wx.switchTab({ url: '/pages/index/index' });
    },
});
