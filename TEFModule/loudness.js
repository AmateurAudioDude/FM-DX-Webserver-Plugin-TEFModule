/*
    Loudness in LKFS (ITU-R BS.1770-4) of the sound that the Webserver gets, short-term over 3 s and
    integrated since tuning. 0 dB is the full scale of that sound, the setting loudnessOffsetDb makes
    it 75 kHz deviation.
*/

'use strict';

const RATE = 48000;
const STEP = RATE / 10;             // 100 ms
const BLOCK = 4;                    // Steps, for the gates
const SHORT = 30;                   // Steps
const LOWEST = -70;                 // LKFS, blocks below don't count
const GATE = 10;                    // dB, nor do blocks this far below the mean
const BINS_PER_DB = 10;
const BINS = 90 * BINS_PER_DB;
const LEAST_STATE = 1e-30;          // Smaller numbers are slow on some computers

const SETTLE_TIME = 1000;           // ms after tuning, the sound from before is still on its way
const KEEP_TIME = 300000;           // ms, it goes on for a while when nobody looks

// K-weighting at 48 kHz: a shelf, then a high-pass
const [B0, B1, B2, A1, A2] = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585];
const [H1, H2] = [-1.99004745483398, 0.99007225036621];

const toLkfs = (power) => 10 * Math.log10(power) - 0.691;
const getMean = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;

function filter(value, state) {
    const shelf = B0 * value + state[0];
    state[0] = B1 * value - A1 * shelf + state[1];
    state[1] = B2 * value - A2 * shelf;
    const high = shelf + state[2];
    state[2] = -2 * shelf - H1 * high + state[3];
    state[3] = shelf - H2 * high;
    return high;
}

function createMeter() {
    let states, steps, sums, counts, energy, frames;

    function clear() {
        states = [new Float64Array(4), new Float64Array(4)];
        steps = [];
        sums = new Float64Array(BINS);
        counts = new Float64Array(BINS);
        energy = frames = 0;
    }

    // Mono counts as the same sound in both channels
    function finishStep(channels) {
        steps.push(energy / STEP * (channels === 1 ? 2 : 1));
        if (steps.length > SHORT) steps.shift();
        energy = frames = 0;
        for (const state of states) state.forEach((value, i) => { if (Math.abs(value) < LEAST_STATE) state[i] = 0; });
        if (steps.length < BLOCK) return;
        const power = getMean(steps.slice(-BLOCK)), bin = Math.floor((toLkfs(power) - LOWEST) * BINS_PER_DB);
        if (bin < 0) return;
        const place = Math.min(BINS - 1, bin);
        sums[place] += power;
        counts[place]++;
    }

    function getIntegrated(from = 0) {
        let sum = 0, count = 0;
        for (let i = from; i < BINS; i++) {
            sum += sums[i];
            count += counts[i];
        }
        return toLkfs(sum / count);
    }

    clear();
    return {
        clear,

        // 16 bits
        add(samples, channels) {
            const used = Math.min(2, channels);
            for (let i = 0; i + channels <= samples.length; i += channels) {
                for (let channel = 0; channel < used; channel++) {
                    const value = filter(samples[i + channel] / 32768, states[channel]);
                    energy += value * value;
                }
                if (++frames === STEP) finishStep(channels);
            }
        },

        getValues() {
            if (steps.length < SHORT) return {};
            const gate = Math.floor((getIntegrated() - GATE - LOWEST) * BINS_PER_DB);
            return { shortTerm: toLkfs(getMean(steps)), integrated: getIntegrated(Math.max(0, gate || 0)) };
        }
    };
}

module.exports = () => {
    const meter = createMeter();
    let audioServer = null;
    let stream = null;
    let rest = Buffer.alloc(0);
    let wantedAt = -Infinity;
    let usableFrom = 0;
    let offset = 0;

    function addPiece(chunk) {
        const channels = Number(audioServer.Server?.Channels) || 2;     // Text after saving the setup page
        const data = rest.length ? Buffer.concat([rest, chunk]) : chunk;
        const size = data.length - data.length % (channels * 2);
        rest = data.subarray(size);
        if (Date.now() >= usableFrom) meter.add(new Int16Array(new Uint8Array(data.subarray(0, size)).buffer), channels);
    }

    function startOver() {
        meter.clear();
        usableFrom = Date.now() + SETTLE_TIME;
    }

    return {
        startOver,
        setOffset(db) { offset = db; },

        // Often enough to find the sound again when the Webserver starts its recording program again
        check(isWanted) {
            const now = Date.now();
            if (isWanted) wantedAt = now;
            const active = now - wantedAt < KEEP_TIME;
            if (active) audioServer ??= require('../../server/stream/3las.server');
            const current = active ? audioServer.Server?.StdIn : null;
            const next = current && current !== process.stdin ? current : null;
            if (next === stream) return;
            stream?.off('data', addPiece);
            if (!stream || !next) meter.clear();
            stream = next;
            rest = Buffer.alloc(0);
            stream?.on('data', addPiece);
        },

        stop() {
            wantedAt = -Infinity;
            this.check(false);
        },

        getValues() {
            const { shortTerm, integrated } = stream ? meter.getValues() : {};
            return { shortTerm: shortTerm + offset, integrated: integrated + offset };
        }
    };
};

module.exports.createMeter = createMeter;
