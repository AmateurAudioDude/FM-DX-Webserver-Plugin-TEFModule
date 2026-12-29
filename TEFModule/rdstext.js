/*
 * PS and RadioText from many weak groups, on top of rdsraw.js.
 * Follows how good the reception is from block to block, counts every repeat by that,
 * and takes the most likely block out of the sum instead of only a perfect one.
 * Not part of PE5PVB's decoder, so most values here have no original. His PS and RT decoding
 * is in rdsraw.js and still used until the PI code is known.
 * GPL-3.0, see rdsraw.js
 */
'use strict';

const { RdsRaw, makeBlock, syndrome, OFFSETS } = require('./rdsraw');

// Lower gives more text and more wrong letters
// TEXT values are the lead over the next best block, as a natural logarithm
const TEXT_DOUBTFUL = 2.2;          // Shown as doubtful from here. PE5PVB original: only perfect sums, DATA_QUALITY 1.8
const TEXT_CERTAIN = 5;             // Shown as certain from here. PE5PVB original: the same
const B_CERTAIN = 0.6;              // How likely the group type and text position have to be, 0 to 1. PE5PVB original: at most 3 errors, B_ERRORS
// The same two for RT only, PI and PS don't change with these. B_CERTAIN is always needed as well
const RT_DOUBTFUL = 2.3;
const RT_B_CERTAIN = 0.6;

const TEXT_MEMORY = 16;             // Repeats that a sum follows. PE5PVB original: 8, DATA_LEAK
const TEXT_CHANGE = 3;              // Lead of "this is another text" that makes a sum start again
const PLACE_SURE = 0.999;           // Text of a less likely block B needs a second group to confirm it
const SERVICE_CERTAIN = 0.99;       // For TP and PTY
const SERVICE_KEEP = 0.97;
const SERVICE_PAUSE = 8;            // Groups between two checks when TP and PTY are certain
const TYPE_WEIGHT = 20;             // Groups after which the usual ones of the station count more than TYPE_SHARES
const TYPE_KEEP = 0.997;
const TYPE_SHARES = { 0: 0.3, 1: 0.03, 4: 0.3 };    // 0A, 0B and 2A, which have the text
const OTHER_SHARES = 0.37 / 29;
const RECEPTION_CHANGE = 0.2;       // How often the reception is different in the next block
const RECEPTION_MEMORY = 60;        // Groups that the usual reception follows
const LEAST_RECEPTION = 1e-12;      // Hours of perfect reception would make the others 0 for good

const LEVELS = 27;
const MOST_ERRORS = 13;             // More is the same upside down
const MOST_FLIPS = 4;
const WORD_MASK = 0x3FFFFFF;
const TYPES = 1024;                 // Group type, version and the last 5 bits of block B
const SERVICES = 64;                // TP and PTY

function popcount(value) {
    value -= (value >>> 1) & 0x55555555;
    value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
    return (((value + (value >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
}

function toLevels(word) {
    let result = 0, level = 0;
    for (let i = 25; i >= 0; i--) {
        level ^= (word >> i) & 1;
        result = result << 1 | level;
    }
    return result;
}

const fromLevels = (levels) => (levels ^ levels >> 1) & WORD_MASK;

function distance(one, other) {
    const errors = popcount(one ^ other);
    return errors > MOST_ERRORS ? LEVELS - errors : errors;
}

// Every way to get each syndrome with up to 4 wrong levels
const flips = Array.from({ length: 1024 }, () => []);
const flipSyndromes = Array.from({ length: LEVELS }, (_, i) => syndrome(fromLevels(1 << i)));
(function addFlips(first, syn, list) {
    flips[syn].push(list);
    if (list.length === MOST_FLIPS) return;
    for (let i = first; i < LEVELS; i++) addFlips(i + 1, syn ^ flipSyndromes[i], [...list, i]);
})(0, 0, []);
const fewestFlips = flips.map((lists) => Math.min(MOST_FLIPS + 1, ...lists.map((list) => list.length)));

const bLevels = new Int32Array(SERVICES * TYPES);
for (let service = 0; service < SERVICES; service++) {
    for (let type = 0; type < TYPES; type++) {
        bLevels[service * TYPES + type] = toLevels(makeBlock(1, (type >> 5) << 11 | service << 5 | (type & 31)));
    }
}
const typeShares = Float64Array.from({ length: TYPES }, (_, type) => (TYPE_SHARES[type >> 5] ?? OTHER_SHARES) / 32);
const textTypes = Array.from({ length: TYPES }, (_, type) => type).filter((type) => type >> 5 in TYPE_SHARES);

// The reception is a chance for each of these shares of wrong levels
const RATES = [0.005, 0.02, 0.04, 0.07, 0.1, 0.14, 0.18, 0.22, 0.27, 0.32, 0.38, 0.44, 0.5];
const errorChances = Array.from({ length: MOST_ERRORS + 1 }, (_, errors) =>
    RATES.map((p) => p ** errors * (1 - p) ** (LEVELS - errors) + p ** (LEVELS - errors) * (1 - p) ** errors));
// The same for a block that is not known, from the fewest flips that make it a good one
const flipChances = Array.from({ length: MOST_FLIPS + 2 }, () => new Array(RATES.length).fill(0));
RATES.forEach((p, rate) => {
    let chances = new Float64Array(1024);
    chances[0] = 1;
    for (const step of flipSyndromes) chances = chances.map((value, s) => value * (1 - p) + chances[s ^ step] * p);
    chances.forEach((value, s) => { flipChances[fewestFlips[s]][rate] += value; });
});

class TextSum {
    constructor() {
        this.total = new Float64Array(LEVELS);
        this.clear();
    }

    clear() {
        this.total.fill(0);
        this.used = false;
        this.confirmed = 0;         // From 2 on the place is right, a sure block B counts as 2
        this.doubted = false;       // The last group had another text, but its block B was not sure
    }

    // Above 0 when these levels look like the same text, below 0 when they look like another one
    fits(levels, error) {
        let same = 0, inverse = 0;
        for (let i = 0; i < LEVELS; i++) {
            const one = 1 / (1 + Math.exp(-this.total[i]));
            const p = one * (1 - error) + (1 - one) * error;
            const bit = levels >> i & 1;
            same += Math.log(2 * (bit ? p : 1 - p));
            inverse += Math.log(2 * (bit ? 1 - p : p));
        }
        return Math.max(same, inverse) + Math.log((1 + Math.exp(-Math.abs(same - inverse))) / 2);
    }

    add(levels, weight) {
        const { total } = this;
        let same = 0;
        for (let i = 0; i < LEVELS; i++) same += levels >> i & 1 ? total[i] : -total[i];
        if (same < 0) levels = ~levels;
        for (let i = 0; i < LEVELS; i++) total[i] = total[i] * (1 - 1 / TEXT_MEMORY) + (levels >> i & 1 ? weight : -weight);
        this.used = true;
    }

    // The most likely block and its lead over the next one
    decode(offset) {
        const sizes = Array.from(this.total, Math.abs);
        let levels = 0;
        for (let i = LEVELS - 1; i >= 0; i--) levels = levels << 1 | (this.total[i] > 0 ? 1 : 0);
        let best = Infinity, second = Infinity, found = null;
        for (const list of flips[syndrome(fromLevels(levels)) ^ offset]) {
            let cost = 0;
            for (const i of list) cost += sizes[i];
            if (cost < best) {
                second = best;
                best = cost;
                found = list;
            } else if (cost < second) {
                second = cost;
            }
        }
        if (!found) return { data: 0, lead: 0 };
        for (const i of found) levels ^= 1 << i;
        // Blocks that need 5 or more flips are not in the list, this is the least they can cost
        const weakest = sizes.sort((a, b) => a - b).slice(0, MOST_FLIPS + 1).reduce((a, b) => a + b, 0);
        return { data: fromLevels(levels) >>> 10, lead: Math.min(second, Math.max(weakest, best)) - best };
    }
}

class RdsText extends RdsRaw {
    // For another station
    clearData() {
        super.clearData();
        this.nameSums = Array.from({ length: 4 }, () => new TextSum());
        this.textSums = Array.from({ length: 16 }, () => [new TextSum(), new TextSum()]);
        this.textSumFlag = 2;
        this.serviceScores = new Float64Array(SERVICES);
        this.likelyService = 0;
        this.serviceCertain = false;
        this.servicePause = 0;
        this.seen = new Float64Array(TYPES);
        this.seenSum = 0;
        this.seenScale = 1;
        this.usualReception = RATES.map(() => 1 / RATES.length);
        this.reception = [...this.usualReception];
    }

    knownStation() {
        if (this.summed && this.phase === this.foundPosition) return this.foundStation;
        return this.confirmed && this.known(0, this.station) ? this.station : 0;
    }

    finishGroup() {
        const station = this.knownStation();
        if (!station) return super.finishGroup();

        const group = this.current;
        if (this.summed && this.phase === this.foundPosition) {
            if (group.errors >> 6 > 1) {
                group.block[0] = station;
                this.setLevel(6, 1);
            } else if (group.block[0] !== station) {
                this.setLevel(6, 2);
            }
        }
        // The first group can start halfway
        if (this.words[0] === 0 || this.words[1] === 0) return;

        this.nextBlock();
        this.observe(errorChances[distance(toLevels(this.words[0]), toLevels(makeBlock(0, station)))]);
        for (let i = 0; i < RATES.length; i++) {
            const usual = this.usualReception[i] + (this.reception[i] - this.usualReception[i]) / RECEPTION_MEMORY;
            this.usualReception[i] = Math.max(usual, LEAST_RECEPTION);
        }

        this.nextBlock();
        const levels = toLevels(this.words[1]);
        const type = this.findB(levels);
        const b = group.block[1];
        this.observe(type < 0 ? this.flipsOf(1) : errorChances[distance(levels, bLevels[(b >> 5 & 63) * TYPES + type])]);

        this.nextBlock();
        this.observe(this.flipsOf(b & 0x0800 ? 4 : 2, 2));
        const errorC = this.errorRate();
        this.nextBlock();
        this.observe(this.flipsOf(3));
        const errorD = this.errorRate();

        if (type >> 5 === 0 || type >> 5 === 1) {
            this.sumText(3, this.nameSums[b & 3], errorD, this.nameSums, TEXT_DOUBTFUL);
        } else if (type >> 5 === 4) {
            if (this.placeChance < RT_B_CERTAIN) {
                group.block.fill(0, 2);
                group.errors |= 0x0F;   // Blocks C and D are not usable
                return;
            }
            const flag = b >> 4 & 1;
            if (flag !== this.textSumFlag) {
                for (const sum of this.textSums.flat()) sum.clear();
                this.textSumFlag = flag;
            }
            const [first, second] = this.textSums[b & 15];
            this.sumText(2, first, errorC, [first], RT_DOUBTFUL);
            this.sumText(3, second, errorD, [second], RT_DOUBTFUL);
        }
    }

    nextBlock() {
        for (let i = 0; i < RATES.length; i++) this.reception[i] += (this.usualReception[i] - this.reception[i]) * RECEPTION_CHANGE;
    }

    observe(chances) {
        let sum = 0;
        for (let i = 0; i < RATES.length; i++) sum += this.reception[i] *= chances[i];
        for (let i = 0; i < RATES.length; i++) this.reception[i] /= sum;
    }

    flipsOf(offset, number = offset) {
        return flipChances[fewestFlips[syndrome(this.words[number]) ^ OFFSETS[offset]]];
    }

    errorRate() {
        return this.reception.reduce((sum, chance, i) => sum + chance * RATES[i], 0);
    }

    typeChance(type) {
        return (TYPE_WEIGHT * typeShares[type] + this.seen[type] / this.seenScale) / (TYPE_WEIGHT + this.seenSum);
    }

    rememberType(type, amount) {
        this.seenScale /= TYPE_KEEP;
        this.seenSum = this.seenSum * TYPE_KEEP + amount;
        this.seen[type] += amount * this.seenScale;
        if (this.seenScale > 1000) {
            for (let i = 0; i < TYPES; i++) this.seen[i] /= this.seenScale;
            this.seenScale = 1;
        }
    }

    // TP and PTY are the same in all groups, so many groups together give them
    findService(levels, chances) {
        if (this.serviceCertain && ++this.servicePause < SERVICE_PAUSE) return;
        const keep = this.serviceCertain ? SERVICE_KEEP ** SERVICE_PAUSE : SERVICE_KEEP;
        const others = OTHER_SHARES * 29 * 2 / 2 ** LEVELS;
        const scores = this.serviceScores;
        this.servicePause = 0;
        let highest = -Infinity;
        for (let service = 0; service < SERVICES; service++) {
            let sum = others;
            for (const type of textTypes) sum += this.typeChance(type) * chances[distance(levels, bLevels[service * TYPES + type])];
            scores[service] = scores[service] * keep + Math.log(sum);
            if (scores[service] > highest) {
                highest = scores[service];
                this.likelyService = service;
            }
        }
        let all = 0;
        for (let i = 0; i < SERVICES; i++) all += Math.exp(scores[i] -= highest);
        this.serviceCertain = 1 / all >= SERVICE_CERTAIN;
    }

    // Every possible block B gets a chance from its wrong levels and how often it came before. Returns the type or -1
    findB(levels) {
        const group = this.current;
        const level = group.errors >> 4 & 3;
        const received = (group.block[1] >> 11) << 5 | (group.block[1] & 31);
        const chances = errorChances.map((list) => list.reduce((sum, chance, i) => sum + chance * this.reception[i], 0));
        this.findService(levels, chances);

        this.placeSure = level === 0;
        this.placeChance = 1;
        if (level === 0) {
            this.rememberType(received, 1);
            return received;
        }
        if (!this.serviceCertain) return level === 1 ? received : -1;

        const first = this.likelyService * TYPES;
        let total = 0, best = 0, found = 0;
        for (let type = 0; type < TYPES; type++) {
            const chance = this.typeChance(type) * chances[distance(levels, bLevels[first + type])];
            total += chance;
            if (chance > best) {
                best = chance;
                found = type;
            }
        }
        if (best < B_CERTAIN * total) {
            if (level === 1) this.setLevel(4, 2);
            return -1;
        }
        this.placeChance = best / total;
        this.placeSure = this.placeChance >= PLACE_SURE;
        this.rememberType(found, this.placeChance);
        group.block[1] = (found >> 5) << 11 | this.likelyService << 5 | (found & 31);
        this.setLevel(4, 1);
        return found;
    }

    // With another text all sums in the list start again
    sumText(number, sum, error, list, doubtful) {
        const place = 6 - 2 * number;
        const levels = toLevels(this.words[number]);
        const clean = syndrome(this.words[number]) === OFFSETS[number];
        const other = sum.used && sum.fits(levels, error) < -TEXT_CHANGE;
        if (other && !this.placeSure && !sum.doubted) {
            sum.doubted = true;
            this.current.block[number] = 0;
            this.setLevel(place, 3);
            return;
        }
        if (other) for (const old of list) old.clear();
        sum.doubted = false;
        sum.confirmed += this.placeSure ? 2 : 1;
        sum.add(levels, Math.log((1 - error) / error));
        const { data, lead } = sum.decode(OFFSETS[number]);
        const usable = lead >= doubtful;
        const certain = lead >= TEXT_CERTAIN && sum.confirmed >= 2;
        this.current.block[number] = usable ? data : 0;
        // The Webserver never replaces level 0 by the right text of a weaker group
        this.setLevel(place, !usable ? 3 : !certain ? 2 : clean && this.placeSure ? 0 : 1);
    }
}

module.exports = { RdsText };
