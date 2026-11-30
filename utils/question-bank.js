'use strict';

/* 圈圈口算 · 规则化本地题库（自编题，按规则生成，非题库抓取）
   纯本地生成，不建集合、不联网。屏幕题只给「先算哪一块」的判断，
   题目对象不带最终答案，避免做题页不小心显示出来；
   纸面题（打印用）的答案由 utils/expression.js 从算式求出，只进答案页。

   【教研约束 · 不超纲】面向小学低中年级四则运算：
   - 加减：100 以内，结果非负；不出现负数、小数、分数
   - 乘除：表内乘法口诀（2~9），整除无余数
   - 混合：两步为主、最多一层括号，只判断「先算哪一块」
   - 不出现：余数除法、多位数乘除、连等、小数分数混合

   【两个正交维度】
   - 内容范围（关卡 level）决定题型：单步计算 number / 圈运算顺序 step
   - 难度层级（difficulty）决定认知负荷：
     easy   不进位·不退位·数字小·单一判断
     medium 进位退位·表内乘除全范围·两步顺序判断
     hard   数字更大·含一层括号·需要连续判断
   所有数值范围都在 ranged() 里按难度查表，改一处即可调梯度。 */

const CONFIG = require('./config');
const expression = require('./expression');

function randInt(min, max, random = Math.random) {
    return min + Math.floor(random() * (max - min + 1));
}

function pick(list, random = Math.random) {
    return list[Math.floor(random() * list.length)];
}

function shuffle(list, random = Math.random) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        const tmp = out[i];
        out[i] = out[j];
        out[j] = tmp;
    }
    return out;
}

function normalizeDifficulty(value) {
    if (value === 'easy' || value === 'hard') return value;
    return 'medium';
}

/* 按难度取数值区间：ranged(diff, 简单区间, 中等区间, 复杂区间) */
function ranged(diff, easy, medium, hard, exclude, random) {
    const pair = diff === 'easy' ? easy : diff === 'hard' ? hard : medium;
    // 两个操作数相同时，跨块的干扰项可能与另一选项显示完全相同。
    if (exclude >= pair[0] && exclude <= pair[1]) {
        const n = randInt(pair[0], pair[1] - 1, random);
        return n >= exclude ? n + 1 : n;
    }
    return randInt(pair[0], pair[1], random);
}

let seq = 0;
function uid(prefix) {
    seq += 1;
    return prefix + '-' + seq + '-' + Date.now().toString(36);
}

/* ------------------------------------------------------------------
   分步题结构：prefix + [正确块] + suffix
   segments 用于诊断页「原式回看」把正确块染蓝，不依赖颜色也能读。
   ------------------------------------------------------------------ */
const STRUCTURES = [
    {
        key: 'a+bxc',
        build(draw) {
            const a = draw([10, 25], [12, 60], [30, 80]);
            const b = draw([2, 5], [3, 9], [6, 9]);
            const c = draw([2, 5], [2, 9], [3, 9]);
            return {
                prefix: a + ' + ',
                correct: b + ' × ' + c,
                suffix: '',
                distractors: [
                    { text: a + ' + ' + b, cause: 'addFirst' },
                    { text: a + ' × ' + c, cause: 'mixed' },
                ],
                rule: '先乘除，后加减',
                hint: '别急着从左往右，先找 × 和 ÷。',
            };
        },
    },
    {
        key: 'a-bxc',
        build(draw) {
            const b = draw([2, 5], [3, 9], [6, 9]);
            const c = draw([2, 5], [2, 9], [3, 9]);
            const product = b * c; // 最大 81，保证 a ≤ 99 时仍为正
            const a = Math.min(99, product + draw([3, 15], [3, 40], [10, 60]));
            return {
                prefix: a + ' − ',
                correct: b + ' × ' + c,
                suffix: '',
                distractors: [
                    { text: a + ' − ' + b, cause: 'addFirst' },
                    { text: a + ' × ' + c, cause: 'mixed' },
                ],
                rule: '先乘除，后加减',
                hint: '别急着从左往右，先找 × 和 ÷。',
            };
        },
    },
    {
        key: 'a+bdivc',
        build(draw) {
            const c = draw([2, 5], [2, 9], [3, 9]);
            const b = c * draw([2, 5], [2, 9], [3, 9]); // c 整除 b
            const a = draw([10, 30], [10, 50], [30, 80], b);
            return {
                prefix: a + ' + ',
                correct: b + ' ÷ ' + c,
                suffix: '',
                distractors: [
                    { text: a + ' + ' + b, cause: 'addFirst' },
                    { text: a + ' ÷ ' + c, cause: 'mixed' },
                ],
                rule: '先乘除，后加减',
                hint: '÷ 和 × 是一队的，都比 + 先算。',
            };
        },
    },
    {
        key: 'axb+c',
        build(draw) {
            const a = draw([2, 5], [2, 9], [6, 9]);
            const b = draw([2, 5], [2, 9], [3, 9], a);
            const c = draw([5, 20], [5, 40], [20, 60]);
            return {
                prefix: '',
                correct: a + ' × ' + b,
                suffix: ' + ' + c,
                distractors: [
                    { text: b + ' + ' + c, cause: 'addFirst' },
                    { text: a + ' + ' + c, cause: 'mixed' },
                ],
                rule: '先乘除，后加减',
                hint: '先找 × 和 ÷，把它们那一块圈出来。',
            };
        },
    },
    {
        key: 'bracket',
        build(draw) {
            const a = draw([8, 20], [8, 40], [20, 50]);
            const b = draw([2, 10], [2, 20], [10, 30], a);
            const c = draw([2, 3], [2, 6], [3, 5]);
            return {
                prefix: '(',
                correct: a + ' + ' + b,
                suffix: ') × ' + c,
                distractors: [
                    { text: b + ' × ' + c, cause: 'bracket' },
                    { text: a + ' × ' + c, cause: 'mixed' },
                ],
                rule: '括号里的先算',
                hint: '有括号，先看看括号里面那一块。',
            };
        },
    },
];

/* 难度决定可用结构：简单不出现括号，复杂里括号占比更高（重复项即权重） */
const POOLS = {
    easy: ['a+bxc', 'axb+c', 'a-bxc'],
    medium: ['a+bxc', 'a-bxc', 'a+bdivc', 'axb+c'],
    hard: ['a-bxc', 'a+bdivc', 'bracket', 'axb+c', 'bracket', 'a+bxc'],
};

const ADD_SUB = ['add', 'sub'];
const MUL_DIV = ['mul', 'div'];
const FOUR_OPS = ADD_SUB.concat(MUL_DIV);

const DIFFICULTY_NOTES = {
    addsub: { easy: '100 以内加减，不进位、不退位', medium: '100 以内加减，留意进位和退位', hard: '每道题都要进位或退位' },
    muldiv: { easy: '简单加减，配上 2 到 5 的乘除口诀', medium: '100 以内加减，配上表内乘除', hard: '进退位加减，配上 6 到 9 的乘除口诀' },
    mixed: { easy: '数字小一些，先圈出乘法', medium: '先圈出乘法或除法，再看加减', hard: '留意括号和乘除，先圈出第一步' },
};

function difficultyNote(level, difficulty) {
    return (DIFFICULTY_NOTES[level] || DIFFICULTY_NOTES.mixed)[normalizeDifficulty(difficulty)];
}

function questionPool(level, topic, diff) {
    if (topic === 'bracket') return ['bracket'];
    if (topic === 'order') return POOLS[diff].filter(key => key !== 'bracket');
    if (topic === 'muldiv') return MUL_DIV;
    if (topic === 'addsub' || level === 'addsub') return ADD_SUB;
    if (level === 'muldiv') return FOUR_OPS;
    return POOLS[diff];
}

function findStructure(key) {
    for (let i = 0; i < STRUCTURES.length; i += 1) {
        if (STRUCTURES[i].key === key) return STRUCTURES[i];
    }
    return STRUCTURES[0];
}

function assemble(structureKey, difficulty, random, id) {
    const diff = normalizeDifficulty(difficulty);
    const key = structureKey || pick(POOLS[diff], random);
    const structure = findStructure(key);
    const built = structure.build((easy, medium, hard, exclude) => ranged(diff, easy, medium, hard, exclude, random));
    const options = shuffle([
        { key: 'k0', text: built.correct, correct: true, cause: '' },
        { key: 'k1', text: built.distractors[0].text, correct: false, cause: built.distractors[0].cause },
        { key: 'k2', text: built.distractors[1].text, correct: false, cause: built.distractors[1].cause },
    ], random);
    return {
        id: id || uid('step'),
        mode: 'step',
        level: 'mixed',
        difficulty: diff,
        structureKey: structure.key,
        // 只展示「先算哪一块」，不携带最终答案
        expr: built.prefix + built.correct + built.suffix,
        segments: [
            { text: built.prefix, focus: false },
            { text: built.correct, focus: true },
            { text: built.suffix, focus: false },
        ],
        correct: built.correct,
        options: options,
        rule: built.rule,
        hint: built.hint,
    };
}

function makeStepQuestion(structureKey, difficulty) {
    return assemble(structureKey || null, difficulty);
}

/* 同结构变式：数字换、结构和难度都不换。 */
function relatedQuestions(question, count, excluded, key, makeQuestion) {
    const out = [];
    const used = new Set(excluded);
    used.add(question.expr);
    for (let i = 0; i < count; i += 1) {
        const next = nextUniqueQuestion([key], Math.random, makeQuestion, used);
        if (!next) break;
        used.add(next.expr);
        out.push(next);
    }
    return out;
}

function makeVariants(question, count, excluded) {
    return relatedQuestions(question, count, excluded, question.structureKey,
        (key, draw) => assemble(key, question.difficulty, draw));
}

/* ------------------------------------------------------------------
   数字作答（09 页）：单步算式，本地校验，错了只给方向不给数值
   easy 保证不进位/不退位，hard 保证必进位/必退位，medium 自然混合。
   ------------------------------------------------------------------ */
function buildNumber(type, diff, random) {
    const draw = (min, max) => randInt(min, max, random);
    if (type === 'add') {
        if (diff === 'easy') {
            const ones = draw(1, 7);
            const a = draw(1, 8) * 10 + ones;      // 11~87
            const b = draw(2, 9 - ones);           // 个位相加 ≤ 9，不进位
            return { expr: a + ' + ' + b + ' =', answer: a + b, hint: '个位加起来不满十，一眼就能算出。' };
        }
        if (diff === 'hard') {
            const ones = draw(5, 9);
            const a = draw(4, 8) * 10 + ones;      // 45~89
            const b = draw(10 - ones, Math.min(9, 99 - a)); // 必进位，和 ≤ 98
            return { expr: a + ' + ' + b + ' =', answer: a + b, hint: '个位满十了，别忘记往前进一。' };
        }
        const a = draw(12, 69);
        const b = draw(2, 99 - a);
        return { expr: a + ' + ' + b + ' =', answer: a + b, hint: '先从大的那个数往上数。' };
    }
    if (type === 'sub') {
        if (diff === 'easy') {
            const ones = draw(3, 9);
            const a = draw(2, 9) * 10 + ones;      // 23~99
            const b = draw(2, ones);               // 个位够减，不退位
            return { expr: a + ' − ' + b + ' =', answer: a - b, hint: '个位够减，不用向十位借。' };
        }
        if (diff === 'hard') {
            const ones = draw(1, 6);
            const a = draw(5, 9) * 10 + ones;      // 51~96
            const b = draw(ones + 1, 9);           // 个位不够减，必退位
            return { expr: a + ' − ' + b + ' =', answer: a - b, hint: '个位不够减，向十位借一个再算。' };
        }
        const a = draw(20, 99);
        const b = draw(2, a - 1);
        return { expr: a + ' − ' + b + ' =', answer: a - b, hint: '不够减的时候，记得借一下。' };
    }
    if (type === 'mul') {
        const lo = diff === 'easy' ? 2 : diff === 'hard' ? 6 : 2;
        const hi = diff === 'easy' ? 5 : 9;
        const a = draw(lo, hi);
        const b = draw(lo, hi);
        const hint = diff === 'hard' ? '大数字的口诀，先想整十再补零头。' : '再想想乘法口诀。';
        return { expr: a + ' × ' + b + ' =', answer: a * b, hint: hint };
    }
    const lo = diff === 'easy' ? 2 : diff === 'hard' ? 6 : 2;
    const hi = diff === 'easy' ? 5 : 9;
    const b = draw(lo, hi);
    const answer = draw(lo, hi);
    return {
        expr: (b * answer) + ' ÷ ' + b + ' =', // 整除，无余数
        answer: answer,
        hint: '想想几乘除数等于被除数。',
    };
}

function makeNumberQuestion(level, difficulty, forcedType, random, id) {
    const diff = normalizeDifficulty(difficulty);
    const types = level === 'addsub' ? ADD_SUB : FOUR_OPS;
    const type = forcedType || pick(types, random);
    const built = buildNumber(type, diff, random);
    return {
        id: id || uid('num'),
        mode: 'number',
        level: level,
        difficulty: diff,
        type: type,
        expr: built.expr,
        answer: built.answer,
        hint: built.hint,
        rule: '按顺序，一步步来',
    };
}

function makeNumberVariants(question, count, excluded) {
    return relatedQuestions(question, count, excluded, question.type,
        (key, draw) => makeNumberQuestion(question.level, question.difficulty, key, draw));
}

function levelMode(level) {
    for (let i = 0; i < CONFIG.levels.length; i += 1) {
        if (CONFIG.levels[i].key === level) return CONFIG.levels[i].mode;
    }
    return 'step';
}

// 存档只保存组 id、题型、难度和位置，由组 id 推导局部随机序列。
function seededRandom(id) {
    let seed = 2166136261;
    for (let i = 0; i < id.length; i += 1) {
        seed = Math.imul(seed ^ id.charCodeAt(i), 16777619);
    }
    return function () {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

function nextUniqueQuestion(pool, random, makeQuestion, used) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
        const candidate = makeQuestion(pick(pool, random), random);
        if (!used.has(candidate.expr)) return candidate;
    }

    // 各题池首个题型的前两个取数至少各有 4 种组合。均匀枚举 4×4 个样本，
    // 即使前 14 道占用了其中一部分，也能在原难度和题型范围内补足第 15 道。
    const positions = [0.125, 0.375, 0.625, 0.875];
    // 同类题还可能指定乘数不能相同的结构，必要时继续换第三个操作数。
    for (const third of [0.5, 0.125, 0.875]) {
        for (const first of positions) {
            for (const second of positions) {
                const draws = [first, second, third];
                let index = 0;
                const draw = () => index < draws.length ? draws[index++] : 0.5;
                const candidate = makeQuestion(pool[0], draw);
                if (!used.has(candidate.expr)) return candidate;
            }
        }
    }
    return null;
}

function buildGroup(id, level, size, difficulty, topicKey, length) {
    const random = seededRandom(id);
    const diff = normalizeDifficulty(difficulty);
    const topic = CONFIG.topics.find(item => item.key === topicKey);
    if (topic) level = topic.level;
    const mode = levelMode(level);
    const pool = questionPool(level, topic && topic.key, diff);
    // v2 和更早存档沿用原来的抽取次数，否则一次去重会移动所有后续题和选项。
    const used = id.startsWith('group-v3-') ? new Set() : null;
    const questions = [];
    for (let i = 0; i < length; i += 1) {
        const questionId = id + '-' + i;
        const makeQuestion = (key, draw) => mode === 'step'
            ? assemble(key, diff, draw, questionId)
            : makeNumberQuestion(level, diff, key, draw, questionId);
        const next = used ? nextUniqueQuestion(pool, random, makeQuestion, used) : makeQuestion(pick(pool, random), random);
        if (!next) throw new RangeError('无法生成指定数量的不同题目');
        questions.push(next);
        if (used) used.add(next.expr);
    }
    return {
        id: id,
        level: level,
        topic: topic ? topic.key : '',
        difficulty: diff,
        mode: mode,
        size: size,
        questions: questions,
    };
}

function makeGroup(level, size, difficulty, topic) {
    const id = uid('group-v3') + '-' + Math.random().toString(36).slice(2, 10);
    return buildGroup(id, level, size, difficulty, topic, size);
}

function restoreGroup(row) {
    // 老版本没保存种子，按原来的总长度和位置续练，第一次迁移后题目也稳定。
    return buildGroup(row.id, row.level, row.size, row.difficulty, row.topic, row.length || row.size);
}

/* ------------------------------------------------------------------
   A4 题纸：固定 12 题，随难度变梯度，不占屏幕题量。
   题目与答案在同一对象里一次生成，导出两张图时严格一一对应。
   教研收口：纸面题要算出「最终结果」，所以结果必须是 0–100 的整数。
   屏幕分步题的 bracket 结构是 (a+b)×c，只判断先算哪块、不算结果，
   纸面不能照搬（会出现 70×5 这类超纲）；这里改用「a − (b + c)」，
   括号确实改变运算顺序，且只涉及 100 以内加减。
   ------------------------------------------------------------------ */
function paperBracket(diff, random) {
    const a = ranged(diff, [30, 60], [40, 90], [60, 99], undefined, random);
    const b = ranged(diff, [5, 15], [10, 30], [12, 35], undefined, random);
    const c = ranged(diff, [3, 12], [5, 25], [8, 30], undefined, random);
    if (b + c >= a) return null;
    return { expr: a + ' − (' + b + ' + ' + c + ')', answer: a - b - c };
}

// 兼容历史上直接打开打印页、只传难度的入口。
const DEFAULT_PAPER_POOLS = {
    easy: FOUR_OPS,
    medium: ['a+bxc', 'a-bxc', 'a+bdivc', 'axb+c', 'bracket', 'a+bxc', 'axb+c'],
    hard: ['a-bxc', 'a+bdivc', 'axb+c', 'bracket', 'bracket', 'a+bxc', 'bracket'],
};

function paperExpression(key, diff, random) {
    if (FOUR_OPS.includes(key)) return buildNumber(key, diff, random).expr.replace(/\s*=\s*$/, '');
    if (key === 'bracket') {
        const question = paperBracket(diff, random);
        return question && question.expr;
    }
    return assemble(key, diff, random).expr;
}

function makePaperSheet(difficulty, level, topic) {
    const diff = normalizeDifficulty(difficulty);
    const pool = level || topic ? questionPool(level, topic, diff) : DEFAULT_PAPER_POOLS[diff];
    const random = seededRandom(uid('paper') + '-' + Math.random());
    const out = [];
    const used = new Set();
    // 各题型和难度至少有 32 种候选，重复或超出纸面范围时只在原题池中重抽。
    while (out.length < CONFIG.paperQuestionCount) {
        const expr = paperExpression(pick(pool, random), diff, random);
        if (!expr || used.has(expr)) continue;
        const answer = expression.evaluate(expr);
        if (!expression.isPaperResult(answer)) continue;
        used.add(expr);
        out.push({ no: out.length + 1, expr, answer });
    }
    return out;
}

/* 兼容旧调用：只要算式文本数组 */
function makePaperQuestions(difficulty) {
    return makePaperSheet(difficulty).map(function (item) {
        return item.expr;
    });
}

module.exports = {
    difficultyNote: difficultyNote,
    makeGroup: makeGroup,
    restoreGroup: restoreGroup,
    makeStepQuestion: makeStepQuestion,
    makeNumberQuestion: makeNumberQuestion,
    makeVariants: makeVariants,
    makeNumberVariants: makeNumberVariants,
    makePaperSheet: makePaperSheet,
    makePaperQuestions: makePaperQuestions,
    levelMode: levelMode,
    normalizeDifficulty: normalizeDifficulty,
    shuffle: shuffle,
};
