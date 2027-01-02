/*
    The levels in the MPX samples of the tuner: deviation of the pilot, RDS and everything
    together, the MPX power (ITU-R BS.412) and the left and right channel.
*/

'use strict';

const { SAMPLES, FULL_KHZ, fft, getScale, getToneScale } = require('./mpx_math');

const FFT_LENGTH = 2048;
const HANN_NOISE_WIDTH = 1.5;
const ROUNDING_POWER = SAMPLES * 3 / 8 / 12;
const AVERAGE_TIME = 1000;          // ms
const RDS_SCALE = 1.48;             // From effective to peak level, matched to a calibrated soundcard on 7 stations

const POWER_TIME = 60000;           // ms
const POWER_REFERENCE = 19 ** 2 / 2;    // 0 dBr is a tone of 19 kHz deviation

// Empty place of the MPX in Hz, also with RDS2. Those around the pilot are not, some stations have sound or
// traces of a clipper there
const GAP = [60200, 62700];
const NOISE_TOP = 78000;

const CENTER_AVERAGE = 16;         // Snapshots, about 2 seconds
const MEAN_AVERAGE = 150;

const STEREO_PILOT = 2;             // kHz
const SOUND_TAPS = 65;              // Low-pass filter, passes 15 kHz and stops the lower side of 38 kHz
const SOUND_LIMIT = 19000;
const SOUND_START = 64;            // Values until the de-emphasis is right
const LOWEST_SOUND = -60;           // dB
const MOST_MISSED = 4;
const VECTOR_STEP = 4;              // Enough points for 15 kHz

const getHann = (length) => Float64Array.from({ length }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / length));
const hann = getHann(SAMPLES);
const re = new Float64Array(FFT_LENGTH);
const im = new Float64Array(FFT_LENGTH);
const settings = new Map();

function getSettings(rate) {
    if (!settings.has(rate)) {
        const middle = (SOUND_TAPS - 1) / 2;
        const taps = Float64Array.from({ length: SOUND_TAPS }, (_, i) => {
            const x = 2 * SOUND_LIMIT / rate * (i - middle);
            return (x ? Math.sin(Math.PI * x) / (Math.PI * x) : 1) * (0.54 + 0.46 * Math.cos(Math.PI * (i - middle) / (middle + 1)));
        });
        const sum = taps.reduce((a, b) => a + b, 0);
        settings.set(rate, {
            correction: Float64Array.from({ length: FFT_LENGTH / 2 }, (_, k) => getToneScale(rate, k * rate / FFT_LENGTH) ** 2),
            taps: taps.map((value) => value / sum),
            middleScale: getToneScale(rate, 1000),
            sideScale: getToneScale(rate, 38000)
        });
    }
    return settings.get(rate);
}

const getMeanSquare = (samples) => samples.reduce((sum, value) => sum + value * value, 0) / SAMPLES;

// The left and right channel in kHz deviation, from samples of any length
function getSound(samples, rate, isStereo, emphasis) {
    const { taps, middleScale, sideScale } = getSettings(rate);
    const step = 2 * Math.PI * 19000 / rate;
    const { length } = samples, window = getHann(length);

    let a = 0, b = 0;
    for (let i = 0; i < length; i++) {
        a += samples[i] * window[i] * Math.sin(step * i);
        b += samples[i] * window[i] * Math.cos(step * i);
    }
    a *= 4 / length;
    b *= 4 / length;
    const phase = Math.atan2(b, a);
    const middle = samples.map((value, i) => value - a * Math.sin(step * i) - b * Math.cos(step * i));
    const side = middle.map((value, i) => 2 * value * Math.sin(2 * (step * i + phase)));

    const share = 1 - Math.exp(-1e6 / rate / emphasis);
    const sound = [[], []];
    let left = 0, right = 0;
    for (let i = 0; i + SOUND_TAPS <= length; i++) {
        let m = 0, s = 0;
        for (let j = 0; j < SOUND_TAPS; j++) m += middle[i + j] * taps[j];
        m *= middleScale;
        if (isStereo) {
            for (let j = 0; j < SOUND_TAPS; j++) s += side[i + j] * taps[j];
            s *= sideScale;
        }
        left += (m + s - left) * (i ? share : 1);
        right += (m - s - right) * (i ? share : 1);
        if (i < SOUND_START) continue;
        sound[0].push(left);
        sound[1].push(right);
    }
    return sound;
}

const getHighest = (values) => values.reduce((max, value) => Math.max(max, Math.abs(value)), 0);

// 0 dB is 75 kHz deviation
const getLevel = (khz) => Math.max(LOWEST_SOUND, 20 * Math.log10(khz / FULL_KHZ + 1e-9));

module.exports = () => {
    let power = null, powerRate = 0;
    let measured = 0, lastMeasure = 0;
    let center = 0, centerCount = 0;
    let longMean = 0, longVariance = 0, meanCount = 0;
    let powers = [];
    let highest = 0, lowest = 0;

    function clear() {
        power = null;
        measured = centerCount = meanCount = 0;
        longMean = longVariance = 0;
        powers = [];
    }

    function getBand(from, to) {
        const { correction } = getSettings(powerRate);
        const first = Math.ceil(from * FFT_LENGTH / powerRate), last = Math.floor(to * FFT_LENGTH / powerRate);
        let sum = 0;
        for (let k = first; k <= last; k++) sum += (power[k] - ROUNDING_POWER) * correction[k];
        return Math.sqrt(Math.max(0, sum) / (HANN_NOISE_WIDTH * FFT_LENGTH / SAMPLES)) / (SAMPLES / 4);
    }

    // Effective kHz of all noise in the MPX, which grows with the frequency in FM
    const getNoise = () => getBand(...GAP) * Math.sqrt(NOISE_TOP ** 3 / (GAP[1] ** 3 - GAP[0] ** 3) / 2);

    function getPower(samples, now) {
        if (!power) return null;
        const { correction } = getSettings(powerRate);
        let raw = 1e-9, real = 0;
        for (let k = 0; k < FFT_LENGTH / 2; k++) {
            raw += power[k];
            real += power[k] * correction[k];
        }
        powers.push({ now, value: Math.max(0, getMeanSquare(samples) - 1 / 12) * real / raw });
        while (now - powers[0].now > POWER_TIME) powers.shift();
        const mean = powers.reduce((sum, { value }) => sum + value, 0) / powers.length;
        return 10 * Math.log10(mean / POWER_REFERENCE + 1e-9);
    }

    return {
        clear,
        getPower,

        // The highest and lowest of all samples since the last time, 16 bits. Gives the peak deviation
        addPeaks(high, low, rate) {
            highest = high / 256 * getScale(rate);
            lowest = low / 256 * getScale(rate);
            centerCount = Math.min(centerCount + 1, CENTER_AVERAGE);
            center += ((high + low) / 2 / 256 - 0.5 - center) / centerCount;
            return (highest - lowest) / 2;
        },

        // The same peaks above and below the station, which is this many kHz above the tuner
        getSides: (offset) => ({ high: Math.max(0, highest - offset), low: Math.max(0, offset - lowest) }),

        // A snapshot is shorter than a cycle of deep bass, so its own average is not the zero line. The
        // middle between the peaks is, unless the sound is lopsided. Then the long average limits it
        getZero(samples) {
            const mean = samples.reduce((sum, value) => sum + value, 0) / SAMPLES;
            meanCount = Math.min(meanCount + 1, MEAN_AVERAGE);
            const difference = mean - longMean;
            longMean += difference / meanCount;
            longVariance += (difference * difference - longVariance) / meanCount;

            if (!centerCount) return mean;
            if (meanCount < 8) return center;
            const limit = 2.5 * Math.sqrt(longVariance / meanCount);
            return Math.min(longMean + limit, Math.max(longMean - limit, center));
        },

        // Samples without the zero line, emphasis in us, highest peak in kHz since the last time
        add(samples, rate, now, emphasis, peak) {
            if (!power || rate !== powerRate) {
                power = new Float64Array(FFT_LENGTH / 2);
                powerRate = rate;
                measured = 0;
            }
            re.fill(0);
            im.fill(0);
            for (let i = 0; i < SAMPLES; i++) re[i] = samples[i] * hann[i];
            fft(re, im);

            const weight = Math.max(1 / ++measured, 1 - Math.exp(-(now - lastMeasure) / AVERAGE_TIME));
            lastMeasure = now;
            for (let k = 0; k < FFT_LENGTH / 2; k++) power[k] += (re[k] ** 2 + im[k] ** 2 - power[k]) * weight;

            const pilotWidth = 2.5 * rate / SAMPLES;
            const pilot = getBand(19000 - pilotWidth, 19000 + pilotWidth);
            const rds = getBand(54600, 59400) * RDS_SCALE;

            // A snapshot misses most loud moments, the peak of the whole time tells by how much
            const loudest = getHighest(samples) * getScale(rate);
            const missed = (peak - pilot - rds) / Math.max(1, loudest - pilot - rds);
            const more = 20 * Math.log10(Math.min(MOST_MISSED, Math.max(1, missed || 1)));
            // The peak of one channel always has at least 0.7 of the pilot on top
            const most = peak > pilot ? Math.max(LOWEST_SOUND, 20 * Math.log10((peak - Math.SQRT1_2 * pilot) / FULL_KHZ)) : Infinity;
            const getPeak = (values) => {
                const khz = getHighest(values);
                return khz ? Math.min(most, getLevel(khz) + more) : LOWEST_SOUND;
            };
            const [l, r] = getSound(samples, rate, pilot > STEREO_PILOT, emphasis);
            return {
                pilot, rds, power: getPower(samples, now), left: getPeak(l), right: getPeak(r),
                sum: getPeak(l.map((value, i) => (value + r[i]) / 2)), diff: getPeak(l.map((value, i) => (value - r[i]) / 2)), noise: getNoise()
            };
        },

        // For the vectorscope: left and right of each point in turn, in kHz
        getVector(samples, rate, pilot, emphasis) {
            const [left, right] = getSound(samples, rate, pilot > STEREO_PILOT, emphasis);
            return left.flatMap((value, i) => (i % VECTOR_STEP ? [] : [value, right[i]]));
        }
    };
};
