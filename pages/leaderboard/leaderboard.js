'use strict';

/* 06 小红花冠军榜 · 跨用户周榜（云端）
   榜单只取脱敏字段：昵称 / 头像 / 本周聚合花数，云函数不下发 openid，
   客户端也拿不到逐题答案、错因、用时、分数。
   榜单读不到时用一句日常话带过，不放假排名、不暴露技术原因；
   具体错误码由 utils/cloud.js 写到开发者控制台。 */

const store = require('../../utils/store');
const cloud = require('../../utils/cloud');
const nav = require('../../utils/nav');

function degradeText() {
    return '这周的榜单还在准备中，过一会儿再来看看吧～ 练习、打印、攒小红花都照常能用。';
}

Page({
    data: {
        flowerTotal: 0,
        weekFlowers: 0,
        granted: false,
        displayName: '还没起名字',
        loading: true,
        cloudOk: false,
        cloudMessage: '',
        list: [],
        myRankText: '',
        rules: [
            '上榜前需家长授权',
            '只显示昵称和头像，不显示真实姓名、学校、分数和用时',
            '每周一重新开始',
            '小红花只记认真算过，做错不扣',
        ],
    },

    onShow() {
        const profile = store.getProfile();
        const weekFlowers = store.getWeekFlowers();
        this.setData({
            flowerTotal: store.getFlowerTotal(),
            weekFlowers: weekFlowers,
            granted: store.getConsent().granted,
            displayName: profile.nickname || '还没起名字',
            loading: true,
            cloudOk: false,
            cloudMessage: '',
            list: [],
            myRankText: weekFlowers
                ? '这周攒了 ' + weekFlowers + ' 朵，慢慢来就好'
                : '这周还没开始攒花',
        });

        if (!store.getConsent().granted) {
            this.setData({
                loading: false,
                cloudMessage: '还没开启上榜。练习、打印、攒小红花都能照常用，想一起玩再点下面的设置。',
            });
            return;
        }

        cloud.rank('list', {}).then((res) => {
            if (!res || !res.ok) {
                this.setData({
                    loading: false,
                    cloudOk: false,
                    cloudMessage: degradeText(),
                });
                return;
            }
            const rows = res.list || [];
            const ids = rows.map(function (row) { return row.avatarFileId; });
            cloud.tempUrls(ids).then((map) => {
                const list = rows.map(function (row) {
                    return {
                        rank: row.rank,
                        name: (row.isMe ? '我 · ' : '') + row.nickname,
                        avatarUrl: map[row.avatarFileId] || '',
                        flowersText: row.flowers + ' 朵',
                        isMe: row.isMe,
                    };
                });
                const rank = res.myRank || 0;
                this.setData({
                    loading: false,
                    cloudOk: true,
                    list: list,
                    myRankText: rank
                        ? '这周攒了 ' + weekFlowers + ' 朵，目前第 ' + rank + ' 名'
                        : '这周攒了 ' + weekFlowers + ' 朵，慢慢来就好',
                });
            });
        });
    },

    retry() {
        this.onShow();
    },

    goBack() {
        nav.backOrHome();
    },

    goConsent() {
        wx.navigateTo({ url: '/pages/consent/consent' });
    },

    goHome() {
        wx.switchTab({ url: '/pages/index/index' });
    },
});
