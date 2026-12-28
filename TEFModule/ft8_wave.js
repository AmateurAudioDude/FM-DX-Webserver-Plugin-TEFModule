/*
    How an FT8 signal looks: 79 tones of 0.16 s, 8 possible pitches with 6.25 Hz between them.
    Three groups of 7 known tones are there to find it.
*/

'use strict';

const RATE = 12000;                 // Hz
const SYMBOL = 1920;                // Samples
const TONES = 79;
const SPACING = RATE / SYMBOL;
const SYNC = [3, 1, 4, 0, 6, 5, 2];
const SYNC_STARTS = [0, 36, 72];
const DATA_STARTS = [7, 43];
const DATA_LENGTH = 29;
const GRAY = [0, 1, 3, 2, 5, 6, 4, 7];
const RAMP = SYMBOL / 8;

// Bits for each of the 8 tones
const TONE_BITS = GRAY.map((tone, i) => i).sort((a, b) => GRAY[a] - GRAY[b]);

function getTones(bits) {
    const tones = new Uint8Array(TONES);
    SYNC_STARTS.forEach((start) => tones.set(SYNC, start));
    DATA_STARTS.forEach((start, half) => {
        for (let i = 0; i < DATA_LENGTH; i++) {
            const at = (half * DATA_LENGTH + i) * 3;
            tones[start + i] = GRAY[bits[at] * 4 + bits[at + 1] * 2 + bits[at + 2]];
        }
    });
    return tones;
}

function erf(x) {
    const t = 1 / (1 + 0.5 * Math.abs(x));
    const value = 1 - t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806
        + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
    return x < 0 ? -value : value;
}

// A tone goes over into the next one
const PULSE = (() => {
    const factor = Math.PI * Math.sqrt(2 / Math.LN2) * 2;
    return Float64Array.from({ length: 3 * SYMBOL }, (value, i) => {
        const time = i / SYMBOL - 1.5;
        return (erf(factor * (time + 0.5)) - erf(factor * (time - 0.5))) / 2;
    });
})();

// The phase of every sample, which leaves out how loud it is
function getPhases(tones, hz) {
    const steps = new Float64Array((TONES + 2) * SYMBOL);
    for (let i = -1; i <= TONES; i++) {
        const tone = tones[Math.min(TONES - 1, Math.max(0, i))];
        const start = i * SYMBOL;
        for (let k = 0; k < PULSE.length; k++) if (start + k >= 0 && start + k < steps.length) steps[start + k] += tone * PULSE[k];
    }
    const phases = new Float64Array(TONES * SYMBOL);
    let phase = 0;
    for (let i = 0; i < phases.length; i++) {
        phases[i] = phase;
        phase += 2 * Math.PI * (hz + steps[i + SYMBOL] * SPACING) / RATE;
        if (phase > Math.PI) phase -= 2 * Math.PI;
    }
    return phases;
}

const getRamp = (i) => {
    const place = Math.min(i, TONES * SYMBOL - 1 - i);
    return place < RAMP ? (1 - Math.cos(Math.PI * place / RAMP)) / 2 : 1;
};

module.exports = { RATE, SYMBOL, TONES, SPACING, SYNC, SYNC_STARTS, DATA_STARTS, DATA_LENGTH, TONE_BITS, getTones, getPhases, getRamp };
