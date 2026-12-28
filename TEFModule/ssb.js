/*
    USB, LSB, CW, narrow FM and synchronous AM outside the FM band. Keeps the mode (demod)
    and the fine tuning in Hz (fine) in the data that every visitor gets. Without demod the
    page stays as it is.
    From 46 MHz to fmOnlyFromMhz the tuner has these modes instead of FM when lowDemod is true,
    lowEnd is that limit in kHz. Without lowDemod the firmware is too old for that.
*/

'use strict';

const { dataToSend } = require('../../server/datahandler');

const MAX_REQUESTS = 5;
const DEFAULT_END = 76;             // MHz
const LOWEST_END = 46;
const HIGHEST_END = 87.5;           // The firmware has the same limit
const FIRST_END = 64000;            // kHz, of the firmware without Ne

module.exports = (tuner) => {
    let enabled = false;
    let requests = 0;
    let lowRequests = 0;
    let endRequests = 0;
    let wantedEnd = DEFAULT_END * 10;   // 0.1 MHz, as the tuner gets it
    let confirmedEnd = null;

    function forget() {
        delete dataToSend.demod;
        delete dataToSend.fine;
        delete dataToSend.lowDemod;
        delete dataToSend.lowEnd;
        confirmedEnd = null;
        requests = 0;
        lowRequests = 0;
        endRequests = 0;
    }

    return {
        title: 'SSB and narrow FM',
        defaultEnd: DEFAULT_END,

        setEnabled(state) {
            if (!state && dataToSend.lowDemod) tuner.send('Nb0');
            if (!state && dataToSend.demod) tuner.send('Nd0');
            enabled = state;
            forget();
        },

        // fmOnlyFromMhz
        setEnd(value = DEFAULT_END) {
            const mhz = Number(value);
            const usable = mhz >= LOWEST_END && mhz <= HIGHEST_END;
            if (!usable) tuner.logWarn(`fmOnlyFromMhz has to be a number from ${LOWEST_END} to ${HIGHEST_END}, using ${DEFAULT_END}`);
            const tenths = Math.round((usable ? mhz : DEFAULT_END) * 10);
            if (tenths === wantedEnd) return;
            wantedEnd = tenths;
            endRequests = 0;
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
            } else if (/^Nb[01]$/.test(line)) {
                dataToSend.lowDemod = line === 'Nb1';
                dataToSend.lowEnd ??= FIRST_END;
            } else if (/^Ne\d+$/.test(line)) {
                const end = Number(line.slice(2));
                if (end !== confirmedEnd) tuner.logInfo(`Only FM from ${end / 10} to 108 MHz`);
                confirmedEnd = end;
                endRequests = 0;
                dataToSend.lowEnd = end * 100;
            } else if (/^Nf-?\d+$/.test(line)) {
                dataToSend.fine = Number(line.slice(2));
            } else if (line === 'OK') {
                // The tuner starts in AM, and can have other firmware now
                forget();
            }
            return false;
        },

        check() {
            if (!enabled || !tuner.isAlive()) return;
            if (dataToSend.demod === undefined) {
                if (requests >= MAX_REQUESTS) return;
                if (++requests === MAX_REQUESTS) tuner.logWarn('No SSB and narrow FM, this needs AAD3 firmware');
                tuner.send('Nd0');
            } else if (dataToSend.lowDemod === undefined) {
                if (lowRequests >= MAX_REQUESTS) return;
                if (++lowRequests === MAX_REQUESTS) tuner.logInfo('Only FM from 46 to 108 MHz, other modes there need the latest AAD3 firmware');
                tuner.send('Nb0');
            } else if (confirmedEnd !== wantedEnd && endRequests < MAX_REQUESTS) {
                if (++endRequests === MAX_REQUESTS) tuner.logWarn(`fmOnlyFromMhz needs the latest AAD3 firmware, the limit is ${dataToSend.lowEnd / 1000} MHz now`);
                tuner.send(`Ne${wantedEnd}`);
            }
        }
    };
};
