Component({
    options: { styleIsolation: 'apply-shared' },
    properties: {
        current: { type: String, value: 'practice' },
    },
    data: {
        tabs: [
            { key: 'practice', label: '练习' },
            { key: 'report', label: '报告' },
            { key: 'mine', label: '我的' },
        ],
    },
    methods: {
        onTap(event) {
            const key = event.currentTarget.dataset.key;
            if (key === this.data.current) return;
            const map = {
                practice: '/pages/index/index',
                report: '/pages/report/report',
                mine: '/pages/mine/mine',
            };
            wx.switchTab({ url: map[key] });
        },
    },
});
