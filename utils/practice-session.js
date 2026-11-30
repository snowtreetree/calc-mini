'use strict';

const bank = require('./question-bank');
const store = require('./store');
const backup = require('./backup');

function start(group, saved) {
    return {
        group,
        index: saved ? saved.done : 0,
        date: saved ? saved.date : store.today(),
        started: saved ? saved.started : Date.now(),
        pendingDiagnosis: null,
        variantAt: -1,
        usedExpressions: new Set(group.questions.map(question => question.expr)),
        needRender: false,
    };
}

function submit(session, result) {
    const question = session.group.questions[session.index];
    store.recordAttempt(session.date, question, result, session.group.id, session.index);
    if (!result.ok) {
        const offered = result.variants && result.variants[0];
        if (session.variantAt === session.index) {
            result = Object.assign({}, result, { variants: [] });
        } else if (!offered || session.usedExpressions.has(offered.expr)) {
            const related = question.mode === 'step' ? bank.makeVariants : bank.makeNumberVariants;
            result = Object.assign({}, result, { variants: related(question, 1, session.usedExpressions) });
        }
        session.pendingDiagnosis = { question, result };
        backup.checkpoint(session, 'active');
        return 0;
    }
    session.index += 1;
    return backup.checkpoint(session, session.index === session.group.questions.length ? 'finished' : 'active');
}

function retry(session, useVariant) {
    if (!session || !session.pendingDiagnosis) return;
    const variants = session.pendingDiagnosis.result.variants || [];
    if (useVariant && variants.length && session.variantAt !== session.index) {
        session.group.questions[session.index] = variants[0];
        session.usedExpressions.add(variants[0].expr);
        session.variantAt = session.index;
    }
    session.pendingDiagnosis = null;
    session.needRender = true;
}

function resume(row, current) {
    if (current && current.group.id === row.id && current.index === row.done) return current;
    return start(bank.restoreGroup(row), row);
}

module.exports = { start, resume, submit, retry };
