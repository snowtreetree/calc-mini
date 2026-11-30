'use strict';

/* 圈圈口算 · 产品口径常量
   所有「量」的判断集中在这里，页面只读不写死，改一行即可调整。 */

const CONFIG = {
    appName: '圈圈口算',
    slogan: '慢慢来，先圈一下再动笔',
    subName: '每次一组 · 不计时',

    // 00 前置页：「这次练几题？」三个档位，默认 10
    groupSizes: [5, 10, 15],
    defaultGroupSize: 10,
    defaultLevel: 'mixed',
    defaultDifficulty: 'medium',

    /* 维度一：内容范围（三关）。决定「题型」——单步计算 or 圈运算顺序。
       四格运算符图标统一，activeOps 决定哪几格高亮（其余淡出）。 */
    levels: [
        { key: 'addsub', title: '加减', desc: '100 以内', ops: ['+', '-', '×', '÷'], activeOps: ['+', '-'], mode: 'number' },
        { key: 'muldiv', title: '四则', desc: '表内乘除', ops: ['+', '-', '×', '÷'], activeOps: ['+', '-', '×', '÷'], mode: 'number' },
        { key: 'mixed', title: '混合', desc: '先乘除后加减', ops: ['+', '-', '×', '÷'], activeOps: ['+', '-', '×', '÷'], mode: 'step' },
    ],

    topics: [
        { key: 'addsub', level: 'addsub', label: '加减法', talk: '你是从哪个数开始算的？' },
        { key: 'muldiv', level: 'muldiv', label: '乘法和除法', talk: '这道题能用上哪句乘法口诀？' },
        { key: 'order', level: 'mixed', label: '先乘除后加减', talk: '你想先算哪一块？圈给我看看。' },
        { key: 'bracket', level: 'mixed', label: '括号里的先算', talk: '括号里藏着哪一步？' },
    ],

    /* 维度二：难度层级（教研口径，与内容范围正交）。
       简单 = 不进位 / 不退位、数字小、单一判断；
       中等 = 进位退位、表内乘除全范围、两步顺序判断；
       复杂 = 数字更大、含一层括号、需要连续判断。
       严格限制在小学低中年级课标内：100 以内加减、表内乘除、最多一层括号，
       不出现负数 / 小数 / 分数 / 余数除法 / 多位数乘除。 */
    difficulties: [
        { key: 'easy', title: '简单', short: '一眼能算', stars: 1 },
        { key: 'medium', title: '中等', short: '要想一想', stars: 2 },
        { key: 'hard', title: '复杂', short: '多想一步', stars: 3 },
    ],

    // 小红花：完成 1 题得 1 朵，做错也给，不按错题扣
    flowerPerQuestion: 1,

    // 防刷口径 —— 允许「做完再来一组」，但当日小红花封顶，
    // 跨用户周榜只按封顶后的花数排，避免榜单变成「谁家孩子刷得多」。
    dailyFlowerCap: 15,
    maxGroupsPerDay: 2,
    weeklyFlowerCap: 105, // 7 天 × 当日封顶 15；云函数 side 有同名上限校验

    // 纸面题纸独立于屏幕题量，不占额度；导出 2 张图：题纸不印答案 + 家长答案页
    paperQuestionCount: 12,

    /* 云开发：客户端与已部署云函数使用同一环境。
       未开通 / 云函数未部署时静默降级到设备本地，界面不提示技术原因，练习闭环不受影响。
       集合与权限约定见各云函数 index.js 的顶部注释。 */
    cloud: {
        env: 'cloud1-d3gfpmxwk51e963a5',
        profileFunction: 'profile',
        rankFunction: 'rank',
        avatarDir: 'avatars',
        rankLimit: 20,
    },

};

module.exports = CONFIG;
