'use strict';

/* 02 错因诊断 · 温柔反馈
   本页不挂底部导航。错了只给方向，不直接给最终答案。
   诊断数据来自内存会话，不落本地存储、不上传。 */

const practice = require('../../utils/practice-session');
const nav = require('../../utils/nav');

Page({
    data: {
        stepText: '',
        lead: '',
        hint: '',
        rule: '',
        expr: '',
        segments: [],
        canTryVariant: false,
    },

    onLoad() {
        const session = getApp().globalData.session;
        if (!session || !session.pendingDiagnosis) {
            nav.backOrHome();
            return;
        }
        const result = session.pendingDiagnosis.result;
        this.setData({
            stepText: '第 ' + (session.index + 1) + ' 题',
            lead: result.lead,
            hint: result.hint,
            rule: result.rule,
            expr: result.expr || '',
            segments: result.segments || [],
            canTryVariant: session.variantAt !== session.index && !!(result.variants && result.variants.length),
        });
    },

    onBack() {
        this.returnToPractice(false);
    },

    onVariant() {
        this.returnToPractice(true);
    },

    returnToPractice(useVariant) {
        if (this._leaving) return;
        this._leaving = true;
        this._useVariant = useVariant;
        wx.navigateBack({ fail: () => {
            this._leaving = false;
            this._useVariant = false;
            wx.showToast({ title: '暂时没能返回，请再试一次', icon: 'none' });
        } });
    },

    onUnload() {
        // 系统返回和右滑也回到当前题位。
        practice.retry(getApp().globalData.session, this._useVariant === true);
    },
});
