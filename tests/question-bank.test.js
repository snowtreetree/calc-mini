'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bank = require('../utils/question-bank');
const grader = require('../utils/grader');
const expression = require('../utils/expression');

const difficulties = ['easy', 'medium', 'hard'];
const topicPatterns = {
    addsub: /^\d+ [+−] \d+$/,
    muldiv: /^\d+ [×÷] \d+$/,
    order: /^(?=.*[+−])(?=.*[×÷])[\d +−×÷]+$/,
    bracket: /\(.+\)/,
};

test('三种难度下，每道顺序题都有三个不同选项和唯一正确块', () => {
    const covered = new Set();
    for (const difficulty of difficulties) {
        for (let i = 0; i < 80; i += 1) {
            const group = bank.restoreGroup({ id: 'group-v2-sample-' + i, level: 'mixed', difficulty, size: 15 });
            for (const q of group.questions) {
                covered.add(q.structureKey);
                assert.equal(new Set(q.options.map(o => o.text)).size, 3, q.expr);
                assert.equal(q.options.filter(o => o.correct).length, 1);
                const correct = q.options.find(o => o.correct);
                assert.equal(correct.text, q.correct);
                assert.equal(q.segments.find(s => s.focus).text, correct.text);
                assert.equal(grader.judgeStep(q, correct.key).ok, true);
            }
        }
    }
    assert.deepEqual([...covered].sort(), ['a+bdivc', 'a+bxc', 'a-bxc', 'axb+c', 'bracket']);
});

test('先算减法的错因提示也适用于旧记录，巩固题沿用结构和难度', () => {
    const q = bank.makeStepQuestion('a-bxc', 'hard');
    const choice = q.options.find(o => o.text.includes('−'));
    const result = grader.judgeStep(q, choice.key);
    assert.equal(result.ok, false);
    assert.equal(result.cause, 'addFirst');
    assert.match(result.causeLabel, /减/);
    assert.match(grader.toParentSummary({ addFirst: 2 }).title, /2 题.*减/);
    assert.equal(result.variants.length, 1);
    assert.equal(result.variants[0].structureKey, q.structureKey);
    assert.equal(result.variants[0].difficulty, q.difficulty);
    assert.notEqual(result.variants[0].expr, q.expr);

    const numeric = bank.makeNumberQuestion('muldiv', 'easy', 'div');
    const retry = grader.judgeNumber(numeric, numeric.answer + 1).variants;
    assert.equal(retry.length, 1);
    assert.equal(retry[0].type, 'div');
    assert.notEqual(retry[0].expr, numeric.expr);
});

test('四类专项在三个难度都只出目标技能，普通四则仍覆盖四种运算', () => {
    for (const difficulty of difficulties) {
        for (const [topic, pattern] of Object.entries(topicPatterns)) {
            const group = bank.makeGroup('mixed', 15, difficulty, topic);
            assert.equal(group.questions.length, 15);
            assert.equal(group.topic, topic);
            for (const q of group.questions) assert.match(q.expr.replace(/ =$/, ''), pattern);
        }
        const row = { id: 'group-v2-four-ops', level: 'muldiv', difficulty, size: 15, length: 120 };
        const group = bank.restoreGroup(row);
        assert.deepEqual([...new Set(group.questions.map(q => q.type))].sort(), ['add', 'div', 'mul', 'sub']);
    }
});

test('新版组按存档恢复完全相同的题和选项，旧存档保留题量和关卡', () => {
    for (const topic of ['', ...Object.keys(topicPatterns)]) {
        const group = bank.makeGroup('mixed', 15, 'hard', topic);
        const row = { id: group.id, level: group.level, difficulty: group.difficulty, topic, size: group.size, length: 15 };
        assert.deepEqual(bank.restoreGroup(row), group);
    }
    const old = bank.restoreGroup({ id: 'group-old-format', level: 'addsub', difficulty: 'medium', size: 5, length: 7 });
    assert.equal(old.questions.length, 7);
    assert.equal(old.size, 5);
    for (const q of old.questions) assert.match(q.expr, /^\d+ [+−] \d+ =$/);
});

test('每张打印纸保持所选题型，含 12 个互异且答案正确的算式', () => {
    for (const difficulty of difficulties) {
        for (const [topic, pattern] of Object.entries(topicPatterns)) {
            for (let i = 0; i < 8; i += 1) {
                const sheet = bank.makePaperSheet(difficulty, 'mixed', topic);
                assert.equal(sheet.length, 12);
                assert.equal(new Set(sheet.map(q => q.expr)).size, 12);
                sheet.forEach((q, index) => {
                    assert.equal(q.no, index + 1);
                    assert.match(q.expr, pattern);
                    assert.equal(q.answer, expression.evaluate(q.expr));
                    assert.ok(q.answer >= 0 && q.answer <= 100);
                });
            }
        }
        for (const q of bank.makePaperSheet(difficulty, 'addsub')) assert.match(q.expr, topicPatterns.addsub);
        for (const q of bank.makePaperSheet(difficulty, 'muldiv')) assert.match(q.expr, /^\d+ [+−×÷] \d+$/);
        const legacy = bank.makePaperSheet(difficulty);
        for (const q of legacy) {
            const operators = q.expr.match(/[+−×÷]/g);
            assert.equal(operators.length, difficulty === 'easy' ? 1 : 2);
        }
    }
});
