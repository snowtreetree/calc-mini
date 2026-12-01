'use strict';

const CONFIG = require('../../utils/config');
const store = require('../../utils/store');

const backup = require('../../utils/backup');
const bank = require('../../utils/question-bank');
const entry = require('../../utils/practice-entry');

function buildLevels() {
    return CONFIG.levels.map(function (level) {
        return {
            key: level.key,
            title: level.title,
            desc: level.desc,
            mode: level.mode,
            cells: level.ops.map(function (op) {
                return { char: op, active: level.activeOps.indexOf(op) >= 0 };
            }),
        };
    });
}

function buildDifficulties() {
    return CONFIG.difficulties.map(function (item) {
        const dots = [];
        for (let i = 0; i < item.stars; i += 1) dots.push(i);
        return {
            key: item.key,
            title: item.title,
            short: item.short,
            dots: dots,
        };
    });
}

Page({
    data: {
        appName: CONFIG.appName,
        slogan: CONFIG.slogan,
        flowerTotal: 0,
        levels: buildLevels(),
        difficulties: buildDifficulties(),
        selectedLevel: CONFIG.defaultLevel,
        selectedDifficulty: CONFIG.defaultDifficulty,
        difficultyNote: bank.difficultyNote(CONFIG.defaultLevel, CONFIG.defaultDifficulty),
        resumeGroups: [],
        expanded: false,
        dayComplete: false,
        entryAction: '',
        groupSizes: CONFIG.groupSizes,
        selectedSize: CONFIG.defaultGroupSize,
        groupHint: '一组练完可以收工，也可以再来一组',
    },

    onShow() {
        if (typeof this.getTabBar === 'function' && this.getTabBar()) {
            this.getTabBar().sync('practice');
        }
        this.refresh();
        if (!this.unsubscribe) this.unsubscribe = backup.subscribe(() => this.refresh());
    },

    onHide() {
        entry.cancel(this);
        if (this.unsubscribe) this.unsubscribe();
        this.unsubscribe = null;
    },
    onUnload() { this.onHide(); },

    refresh() {
        const dayComplete = !store.canStartAnotherGroup();
        const groups = dayComplete ? [] : backup.unfinishedToday().map(row => {
            const topic = CONFIG.topics.find(item => item.key === row.topic);
            const level = CONFIG.levels.find(item => item.key === row.level);
            const difficulty = CONFIG.difficulties.find(item => item.key === bank.normalizeDifficulty(row.difficulty));
            const title = topic ? topic.label + '专项' : (level ? level.title : '口算');
            return { id: row.id, label: title + ' · ' + difficulty.title, progress: '第 ' + (row.done + 1) + ' / ' + row.length + ' 题' };
        });
        this.setData({
            flowerTotal: store.getFlowerTotal(), backupEnabled: backup.enabled(), backupStatus: backup.status(),
            dayComplete, resumeGroups: groups, expanded: groups.length > 1 && this.data.expanded,
        });
    },

    toggleGroups() { this.setData({ expanded: !this.data.expanded }); },

    openTodayReport() {
        const app = getApp();
        app.globalData.showTodayReport = true;
        wx.switchTab({ url: '/pages/report/report', fail: () => {
            app.globalData.showTodayReport = false;
            wx.showToast({ title: '暂时没能打开，请再试一次', icon: 'none' });
        } });
    },

    setupBackup() {
        wx.switchTab({ url: '/pages/mine/mine' });
    },

    selectLevel(event) {
        const level = event.currentTarget.dataset.key;
        this.setData({ selectedLevel: level, difficultyNote: bank.difficultyNote(level, this.data.selectedDifficulty) });
    },

    selectDifficulty(event) {
        const key = event.currentTarget.dataset.key;
        this.setData({ selectedDifficulty: key, difficultyNote: bank.difficultyNote(this.data.selectedLevel, key) });
    },

    selectSize(event) {
        this.setData({ selectedSize: Number(event.currentTarget.dataset.size) });
    },

    startPractice() {
        return entry.start(this, {
            level: this.data.selectedLevel, difficulty: this.data.selectedDifficulty, size: this.data.selectedSize,
        });
    },

    resumePractice(event) {
        const id = event.currentTarget.dataset.id;
        if (id) return entry.resume(this, id);
    },

    goPrint() {
        return entry.print(this, { level: this.data.selectedLevel, difficulty: this.data.selectedDifficulty });
    },

    goFlower() {
        const consent = store.getConsent();
        wx.navigateTo({
            url: consent.granted ? '/pages/leaderboard/leaderboard' : '/pages/consent/consent',
        });
    },
});
