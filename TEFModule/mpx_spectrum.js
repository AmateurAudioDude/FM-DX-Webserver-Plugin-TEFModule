/*
    The spectrum of the MPX samples of the tuner, 0 dB is 75 kHz deviation. The browser runs this
    as a worker, with the settings of the visitor. The tuner gives pieces of 3 or 7.6 ms, that is a
    value every 330 or 132 Hz. There are three ways to show them:
    raw     these values, with wide lines
    smooth  the same with the curve between the values
    sharp   a model of the pieces (Burg's method), carried on to the length that a soundcard would use
*/

'use strict';

if (typeof importScripts === 'function') importScripts('mpx_math.js');
const math = typeof require === 'function' ? require('./mpx_math') : mpxMath;

const LINE_100 = 4096 / 192000;     // Seconds for lines of 100 Hz
const FFT_LENGTH = 8192;
const ROUNDING_SHARE = 0.8;         // Of the noise of 8 bit samples that is taken off
const FLOOR_WIDTH = 50;             // Lines on both sides, 1 kHz

const LAST_KHZ = 73;
const POINTS = 730;
const LOWEST_DB = -100;

const WINDOWS = { none: [1], hann: [0.5, -0.5], blackman: [0.35875, -0.48829, 0.14128, -0.01168] };

const kept = new Map();
function keep(key, create) {
    if (!kept.has(key)) kept.set(key, create());
    return kept.get(key);
}

const getWindow = (name, length) => Float64Array.from({ length }, (_, i) => (
    WINDOWS[name].reduce((sum, value, n) => sum + value * Math.cos(2 * Math.PI * n * i / length), 0)
));

const getSum = (values) => values.reduce((sum, value) => sum + value, 0);

// For every line the way from the amplitude in the samples to a share of 75 kHz
const getCorrection = (rate, size) => keep(`${rate} ${size}`, () => (
    Float64Array.from({ length: size / 2 }, (_, k) => math.getToneScale(rate, k * rate / size) / math.FULL_KHZ)
));

// The power of the first half of the lines, for a power of 2 and 5 times that
function getPower(values, size) {
    const parts = size % 5 ? 1 : 5, length = size / parts;
    const list = Array.from({ length: parts }, (_, part) => {
        const re = new Float64Array(length), im = new Float64Array(length);
        for (let i = part; i < values.length; i += parts) re[(i - part) / parts] = values[i];
        math.fft(re, im);
        return { re, im };
    });
    return Float64Array.from({ length: size / 2 }, (_, k) => {
        let a = 0, b = 0;
        list.forEach(({ re, im }, part) => {
            const angle = -2 * Math.PI * part * k / size, cos = Math.cos(angle), sin = Math.sin(angle), i = k % length;
            a += re[i] * cos - im[i] * sin;
            b += re[i] * sin + im[i] * cos;
        });
        return a * a + b * b;
    });
}

// The mean of the pieces
function getPieceLines(pieces, rate, size, name) {
    const window = keep(`window ${name} ${pieces[0].length}`, () => getWindow(name, pieces[0].length));
    const correction = getCorrection(rate, size), scale = (getSum(window) / 2) ** 2 * pieces.length;
    const lines = new Float64Array(size / 2);
    for (const samples of pieces) {
        const power = getPower(window.map((value, i) => value * samples[i]), size);
        for (let k = 0; k < lines.length; k++) lines[k] += power[k] / scale;
    }
    return lines.map((power, k) => power * correction[k] ** 2);
}

// The correlation of the window
function getLag(name, length) {
    const re = new Float64Array(FFT_LENGTH), im = new Float64Array(FFT_LENGTH), window = getWindow(name, length);
    re.set(window);
    math.fft(re, im);
    for (let k = 0; k < FFT_LENGTH; k++) {
        re[k] = re[k] ** 2 + im[k] ** 2;
        im[k] = 0;
    }
    math.fft(re, im);
    return re.slice(0, length).map((value) => value / FFT_LENGTH / (getSum(window) / 2) ** 2);
}

function getModelLines(pieces, rate, { detail, width, window: name, clean }) {
    const length = Math.min(FFT_LENGTH / 2, Math.round(LINE_100 * 100 / width * rate));
    const window = keep(`lag ${name} ${length}`, () => getLag(name, length));
    const correction = getCorrection(rate, FFT_LENGTH);
    const correlation = math.getCorrelation(pieces, detail, length);
    const re = new Float64Array(FFT_LENGTH), im = new Float64Array(FFT_LENGTH), lines = FFT_LENGTH / 2;
    if (!correlation) return re.slice(0, lines);

    re[0] = correlation[0] * window[0];
    for (let i = 1; i < length; i++) re[i] = re[FFT_LENGTH - i] = correlation[i] * window[i];
    math.fft(re, im);

    // The level around each line decides how much of it is rounding noise. That keeps the floor
    // calm, and the harmonic mean hardly notices strong lines nearby
    const rounding = clean ? ROUNDING_SHARE / 12 * window[0] : 0;
    const sums = new Float64Array(lines + 1);
    for (let k = 0; k < lines; k++) sums[k + 1] = sums[k] + 1 / Math.max(re[k], 1e-9);
    return Float64Array.from({ length: lines }, (_, k) => {
        const low = Math.max(0, k - FLOOR_WIDTH), high = Math.min(lines, k + FLOOR_WIDTH + 1);
        const around = Math.max((high - low) / (sums[high] - sums[low]), re[k] / 2);
        return Math.max(1e-12, re[k]) * Math.max(0.05, 1 - rounding / around) * correction[k] ** 2;
    });
}

const toDb = (power) => Math.max(LOWEST_DB, 10 * Math.log10(power));

// The points in dB, and in kHz the place of the first and the distance between them
function getSpectrum(pieces, rate, options) {
    if (options.method === 'raw') {
        const size = pieces[0].length, step = rate / size / 1000;
        const lines = getPieceLines(pieces, rate, size, options.window);
        return { points: Float32Array.from(lines.slice(0, Math.floor(LAST_KHZ / step) + 1), toDb), first: 0, step };
    }

    // The highest line in every 100 Hz
    const lines = options.method === 'smooth' ? getPieceLines(pieces, rate, FFT_LENGTH, options.window) : getModelLines(pieces, rate, options);
    const step = LAST_KHZ / POINTS, highest = new Float64Array(POINTS);
    for (let k = 0; k < lines.length; k++) {
        const point = Math.floor(k * rate / FFT_LENGTH / 1000 / step);
        if (point >= POINTS) break;
        highest[point] = Math.max(highest[point], lines[k]);
    }
    return { points: Float32Array.from(highest, toDb), first: step / 2, step };
}

if (typeof module === 'object') module.exports = getSpectrum;
else onmessage = ({ data: { pieces, rate, options } }) => postMessage(getSpectrum(pieces, rate, options));
