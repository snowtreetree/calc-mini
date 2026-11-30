'use strict';

/* 07 打印 · A4 两张图
   同一个离屏 Canvas 串行绘制两次 → 两次 canvasToTempFilePath：
     第 1 张「题纸」：12 题、只有算式、不印答案，给孩子
     第 2 张「家长答案页」：同题号 + 结果，给家长单独收好
   题目与答案来自同一份 makePaperSheet，题号严格一一对应，绝不重新随机。
   全黑白、不依赖颜色、端上出图存相册，零云依赖；无相册权限时降级为双图预览。
   从首页沿用当前关卡和难度，从报告沿用专项题型，直接打开时生成综合题纸。 */

const CONFIG = require('../../utils/config');
const bank = require('../../utils/question-bank');
const nav = require('../../utils/nav');

function paperTip(level, topic, difficulty) {
    if (topic === 'bracket') return '先圈出括号里的算式，再算出结果';
    if (topic === 'order' || level === 'mixed') return '先圈出要先算的部分，再算出结果';
    if (topic === 'muldiv') return '读准乘号和除号，想一想对应的乘法口诀';
    if (level === 'addsub' || level === 'muldiv') return bank.difficultyNote(level, difficulty);
    return '读一遍算式，再写下答案';
}

Page({
    data: {
        appName: CONFIG.appName,
        questions: [],
        scopeLabel: '',
        difficultyLabel: '',
        tipText: '',
        paperTip: '',
        showAnswers: false,
        exporting: false,
    },

    onLoad(options = {}) {
        const diff = bank.normalizeDifficulty(options.difficulty);
        const topic = CONFIG.topics.find(item => item.key === options.topic);
        const levelKey = topic ? topic.level : options.level;
        const level = CONFIG.levels.find(item => item.key === levelKey);
        const sheet = bank.makePaperSheet(diff, level && level.key, topic && topic.key);
        const tip = paperTip(level && level.key, topic && topic.key, diff);
        this.setData({
            questions: sheet.map(function (item) {
                return { no: item.no, text: item.expr, answer: item.answer };
            }),
            scopeLabel: topic ? topic.label + '专项' : (level ? level.title : '综合'),
            difficultyLabel: CONFIG.difficulties.find(item => item.key === diff).title,
            tipText: tip + ' · 纸面 ' + sheet.length + ' 题不占屏幕题量',
            paperTip: tip,
        });
    },

    goBack() {
        nav.backOrHome();
    },

    toggleAnswers() {
        this.setData({ showAnswers: !this.data.showAnswers });
    },

    onExport() {
        if (this.data.exporting) return;
        this.setData({ exporting: true });
        wx.showLoading({ title: '正在生成 2 张图片', mask: true });

        const query = wx.createSelectorQuery();
        query.select('#paperCanvas').fields({ node: true, size: true }).exec((res) => {
            if (!res || !res[0] || !res[0].node) {
                this.fail();
                return;
            }
            const canvas = res[0].node;
            const ctx = canvas.getContext('2d');
            let dpr = 2;
            try {
                dpr = wx.getSystemInfoSync().pixelRatio || 2;
            } catch (err) {
                dpr = 2;
            }
            const W = 794;
            const H = 1123;
            canvas.width = W * dpr;
            canvas.height = H * dpr;
            ctx.scale(dpr, dpr);

            const shot = (kind) => new Promise((resolve, reject) => {
                ctx.clearRect(0, 0, W, H);
                this.draw(ctx, W, H, kind);
                wx.canvasToTempFilePath({
                    canvas: canvas,
                    // 显式给输出尺寸，避免默认再乘一次 pixelRatio 把图片撑成 4 倍
                    destWidth: W * dpr,
                    destHeight: H * dpr,
                    fileType: 'png',
                    success: (result) => resolve(result.tempFilePath),
                    fail: reject,
                });
            });

            // 必须串行：同一个 canvas 并行导出会拿到同一帧
            shot('questions')
                .then((paperPath) => new Promise((resolve, reject) => {
                    setTimeout(() => {
                        shot('answers')
                            .then((answerPath) => resolve([paperPath, answerPath]))
                            .catch(reject);
                    }, 80);
                }))
                .then((paths) => this.saveAll(paths))
                .catch(() => this.fail());
        });
    },

    saveAll(paths) {
        const saveOne = (filePath) => new Promise((resolve) => {
            wx.saveImageToPhotosAlbum({
                filePath: filePath,
                success: () => resolve(true),
                fail: () => resolve(false),
            });
        });
        saveOne(paths[0])
            .then((firstOk) => {
                if (!firstOk) return false; // 没授权就别再弹第二次
                return saveOne(paths[1]);
            })
            .then((secondOk) => {
                wx.hideLoading();
                this.setData({ exporting: false });
                if (secondOk) {
                    wx.showToast({ title: '2 张图已存到相册', icon: 'none' });
                } else {
                    // 无相册权限：两张一起预览，家长可逐张长按保存
                    wx.previewImage({ urls: paths, current: paths[0] });
                }
            });
    },

    fail() {
        wx.hideLoading();
        this.setData({ exporting: false });
        wx.showToast({ title: '生成失败，请重试', icon: 'none' });
    },

    draw(ctx, W, H, kind) {
        const isAnswer = kind === 'answers';
        const list = this.data.questions;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#111111';
        ctx.strokeStyle = '#111111';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([]);

        ctx.textAlign = 'center';
        ctx.font = 'bold 30px sans-serif';
        ctx.fillText(CONFIG.appName + (isAnswer ? ' · 家长答案页' : ' · 每日一练'), W / 2, 72);
        ctx.font = '16px sans-serif';
        ctx.fillText(this.data.scopeLabel + ' · ' + this.data.difficultyLabel + ' · A4 纵向 · 黑白可打印', W / 2, 102);

        ctx.textAlign = 'right';
        ctx.font = '15px sans-serif';
        ctx.fillText(isAnswer ? '第 2 张 / 共 2 张' : '第 1 张 / 共 2 张', W - 60, 138);

        ctx.textAlign = 'left';
        ctx.font = '18px sans-serif';
        ctx.fillText(isAnswer
            ? '题号与题纸一一对应 · 家长核对用'
            : '姓名 ____________    日期 ____________', 70, 152);

        ctx.strokeRect(60, 176, W - 120, 48);
        ctx.font = '16px sans-serif';
        ctx.fillText(isAnswer
            ? '按题号逐题核对结果，答案页请单独收好'
            : this.data.paperTip + ' · ' + list.length + ' 题', 76, 207);

        // 2 列 × 6 行：题纸留作答横线，答案页在等号后补结果
        for (let i = 0; i < list.length; i += 1) {
            const col = i % 2;
            const row = Math.floor(i / 2);
            const x = 70 + col * 370;
            const y = 290 + row * 104;
            ctx.font = '22px sans-serif';
            const line = (i + 1) + '.  ' + list[i].text + '  =';
            ctx.fillText(line, x, y);
            if (isAnswer) {
                let answerX = x + 270;
                try {
                    const measured = ctx.measureText(line);
                    if (measured && measured.width) answerX = x + measured.width + 8;
                } catch (err) {
                    answerX = x + 270;
                }
                answerX = Math.min(answerX, x + 300);
                ctx.font = 'bold 24px sans-serif';
                ctx.fillText('' + list[i].answer, answerX, y);
            } else {
                ctx.beginPath();
                ctx.moveTo(x + 20, y + 20);
                ctx.lineTo(x + 300, y + 20);
                ctx.stroke();
            }
        }

        ctx.setLineDash([8, 8]);
        ctx.beginPath();
        ctx.moveTo(60, 930);
        ctx.lineTo(W - 60, 930);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = '17px sans-serif';
        ctx.fillText(isAnswer
            ? '核对完打个勾：全部算对 ____ 题    需要再讲讲 ____ 题'
            : '今天我攒了 ____ 朵小红花        家长签名 ____________', 70, 972);
        ctx.font = '14px sans-serif';
        ctx.fillText(isAnswer
            ? '第 2 张 · 家长答案页 · 请单独收好，别夹进孩子的题纸里。'
            : '第 1 张 · 题纸（不印答案）；答案在另一张图上，请家长单独收好。', 70, 1030);
        ctx.fillText('打印建议：A4 纵向 · 黑白 · 100% 缩放', 70, 1070);
    },
});
