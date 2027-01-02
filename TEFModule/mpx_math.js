/*
    What the spectra, the levels and the oscilloscope have in common, for the Webserver
    and for the browser.
    MPX patch, scale and response by PE5PVB (TEF6686_ESP32 v3.0.0), GPL-3.0.
*/

'use strict';

const SAMPLES = 512;
const HIGH_RATE = 168750;           // Samples per second, the tuner also has 162500
const FULL_KHZ = 75;
const FULL_SCALE = 14540 / 256;     // 75 kHz at the high rate
const LONGEST_FFT = 8192;

// Loss of the filters in the tuner, kHz and share
const RESPONSE = [
    [1, 1.0034], [2, 1.0043], [5, 1.0045], [8, 1.0030], [12, 1.0012], [15, 0.9986], [19, 0.9955], [25, 0.9955],
    [30, 0.9949], [38, 0.9684], [45, 0.9602], [50, 0.9650], [57, 0.9646], [62, 0.9386], [68, 0.9279], [73, 0.9268]
];

const cosTable = Float64Array.from({ length: LONGEST_FFT / 2 }, (_, i) => Math.cos(2 * Math.PI * i / LONGEST_FFT));
const sinTable = Float64Array.from({ length: LONGEST_FFT / 2 }, (_, i) => Math.sin(2 * Math.PI * i / LONGEST_FFT));

function fft(re, im) {
    const size = re.length;
    for (let i = 1, j = 0; i < size; i++) {
        let bit = size >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            [re[i], re[j]] = [re[j], re[i]];
            [im[i], im[j]] = [im[j], im[i]];
        }
    }
    for (let length = 2; length <= size; length <<= 1) {
        const half = length >> 1;
        const step = LONGEST_FFT / length;
        for (let start = 0; start < size; start += length) {
            for (let k = 0; k < half; k++) {
                const a = start + k, b = a + half;
                const wr = cosTable[k * step], wi = -sinTable[k * step];
                const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
            }
        }
    }
}

const WINDOWS = { none: [1], hann: [0.5, -0.5], blackman: [0.35875, -0.48829, 0.14128, -0.01168] };
const getWindow = (name, length) => Float64Array.from({ length }, (_, i) => (
    WINDOWS[name].reduce((sum, value, n) => sum + value * Math.cos(2 * Math.PI * n * i / length), 0)
));

function getResponse(khz) {
    const next = RESPONSE.findIndex(([f]) => f >= khz);
    if (next === 0) return RESPONSE[0][1];
    if (next < 0) return RESPONSE[RESPONSE.length - 1][1];
    const [f0, r0] = RESPONSE[next - 1], [f1, r1] = RESPONSE[next];
    return r0 + (r1 - r0) * (khz - f0) / (f1 - f0);
}

// From a sample to kHz deviation
const getScale = (rate) => FULL_KHZ / FULL_SCALE * rate / HIGH_RATE;

// The same for a tone, with the loss of the filters and of the averaging in the tuner undone
const getToneScale = (rate, hz) => getScale(rate) / (Math.cos(Math.PI / 2 * hz / rate) * getResponse(hz / 1000));

// Burg's method over the pieces, with more weight in the middle of each. The model carries the
// correlation of the samples on to the wanted length
function getCorrelation(pieces, order, length) {
    const size = pieces[0].length;
    const forward = pieces.map((samples) => Float64Array.from(samples));
    const backward = pieces.map((samples) => Float64Array.from(samples));
    const correlation = new Float64Array(length);
    const a = new Float64Array(order + 1);
    const previous = new Float64Array(order + 1);
    let error = forward.reduce((sum, samples) => samples.reduce((s, v) => s + v * v, sum), 0) / (forward.length * size);
    if (!(error > 0)) return null;
    correlation[0] = error;
    a[0] = 1;

    for (let m = 1; m <= order; m++) {
        let product = 0, energy = 1e-9;
        for (let s = 0; s < forward.length; s++) {
            const f = forward[s], b = backward[s];
            for (let i = m; i < size; i++) {
                const weight = (i - m + 1) * (size - i), u = f[i], v = b[i - 1];
                product += weight * u * v;
                energy += weight * (u * u + v * v);
            }
        }
        const k = -2 * product / energy * (1 - 1e-9);

        let next = -k * error;
        for (let i = 1; i < m; i++) next -= a[i] * correlation[m - i];
        correlation[m] = next;

        previous.set(a);
        for (let i = 1; i <= m; i++) a[i] = previous[i] + k * previous[m - i];
        error *= 1 - k * k;
        for (let s = 0; s < forward.length; s++) {
            const f = forward[s], b = backward[s];
            for (let i = size - 1; i >= m; i--) {
                const u = f[i], v = b[i - 1];
                f[i] = u + k * v;
                b[i] = v + k * u;
            }
        }
    }

    for (let i = order + 1; i < length; i++) {
        let next = 0;
        for (let j = 1; j <= order; j++) next -= a[j] * correlation[i - j];
        correlation[i] = next;
    }
    return correlation;
}

const mpxMath = { SAMPLES, FULL_KHZ, WINDOWS, fft, getWindow, getScale, getToneScale, getCorrelation };
if (typeof module === 'object') module.exports = mpxMath;
