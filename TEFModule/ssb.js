/*
    USB, LSB, CW, narrow FM and synchronous AM outside the FM band. Keeps the mode (demod)
    and the fine tuning in Hz (fine) in the data that every visitor gets. Without demod the
    page stays as it is.
*/

'use strict';

const { dataToSend } = require('../../server/datahandler');

const MAX_REQUESTS = 5;

module.exports = (tuner) => {
    let enabled = false;
    let requests = 0;

    function forget() {
        delete dataToSend.demod;
        delete dataToSend.fine;
        requests = 0;
    }

    return {
        title: 'SSB and narrow FM',

        setEnabled(state) {
            if (!state && dataToSend.demod) tuner.send('Nd0');
            enabled = state;
            forget();
        },

        handleLine(line) {
            if (!enabled) return false;

            if (line.startsWith('T')) {
                if (dataToSend.fine) dataToSend.fine = 0;
            } else if (/^Nd[0-5]$/.test(line)) {
                const demod = Number(line[2]);
                if (dataToSend.demod === undefined) tuner.logInfo('The tuner has USB, LSB and narrow FM');
                if (dataToSend.demod !== demod) dataToSend.fine = 0;
                dataToSend.demod = demod;
            } else if (line === 'Nd-') {
                tuner.logWarn('The tuner can not use this mode, it needs the latest AAD3 firmware and a TEF668X with version V205');
                if (!dataToSend.demod) Object.assign(dataToSend, { demod: 0, fine: 0 });
            } else if (/^Nf-?\d+$/.test(line)) {
                dataToSend.fine = Number(line.slice(2));
            } else if (line === 'OK') {
                // The tuner starts in AM, and can have other firmware now
                forget();
            }
            return false;
        },

        check() {
            if (!enabled || dataToSend.demod !== undefined || requests >= MAX_REQUESTS || !tuner.isAlive()) return;
            if (++requests === MAX_REQUESTS) tuner.logWarn('No SSB and narrow FM, this needs AAD3 firmware');
            tuner.send('Nd0');
        }
    };
};
