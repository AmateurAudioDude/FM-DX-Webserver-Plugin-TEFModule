/*
    The spectrum of the MPX samples of the tuner, 0 dB is 75 kHz deviation. The tuner gives
    pieces of 3 ms, too short for sharp lines. So a model of the last ones (Burg's method) is
    carried on to the length that a soundcard would use.
*/

'use strict';

const { FULL_KHZ, fft, getToneScale, getCorrelation } = require('./mpx_math');

const WINDOW = 4096 / 192000;       // Seconds
const FFT_LENGTH = 8192;
const ORDER = 300;                  // Higher shows finer points, but also more chance
const ROUNDING_SHARE = 0.8;         // Of the noise of 8 bit samples that is taken off
const FLOOR_WIDTH = 50;             // Lines on both sides, 1 kHz

const LAST_KHZ = 73;
const POINTS = 730;
const LOWEST_DB = -100;
const STEPS = 2;                    // Per dB

const re = new Float64Array(FFT_LENGTH);
const im = new Float64Array(FFT_LENGTH);
const settings = new Map();

// What belongs to a sample rate: the length of the window, its correlation, and for every line
// the way from the amplitude in the samples to a share of 75 kHz
function getSettings(rate) {
    if (!settings.has(rate)) {
        const length = Math.min(FFT_LENGTH / 2, Math.round(WINDOW * rate));
        re.fill(0);
        im.fill(0);
        for (let i = 0; i < length; i++) re[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / length);
        fft(re, im);
        for (let k = 0; k < FFT_LENGTH; k++) {
            re[k] = re[k] ** 2 + im[k] ** 2;
            im[k] = 0;
        }
        fft(re, im);
        const window = re.slice(0, length).map((value) => value / FFT_LENGTH / (length / 4) ** 2);
        const correction = Float64Array.from({ length: FFT_LENGTH / 2 }, (_, k) => getToneScale(rate, k * rate / FFT_LENGTH) / FULL_KHZ);
        settings.set(rate, { length, window, correction });
    }
    return settings.get(rate);
}

// A byte for every 100 Hz, the highest line in it
module.exports = function getPoints(pieces, rate) {
    const { length, window, correction } = getSettings(rate);
    const correlation = getCorrelation(pieces, ORDER, length);
    const points = new Uint8Array(POINTS);
    if (!correlation) return points;

    re.fill(0);
    im.fill(0);
    re[0] = correlation[0] * window[0];
    for (let i = 1; i < length; i++) re[i] = re[FFT_LENGTH - i] = correlation[i] * window[i];
    fft(re, im);

    // The level around each line decides how much of it is rounding noise. That keeps the floor
    // calm, and the harmonic mean hardly notices strong lines nearby
    const lines = FFT_LENGTH / 2, rounding = ROUNDING_SHARE / 12 * window[0];
    const sums = new Float64Array(lines + 1);
    for (let k = 0; k < lines; k++) sums[k + 1] = sums[k] + 1 / Math.max(re[k], 1e-9);

    for (let k = 0; k < lines; k++) {
        const point = Math.floor(k * rate / FFT_LENGTH / (LAST_KHZ * 1000) * POINTS);
        if (point >= POINTS) break;
        const low = Math.max(0, k - FLOOR_WIDTH), high = Math.min(lines, k + FLOOR_WIDTH + 1);
        const around = Math.max((high - low) / (sums[high] - sums[low]), re[k] / 2);
        const power = Math.max(1e-12, re[k]) * Math.max(0.05, 1 - rounding / around) * correction[k] ** 2;
        const value = Math.round((10 * Math.log10(power) - LOWEST_DB) * STEPS);
        points[point] = Math.max(points[point], Math.min(255, Math.max(0, value)));
    }
    return points;
};
