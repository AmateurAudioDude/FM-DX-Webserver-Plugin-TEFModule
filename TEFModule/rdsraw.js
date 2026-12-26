/*
 * RDS decoder for the raw bits of the tuner.
 * JavaScript port of rdsraw.cpp / rdsraw.h from TEF6686_ESP32 v3.0.0 by PE5PVB (GPL-3.0).
 * STATION_QUALITY, DATA_QUALITY and B_ERRORS are different for each mode, see decoder.js
 */

const BLOCK_BITS = 26;
const GROUP_BITS = 104;
const HOLD_BLOCKS = 13;
const LOST_BLOCKS = 66;
const EVIDENCE = [53, 22, 6, -7];
const SYNC_EVIDENCE = 140;
const MAX_EVIDENCE = 250;
const REPAIR_LIMIT = 130;
const STATION_LEAK = 32;            // PI, PE5PVB original: 32
const DATA_LEAK = 8;                // PS and RT, PE5PVB original: 8
const SERVICE_BITS = 0x07E0;
const OFFSETS = [0x0FC, 0x198, 0x168, 0x1B4, 0x350];
const SUM_BITS = 27;
const MEMORY = 128;
const PAST = 27;
const POWER = 1048576;
const WORD_MASK = 0x3FFFFFF;
const NO_REPAIR = 255;

const CLEAN = 0, SINGLE = 1, DOUBLE = 2, NONE = 3;

function popcount(value) {
    value -= (value >>> 1) & 0x55555555;
    value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
    return (((value + (value >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
}

function syndrome(word) {
    for (let i = BLOCK_BITS - 1; i >= 10; i--) if (word & (1 << i)) word ^= 0x5B9 << (i - 10);
    return word;
}

function readingError(place) {
    return ((3 << place) >>> 1) & WORD_MASK;
}

const repairs = new Uint8Array(1024).fill(NO_REPAIR);
repairs[0] = 0;
for (let i = 0; i < 27; i++) repairs[syndrome(readingError(i))] = 1 + i;
for (let distance = 1; distance <= 3; distance++) {
    for (let i = 0; i + distance < 27; i++) {
        const s = syndrome(readingError(i) ^ readingError(i + distance));
        if (repairs[s] === NO_REPAIR) repairs[s] = 1 + 27 * distance + i;
    }
}

function makeBlock(number, data) {
    const word = data << 10;
    return word | (syndrome(word) ^ OFFSETS[number]);
}

function toLevels(word) {
    let result = 0, level = 0;
    for (let i = BLOCK_BITS - 1; i >= 0; i--) {
        level ^= (word >> i) & 1;
        result = result << 1 | level;
    }
    return result;
}

function readingErrors(one, other) {
    const errors = popcount(toLevels(one ^ other));
    return errors <= 13 ? errors : 27 - errors;
}

const typeLevels = new Int32Array(32), lowLevels = new Int32Array(32);
for (let i = 0; i < 32; i++) {
    typeLevels[i] = toLevels(makeBlock(1, i << 11) ^ makeBlock(1, 0));
    lowLevels[i] = toLevels(makeBlock(1, i) ^ makeBlock(1, 0));
}

let repairWrong = 0;
function repair(number, syn) {
    let entry = repairs[syn ^ OFFSETS[number]];
    if (number === 2) entry = Math.min(entry, repairs[syn ^ OFFSETS[4]]);
    repairWrong = 0;
    if (entry === 0) return CLEAN;
    if (entry === NO_REPAIR) return NONE;
    const distance = Math.floor((entry - 1) / 27);
    const place = (entry - 1) % 27;
    repairWrong = readingError(place);
    if (distance === 0) return SINGLE;
    repairWrong ^= readingError(place + distance);
    return DOUBLE;
}

class Sum {
    constructor() {
        this.total = new Int32Array(SUM_BITS);
        this.power = 0;
    }

    clear() {
        this.total.fill(0);
        this.power = 0;
    }

    add(levels, leak) {
        const total = this.total;
        let same = 0;
        for (let i = 0; i < SUM_BITS; i++) same += (levels >> i) & 1 ? total[i] : -total[i];
        if (same < 0) levels = ~levels;
        let result = 0;
        for (let i = SUM_BITS - 1; i >= 0; i--) {
            const value = total[i] + ((levels >> i) & 1 ? 128 : -128) - Math.trunc(total[i] / leak);
            total[i] = value;
            result = result << 1 | (value > 0 ? 1 : 0);
        }
        const keep = 1 - 1 / leak;
        this.power = Math.trunc(this.power * keep * keep + POWER);
        return (result ^ result >> 1) & WORD_MASK;
    }

    quality() {
        if (this.power === 0) return 0;
        let sum = 0;
        for (let i = 0; i < SUM_BITS; i++) sum += Math.abs(this.total[i]);
        return sum / (SUM_BITS * 128 * Math.sqrt(this.power / POWER));
    }
}

const newSums = (n) => Array.from({ length: n }, () => new Sum());

class RdsRaw {
    constructor(settings) {
        this.settings = settings;
        this.positions = newSums(GROUP_BITS);
        this.name = newSums(4);
        this.text = Array.from({ length: 16 }, () => newSums(2));
        this.evidence = new Int16Array(GROUP_BITS);
        this.past = new Uint32Array(PAST);
        this.memory = Array.from({ length: 4 }, () => new Uint16Array(MEMORY));
        this.memoryUsed = new Uint8Array(4);
        this.memoryNext = new Uint8Array(4);
        this.words = new Int32Array(4);
        this.clear();
    }

    // For another station
    clear() {
        this.reset();
        this.clearData();
        this.dataStation = 0;
        this.service = this.serviceSeen = 0xFFFF;
        this.station = this.stationScore = 0;
        this.memoryUsed.fill(0);
        this.memoryNext.fill(0);
    }

    // After lost bits: find the blocks again, what is known of the station stays
    reset() {
        this.shift = this.count = this.lastHit = this.delivered = this.history = 0;
        this.phase = 0;
        this.queue = [];
        this.current = { block: [0, 0, 0, 0], errors: 0xFF };
        this.locked = this.started = this.confirmed = false;
        this.evidence.fill(0);
        this.past.fill(0);
        this.levels = 0;
        this.words.fill(0);
        this.clearPositions();
    }

    clearPositions() {
        for (const sum of this.positions) sum.clear();
        this.sumCount = 0;
        this.foundAt = this.foundStation = this.foundPosition = 0;
        this.foundTimes = this.summedErrors = this.summedDoubt = 0;
        this.summed = false;
    }

    clearData() {
        this.textFlag = 2;
        for (const sum of this.name) sum.clear();
        this.clearText();
    }

    clearText() {
        for (const pair of this.text) for (const sum of pair) sum.clear();
    }

    synced() { return this.locked && this.confirmed; }

    // This PI code came out of many groups together
    sure(pi) { return this.summed && pi === this.foundStation; }

    // How much the repeats of that PI code agree: 1.4 for noise
    quality() { return this.positions[this.foundPosition].quality(); }

    // { block: [A, B, C, D], errors } with 2 bits per block, A first:
    // 0 = good, 1 = repaired and seen before, 2 = doubtful, 3 = no data
    get() { return this.queue.shift(); }

    // 32 bits, the oldest one first
    add(bits) {
        for (let i = 31; i >= 0; i--) this.addBit((bits >>> i) & 1);
    }

    addBit(bit) {
        this.shift = (this.shift << 1 | bit) & WORD_MASK;
        const store = Math.floor(this.count / 32) % PAST;
        this.past[store] = this.past[store] << 1 | bit;
        this.levels = (this.levels << 1 | ((this.levels & 1) ^ bit)) & 0x7FFFFFF;
        if (++this.count < BLOCK_BITS) return;
        const syn = syndrome(this.shift);

        for (let number = 0; number < 4; number++) {
            const result = repair(number, syn);
            const position = (this.count + GROUP_BITS - number * BLOCK_BITS) % GROUP_BITS;
            let value = this.evidence[position];
            if (result === CLEAN || value + EVIDENCE[result] <= REPAIR_LIMIT) value += EVIDENCE[result];
            else if (value > REPAIR_LIMIT) value += EVIDENCE[NONE];
            value = Math.max(0, Math.min(MAX_EVIDENCE, value));
            this.evidence[position] = value;
            if (this.locked && position === this.phase) {
                if (result === CLEAN) this.lastHit = this.count;
            } else if (value > SYNC_EVIDENCE &&
                       (!this.locked || value > this.evidence[this.phase] + SYNC_EVIDENCE / 2)) {
                if (this.foundTimes && position !== this.foundPosition) this.clearPositions();
                this.lock(position);
            }
        }

        this.sumPosition();

        if (this.locked && !this.summed && this.count - this.lastHit > LOST_BLOCKS * BLOCK_BITS) {
            this.locked = false;
            this.evidence[this.phase] = 0;
        }
        if (!this.locked) return;
        const distance = (this.count + GROUP_BITS - this.phase) % GROUP_BITS;
        if (distance % BLOCK_BITS === 0) this.addBlock(distance / BLOCK_BITS, this.shift, this.count);
    }

    // Add the last block to the earlier ones at this position, and see if that gives a PI code
    sumPosition() {
        if (++this.sumCount < SUM_BITS) return;
        const position = this.count % GROUP_BITS;
        const sum = this.positions[position];
        const word = sum.add(this.levels, STATION_LEAK);

        if (this.summed && position === this.foundPosition) {
            const errors = readingErrors(this.shift, makeBlock(0, this.foundStation));
            this.summedErrors = this.summedErrors - (this.summedErrors >> 3) + errors;
            if (this.summedErrors > 78) {
                this.clearPositions();
                return;
            }
        }
        if (this.sumCount < 4 * GROUP_BITS || syndrome(word) !== OFFSETS[0]) return;
        const quality = sum.quality();
        if (quality < this.settings.STATION_QUALITY) return;
        const pi = word >> 10;
        if (pi < 0x1000) return;
        if (this.foundTimes && position === this.foundPosition && pi === this.foundStation) {
            if (this.foundTimes < 255) this.foundTimes++;
        } else {
            if (this.foundTimes && this.count - this.foundAt < 3 * GROUP_BITS) {
                // The end of block A with the start of block B also hardly changes, so the first of two neighbours is right
                const after = (position + GROUP_BITS - this.foundPosition) % GROUP_BITS;
                let needed = this.positions[this.foundPosition].quality();
                if (after > 0 && after <= 16) needed *= 1.15;
                else if (after >= GROUP_BITS - 16) needed *= 0.92;
                if (quality < needed) return;
            }
            this.foundTimes = 1;
            this.foundPosition = position;
            this.foundStation = pi;
            this.summed = false;
        }
        this.foundAt = this.count;
        if (this.foundTimes < 2 || this.summed) return;
        for (let back = 7; this.foundTimes < 6 && back <= 16; back++) {
            if (this.positions[(position + GROUP_BITS - back) % GROUP_BITS].quality() > 0.95 * quality) return;
        }
        if (this.locked && this.phase !== position && this.count - this.lastHit <= HOLD_BLOCKS * BLOCK_BITS) return;
        this.summed = true;
        this.summedErrors = 0;
        this.summedDoubt = 0;
        if (this.station !== pi && this.dataStation !== pi) this.clearData();
        this.dataStation = pi;
        this.station = pi;
        this.stationScore = 20;
        if (!this.locked || this.phase !== position) this.lock(position);
        this.confirmed = true;
    }

    // The 26 bits that ended when count was this
    wordAt(end) {
        let word = 0;
        const last = this.count - 1;
        for (let i = end - BLOCK_BITS; i !== end; i++) {
            const filled = Math.floor(i / 32) === Math.floor(last / 32) ? last % 32 + 1 : 32;
            word = word << 1 | ((this.past[Math.floor(i / 32) % PAST] >>> (filled - 1 - i % 32)) & 1);
        }
        return word;
    }

    // Found the blocks. Decode what came before, except for this last block
    lock(position) {
        this.locked = true;
        this.started = this.confirmed = false;
        this.phase = position;
        this.lastHit = this.count;
        this.history = 0;
        const first = Math.max(this.count - (PAST - 1) * 32, 0, this.delivered);
        let end = this.count - Math.floor((this.count - first) / BLOCK_BITS) * BLOCK_BITS + BLOCK_BITS;
        for (; end < this.count; end += BLOCK_BITS) {
            this.addBlock(Math.floor((end + GROUP_BITS - this.phase) % GROUP_BITS / BLOCK_BITS), this.wordAt(end), end);
        }
    }

    known(number, data) {
        if (number === 0) return data === this.station && this.stationScore >= 2;
        const used = this.memoryUsed[number], memory = this.memory[number];
        for (let i = 0; i < used; i++) if (memory[i] === data) return true;
        return false;
    }

    addBlock(number, word, end) {
        const result = repair(number, syndrome(word));
        const data = (word ^ repairWrong) >>> 10;
        this.history = this.history << 1 | (result === CLEAN ? 1 : 0);

        let level = 3;
        if (result !== NONE) {
            const seen = this.known(number, data);
            if (result === CLEAN) level = seen || popcount(this.history) >= 4 ? 0 : 1;
            else if (result === SINGLE) level = seen ? 1 : 2;
            else level = seen ? 1 : 3;

            if (number === 0) {
                const weight = result === CLEAN ? 3 : 1;
                if (data === this.station) this.stationScore = Math.min(20, this.stationScore + weight);
                else if (this.stationScore > weight) this.stationScore -= weight;
                else {
                    this.station = data;
                    this.stationScore = weight;
                }
                if (seen) this.confirmed = true;
            }
            if (number === 1 && (result === CLEAN || (result === SINGLE && seen))) {
                if ((data & SERVICE_BITS) === this.serviceSeen) this.service = this.serviceSeen;
                this.serviceSeen = data & SERVICE_BITS;
            }
            if (number > 0 && (result === CLEAN || (result === SINGLE && (seen || number > 1)))) {
                if (!this.known(number, data)) {
                    this.memory[number][this.memoryNext[number]] = data;
                    this.memoryNext[number] = (this.memoryNext[number] + 1) % MEMORY;
                    if (this.memoryUsed[number] < MEMORY) this.memoryUsed[number]++;
                }
            }
        }

        if (number === 0 && this.summed && result === CLEAN) {
            if (data === this.foundStation) this.summedDoubt = 0;
            else if (++this.summedDoubt >= 2) this.clearPositions();
        }

        if (!this.started) {
            this.current = { block: [0, 0, 0, 0], errors: 0xFF };
            this.words.fill(0);
            this.started = true;
        }
        const place = 6 - 2 * number;
        this.current.block[number] = level < 3 ? data : 0;
        this.setLevel(place, level);

        this.words[number] = word;
        if (number === 3) {
            this.started = false;
            this.finishGroup();
            if (this.current.errors === 0xFF) return;
            this.delivered = end;
            this.queue.push(this.current);
        }
    }

    setLevel(place, level) {
        this.current.errors = (this.current.errors & ~(3 << place)) | level << place;
    }

    // What one group does not give, the groups before it can
    finishGroup() {
        const group = this.current;
        if (this.summed && this.phase === this.foundPosition) {
            if (group.errors >> 6 > 1) {
                group.block[0] = this.foundStation;
                this.setLevel(6, 1);
            } else if (group.block[0] !== this.foundStation) {
                this.setLevel(6, 2);
            }
        }
        if ((group.errors >> 4 & 3) > 1 && !this.matchB()) return;
        const b = group.block[1];
        const type = b >> 12;
        if (type === 0) {
            this.sumData(3, this.name[b & 3]);
        } else if (type === 2 && !(b & 0x0800)) {
            const flag = (b >> 4) & 1;
            if (flag !== this.textFlag) {
                this.clearText();
                this.textFlag = flag;
            }
            this.sumData(2, this.text[b & 15][0]);
            this.sumData(3, this.text[b & 15][1]);
        }
    }

    // Block B with too many errors: which of the 1024 blocks with this TP and PTY does it look like? Only groups 0A, 0B
    // and 2A, and blocks that were received before, can be the answer, but all others count as competition
    matchB() {
        if (this.service === 0xFFFF || this.words[1] === 0) return false;
        const possible = new Int32Array(32);
        for (let i = 0; i < 32; i++) possible[i] = i <= 1 || i === 4 ? -1 : 0;
        for (let i = 0; i < this.memoryUsed[1]; i++) {
            const data = this.memory[1][i];
            if ((data & SERVICE_BITS) === this.service) possible[data >> 11] |= 1 << (data & 0x1F);
        }
        const received = toLevels(this.words[1] ^ makeBlock(1, this.service));
        let best = 27, second = 27, other = 27, found = 0;
        for (let i = 0; i < 32; i++) {
            for (let j = 0; j < 32; j++) {
                let errors = popcount(received ^ typeLevels[i] ^ lowLevels[j]);
                if (errors > 13) errors = 27 - errors;
                if (!(possible[i] >> j & 1)) {
                    if (errors < other) other = errors;
                } else if (errors < best) {
                    second = best;
                    best = errors;
                    found = this.service | i << 11 | j;
                } else if (errors < second) {
                    second = errors;
                }
            }
        }
        if (best > this.settings.B_ERRORS || second < best + 2 || other <= best) return false;
        this.current.block[1] = found;
        this.setLevel(4, 1);
        return true;
    }

    sumData(number, sum) {
        const { DATA_QUALITY } = this.settings;
        const group = this.current;
        const place = 6 - 2 * number;
        const level = group.errors >> place & 3;
        const word = sum.add(toLevels(this.words[number]), DATA_LEAK);
        const usable = syndrome(word) === OFFSETS[number] && sum.quality() >= DATA_QUALITY;
        if (level <= (usable ? 0 : 1)) {
            const good = makeBlock(number, group.block[number]);
            if (word !== good) {
                if (number === 3 && (group.block[1] >> 12) === 0 && sum.quality() > DATA_QUALITY) {
                    for (const part of this.name) part.clear();
                }
                sum.clear();
                sum.add(toLevels(good), DATA_LEAK);
                sum.add(toLevels(good), DATA_LEAK);
            }
            return;
        }
        if (!usable) return;
        group.block[number] = word >> 10;
        this.setLevel(place, 1);
    }
}

module.exports = { RdsRaw, makeBlock, syndrome, OFFSETS };
