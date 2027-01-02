/*
    Phase of the RDS carrier against the third harmonic of the pilot. EN 50067 wants them in phase
    (0 degrees) or in quadrature (90), within 10 degrees. Only the difference counts, so it does not
    matter that there is time between the snapshots.
*/

'use strict';

const { fft } = require('./mpx_math');

const FFT_LENGTH = 2048;
const PILOT_HZ = 19000;
const HALF_WIDTH = 2400;            // Hz, RDS on each side of its carrier
const LEAST_PILOT = 2;              // kHz
const LEAST_RDS = 1;
const AVERAGE_TIME = 5000;          // ms
const LEAST_COUNT = 10;             // Snapshots
const LEAST_STABILITY = 0.9;        // Of 1, noise alone stays well below it

const re = new Float64Array(FFT_LENGTH);
const im = new Float64Array(FFT_LENGTH);

// The carrier is squared, which leaves no data and twice its phase
function compare(values, rate) {
    const step = 2 * Math.PI * PILOT_HZ / rate, { length } = values;
    re.fill(0);
    im.fill(0);
    let a = 0, b = 0;
    for (let i = 0; i < length; i++) {
        const value = values[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / length));
        a += value * Math.cos(step * i);
        b -= value * Math.sin(step * i);
        re[i] = value * Math.cos(3 * step * i);
        im[i] = -value * Math.sin(3 * step * i);
    }
    fft(re, im);

    let x = 0, y = 0;
    const width = Math.floor(HALF_WIDTH * FFT_LENGTH / rate);
    for (let k = -width; k <= width; k++) {
        const m = (k + FFT_LENGTH) % FFT_LENGTH, n = (FFT_LENGTH - k) % FFT_LENGTH;
        x += re[m] * re[n] - im[m] * im[n];
        y += re[m] * im[n] + im[m] * re[n];
    }
    const angle = Math.atan2(y, x) - 6 * Math.atan2(b, a), size = Math.hypot(x, y);
    return { x: size * Math.cos(angle), y: size * Math.sin(angle), size };
}

module.exports = () => {
    let list = [];

    return {
        clear() {
            list = [];
        },

        // Samples with their rate, and the levels in kHz. In degrees from -90 to 90, undefined when it is not steady
        add(values, rate, now, { pilot, rds }) {
            if (!(pilot >= LEAST_PILOT && rds >= LEAST_RDS)) {
                list = [];
                return undefined;
            }
            list.push({ now, ...compare(values, rate) });
            while (list.length > LEAST_COUNT && now - list[0].now > AVERAGE_TIME) list.shift();
            if (list.length < LEAST_COUNT) return undefined;

            const [x, y, size] = ['x', 'y', 'size'].map((key) => list.reduce((sum, item) => sum + item[key], 0));
            return Math.hypot(x, y) >= LEAST_STABILITY * size ? Math.atan2(y, x) / 2 * 180 / Math.PI : undefined;
        }
    };
};
