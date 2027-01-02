/*
    The oscilloscope. For it the tuner spreads its samples over 49 ms or more, in pieces of 4 with pauses
    in between. That is a picture of 28 ms plus one cycle of 50 Hz, so there is always a place to
    start the wave. The normal snapshots show how the sound moves between the pieces.
*/

'use strict';

const { SAMPLES, getScale, getCorrelation } = require('./mpx_math');

const PIECES = SAMPLES / 4;
const STEP = 4;                     // us, for the pauses
const PAUSES = Array.from({ length: PIECES }, (_, i) => (i * 29 & 63) * STEP);

const VALUES = 1024;                // This, the time and the start are as with a soundcard
const BEFORE = 128;
const INTERVAL = 5.19 / 192;        // ms
const ARM_KHZ = 0.75;
const PATIENCE = 400;               // ms without a place to start the wave

const ORDER = 160;
const KERNEL_LENGTH = 16384;        // Samples, 97 ms. A long snapshot has to fit in it, and took 65 ms on one board
const KERNEL_BLUR = 5;              // A piece can be one frame of 4 samples late
const PILOT_COS = Math.cos(2 * Math.PI * 19000 / 168750);
const NO_PILOT = [2 + 4 * PILOT_COS ** 2, -4 * PILOT_COS, 1].map((weight) => weight / (2 - 2 * PILOT_COS) ** 2);
const BASS_SHARE = 0.05;
const BASS_TIME = 170;              // Samples, 1 ms

// Correlation of the averages of 4 samples. The time of a piece is not exact, so the pilot has to
// count as noise and other high tones for a part
function getKernel(correlation) {
    const smooth = (values, weights) => values.map((_, i) => {
        let sum = weights[0] * values[i];
        for (let j = 1; j < weights.length; j++) sum += weights[j] * (values[Math.abs(i - j)] + values[Math.min(KERNEL_LENGTH - 1, i + j)]);
        return sum;
    });
    let values = smooth(correlation, [4 / 16, 3 / 16, 2 / 16, 1 / 16]);
    const all = values[0];
    for (let i = 0; i < KERNEL_BLUR; i++) values = smooth(values, [0.5, 0.25]);
    values = smooth(values, NO_PILOT);
    const noise = all - values[0] + 0.002 * correlation[0] + 0.1;

    // The snapshots are too short to show how bass moves, without this it can look like a constant
    values = values.map((value, i) => value + BASS_SHARE * all * Math.exp(-i / BASS_TIME));
    const at = (lag) => {
        const position = Math.abs(lag), low = Math.floor(position);
        return low < KERNEL_LENGTH - 1 ? values[low] + (values[low + 1] - values[low]) * (position - low) : 0;
    };
    return { at, noise };
}

// Weights of the pieces for the most likely curve through them, with Cholesky's method
function getWeights({ at, noise }, times, averages) {
    const rows = times.map((time, i) => Float64Array.from(times.slice(0, i + 1), (other) => at(time - other)));
    const weights = Float64Array.from(averages);
    for (let i = 0; i < PIECES; i++) {
        const row = rows[i];
        row[i] += noise;
        for (let j = 0; j < i; j++) {
            const other = rows[j];
            let sum = row[j];
            for (let k = 0; k < j; k++) sum -= row[k] * other[k];
            row[j] = sum / other[j];
            row[i] -= row[j] * row[j];
            weights[i] -= row[j] * weights[j];
        }
        row[i] = Math.sqrt(Math.max(row[i], 1e-6));
        weights[i] /= row[i];
    }
    for (let i = PIECES - 1; i >= 0; i--) {
        weights[i] /= rows[i][i];
        for (let j = 0; j < i; j++) weights[j] -= rows[i][j] * weights[i];
    }
    return weights;
}

module.exports = () => {
    let kernel = null;
    let lastTrigger = 0;

    // Where the wave goes up through zero, or -1. The level before it keeps the pilot from starting it
    function getStart(curve, lowestLevel, now) {
        const last = curve.length - VALUES;
        const armLevel = Math.max(lowestLevel, 0.2 * curve.reduce((max, value) => Math.max(max, Math.abs(value)), 0));
        let armed = false;
        for (let i = 0; i <= last + BEFORE; i++) {
            if (curve[i] < -armLevel) armed = true;
            else if (armed && curve[i] >= 0) {
                if (i >= BEFORE) {
                    lastTrigger = now;
                    return i - BEFORE;
                }
                armed = false;
            }
        }
        return now - lastTrigger > PATIENCE ? 0 : -1;
    }

    return {
        COMMAND: `Nm2${STEP}`,
        WORDS: PIECES * 2,
        INTERVAL,
        clear() { kernel = null; },
        isReady: () => kernel !== null,
        fits: (time, rate) => time / 1000 * rate < KERNEL_LENGTH,

        // Normal snapshots without the zero line
        learn(pieces) {
            kernel = getKernel(getCorrelation(pieces, ORDER, KERNEL_LENGTH) || new Float64Array(KERNEL_LENGTH));
        },

        // A long snapshot of this many ms, gives the picture in kHz deviation or null
        getPicture(samples, rate, time, zero, now) {
            if (!kernel) return null;
            const pause = (time - PAUSES.reduce((sum, value) => sum + value, 0) / 1000) / PIECES;
            const perMs = rate / 1000, interval = INTERVAL * perMs;
            const times = [];
            for (let i = 0, at = 0; i < PIECES; i++) {
                times.push(at * perMs);
                at += pause + PAUSES[i] / 1000;
            }
            const averages = times.map((_, i) => samples.slice(i * 4, i * 4 + 4).reduce((sum, value) => sum + value, 0) / 4 - zero);
            const weights = getWeights(kernel, times, averages);
            const getCurve = (at) => times.reduce((sum, piece, i) => sum + weights[i] * kernel.at(at - piece), 0);

            const curve = Float64Array.from({ length: Math.floor(times[PIECES - 1] / interval) + 1 }, (_, i) => getCurve(i * interval));
            if (curve.length < VALUES) return null;
            const scale = getScale(rate);
            const start = getStart(curve, ARM_KHZ / scale, now);
            if (start < 0) return null;

            // The curve has no pilot and no stereo sound, so what is left of the nearest piece goes on top. A lot
            // more than in the other pieces is an edge of the wave inside a piece
            const rest = times.map((piece, i) => {
                const value = getCurve(piece) + zero;
                return samples.slice(i * 4, i * 4 + 4).map((sample) => sample - value);
            });
            const limit = 3 * rest.flat().map(Math.abs).sort((a, b) => a - b)[SAMPLES / 2];
            const lowest = Math.min(...samples) - zero, highest = Math.max(...samples) - zero;
            const picture = new Float64Array(VALUES);
            for (let i = 0, piece = 0; i < VALUES; i++) {
                const at = (start + i) * interval;
                while (piece < PIECES - 1 && times[piece + 1] - at < at - times[piece]) piece++;
                const value = curve[start + i] + Math.min(limit, Math.max(-limit, rest[piece][(start + i) & 3]));
                picture[i] = Math.min(highest, Math.max(lowest, value)) * scale;
            }
            return picture;
        }
    };
};
