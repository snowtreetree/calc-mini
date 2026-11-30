'use strict';

const CONFIG = require('./utils/config');
const store = require('./utils/store');
const cloud = require('./utils/cloud');

const backup = require('./utils/backup');

App({
    globalData: {
        appName: CONFIG.appName,
        slogan: CONFIG.slogan,
        // 本次练习会话，只存在内存里：页面间传递题目与统计，
        // 退出小程序即丢弃，不写入本地存储、不上传。
        session: null,
        // 云开发 SDK 是否就绪；未就绪时所有云调用静默降级，界面不做技术提示
        cloudReady: false,
    },

    onLaunch() {
        store.ensureToday();
        this.globalData.cloudReady = cloud.init();
        if (wx.onNetworkStatusChange) wx.onNetworkStatusChange(res => {
            if (res.isConnected) backup.sync(true);
        });
    },
    onShow() { backup.sync(true); },
});
