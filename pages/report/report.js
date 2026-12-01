'use strict';

const store = require('../../utils/store');
const backup = require('../../utils/backup');
const grader = require('../../utils/grader');

const CONFIG = require('../../utils/config');
const entry = require('../../utils/practice-entry');

function practiceOptions(key) {
    const topic = CONFIG.topics.find(item => item.key === key);
    if (!topic) return null;
    return { topic: key, level: topic.level, difficulty: key === 'bracket' ? 'hard' : CONFIG.defaultDifficulty };
}

Page({
    data: {
        days: [], items: [], notice: {}, weekRange: '', selectedKey: '', dayTitle: '', dayStats: '', dayNote: '',
        focusKey: '', expandedKey: '', entryAction: '',
    },

    onShow() {
        if (typeof this.getTabBar === 'function' && this.getTabBar()) this.getTabBar().sync('report');
        const app = getApp();
        if (app.globalData.showTodayReport) {
            this._selectedDay = '';
            app.globalData.showTodayReport = false;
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
        const week = store.weeklySummary();
        const today = week[week.length - 1];
        const selected = week.find(day => day.key === this._selectedDay) || today;
        if (this._selectedDay !== selected.key) this._selectedDay = '';
        const label = selected === today ? '今天' : selected.label;
        const notice = grader.toParentSummary(selected.cause || {});
        const hasAttempts = Object.values(selected.skills).some(item => item.seen > 0) || notice.hasNotice;
        let dayNote = '';
        if (!selected.questions) dayNote = hasAttempts ? '已经试过题目，还没有完成第一题。' : '当天暂无作答记录。';
        else if (!hasAttempts) dayNote = '这台设备没有当天的首次作答明细。';
        const total = week.reduce((sum, day) => sum + day.questions, 0);
        const peak = Math.max(1, ...week.map(day => day.questions));
        const days = week.map(day => ({
            key: day.key, label: day === today ? '今天' : day.label,
            questions: day.questions, height: Math.round(day.questions / peak * 60),
        }));
        const items = CONFIG.topics.map(topic => {
            let seen = 0, right = 0;
            week.forEach(day => {
                const stats = day.skills[topic.key];
                if (stats) { seen += stats.seen; right += stats.right; }
            });
            return { key: topic.key, label: topic.label, seen, right, talk: topic.talk };
        }).filter(item => item.seen > 0);
        const eligible = items.filter(item => item.seen >= 3 && item.seen - item.right >= 2);
        const focus = eligible.sort((a, b) =>
            a.right / a.seen - b.right / b.seen || (b.seen - b.right) - (a.seen - a.right))[0];
        const focusKey = focus ? focus.key : '';
        const expandedKey = this._selectedTopic === undefined
            ? focusKey : (items.some(item => item.key === this._selectedTopic) ? this._selectedTopic : '');
        this.setData({
            weekRange: week[0].label + ' – ' + today.label,
            selectedKey: selected.key, dayTitle: label + '完成 ' + selected.questions + ' 题',
            dayStats: '完成 ' + selected.groups + ' 组 · 攒了 ' + selected.flowers + ' 朵小红花',
            dayNote, dayLabel: label, notice, total, days, items, focusKey, expandedKey,
            dayComplete: !store.canStartAnotherGroup(),
        });
    },

    selectDay(event) {
        this._selectedDay = event.currentTarget.dataset.key;
        this.refresh();
    },

    goPrint() { return entry.print(this, {}); },

    toggleTopic(event) {
        const key = event.currentTarget.dataset.key;
        this._selectedTopic = this.data.expandedKey === key ? '' : key;
        this.setData({ expandedKey: this._selectedTopic });
    },

    startTopic(event) {
        const options = practiceOptions(event.currentTarget.dataset.key);
        if (options) return entry.start(this, Object.assign({ size: 5 }, options));
    },

    printTopic(event) {
        const options = practiceOptions(event.currentTarget.dataset.key);
        if (options) return entry.print(this, options);
    },

    goPractice() {
        wx.switchTab({ url: '/pages/index/index' });
    },
});
