'use strict';

/* 01 分步作答 / 09 数字作答 / 10 结束确认 / 一组完成态
   本页不挂底部导航。逐题答案与错因只在内存会话里，退出即丢弃。 */

const CONFIG = require('../../utils/config');
const bank = require('../../utils/question-bank');
const grader = require('../../utils/grader');
const store = require('../../utils/store');
const practice = require('../../utils/practice-session');
const nav = require('../../utils/nav');

const backup = require('../../utils/backup');

function currentSession() {
    return getApp().globalData.session;
}

/* 系统左上角箭头 / 安卓物理返回 / iOS 右滑会绕开页内二次确认，
   这里兜住；确认要走正常出口时先解除，避免多弹一次。
   注意：这是微信原生弹窗，样式不可自定义，只能把文案写可爱些。 */
function enableBackGuard() {
    if (wx.enableAlertBeforeUnload) {
        wx.enableAlertBeforeUnload({
            message: '小熊还想再陪你算一会儿～现在走，这题的答案就不记啦，小红花我帮你留着哦',
        });
    }
}
function disableBackGuard() {
    if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
}

Page({
    data: {
        ready: false,
        mode: 'step',
        question: null,
        indexText: '1 / 10',
        stepLabel: '第 1 题',
        progress: 0,
        selectedKey: '',
        numberValue: '',
        canSubmit: false,
        showHint: false,
        hintText: '',
        stageKey: 0,
        showGain: false,
        showEndDialog: false,
        finished: false,
        flowerTotal: 0,
        canAnother: true,
        preparingGroup: false,
    },

    async onLoad(options = {}) {
        await backup.prepareToday(getCurrentPages().length === 1);
        if (this._unloaded) return;
        const row = options.resume && backup.unfinished(options.resume === '1' ? undefined : options.resume);
        if (options.resume && !row) {
            wx.showToast({ title: '这组练习已结束', icon: 'none' });
            wx.switchTab({ url: '/pages/index/index' });
            return;
        }
        if (this.leaveIfDayComplete()) return;
        const level = options.level || CONFIG.defaultLevel;
        const requestedSize = Number(options.size);
        const size = CONFIG.groupSizes.includes(requestedSize) ? requestedSize : CONFIG.defaultGroupSize;
        const difficulty = options.difficulty || CONFIG.defaultDifficulty;
        getApp().globalData.session = row ? practice.resume(row, currentSession())
            : practice.start(bank.makeGroup(level, size, difficulty, options.topic));
        this.setData({ ready: true });
        this.render();
        enableBackGuard();
    },

    onShow() {
        if (!this.unsubscribe) this.unsubscribe = backup.subscribe(() => this.refreshStatus());
        this.refreshStatus();
        const session = currentSession();
        if (this.data.ready && session && session.needRender) {
            session.needRender = false;
            this.render();
        }
    },

    refreshStatus() {
        this.setData({ backupStatus: backup.status(), canAnother: store.canStartAnotherGroup() });
    },

    leaveIfDayComplete() {
        if (store.canStartAnotherGroup()) return false;
        wx.showToast({ title: '今天已经练得够啦，明天再来', icon: 'none' });
        wx.switchTab({ url: '/pages/index/index' });
        return true;
    },

    onUnload() {
        this._unloaded = true;
        if (this.unsubscribe) this.unsubscribe();
        clearTimeout(this._gainTimer);
        disableBackGuard();
    },

    render() {
        const session = currentSession();
        if (!session) return;
        const list = session.group.questions;
        const question = list[session.index];
        if (!question) {
            this.finish();
            return;
        }
        this.setData({
            mode: question.mode,
            question: question,
            indexText: (session.index + 1) + ' / ' + list.length,
            stepLabel: '第 ' + (session.index + 1) + ' 题',
            progress: Math.round((session.index / list.length) * 100),
            selectedKey: '',
            numberValue: '',
            canSubmit: false,
            showHint: false,
            hintText: question.hint,
            stageKey: 1 - this.data.stageKey,
            showGain: false,
            finished: false,
            flowerTotal: store.getToday().flowers,
        });
    },

    onSelect(event) {
        this.setData({ selectedKey: event.detail.key, canSubmit: true });
    },

    onKey(event) {
        const key = event.detail.key;
        let value = this.data.numberValue;
        if (key === 'back') {
            value = value.slice(0, -1);
        } else if (key === 'clear') {
            value = '';
        } else {
            if (value.length >= 3) return;
            value += key;
        }
        this.setData({ numberValue: value, canSubmit: value.length > 0 });
    },

    toggleHint() {
        this.setData({ showHint: true });
    },

    openFamilySettings() {
        if (this._leaving) return;
        getApp().globalData.openProfileEditor = true;
        wx.switchTab({
            url: '/pages/mine/mine',
            fail: () => {
                getApp().globalData.openProfileEditor = false;
                wx.showToast({ title: '暂时没能打开，请再试一次', icon: 'none' });
            },
        });
    },

    retryBackup() { backup.sync(true); },

    submit() {
        if (this.data.finished || !this.data.canSubmit) return;
        const session = currentSession();
        if (!session || session.pendingDiagnosis || this.leaveIfDayComplete()) return;
        const question = session.group.questions[session.index];
        const result = question.mode === 'step'
            ? grader.judgeStep(question, this.data.selectedKey)
            : grader.judgeNumber(question, this.data.numberValue);

        const gain = practice.submit(session, result);
        if (result.ok) {
            if (session.index === session.group.questions.length) {
                this.finish();
            } else {
                this.render();
                if (gain > 0) {
                    clearTimeout(this._gainTimer);
                    this.setData({ showGain: true });
                    this._gainTimer = setTimeout(() => this.setData({ showGain: false }), 900);
                }
            }
            return;
        }

        // 错了先给方向：错因只记分类计数，明细只在内存里传给诊断页
        wx.navigateTo({
            url: '/pages/diagnosis/diagnosis',
            fail: () => { practice.retry(session, false); this.render(); },
        });
    },

    finish() {
        clearTimeout(this._gainTimer);
        disableBackGuard();
        this.setData({
            finished: true,
            showGain: false,
            flowerTotal: store.getToday().flowers,
            canAnother: store.canStartAnotherGroup(),
            offerNickname: !store.getProfile().nickname.trim(),
        });
    },

    async anotherGroup() {
        const session = currentSession();
        if (!session || this._leaving || this.data.preparingGroup || !this.data.finished) return;
        this.setData({ preparingGroup: true });
        await backup.prepareToday(true);
        if (session !== currentSession() || this._unloaded) return;
        this.setData({ preparingGroup: false });
        if (this._leaving) return;
        if (!store.canStartAnotherGroup()) {
            this.setData({ canAnother: false });
            wx.showToast({ title: '今天已经练得够啦，明天再来', icon: 'none' });
            return;
        }
        getApp().globalData.session = practice.start(bank.makeGroup(
            session.group.level,
            session.group.size,
            session.group.difficulty,
            session.group.topic
        ));
        this.render();
        enableBackGuard();
    },

    finishPractice() {
        this.leavePractice('finished');
    },

    askEnd() {
        this.setData({ showEndDialog: true });
    },

    onEnd() {
        this.leavePractice('ended');
    },

    onPause() {
        this.leavePractice('active');
    },

    leavePractice(status) {
        const session = currentSession();
        if (!session || this._leaving) return;
        this._leaving = true;
        disableBackGuard();
        const callbacks = {
            success: () => {
                if (status === 'active') backup.checkpoint(session, 'active');
                if (status === 'ended' && (session.index > 0 || backup.unfinished(session.group.id))) {
                    backup.checkpoint(session, 'ended');
                }
                if (status !== 'active' && currentSession() === session) getApp().globalData.session = null;
            },
            fail: () => {
                this._leaving = false;
                if (status !== 'finished') enableBackGuard();
                wx.showToast({ title: '暂时没能返回，请再试一次', icon: 'none' });
            },
        };
        if (status === 'finished') wx.switchTab({ ...callbacks, url: '/pages/index/index' });
        else nav.backOrHome(callbacks);
    },

    onContinue() {
        if (this._leaving) return;
        this.setData({ showEndDialog: false });
    },
});
