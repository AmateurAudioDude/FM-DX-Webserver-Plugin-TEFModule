/*
    Error correction of FT8: 77 bits of text, 14 of a checksum and 83 parity bits. A value for a
    bit is above 0 when it is more likely a 1, and further from 0 the surer that is.
    The protocol is from K9AN, G4WJS and K1JT, QEX July/August 2020. The table of the parity
    checks is from ft8_lib (github.com/kgoba/ft8_lib), Copyright (c) 2018 Karlis Goba, MIT
    License, see NOTICE.
*/

'use strict';

const TEXT_BITS = 77;
const DATA_BITS = 91;
const BITS = 174;
const PARITY_BITS = BITS - DATA_BITS;
const WORDS = 6;                    // Of 32 bits for a row of 174

const CRC_POLYNOMIAL = 0x2757;
const CRC_LENGTH = 82;              // The text and 5 zeros

const ITERATIONS = 30;
const PATIENCE = 5;                 // Iterations without progress before it gives up
const SUM_ITERATIONS = 3;

// The bits of each parity check, counted from 1
const CHECKS = `
    4 31 59 91 92 96 153,5 32 60 93 115 146,6 24 61 94 122 151,7 33 62 95 96 143,8 25 63 83 93 96 148,
    6 32 64 97 126 138,5 34 65 78 98 107 154,9 35 66 99 139 146,10 36 67 100 107 126,11 37 67 87 101 139 158,
    12 38 68 102 105 155,13 39 69 103 149 162,8 40 70 82 104 114 145,14 41 71 88 102 123 156,15 42 59 106 123 159,
    1 33 72 106 107 157,16 43 73 108 141 160,17 37 74 81 109 131 154,11 44 75 110 121 166,45 55 64 111 130 161 173,
    8 46 71 112 119 166,18 36 76 89 113 114 143,19 38 77 104 116 163,20 47 70 92 138 165,2 48 74 113 128 160,
    21 45 78 83 117 121 151,22 47 58 118 127 164,16 39 62 112 134 158,23 43 79 120 131 145,19 35 59 73 110 125 161,
    20 36 63 94 136 161,14 31 79 98 132 164,3 44 80 124 127 169,19 46 81 117 135 167,7 49 58 90 100 105 168,
    12 50 61 118 119 144,13 51 64 114 118 157,24 52 76 129 148 149,25 53 69 90 101 130 156,20 46 65 80 120 140 170,
    21 54 77 100 140 171,35 82 133 142 171 174,14 30 83 113 125 170,4 29 68 120 134 173,1 4 52 57 86 136 152,
    26 51 56 91 122 137 168,52 84 110 115 145 168,7 50 81 99 132 173,23 55 67 95 172 174,26 41 77 109 141 148,
    2 27 41 61 62 115 133,27 40 56 124 125 126,18 49 55 124 141 167,6 33 85 108 116 156,28 48 70 85 105 129 158,
    9 54 63 131 147 155,22 53 68 109 121 174,3 13 48 78 95 123,31 69 133 150 155 169,12 43 66 89 97 135 159,
    5 39 75 102 136 167,2 54 86 101 135 164,15 56 87 108 119 171,10 44 82 91 111 144 149,23 34 71 94 127 153,
    11 49 88 92 142 157,29 34 87 97 147 162,30 50 60 86 137 142 162,10 53 66 84 112 128 165,22 57 85 93 140 159,
    28 32 72 103 132 166,28 29 84 88 117 143 150,1 26 45 80 128 147,17 27 89 103 116 153,51 57 98 163 165 172,
    21 37 73 138 152 169,16 47 76 130 137 154,3 24 30 72 104 139,9 40 90 106 134 151,15 58 60 74 111 150 163,
    18 42 79 144 146 152,25 38 65 99 122 160,17 42 75 129 170 172
`.split(',').map((check) => check.trim().split(' ').map((bit) => Number(bit) - 1));

const EDGES = CHECKS.flat().length;
const edgeBits = Uint8Array.from(CHECKS.flat());
const checkStarts = new Uint16Array(PARITY_BITS + 1);
CHECKS.forEach((check, i) => { checkStarts[i + 1] = checkStarts[i] + check.length; });

const setBit = (words, at, bit) => { words[at + (bit >> 5)] |= 1 << (31 - (bit & 31)); };
const hasBit = (words, at, bit) => (words[at + (bit >> 5)] >>> (31 - (bit & 31))) & 1;

// Every text bit with its parity bits, which come from the checks solved for the parity bits
const generator = (() => {
    const rows = CHECKS.map((check) => {
        const row = new Uint8Array(BITS);
        check.forEach((bit) => { row[bit] = 1; });
        return row;
    });
    for (let i = 0; i < PARITY_BITS; i++) {
        const pivot = rows.findIndex((row, r) => r >= i && row[DATA_BITS + i]);
        [rows[i], rows[pivot]] = [rows[pivot], rows[i]];
        for (const row of rows) if (row !== rows[i] && row[DATA_BITS + i]) for (let k = 0; k < BITS; k++) row[k] ^= rows[i][k];
    }
    const words = new Uint32Array(DATA_BITS * WORDS);
    for (let data = 0; data < DATA_BITS; data++) {
        setBit(words, data * WORDS, data);
        rows.forEach((row, i) => { if (row[data]) setBit(words, data * WORDS, DATA_BITS + i); });
    }
    return words;
})();

function getCrc(bits) {
    let crc = 0;
    for (let i = 0; i < CRC_LENGTH; i++) {
        const top = (crc >> 13) ^ (i < TEXT_BITS ? bits[i] : 0);
        crc = (crc << 1) & 0x3FFF;
        if (top) crc ^= CRC_POLYNOMIAL;
    }
    return crc;
}

function hasGoodCrc(bits) {
    let crc = 0, any = 0;
    for (let i = TEXT_BITS; i < DATA_BITS; i++) crc = (crc << 1) | bits[i];
    for (let i = 0; i < TEXT_BITS; i++) any |= bits[i];
    return any === 1 && crc === getCrc(bits);
}

// For the tests, the decoder gets all bits from the signal
function encode(text) {
    const bits = new Uint8Array(BITS);
    bits.set(text.slice(0, TEXT_BITS));
    const crc = getCrc(bits);
    for (let i = 0; i < 14; i++) bits[TEXT_BITS + i] = (crc >> (13 - i)) & 1;
    for (let data = 0; data < DATA_BITS; data++) {
        if (bits[data]) for (let bit = DATA_BITS; bit < BITS; bit++) bits[bit] ^= hasBit(generator, data * WORDS, bit);
    }
    return bits;
}

const fromBits = new Float32Array(EDGES);
const fromChecks = new Float32Array(EDGES);
const total = new Float32Array(BITS);
const sum = new Float32Array(BITS);
const hard = new Uint8Array(BITS);

// Belief propagation. Leaves the sums of the first iterations for the other way below
function propagate(values) {
    fromChecks.fill(0);
    sum.fill(0);
    let fewest = Infinity, stuck = 0;

    for (let iteration = 0; iteration <= ITERATIONS; iteration++) {
        total.set(values);
        for (let edge = 0; edge < EDGES; edge++) total[edgeBits[edge]] += fromChecks[edge];
        if (iteration < SUM_ITERATIONS) for (let i = 0; i < BITS; i++) sum[i] += total[i];

        for (let i = 0; i < BITS; i++) hard[i] = total[i] > 0 ? 1 : 0;
        let wrong = 0;
        for (let check = 0; check < PARITY_BITS; check++) {
            let parity = 0;
            for (let edge = checkStarts[check]; edge < checkStarts[check + 1]; edge++) parity ^= hard[edgeBits[edge]];
            wrong += parity;
        }
        if (wrong === 0) return hasGoodCrc(hard);
        if (wrong < fewest) stuck = 0;
        else if (++stuck > PATIENCE && iteration > 2 * PATIENCE && wrong > 15) return false;
        fewest = Math.min(fewest, wrong);

        for (let edge = 0; edge < EDGES; edge++) fromBits[edge] = Math.tanh((fromChecks[edge] - total[edgeBits[edge]]) / 2);
        for (let check = 0; check < PARITY_BITS; check++) {
            const first = checkStarts[check], end = checkStarts[check + 1];
            for (let edge = first; edge < end; edge++) {
                let product = 1;
                for (let other = first; other < end; other++) if (other !== edge) product *= fromBits[other];
                product = Math.max(-0.999999, Math.min(0.999999, product));
                fromChecks[edge] = Math.log((1 - product) / (1 + product));
            }
        }
    }
    return false;
}

const rows = new Uint32Array(DATA_BITS * WORDS);
const parity = new Uint32Array(DATA_BITS * 3);
const costs = new Float32Array(11 * 256);
const base = new Uint32Array(3);

// Ordered statistics: takes the 91 surest bits that say everything about the others, and looks
// for the best codeword with none, one or two of them wrong
function search(values) {
    const order = Array.from(values, (value, bit) => bit).sort((a, b) => Math.abs(values[b]) - Math.abs(values[a]));
    rows.set(generator);

    const sure = [], others = [];
    for (const bit of order) {
        const row = sure.length;
        let pivot = -1;
        for (let r = row; r < DATA_BITS && pivot < 0; r++) if (hasBit(rows, r * WORDS, bit)) pivot = r;
        if (pivot < 0) {
            others.push(bit);
            continue;
        }
        if (pivot !== row) {
            for (let w = 0; w < WORDS; w++) {
                const kept = rows[row * WORDS + w];
                rows[row * WORDS + w] = rows[pivot * WORDS + w];
                rows[pivot * WORDS + w] = kept;
            }
        }
        for (let r = 0; r < DATA_BITS; r++) {
            if (r !== row && hasBit(rows, r * WORDS, bit)) for (let w = 0; w < WORDS; w++) rows[r * WORDS + w] ^= rows[row * WORDS + w];
        }
        sure.push(bit);
    }

    // The other bits in the order of others, and what each row changes there
    parity.fill(0);
    for (let r = 0; r < DATA_BITS; r++) others.forEach((bit, i) => { if (hasBit(rows, r * WORDS, bit)) setBit(parity, r * 3, i); });
    base.fill(0);
    others.forEach((bit, i) => { if (values[bit] > 0) setBit(base, 0, i); });
    sure.forEach((bit, r) => { if (values[bit] > 0) for (let w = 0; w < 3; w++) base[w] ^= parity[r * 3 + w]; });

    // The cost of differences, for 8 bits at a time
    costs.fill(0);
    for (let group = 0; group < 11; group++) {
        for (let value = 1; value < 256; value++) {
            const low = 31 - Math.clz32(value & -value);
            const bit = others[group * 8 + 7 - low];
            costs[group * 256 + value] = costs[group * 256 + (value & (value - 1))] + (bit === undefined ? 0 : Math.abs(values[bit]));
        }
    }
    const getCost = (a, b, c) => costs[a >>> 24] + costs[256 + (a >>> 16 & 255)] + costs[512 + (a >>> 8 & 255)] + costs[768 + (a & 255)]
        + costs[1024 + (b >>> 24)] + costs[1280 + (b >>> 16 & 255)] + costs[1536 + (b >>> 8 & 255)] + costs[1792 + (b & 255)]
        + costs[2048 + (c >>> 24)] + costs[2304 + (c >>> 16 & 255)] + costs[2560 + (c >>> 8 & 255)];

    const [a0, b0, c0] = base;
    let best = getCost(a0, b0, c0), first = -1, second = -1;
    for (let i = DATA_BITS - 1; i >= 0; i--) {
        const costI = Math.abs(values[sure[i]]);
        if (costI >= best) continue;
        const a = a0 ^ parity[i * 3], b = b0 ^ parity[i * 3 + 1], c = c0 ^ parity[i * 3 + 2];
        const one = costI + getCost(a, b, c);
        if (one < best) [best, first, second] = [one, i, -1];
        for (let k = i - 1; k >= 0; k--) {
            const costK = costI + Math.abs(values[sure[k]]);
            if (costK >= best) break;
            const two = costK + getCost(a ^ parity[k * 3], b ^ parity[k * 3 + 1], c ^ parity[k * 3 + 2]);
            if (two < best) [best, first, second] = [two, i, k];
        }
    }

    hard.fill(0);
    sure.forEach((bit, r) => {
        const one = (values[bit] > 0 ? 1 : 0) ^ (r === first || r === second ? 1 : 0);
        if (one) for (let i = 0; i < BITS; i++) hard[i] ^= hasBit(rows, r * WORDS, i);
    });
    return hasGoodCrc(hard);
}

// How many bits of the signal were wrong, and how much of all certainty was against the result
function getResult(values, way) {
    let errors = 0, against = 0, all = 0;
    for (let i = 0; i < BITS; i++) {
        const size = Math.abs(values[i]);
        all += size;
        if ((values[i] > 0 ? 1 : 0) !== hard[i]) {
            errors++;
            against += size;
        }
    }
    return { bits: hard.slice(), errors, against: against / all, way };
}

// All 174 bits, or null
function decode(values, withSearch = true) {
    if (propagate(values)) return getResult(values, 'propagate');
    if (!withSearch) return null;
    const sums = sum.slice();
    if (search(values)) return getResult(values, 'search');
    if (search(sums)) return getResult(values, 'search');
    return null;
}

module.exports = { TEXT_BITS, BITS, decode, encode };
