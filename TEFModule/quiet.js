/*
    Less noise outside the FM band when there is no station. AM gets up to 12 dB softer without
    a carrier, and the noise on SSB is not made as loud as a station any more. The firmware does
    this and starts with it off.
*/

'use strict';

const MAX_REQUESTS = 5;

module.exports = (tuner) => {
    let wanted = false;
    let confirmed = false;
    let requests = 0;

    return {
        title: 'Noise quieting',

        setEnabled(state) {
            wanted = state;
            requests = 0;
        },

        handleLine(line) {
            if (line === 'OK') {
                confirmed = false;
                requests = 0;
            } else if (line === 'Nq1' || line === 'Nq0') {
                confirmed = line === 'Nq1';
                if (confirmed === wanted) requests = 0;
            } else if (line === 'Nq-') {
                if (requests < MAX_REQUESTS) tuner.logWarn('No noise quieting, this needs a TEF668X with version V205');
                requests = MAX_REQUESTS;
            }
            return false;
        },

        check() {
            if (confirmed === wanted || requests >= MAX_REQUESTS || !tuner.isAlive()) return;
            if (++requests === MAX_REQUESTS) tuner.logWarn('No noise quieting, this needs the latest AAD3 firmware');
            tuner.send(wanted ? 'Nq1' : 'Nq0');
        }
    };
};
