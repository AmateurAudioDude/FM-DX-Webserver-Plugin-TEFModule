/*
    The sound of one FT8 round out of the pieces that the Webserver got: one channel with 12000
    samples a second, each at the time when it was received.
*/

'use strict';

const { RATE, EARLY, LENGTH } = require('./ft8_decoder');

const FULL_RATE = 48000;
const FACTOR = FULL_RATE / RATE;
const TAPS = 64;
const BYTES = 2;
const LEAST_GAP = 100;              // ms

const FILTER = Float32Array.from({ length: TAPS }, (value, i) => {
    const place = i - (TAPS - 1) / 2, turn = 2 * Math.PI * (i + 0.5) / TAPS;
    return Math.sin(Math.PI * place / FACTOR) / (Math.PI * place) * (0.42 - 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn));
});

/*
    pieces: { from, to, time } with the place in the whole stream in bytes and when it came in ms.
    A piece that waited came late, but the ones after it did not. When everything after it is late
    too, then sound is missing, as the tuner is silent while it restarts for another mode.
*/
function getStarts(pieces, bytesPerMs) {
    const delays = pieces.map(({ to, time }) => time - to / bytesPerMs);
    for (let i = delays.length - 2; i >= 0; i--) delays[i] = Math.min(delays[i], delays[i + 1]);
    let delay = delays[0];
    return delays.map((value) => {
        if (value - delay > LEAST_GAP) delay = value;
        return delay;
    });
}

// data: the bytes of all pieces, start: of the round in ms, usableFrom: what came before is left out
module.exports = ({ data, pieces, channels, start, usableFrom = 0 }) => {
    const samples = new Float32Array(LENGTH * FACTOR);
    const frame = channels * BYTES, bytesPerMs = FULL_RATE * frame / 1000;
    const bytes = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const delays = getStarts(pieces, bytesPerMs), first = pieces.length ? pieces[0].from : 0;
    const zero = start - EARLY * 1000;

    const usableIndex = Math.max(0, Math.round((usableFrom - zero) * FULL_RATE / 1000));

    pieces.forEach(({ from, to }, i) => {
        const shift = Math.round((delays[i] - zero) * FULL_RATE / 1000);
        // From one whole sample to the next, also where a piece begins in the middle of one
        for (let place = Math.ceil(from / frame) * frame; place < to; place += frame) {
            const at = place - first, index = place / frame + shift;
            if (at + frame > data.byteLength) break;
            if (index < usableIndex || index >= samples.length) continue;
            let sum = 0;
            for (let channel = 0; channel < channels; channel++) sum += bytes.getInt16(at + channel * BYTES, true);
            samples[index] = sum / channels;
        }
    });

    const sound = new Float32Array(LENGTH);
    for (let i = 0; i < LENGTH; i++) {
        const from = i * FACTOR - TAPS / 2;
        let sum = 0;
        for (let k = Math.max(0, -from); k < TAPS && from + k < samples.length; k++) sum += FILTER[k] * samples[from + k];
        sound[i] = sum;
    }
    return sound;
};
