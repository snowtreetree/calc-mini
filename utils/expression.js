'use strict';

/* 圈圈口算 · 安全四则表达式求值（只用于打印答案页）
   - 不使用 eval / Function，避免执行任何字符串代码
   - 只接受：整数、+ - × ÷（含印刷体 −）、括号、空白
   - 按「先乘除、后加减、括号优先」递归下降求值
   - 除法必须整除；结果为非整数 / 负数 / 非法字符时抛出，由调用方丢弃该题
   屏幕练习的题目对象仍然不携带最终答案，这里只服务纸面题。 */

function tokenize(input) {
    const src = String(input || '')
        .replace(/−/g, '-')
        .replace(/×/g, '*')
        .replace(/÷/g, '/');
    const tokens = [];
    let i = 0;
    while (i < src.length) {
        const ch = src.charAt(i);
        if (/\s/.test(ch)) {
            i += 1;
            continue;
        }
        if (ch >= '0' && ch <= '9') {
            let num = '';
            while (i < src.length && src.charAt(i) >= '0' && src.charAt(i) <= '9') {
                num += src.charAt(i);
                i += 1;
            }
            tokens.push({ type: 'num', value: Number(num) });
            continue;
        }
        if ('+-*/()'.indexOf(ch) >= 0) {
            tokens.push({ type: ch, value: ch });
            i += 1;
            continue;
        }
        throw new Error('表达式含非法字符：' + ch);
    }
    if (!tokens.length) throw new Error('表达式为空');
    return tokens;
}

function evaluate(input) {
    const tokens = tokenize(input);
    let pos = 0;

    function peek() {
        return tokens[pos];
    }

    function eat(type) {
        const token = tokens[pos];
        if (!token || token.type !== type) throw new Error('表达式结构不完整');
        pos += 1;
        return token;
    }

    function factor() {
        const token = peek();
        if (!token) throw new Error('表达式缺操作数');
        if (token.type === '-') {
            pos += 1;
            return -factor();
        }
        if (token.type === '(') {
            pos += 1;
            const inner = expression();
            eat(')');
            return inner;
        }
        if (token.type === 'num') {
            pos += 1;
            return token.value;
        }
        throw new Error('表达式缺操作数');
    }

    function term() {
        let value = factor();
        while (peek() && (peek().type === '*' || peek().type === '/')) {
            const op = peek().type;
            pos += 1;
            const right = factor();
            if (op === '*') {
                value = value * right;
            } else {
                if (right === 0 || value % right !== 0) throw new Error('除法不整除');
                value = value / right;
            }
        }
        return value;
    }

    function expression() {
        let value = term();
        while (peek() && (peek().type === '+' || peek().type === '-')) {
            const op = peek().type;
            pos += 1;
            const right = term();
            value = op === '+' ? value + right : value - right;
        }
        return value;
    }

    const value = expression();
    if (pos !== tokens.length) throw new Error('表达式有多余内容');
    if (!Number.isFinite(value) || !Number.isInteger(value)) throw new Error('结果不是整数');
    return value;
}

function isPaperResult(value) {
    return Number.isInteger(value) && value >= 0 && value <= 100;
}

module.exports = {
    evaluate: evaluate,
    isPaperResult: isPaperResult,
};
