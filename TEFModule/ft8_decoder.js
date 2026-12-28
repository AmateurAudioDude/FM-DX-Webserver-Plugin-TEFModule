/*
    Finds the FT8 signals in the sound of one round of 15 seconds. Every signal that it can read
    is taken out of the sound, so that the weaker ones under it can be read after that.
*/

'use strict';

const createFft = require('./ft8_fft');
const createText = require('./ft8_text');
const { BITS, decode } = require('./ft8_code');
const { RATE, SYMBOL, TONES, SPACING, SYNC, SYNC_STARTS, DATA_STARTS, DATA_LENGTH, TONE_BITS, getTones, getPhases, getRamp } = require('./ft8_wave');

const EARLY = 2;                    // Seconds of sound from before the round
const LENGTH = Math.round(17.6 * RATE);
const START = 0.5;                  // Seconds into the round, where a signal begins

const LOWEST = 100;                 // Hz
const HIGHEST = 3900;
const PASSES = 3;
const MOST_TIME = 10000;            // ms
const MOST_CANDIDATES = 200;        // A pass

const FINE = 2 * SYMBOL;            // Two points for each tone
const STEP = SYMBOL / 4;
const STEPS = Math.floor((LENGTH - SYMBOL) / STEP) + 1;
const BINS = FINE / 2;
const BIN_HZ = RATE / FINE;
const LAST_START = 5 * RATE / STEP; // Steps, 2.5 seconds late
const LEAST_SYNC = 1.5;
const SAME_HZ = 4;

const LARGE = 262144;               // For the part of the sound around one signal
const SMALL = 4096;
const NARROW_SYMBOL = SYMBOL * SMALL / LARGE;
const NARROW_RATE = RATE * SMALL / LARGE;
const LARGE_HZ = RATE / LARGE;
const EDGE = 100;
const LEAST_TONES = 7;              // Of the 21 known ones

const MOST_ERRORS = 36;             // Of 174, wrong results of noise are above 25 most of the time
const MOST_AGAINST = 0.075;
const RARE_ERRORS = 24;
const SMOOTH = 60;                  // Samples, for taking a signal out
const SMOOTH_BLOCKS = 33;
const NOISE_WIDTH = 2500;           // Hz, as everybody gives the strength of FT8
const BESIDE = 0.5;                 // dB, the part of a tone that goes over into the next one

const fineFft = createFft(FINE);
const largeFft = createFft(LARGE);
const smallFft = createFft(SMALL);

const power = new Float32Array(STEPS * BINS);
const powerOf7 = new Float32Array(STEPS * BINS);
const largeRe = new Float32Array(LARGE), largeIm = new Float32Array(LARGE);
const narrowRe = new Float32Array(SMALL), narrowIm = new Float32Array(SMALL);
const symbolRe = new Float32Array(TONES * 8), symbolIm = new Float32Array(TONES * 8);

const toneCos = new Float32Array(8 * NARROW_SYMBOL), toneSin = new Float32Array(8 * NARROW_SYMBOL);
for (let tone = 0; tone < 8; tone++) {
    for (let i = 0; i < NARROW_SYMBOL; i++) {
        toneCos[tone * NARROW_SYMBOL + i] = Math.cos(2 * Math.PI * tone * i / NARROW_SYMBOL);
        toneSin[tone * NARROW_SYMBOL + i] = -Math.sin(2 * Math.PI * tone * i / NARROW_SYMBOL);
    }
}

function getMedian(values, share = 0.5) {
    const sorted = Float32Array.from(values).sort();
    return sorted[Math.floor((sorted.length - 1) * share)];
}

function measurePower(sound) {
    const re = new Float32Array(FINE), im = new Float32Array(FINE);
    for (let step = 0; step < STEPS; step += 2) {
        re.fill(0);
        im.fill(0);
        re.set(sound.subarray(step * STEP, step * STEP + SYMBOL));
        if (step + 1 < STEPS) im.set(sound.subarray((step + 1) * STEP, (step + 1) * STEP + SYMBOL));
        fineFft(re, im);
        // Two real ones at a time
        for (let bin = 1; bin < BINS; bin++) {
            const ar = re[bin], ai = im[bin], br = re[FINE - bin], bi = -im[FINE - bin];
            power[step * BINS + bin] = ((ar + br) ** 2 + (ai + bi) ** 2) / 4;
            if (step + 1 < STEPS) power[(step + 1) * BINS + bin] = ((ar - br) ** 2 + (ai - bi) ** 2) / 4;
        }
    }
    for (let step = 0; step < STEPS; step++) {
        for (let bin = 0; bin < BINS - 12; bin++) {
            const at = step * BINS + bin;
            powerOf7[at] = power[at] + power[at + 2] + power[at + 4] + power[at + 6] + power[at + 8] + power[at + 10] + power[at + 12];
        }
    }
}

// The known tones compared with the ones beside them, at every pitch and time
function findCandidates() {
    const first = Math.round(LOWEST / BIN_HZ), last = Math.round((HIGHEST - 8 * SPACING) / BIN_HZ);
    const best = new Float32Array(last + 1), bestStart = new Uint16Array(last + 1);
    const known = new Float32Array(3), all = new Float32Array(3);

    for (let bin = first; bin <= last; bin++) {
        for (let start = 0; start <= LAST_START; start++) {
            for (let group = 0; group < 3; group++) {
                known[group] = all[group] = 0;
                for (let i = 0; i < 7; i++) {
                    const step = start + (SYNC_STARTS[group] + i) * 4;
                    if (step >= STEPS) break;
                    known[group] += power[step * BINS + bin + 2 * SYNC[i]];
                    all[group] += powerOf7[step * BINS + bin];
                }
            }
            const getRatio = (from) => {
                let one = 0, seven = 0;
                for (let group = from; group < 3; group++) {
                    one += known[group];
                    seven += all[group];
                }
                return seven > one ? one / ((seven - one) / 6) : 0;
            };
            // A signal can start before the sound does
            const ratio = Math.max(getRatio(0), getRatio(1));
            if (ratio > best[bin]) {
                best[bin] = ratio;
                bestStart[bin] = start;
            }
        }
    }

    const usual = getMedian(best.subarray(first), 0.4);
    const found = [];
    for (let bin = first; bin <= last; bin++) {
        const quality = best[bin] / usual;
        if (quality >= LEAST_SYNC) found.push({ hz: bin * BIN_HZ, start: bestStart[bin] * STEP / RATE, quality });
    }
    found.sort((a, b) => b.quality - a.quality);
    const kept = [];
    for (const one of found) {
        if (kept.length < MOST_CANDIDATES && !kept.some((other) => Math.abs(other.hz - one.hz) < SAME_HZ && Math.abs(other.start - one.start) < 0.04)) kept.push(one);
    }
    return kept;
}

// The sound around one signal, with its lowest tone at 0 Hz
function getNarrow(hz) {
    const middle = Math.round(hz / LARGE_HZ);
    const low = -Math.round(1.5 * SPACING / LARGE_HZ), high = Math.round(8.5 * SPACING / LARGE_HZ);
    narrowRe.fill(0);
    narrowIm.fill(0);
    for (let i = low; i <= high; i++) {
        const place = Math.min(i - low, high - i);
        const share = (place < EDGE ? (1 - Math.cos(Math.PI * place / EDGE)) / 2 : 1) / SMALL;
        const to = (i + SMALL) % SMALL;
        // Real and imaginary change places, which turns the transform around
        narrowRe[to] = largeIm[middle + i] * share;
        narrowIm[to] = largeRe[middle + i] * share;
    }
    smallFft(narrowRe, narrowIm);
    return { re: narrowIm, im: narrowRe };
}

function getSyncPower({ re, im }, start, offset = 0) {
    let result = 0;
    for (const group of SYNC_STARTS) {
        for (let i = 0; i < 7; i++) {
            const from = start + (group + i) * NARROW_SYMBOL, tone = SYNC[i];
            if (from < 0 || from + NARROW_SYMBOL > SMALL) continue;
            const turn = -2 * Math.PI * (tone * SPACING + offset) / NARROW_RATE;
            const stepCos = Math.cos(turn), stepSin = Math.sin(turn);
            let c = 1, s = 0, sumRe = 0, sumIm = 0;
            for (let k = 0; k < NARROW_SYMBOL; k++) {
                sumRe += re[from + k] * c - im[from + k] * s;
                sumIm += re[from + k] * s + im[from + k] * c;
                const next = c * stepCos - s * stepSin;
                s = c * stepSin + s * stepCos;
                c = next;
            }
            result += sumRe * sumRe + sumIm * sumIm;
        }
    }
    return result;
}

function getBestStart(narrow, middle, reach) {
    let best = middle, most = -1;
    for (let start = middle - reach; start <= middle + reach; start++) {
        const value = getSyncPower(narrow, start);
        if (value > most) [most, best] = [value, start];
    }
    return best;
}

function measureSymbols({ re, im }, start) {
    for (let symbol = 0; symbol < TONES; symbol++) {
        const from = start + symbol * NARROW_SYMBOL;
        const isInside = from >= 0 && from + NARROW_SYMBOL <= SMALL;
        for (let tone = 0; tone < 8; tone++) {
            let sumRe = 0, sumIm = 0;
            if (isInside) {
                for (let i = 0; i < NARROW_SYMBOL; i++) {
                    const c = toneCos[tone * NARROW_SYMBOL + i], s = toneSin[tone * NARROW_SYMBOL + i];
                    sumRe += re[from + i] * c - im[from + i] * s;
                    sumIm += re[from + i] * s + im[from + i] * c;
                }
            }
            symbolRe[symbol * 8 + tone] = sumRe;
            symbolIm[symbol * 8 + tone] = sumIm;
        }
    }
}

function countKnownTones() {
    let count = 0;
    for (const group of SYNC_STARTS) {
        for (let i = 0; i < 7; i++) {
            const at = (group + i) * 8;
            let best = 0, most = -1;
            for (let tone = 0; tone < 8; tone++) {
                const value = symbolRe[at + tone] ** 2 + symbolIm[at + tone] ** 2;
                if (value > most) [most, best] = [value, tone];
            }
            if (best === SYNC[i]) count++;
        }
    }
    return count;
}

// How sure each bit is, from one to three tones together. More together is better for a steady signal
function getBits(count, isRelative = false) {
    const values = new Float32Array(BITS);
    const size = 8 ** count;
    const combined = new Float32Array(size);
    DATA_STARTS.forEach((start, half) => {
        for (let i = 0; i < DATA_LENGTH; i += count) {
            const used = Math.min(count, DATA_LENGTH - i), usedSize = 8 ** used;
            for (let choice = 0; choice < usedSize; choice++) {
                let re = 0, im = 0;
                for (let k = 0; k < used; k++) {
                    const at = (start + i + k) * 8 + ((choice >> (3 * (used - 1 - k))) & 7);
                    re += symbolRe[at];
                    im += symbolIm[at];
                }
                combined[choice] = Math.sqrt(re * re + im * im);
            }
            for (let bit = 0; bit < 3 * used; bit++) {
                const shift = 3 * used - 1 - bit, tone = 3 * Math.floor(shift / 3), inTone = shift % 3;
                let one = 0, zero = 0;
                for (let choice = 0; choice < usedSize; choice++) {
                    if ((TONE_BITS[(choice >> tone) & 7] >> inTone) & 1) one = Math.max(one, combined[choice]);
                    else zero = Math.max(zero, combined[choice]);
                }
                const most = isRelative ? Math.max(one, zero) : 1;
                values[(half * DATA_LENGTH + i) * 3 + bit] = most > 0 ? (one - zero) / most : 0;
            }
        }
    });
    let sum = 0, squares = 0;
    for (const value of values) {
        sum += value;
        squares += value * value;
    }
    const spread = Math.sqrt(Math.max(squares / BITS - (sum / BITS) ** 2, 1e-30));
    for (let i = 0; i < BITS; i++) values[i] *= 2.83 / spread;
    return values;
}

function readBits(text) {
    const ways = [getBits(1), getBits(2), getBits(3), getBits(1, true)];
    for (const withSearch of [false, true]) {
        for (const values of ways) {
            const result = decode(values, withSearch);
            if (!result || result.errors > MOST_ERRORS || result.against > MOST_AGAINST) continue;
            const { text: message, isRare, calls } = text.getText(result.bits);
            if (!message || (isRare && (result.way === 'search' || result.errors > RARE_ERRORS))) continue;
            calls.forEach(text.remember);
            return { message, ...result };
        }
    }
    return null;
}

// In dB, compared with the noise in 2500 Hz
function getStrength(tones, noise) {
    let signal = 0;
    for (let i = 0; i < TONES; i++) signal += symbolRe[i * 8 + tones[i]] ** 2 + symbolIm[i * 8 + tones[i]] ** 2;
    const inSound = signal / TONES / noise - 1;
    return 10 * Math.log10(Math.max(inSound, 0.001) * SPACING / NOISE_WIDTH) + BESIDE;
}

function getNoise(hz) {
    const middle = Math.round((hz + 3.5 * SPACING) / BIN_HZ);
    const values = [];
    for (let step = 0; step < STEPS; step += 8) {
        for (let bin = Math.max(20, middle - 60); bin <= Math.min(BINS - 1, middle + 60); bin += 2) if (power[step * BINS + bin] > 0) values.push(power[step * BINS + bin]);
    }
    // The power of noise has its median at ln 2 of the average, lower down signals count less
    return values.length ? getMedian(values, 0.3) / 0.3567 : 1;
}

function takeOut(sound, tones, hz, start) {
    const phases = getPhases(tones, hz), from = Math.round(start * RATE);
    const blocks = Math.floor(phases.length / SMOOTH);
    const partRe = new Float64Array(blocks), partIm = new Float64Array(blocks);
    const cos = new Float32Array(phases.length), sin = new Float32Array(phases.length);
    for (let i = 0; i < phases.length; i++) {
        cos[i] = Math.cos(phases[i]);
        sin[i] = Math.sin(phases[i]);
        const value = sound[from + i];
        if (value === undefined) continue;
        const block = Math.min(blocks - 1, Math.floor(i / SMOOTH));
        partRe[block] += value * cos[i];
        partIm[block] -= value * sin[i];
    }

    const smoothRe = new Float64Array(blocks), smoothIm = new Float64Array(blocks);
    for (let block = 0; block < blocks; block++) {
        let all = 0;
        for (let k = -SMOOTH_BLOCKS; k <= SMOOTH_BLOCKS; k++) {
            if (block + k < 0 || block + k >= blocks) continue;
            const share = Math.cos(Math.PI * k / (2 * SMOOTH_BLOCKS + 2)) ** 2;
            all += share;
            smoothRe[block] += share * partRe[block + k];
            smoothIm[block] += share * partIm[block + k];
        }
        smoothRe[block] *= 2 / (all * SMOOTH);
        smoothIm[block] *= 2 / (all * SMOOTH);
    }

    for (let i = 0; i < phases.length; i++) {
        if (sound[from + i] === undefined) continue;
        const place = Math.max(0, Math.min(blocks - 1, i / SMOOTH - 0.5)), block = Math.min(blocks - 2, Math.floor(place)), share = place - block;
        const re = smoothRe[block] * (1 - share) + smoothRe[block + 1] * share, im = smoothIm[block] * (1 - share) + smoothIm[block + 1] * share;
        sound[from + i] -= getRamp(i) * (re * cos[i] - im * sin[i]);
    }
}

function read(candidate, text) {
    const coarse = getNarrow(candidate.hz);
    let start = getBestStart(coarse, Math.round(candidate.start * NARROW_RATE), 8);
    let offset = 0, most = -1;
    for (let hz = -2.5; hz <= 2.5; hz += 0.5) {
        const value = getSyncPower(coarse, start, hz);
        if (value > most) [most, offset] = [value, hz];
    }
    const hz = candidate.hz + offset;
    const narrow = offset ? getNarrow(hz) : coarse;
    start = getBestStart(narrow, start, 4);
    measureSymbols(narrow, start);
    if (countKnownTones() < LEAST_TONES) return null;
    const result = readBits(text);
    return result && { ...result, hz, start: start / NARROW_RATE };
}

module.exports = () => {
    const text = createText();

    // sound: 12000 samples a second from EARLY before the round on, LENGTH of them. The surest
    // signals are first, so a slow computer only misses weak ones
    function decodeRound(sound) {
        const found = [];
        const noises = [];
        const end = performance.now() + MOST_TIME;
        for (let pass = 0; pass < PASSES && performance.now() < end; pass++) {
            measurePower(sound);
            const candidates = findCandidates();
            largeRe.fill(0);
            largeIm.fill(0);
            largeRe.set(sound);
            largeFft(largeRe, largeIm);

            let isNew = false;
            for (const candidate of candidates) {
                if (performance.now() > end) break;
                const result = read(candidate, text);
                if (!result) continue;
                const tones = getTones(result.bits);
                const known = found.find((one) => one.text === result.message);
                if (known && Math.abs(known.hz - result.hz) < 2 * SPACING) continue;
                const noise = noises[Math.round(result.hz / 100)] ??= getNoise(result.hz);
                if (!known) found.push({ text: result.message, hz: result.hz, seconds: result.start - EARLY - START, db: getStrength(tones, noise), errors: result.errors, against: result.against, way: result.way, pass });
                takeOut(sound, tones, result.hz, result.start);
                isNew = true;
            }
            if (!isNew) break;
        }
        return found.sort((a, b) => a.hz - b.hz);
    }

    return { decodeRound };
};

Object.assign(module.exports, { RATE, EARLY, LENGTH, START });
