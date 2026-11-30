'use strict';

/* 圈圈口算 · 逐题判定与错因归类
   全部在客户端内存计算：答案、选项、错因明细只活在本次会话里，
   不写入本地存储、不上传。错了先给方向，不直接给最终答案。 */

const bank = require('./question-bank');

const CAUSE_LABEL = {
    // 老记录把先加和先减都归入 addFirst，沿用分类并准确描述共同错因。
    addFirst: '先算了加法或减法',
    mixed: '把两块凑在一起了',
    bracket: '没先看括号',
    calc: '计算时拐了个弯',
    unknown: '这一步还没想稳',
};

const PARENT_TIP = {
    addFirst: '没有括号时，和孩子一起圈出乘法或除法，再看加减。',
    mixed: '让孩子用手指把「一块」圈出来，别跨着圈。',
    bracket: '看到括号，先问「括号里是什么」。',
    calc: '让孩子把算式小声念一遍再算一次。',
    unknown: '陪孩子把第一步再读一遍就好。',
};

function findOption(question, key) {
    const list = question.options || [];
    for (let i = 0; i < list.length; i += 1) {
        if (list[i].key === key) return list[i];
    }
    return null;
}

function judgeStep(question, chosenKey) {
    const chosen = findOption(question, chosenKey);
    if (chosen && chosen.correct) {
        return { ok: true };
    }
    const cause = chosen && chosen.cause ? chosen.cause : 'unknown';
    return {
        ok: false,
        cause: cause,
        causeLabel: CAUSE_LABEL[cause] || CAUSE_LABEL.unknown,
        parentTip: PARENT_TIP[cause] || PARENT_TIP.unknown,
        title: '慢慢来，再看一眼',
        // 只指出「该先算哪一块」，不给最终数值
        lead: '这一步先算 ' + question.correct + ' 哦',
        hint: question.hint,
        rule: question.rule,
        focusText: question.correct,
        segments: question.segments,
        expr: question.expr,
        variants: bank.makeVariants(question, 1),
    };
}

function judgeNumber(question, value) {
    if (Number(value) === Number(question.answer)) {
        return { ok: true };
    }
    return {
        ok: false,
        cause: 'calc',
        causeLabel: CAUSE_LABEL.calc,
        parentTip: PARENT_TIP.calc,
        title: '慢慢来，再看一眼',
        lead: '再算一次，看看哪一步拐了弯',
        hint: question.hint,
        rule: question.rule,
        expr: question.expr,
        variants: bank.makeNumberVariants(question, 1),
    };
}

/* 把本次会话的错因计数压成家长能懂的一句话，不落明细 */
function toParentSummary(causeCounts) {
    const keys = ['addFirst', 'bracket', 'calc', 'mixed'];
    let topKey = '';
    let topCount = 0;
    keys.forEach(function (k) {
        const n = causeCounts[k] || 0;
        if (n > topCount) {
            topKey = k;
            topCount = n;
        }
    });
    if (!topKey || topCount === 0) {
        return {
            hasNotice: false,
            title: '这一组挺顺的',
            text: '没看到反复卡住的地方，照现在的节奏就好。',
        };
    }
    return {
        hasNotice: true,
        title: '有 ' + topCount + ' 题' + CAUSE_LABEL[topKey],
        text: PARENT_TIP[topKey],
    };
}

module.exports = {
    judgeStep: judgeStep,
    judgeNumber: judgeNumber,
    toParentSummary: toParentSummary,
    CAUSE_LABEL: CAUSE_LABEL,
};
