/*
    The spectrum of the 600 or 40 kHz around the station. The chip has both parts of the signal (I and Q)
    from before its channel filter, at four times the rate of the MPX samples. Outside of FM it also has
    them at a quarter of that rate, for finer lines.
    The idea of a live spectrum from the chip, the way to it on AM and the samples for the 40 kHz are from
    the DXChat team (L15, GPL-3.0), through tef6686-esp32-idf by wwek.
*/

'use strict';

const { fft, getWindow } = require('./mpx_math');

const FRAME = 16;                   // Pairs that the chip has ready at a time
const LEAST_FRAMES = 6;
const LEAST_CHANGE = 20;            // From sample to sample, below this equal ones are normal and a lost one is not seen
const SIZE = 1024;
const LOWEST = -40;                 // dBf, of the bytes
const BYTE_STEPS = 1.5;             // For one dB

// Span = kHz to each side, step = kHz between two points, speed = times the rate of the MPX samples.
// mpx_page.js has LOWEST, BYTE_STEPS and the span and step of the wide one too
const WIDE = { command: 'Nm4', span: 300, step: 1.25, speed: 4, getPairs, more: 0, loss: [[0, 0]] };

// The chip makes these weaker towards the sides, measured on one V205 as dB at a share of the rate.
// It does not round them, and without the 0.5 that is a line in the middle
const NARROW = {
    command: 'Nm5', span: 20, step: 1 / 12, speed: 1 / 4, getPairs: (bytes) => getWords(bytes).map(([a, b]) => [b + 0.5, a + 0.5]), more: 1.5,
    loss: [[0, 0], [0.17, 0], [0.2, 0.5], [0.24, 1.4], [0.28, 2.4], [0.32, 3.4], [0.36, 5.2], [0.4, 8], [0.44, 11.1], [0.48, 14.8], [0.52, 19.7], [0.54, 22.2], [0.56, 26]]
};

// The level of an amplitude of 1, compared with a generator on FM and with the signal meter on AM, on one V205.
// On AM the spectrum is the other way round below 2.3 MHz
const ON_FM = { dbf: 12 };
const ON_LOW_AM = { dbf: 29.5, isMirrored: true };
const ON_AM = { dbf: 26.5 };
const AM_CHANGE = 2300;             // kHz
const getBand = (khz, isFm) => (isFm ? ON_FM : khz < AM_CHANGE ? ON_LOW_AM : ON_AM);

function getWords(bytes) {
    const pairs = [], get = (i) => bytes[i] << 8 | bytes[i + 1] & 0xFF;
    for (let i = 0; i + 3 < bytes.length; i += 4) pairs.push([get(i), get(i + 2)]);
    return pairs;
}

// The first frame starts with an old sample. I is one sample ahead of Q, but now and then a frame starts with
// the last I of the one before, and then it has lost one. The longest part without that is used
function getPairs(bytes) {
    const words = getWords(bytes), count = words.length;
    let change = 0;
    for (let i = FRAME + 1; i < count; i++) change += Math.abs(words[i][0] - words[i - 1][0]) / (count - FRAME - 1);

    let from = FRAME, best = [0, 0];
    for (let at = 2 * FRAME; at <= count; at += FRAME) {
        if (at < count && (change < LEAST_CHANGE || words[at][0] !== words[at - 1][0])) continue;
        if (at - from > best[1] - best[0]) best = [from, at];
        from = at + FRAME;
    }
    const pairs = [];
    for (let i = best[0]; i < best[1] - 1; i++) pairs.push([words[i + 1][1], words[i][0]]);
    return pairs;
}

function getLoss(loss, share) {
    const next = loss.findIndex(([at]) => at > share);
    if (next < 0) return loss.at(-1)[1];
    const [[a, low], [b, high]] = [loss[next - 1], loss[next]];
    return low + (high - low) * (share - a) / (b - a);
}

// Bytes from one end of the span to the other, or null. The shift is how far everything is from its place, in kHz
function getPoints(bytes, mpxRate, shift = 0, { dbf: one, isMirrored } = ON_FM, name = 'hann', { span, step, speed, getPairs: get, more, loss } = WIDE) {
    const pairs = get(bytes), rate = mpxRate * speed;
    if (pairs.length < LEAST_FRAMES * FRAME - 1) return null;

    const re = new Float64Array(SIZE), im = new Float64Array(SIZE), window = getWindow(name, pairs.length);
    const sum = window.reduce((all, share) => all + share);
    pairs.forEach(([a, b], i) => {
        re[i] = a * window[i];
        im[i] = b * window[i];
    });
    fft(re, im);
    return Uint8Array.from({ length: Math.round(2 * span / step) + 1 }, (_, i) => {
        const share = (i * step - span + shift) * 1000 / rate, at = (isMirrored ? -share : share) * SIZE, low = Math.floor(at), part = at - low;
        const [a, b] = [low, low + 1].map((k) => { const bin = (k + 2 * SIZE) % SIZE; return re[bin] ** 2 + im[bin] ** 2; });
        const dbf = 10 * Math.log10((a + (b - a) * part) / sum ** 2 + 1e-9) + one + more + getLoss(loss, Math.abs(share));
        return Math.round(Math.min(255, Math.max(0, (dbf - LOWEST) * BYTE_STEPS)));
    });
}

// How far the station is from the middle of the samples on AM, in kHz. The chip only tunes to whole kHz, and for
// USB, LSB, SAM and CW beside the station, as tuneAM() in TEF668X.cpp of the firmware
function getAmShift(khz, { demod = 0, fine = 0, bw } = {}, ppm = 0) {
    const isLow = khz <= 32760, half = isLow ? 500 : 0, closer = Number(bw) <= 2700 ? 1000 : 0;
    const beside = { 1: 3000 - closer, 2: closer - 2001, 4: 500, 5: 3000 - 700 }[demod];
    const wanted = khz * 1000 + Math.trunc(khz * ppm / 1000) + fine;
    let hz = isLow ? Math.floor((wanted + 500) / 1000) * 1000 : Math.floor(wanted / 100) * 100;
    if (beside !== undefined) hz = Math.floor((wanted + beside - half) / 1000) * 1000 + half;
    return khz - hz * (1 - ppm / 1e6) / 1000;
}

module.exports = { WIDE, NARROW, LOWEST, BYTE_STEPS, getBand, getPairs, getPoints, getAmShift };
