'use strict';

const CONFIG = require('../../utils/config');
const store = require('../../utils/store');
const cloud = require('../../utils/cloud');

const backup = require('../../utils/backup');
const rankConsent = require('../../utils/rank-consent');

const DEFAULT_AVATAR = '/assets/app-avatar.png';

function syncTab(page) {
    if (typeof page.getTabBar === 'function' && page.getTabBar()) {
        page.getTabBar().sync('mine');
    }
}

Page({
    data: {
        appName: CONFIG.appName,
        displayName: '还没起名字',
        avatar: DEFAULT_AVATAR,
        hasProfile: false,
        flowerTotal: 0,
        granted: false,
        editing: false,
        saving: false,
        guardAgreed: false,
        draftNickname: '',
        draftAvatar: DEFAULT_AVATAR,
        privacy: '练习题数、组数、小红花和续练位置默认随当前微信账号保存。头像和昵称由家长主动填写，用于「我的」页展示和小红花周榜，会保存在云端；不获取真实姓名、学校、位置、手机号、聊天记录。逐题答案与错因只在这台设备上计算，不上传。退出周榜后仍可恢复练习记录。清空练习记录会删除账号存档。',
    },

    onShow() {
        syncTab(this);
        this.refresh();
        if (!this.unsubscribe) this.unsubscribe = backup.subscribe(() => this.refresh());
        const app = getApp();
        if (app.globalData.openProfileEditor) {
            app.globalData.openProfileEditor = false;
            this.openEditor();
        }
    },

    onHide() { if (this.unsubscribe) this.unsubscribe(); this.unsubscribe = null; },

    openBackup() {
        if (backup.enabled()) { backup.sync(true); return; }
        backup.enable();
    },

    onUnload() {
        this.onHide();
    },

    refresh() {
        const profile = store.getProfile();
        this.setData({
            removalPending: !!store.read().profileRemoval,
            backupEnabled: backup.enabled(), backupStatus: backup.status(),
            profilePending: profile.guardianConsent && !profile.cloudSynced,
            flowerTotal: store.getFlowerTotal(),
            granted: store.getConsent().granted,
            withdrawalPending: store.getConsent().pending === 'withdraw',
            displayName: profile.nickname || '还没起名字',
            avatar: profile.avatar || DEFAULT_AVATAR,
            hasProfile: !!(profile.nickname || profile.avatar || profile.avatarFileId),
        });

        // 云端 fileID 换临时地址；编辑中不覆盖刚选的本地预览
        if (profile.avatarFileId) {
            const fileId = profile.avatarFileId;
            cloud.tempUrls([fileId]).then((map) => {
                if (map[fileId] && !this.data.editing && store.getProfile().avatarFileId === fileId) {
                    this.setData({ avatar: map[fileId] });
                }
            });
        }
    },

    retryProfile() { backup.sync(true); },

    /* ---------- 资料编辑 ---------- */
    openEditor() {
        if (this.data.saving || this.data.removalPending) return;
        const profile = store.getProfile();
        this.setData({
            editing: true,
            saving: false,
            guardAgreed: false,
            draftNickname: profile.nickname,
            draftAvatar: profile.avatar || DEFAULT_AVATAR,
        });
    },

    closeEditor() {
        this.setData({ editing: false });
    },

    toggleGuard() {
        this.setData({ guardAgreed: !this.data.guardAgreed });
    },

    onNickInput(event) {
        this.setData({ draftNickname: event.detail.value });
    },

    onNickBlur(event) {
        // type="nickname" 选择微信建议昵称后，值会在失焦时写回
        if (event.detail.value) {
            this.setData({ draftNickname: event.detail.value });
        }
    },

    onChooseAvatar(event) {
        const url = event.detail.avatarUrl;
        if (!url) return;
        wx.getFileSystemManager().saveFile({
            tempFilePath: url,
            success: (res) => {
                this.setData({ draftAvatar: res.savedFilePath });
            },
            fail: () => {
                // 落盘失败时本次仍可预览，不让家长看到技术性提示
                this.setData({ draftAvatar: url });
            },
        });
    },

    async save() {
        if (this.data.saving) return;
        if (!this.data.guardAgreed) {
            wx.showToast({ title: '请先勾选家长确认', icon: 'none' });
            return;
        }
        const nickname = String(this.data.draftNickname || '').trim();
        const localAvatar = this.data.draftAvatar === DEFAULT_AVATAR ? '' : this.data.draftAvatar;
        if (!nickname && !localAvatar) {
            wx.showToast({ title: '选个头像或起个名字吧', icon: 'none' });
            return;
        }

        const previous = store.getProfile();
        const avatarChanged = !!localAvatar && localAvatar !== previous.avatar;
        // ① 先落本机，界面立刻可用，家长不等网络
        const saved = store.saveProfile({
            nickname: nickname,
            avatar: localAvatar,
            avatarFileId: avatarChanged ? '' : previous.avatarFileId,
            cloudSynced: false,
            guardianConsent: true, // 本次已由家长勾选确认
        });
        if (!saved) {
            wx.showToast({ title: '资料未保存，请重试', icon: 'none' });
            return;
        }
        if (previous.avatar && previous.avatar !== localAvatar) {
            store.removeLocalAvatar(previous.avatar);
        }
        this.setData({ editing: false, saving: true });
        this.refresh();

        await backup.sync(true);
        const current = store.getProfile();
        this.setData({ saving: false });
        if (current.nickname === saved.nickname && current.avatar === saved.avatar && current.guardianConsent) {
            wx.showToast({ title: current.cloudSynced ? '资料已存到账号' : '资料已存本机，可重试同步', icon: 'none' });
        }
    },

    /* ---------- 原有入口 ---------- */
    clearProfile() {
        wx.showModal({
            title: '清除头像和昵称',
            content: '会清除保存的头像、昵称，并退出周榜；小红花和练习进度不受影响。',
            confirmText: '确认清除',
            success: async (res) => {
                if (!res.confirm) return;
                this.setData({ editing: false });
                const ok = await backup.clear(false);
                this.refresh();
                let title = '已清除';
                if (!ok) title = store.hasUnsavedPractice() ? '请释放空间后重试清除' : '清除尚未完成，请重试';
                wx.showToast({ title, icon: 'none' });
            },
        });
    },

    goLeaderboard() {
        wx.navigateTo({
            url: this.data.granted
                ? '/pages/leaderboard/leaderboard'
                : '/pages/consent/consent',
        });
    },

    goConsent() {
        wx.navigateTo({ url: '/pages/consent/consent' });
    },

    goPrint() {
        wx.navigateTo({ url: '/pages/print/print' });
    },

    revoke() {
        wx.showModal({
            title: '退出排行榜',
            content: '撤回后不再参与周榜，榜上的记录会删掉；头像昵称仍留在「我的」里，可在资料里单独清除。练习、打印、攒小红花都能照常用。',
            confirmText: '确认退出',
            success: (res) => {
                if (!res.confirm) return;
                this.withdraw();
            },
        });
    },

    async withdraw() {
        const done = rankConsent.request(false);
        this.refresh();
        const ok = await done;
        this.refresh();
        const title = ok ? '已退出排行榜' : (store.getConsent().pending ? '待联网确认退出' : '退出未完成，请重试');
        wx.showToast({ title, icon: 'none' });
    },

    clearData() {
        wx.showModal({
            title: '清空练习记录',
            content: '会清掉当前微信账号和这台设备的小红花、续练位置和练习进度，并删除保存的头像昵称与榜单记录，无法恢复。题纸和练习功能不受影响。',
            confirmText: '确认清空',
            success: async (res) => {
                if (!res.confirm) return;
                const removal = store.read().profileRemoval;
                const avatar = removal ? removal.avatar : store.getProfile().avatar;
                if (!await backup.clear(true)) { wx.showToast({ title: '未清空，请重试', icon: 'none' }); return; }
                store.removeLocalAvatar(avatar);
                this.refresh();
                wx.showToast({ title: '已清空', icon: 'none' });
            },
        });
    },
});
