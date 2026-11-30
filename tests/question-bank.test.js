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

test('新版普通组及四类专项的 5、10、15 题均无重复且可重建', () => {
    const scopes = [
        { level: 'addsub' }, { level: 'muldiv' }, { level: 'mixed' },
        { level: 'addsub', topic: 'addsub' }, { level: 'muldiv', topic: 'muldiv' },
        { level: 'mixed', topic: 'order' }, { level: 'mixed', topic: 'bracket' },
    ];
    for (const scope of scopes) {
        for (const difficulty of difficulties) {
            for (const size of [5, 10, 15]) {
                const group = bank.makeGroup(scope.level, size, difficulty, scope.topic);
                assert.match(group.id, /^group-v3-/);
                assert.equal(group.questions.length, size);
                assert.equal(new Set(group.questions.map(q => q.expr)).size, size);
                const row = { ...scope, id: group.id, difficulty, size, length: size };
                assert.deepEqual(bank.restoreGroup(row), group);
            }
        }
    }
});

test('乘除专项连续四次抽中旧题后，在同一难度补足第 15 个不同算式', () => {
    const row = { id: 'group-v3-fallback-4', level: 'muldiv', topic: 'muldiv', difficulty: 'easy', size: 15 };
    const group = bank.restoreGroup(row);
    const expected = [
        '25 ÷ 5 =', '10 ÷ 5 =', '4 ÷ 2 =', '15 ÷ 3 =', '4 × 3 =',
        '2 × 4 =', '12 ÷ 3 =', '6 ÷ 3 =', '8 ÷ 4 =', '20 ÷ 5 =',
        '10 ÷ 2 =', '3 × 5 =', '2 × 3 =', '6 ÷ 2 =', '2 × 2 =',
    ];
    assert.deepEqual(group.questions.map(q => q.expr), expected);
    assert.equal(new Set(expected).size, 15);
    assert.deepEqual(bank.restoreGroup({ ...row, done: 14 }), group);
});

test('v2 固定存档保留重复原题与选项顺序，更早存档沿用原恢复结果', () => {
    const numeric = bank.restoreGroup({ id: 'group-v2-dedup-regression', level: 'muldiv', topic: 'muldiv', difficulty: 'easy', size: 15 });
    assert.deepEqual(numeric.questions.map(q => q.expr), [
        '4 ÷ 2 =', '6 ÷ 3 =', '4 × 3 =', '12 ÷ 4 =', '20 ÷ 5 =',
        '8 ÷ 2 =', '2 × 3 =', '4 × 4 =', '9 ÷ 3 =', '4 × 4 =',
        '5 × 4 =', '5 × 2 =', '4 × 5 =', '4 × 3 =', '5 × 3 =',
    ]);

    const steps = bank.restoreGroup({ id: 'group-v2-step-options', level: 'mixed', difficulty: 'hard', size: 5 });
    assert.deepEqual(steps.questions.map(q => [q.expr, q.options.map(o => o.key).join(',')]), [
        ['(27 + 23) × 4', 'k0,k2,k1'], ['(40 + 15) × 3', 'k2,k1,k0'],
        ['60 − 7 × 4', 'k2,k1,k0'], ['63 + 8 × 8', 'k1,k0,k2'], ['54 + 45 ÷ 9', 'k0,k1,k2'],
    ]);
    const old = bank.restoreGroup({ id: 'group-old-format', level: 'addsub', difficulty: 'medium', size: 5, length: 7 });
    assert.deepEqual(old.questions.map(q => q.expr), [
        '45 + 25 =', '15 + 80 =', '64 + 15 =', '34 + 41 =', '61 + 7 =', '13 + 6 =', '50 + 20 =',
    ]);
});
