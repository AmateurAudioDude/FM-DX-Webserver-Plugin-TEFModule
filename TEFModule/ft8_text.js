/*
    The 77 bits of an FT8 message as text. A long callsign is only sent as a short number to
    save space, so the callsigns heard before are kept to find it back.
    Details of the format are from ft8_lib (github.com/kgoba/ft8_lib) and ft8-explained
    (github.com/tgilton/ft8-explained), both MIT License, see NOTICE.
*/

'use strict';

const MOST_CALLS = 5000;

const TOKENS = 2063592;             // DE, QRZ and the kinds of CQ
const HASHES = 4194304;
const LOCATORS = 32400;
const HIGHEST_REPORT = 49;          // dB

const DIGITS = '0123456789';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const CALL_CHARACTERS = [` ${DIGITS}${LETTERS}`, `${DIGITS}${LETTERS}`, DIGITS, ` ${LETTERS}`, ` ${LETTERS}`, ` ${LETTERS}`];
const LONG_CHARACTERS = ` ${DIGITS}${LETTERS}/`;
const FREE_CHARACTERS = ` ${DIGITS}${LETTERS}+-./?`;

const HASH_FACTOR = 47055833459n;
const LONG_LENGTH = 11;

const STANDARD_CALL = /^([A-Z]{1,2}|[A-Z]\d|\d[A-Z]|3DA|3X[A-Z])\d[A-Z]{1,3}$/;
const LONG_CALL = /^(?=.*\d)(?=.*[A-Z])[A-Z\d]+(\/[A-Z\d]+){0,2}$/;

module.exports = () => {
    const calls = new Map();        // By their number of 22 bits

    function remember(call) {
        let value = 0n;
        for (let i = 0; i < LONG_LENGTH; i++) value = value * 38n + BigInt(LONG_CHARACTERS.indexOf(call[i] ?? ' '));
        const hash = Number(BigInt.asUintN(64, value * HASH_FACTOR) >> 42n);
        calls.delete(hash);
        calls.set(hash, call);
        if (calls.size > MOST_CALLS) calls.delete(calls.keys().next().value);
    }

    // The newest one, as more than one can fit a number of 10 or 12 bits
    function find(value, size) {
        let found = '...';
        if (size === 22) found = calls.get(value) ?? found;
        else for (const [hash, call] of calls) if (hash >> (22 - size) === value) found = call;
        return `<${found}>`;
    }

    function getStandardCall(value) {
        let call = '';
        for (const characters of [...CALL_CHARACTERS].reverse()) {
            call = characters[value % characters.length] + call;
            value = Math.floor(value / characters.length);
        }
        call = call.trim();
        if (call.startsWith('3D0')) call = `3DA0${call.slice(3)}`;
        else if (/^Q[A-Z]/.test(call)) call = `3X${call.slice(1)}`;
        return STANDARD_CALL.test(call) ? call : null;
    }

    // null when no station sends this
    function getCall(value) {
        if (value < 3) return ['DE', 'QRZ', 'CQ'][value];
        if (value < 1003) return `CQ ${String(value - 3).padStart(3, '0')}`;
        if (value < TOKENS) {
            let rest = value - 1003, word = '';
            for (let i = 0; i < 4; i++) {
                word = ` ${LETTERS}`[rest % 27] + word;
                rest = Math.floor(rest / 27);
            }
            return rest === 0 && /^ *[A-Z]+$/.test(word) ? `CQ ${word.trim()}` : null;
        }
        if (value < TOKENS + HASHES) return find(value - TOKENS, 22);
        return getStandardCall(value - TOKENS - HASHES);
    }

    function getReport(value) {
        const place = value - LOCATORS;
        if (place < 0) {
            return LETTERS[Math.floor(value / 1800)] + LETTERS[Math.floor(value / 100) % 18] + String(value % 100).padStart(2, '0');
        }
        if (place < 1) return null;
        if (place < 5) return ['', 'RRR', 'RR73', '73'][place - 1];
        const db = place - 35 > 50 ? place - 136 : place - 35;
        return db > HIGHEST_REPORT ? null : `${db < 0 ? '-' : '+'}${String(Math.abs(db)).padStart(2, '0')}`;
    }

    const isCall = (call) => call !== null && !/^(DE|QRZ|CQ.*|<.*>)$/.test(call);

    function getStandard(read, suffix) {
        const parts = [0, 1].map(() => {
            const call = getCall(read(28)), withSuffix = read(1) === 1;
            return isCall(call) && withSuffix ? call + suffix : call;
        });
        const roger = read(1) === 1, report = getReport(read(15));
        if (parts.includes(null) || report === null || /^(DE|QRZ|CQ.*)$/.test(parts[1])) return { text: null };
        const isPlace = /^[A-Z]{2}\d/.test(report) && report !== 'RR73';
        return {
            text: [...parts, `${roger ? 'R' : ''}${roger && isPlace ? ' ' : ''}${report}`].filter(Boolean).join(' '),
            isRare: parts.some((call) => call.endsWith(suffix)) || (roger && !/^[+-]/.test(report)),
            calls: parts.filter(isCall)
        };
    }

    function getLong(read) {
        const other = find(read(12), 12);
        let value = 0n, call = '';
        for (let i = 0; i < 58; i++) value = value * 2n + BigInt(read(1));
        for (let i = 0; i < LONG_LENGTH; i++) {
            call = LONG_CHARACTERS[Number(value % 38n)] + call;
            value /= 38n;
        }
        call = call.trim();
        const isFlipped = read(1) === 1, ending = ['', 'RRR', 'RR73', '73'][read(2)], isCq = read(1) === 1;
        if (value !== 0n || !LONG_CALL.test(call)) return { text: null };
        const words = isCq ? ['CQ', call] : [...(isFlipped ? [call, other] : [other, call]), ending];
        return { text: words.filter(Boolean).join(' '), isRare: true, calls: [call] };
    }

    function getFree(read) {
        let value = 0n, text = '';
        for (let i = 0; i < 71; i++) value = value * 2n + BigInt(read(1));
        for (let i = 0; i < 13; i++) {
            text = FREE_CHARACTERS[Number(value % 42n)] + text;
            value /= 42n;
        }
        text = text.trim();
        return { text: value === 0n && text.length > 2 ? text : null, isRare: true, calls: [] };
    }

    // One station answers two others
    function getTwoAnswers(read) {
        const [done, next] = [getCall(read(28)), getCall(read(28))];
        const from = find(read(10), 10), db = 2 * read(5) - 30;
        if (!isCall(done) || !isCall(next)) return { text: null };
        const text = `${done} RR73; ${next} ${from} ${db < 0 ? '-' : '+'}${String(Math.abs(db)).padStart(2, '0')}`;
        return { text, isRare: true, calls: [done, next] };
    }

    // Only the callsigns, the rest is for a contest
    function getContest(read, skipped) {
        read(skipped);
        const both = [getCall(read(28)), getCall(read(28))];
        if (both[0] === null || !isCall(both[1])) return { text: null };
        return { text: `${both.join(' ')} (contest)`, isRare: true, calls: both.filter(isCall) };
    }

    // text is null for what no station sends, the result of noise. isRare is for what is hardly
    // used, or has nothing in it to see whether it makes sense. calls are the ones to remember
    function getText(bits) {
        let at = 0;
        const read = (count) => {
            let value = 0;
            for (let i = 0; i < count; i++) value = value * 2 + bits[at++];
            return value;
        };
        const type = bits[74] * 4 + bits[75] * 2 + bits[76];
        const subtype = bits[71] * 4 + bits[72] * 2 + bits[73];
        if (type === 1 || type === 2) return getStandard(read, type === 1 ? '/R' : '/P');
        if (type === 4) return getLong(read);
        if (type === 3) return getContest(read, 1);
        if (type === 0 && subtype === 0) return getFree(read);
        if (type === 0 && subtype === 1) return getTwoAnswers(read);
        if (type === 0 && (subtype === 3 || subtype === 4)) return getContest(read, 0);
        return { text: null };
    }

    return { getText, remember };
};
