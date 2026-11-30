'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

let definition;
global.Page = options => { definition = options; };
require('../pages/print/print');
delete global.Page;

function fixture(saves, previews) {
    const savedPaths = [];
    const previewCalls = [];
    const notices = [];
    let renderCount = 0;
    const page = {
        ...definition,
        data: { ...definition.data },
        setData(update) { Object.assign(this.data, update); },
        async renderImages() {
            renderCount += 1;
            return ['paper-' + renderCount, 'answer-' + renderCount];
        },
    };
    global.wx = {
        showLoading() {}, hideLoading() {},
        showToast({ title }) { notices.push(title); },
        saveImageToPhotosAlbum({ filePath, success, fail }) {
            savedPaths.push(filePath);
            assert.ok(saves.length, 'unexpected album save');
            if (saves.shift()) success(); else fail();
        },
        previewImage({ urls, current, success, fail }) {
            previewCalls.push({ urls, current });
            assert.ok(previews.length, 'unexpected preview');
            if (previews.shift()) success(); else fail();
        },
    };
    return { page, savedPaths, previewCalls, notices };
}

test('两张自动保存成功，随后查看只打开预览', async () => {
    const { page, savedPaths, previewCalls, notices } = fixture([true, true], [true]);
    await Promise.all([page.onExport(), page.onExport()]);
    assert.deepEqual(savedPaths, ['paper-1', 'answer-1']);
    assert.deepEqual(previewCalls, []);
    assert.ok(notices.includes('2 张图已存到相册'));
    await page.onExport();
    assert.deepEqual(previewCalls, [{ urls: ['paper-1', 'answer-1'], current: 'paper-1' }]);
    assert.equal(savedPaths.length, 2);
    assert.equal(page.data.exporting, false);
});

test('题纸已存、答案未存，直接打开答案；再次点查看不会重复保存', async () => {
    const { page, savedPaths, previewCalls, notices } = fixture([true, false], [true, true]);
    await page.onExport();
    assert.deepEqual(previewCalls[0], { urls: ['answer-1'], current: 'answer-1' });
    assert.match(page.data.exportNote, /题纸已存到相册.*答案页/);
    assert.ok(notices.some(title => title.includes('题纸已保存')));
    assert.equal(page.data.exportLabel, '查看答案页');
    await page.onExport();
    assert.deepEqual(previewCalls[1], previewCalls[0]);
    assert.deepEqual(savedPaths, ['paper-1', 'answer-1']);
});

test('第一张保存失败只申请一次相册保存，保留两张图的逐张预览', async () => {
    const { page, savedPaths, previewCalls } = fixture([false], [true, true]);
    await page.onExport();
    await page.onExport();
    assert.deepEqual(savedPaths, ['paper-1']);
    assert.deepEqual(previewCalls, Array(2).fill({ urls: ['paper-1', 'answer-1'], current: 'paper-1' }));
    assert.match(page.data.exportNote, /逐张长按保存/);
});

test('答案页预览失败可重试，只保存重新生成的答案图', async () => {
    const { page, savedPaths, previewCalls } = fixture([true, false, true], [false]);
    await page.onExport();
    assert.equal(page.data.exporting, false);
    assert.equal(page.data.exportLabel, '重试保存答案页');
    assert.match(page.data.exportNote, /题纸已存到相册.*预览未能打开/);
    await page.onExport();
    assert.deepEqual(savedPaths, ['paper-1', 'answer-1', 'answer-2']);
    assert.equal(previewCalls.length, 1);
    assert.equal(page.data.exportLabel, '查看已导出的图片');
});

test('用户有过手动保存机会后，预览失效只重建预览', async () => {
    const { page, savedPaths, previewCalls } = fixture([true, false], [true, false, true]);
    await page.onExport();
    await page.onExport();
    assert.equal(page.data.exportLabel, '重试预览答案页');
    await page.onExport();
    assert.deepEqual(savedPaths, ['paper-1', 'answer-1']);
    assert.deepEqual(previewCalls.at(-1), { urls: ['answer-2'], current: 'answer-2' });
});

test('双图都未保存且预览失败，重试后可完成双图保存', async () => {
    const { page, savedPaths } = fixture([false, true, true], [false]);
    await page.onExport();
    assert.equal(page.data.exportLabel, '重试保存两张图片');
    await page.onExport();
    assert.deepEqual(savedPaths, ['paper-1', 'paper-2', 'answer-2']);
    assert.equal(page.data.exportLabel, '查看已导出的图片');
});

test('绘图节点暂时不可用可重试，生成题纸后再生成同组答案', async () => {
    const { page, savedPaths, notices } = fixture([true, true], []);
    page.renderImages = definition.renderImages;
    const kinds = [];
    page.draw = (ctx, width, height, kind) => kinds.push(kind);
    const canvas = { getContext: () => ({ scale() {}, clearRect() {} }) };
    let ready = false;
    wx.createSelectorQuery = () => ({
        select() { return this; }, fields() { return this; },
        exec(report) { report(ready ? [{ node: canvas }] : []); },
    });
    let failAnswers = true;
    const sizes = [];
    wx.canvasToTempFilePath = ({ destWidth, destHeight, success, fail }) => {
        sizes.push([destWidth, destHeight]);
        if (failAnswers && kinds.at(-1) === 'answers') fail();
        else success({ tempFilePath: kinds.at(-1) });
    };
    await page.onExport();
    assert.match(notices[0], /生成失败/);
    assert.equal(page.data.exporting, false);
    assert.deepEqual(savedPaths, []);
    ready = true;
    await page.onExport();
    assert.deepEqual(savedPaths, []);
    assert.deepEqual([canvas.width, canvas.height], [1, 1]);
    failAnswers = false;
    await page.onExport();
    assert.deepEqual(kinds, ['questions', 'answers', 'questions', 'answers']);
    assert.deepEqual(savedPaths, ['questions', 'answers']);
    assert.deepEqual(sizes, Array(4).fill([1588, 2246]));
    assert.deepEqual([canvas.width, canvas.height], [1, 1]);
});
