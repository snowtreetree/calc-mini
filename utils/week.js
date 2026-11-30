'use strict';

/* 周榜周期：以周一为一周起点，weekKey 用该周周一的 YYYY-MM-DD。
   客户端与云函数各算各的（云函数按北京时间 UTC+8 修正），
   两边只比较字符串，YYYY-MM-DD 字典序天然有序。 */

function pad(n) {
    return ('0' + n).slice(-2);
}

function dateKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

function mondayOf(date) {
    const src = date || new Date();
    const d = new Date(src.getFullYear(), src.getMonth(), src.getDate());
    const day = (d.getDay() + 6) % 7; // 周一 = 0，周日 = 6
    d.setDate(d.getDate() - day);
    return d;
}

function weekKey(date) {
    return dateKey(mondayOf(date));
}

module.exports = {
    dateKey: dateKey,
    weekKey: weekKey,
};
