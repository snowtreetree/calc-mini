'use strict';

/* 二级页返回：有上一页就退回，没有（直接打开 / 从别的入口进来）就回首页 */
function backOrHome(callbacks = {}) {
    const pages = getCurrentPages();
    if (pages.length > 1) {
        wx.navigateBack(callbacks);
    } else {
        wx.switchTab({ ...callbacks, url: '/pages/index/index' });
    }
}

module.exports = {
    backOrHome: backOrHome,
};
