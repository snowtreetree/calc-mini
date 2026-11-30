'use strict';

/* 自定义底部标签栏
   微信自动注入到 tabBar.list 的三个页面，页面里不再手写 <tab-bar>。
   切换走 switchTab：页面被缓存，不销毁重建，滚动位置与状态都保留。
   做题页 / 诊断页不是 tab 页，自动不显示底栏（产品硬约束）。 */

const PATHS = {
    practice: '/pages/index/index',
    report: '/pages/report/report',
    mine: '/pages/mine/mine',
};
const ORDER = ['practice', 'report', 'mine'];

Component({
    options: { styleIsolation: 'apply-shared' },
    data: {
        current: 'practice',
        pillIndex: 0,
        tabs: [
            { key: 'practice', label: '练习' },
            { key: 'report', label: '报告' },
            { key: 'mine', label: '我的' },
        ],
    },
    methods: {
        /* 由各 tab 页 onShow 调用，保证返回时高亮与页面一致 */
        sync(key) {
            const index = ORDER.indexOf(key);
            if (index < 0) return;
            this.setData({ current: key, pillIndex: index });
        },

        onTap(event) {
            const key = event.currentTarget.dataset.key;
            if (!key || key === this.data.current) return;
            const previous = this.data.current;
            // 先跑滑块，再切页；切页失败就退回，不留错误高亮
            this.sync(key);
            wx.switchTab({
                url: PATHS[key],
                fail: () => this.sync(previous),
            });
        },
    },
});
