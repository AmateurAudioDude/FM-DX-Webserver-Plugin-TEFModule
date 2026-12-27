/*
    Peak deviation of FM in 0.1 kHz, or the modulation of AM in 0.1 %, in the data that every
    visitor gets (deviation, -1 = nothing to show). The tuner sends the highest of the time
    since the last signal line, as the 7th value.
*/

'use strict';

const { dataToSend } = require('../../server/datahandler');

const FIELD = 6;
const LINES = 5;                    // Not every line reaches the visitors, so the highest of these
const AFTER_TUNING = 300;           // ms, tuning itself gives a peak

module.exports = () => {
    let enabled = false;
    let values = [];
    let quietUntil = 0;

    return {
        title: 'Peak deviation',

        setEnabled(state) {
            enabled = state;
            values = [];
            delete dataToSend.deviation;
        },

        handleLine(line) {
            if (!enabled) return false;

            if (line.startsWith('T')) {
                quietUntil = Date.now() + AFTER_TUNING;
            } else if (line === 'OK') {
                delete dataToSend.deviation;
            } else if (/^S[smSM]/.test(line)) {
                const value = parseInt(line.split(',')[FIELD], 10);
                if (Number.isNaN(value)) return false;

                const mhz = Number(dataToSend.freq);
                const isFm = mhz >= 46 && mhz <= 108;
                const usable = Date.now() >= quietUntil && (isFm || !dataToSend.demod);
                values = usable ? [...values, value].slice(-LINES) : [];
                dataToSend.deviation = Math.max(-1, ...values);
            }
            return false;
        }
    };
};
