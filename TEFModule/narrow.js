/*
    FM bandwidths under 56 kHz: the page only shows them with fmNarrow in the data that every
    visitor gets. When this is off, a tuner that has one of them goes back to 56 kHz.
*/

'use strict';

const { dataToSend } = require('../../server/datahandler');

const isNarrow = (width) => width >= 28000 && width < 56000;    // Hz, AM ends at 17000

module.exports = (tuner) => {
    let enabled = false;

    return {
        title: 'FM bandwidths under 56 kHz',

        setEnabled(state) {
            enabled = state;
            if (enabled) {
                dataToSend.fmNarrow = true;
            } else {
                delete dataToSend.fmNarrow;
                if (isNarrow(Number(dataToSend.bw))) tuner.send('W56000');
            }
        },

        handleLine(line) {
            if (!enabled && /^W\d+$/.test(line) && isNarrow(Number(line.slice(1)))) tuner.send('W56000');
            return false;
        }
    };
};
