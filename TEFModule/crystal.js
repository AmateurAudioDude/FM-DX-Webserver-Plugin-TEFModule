/*
    Sends what the crystal of the module is off (crystalPpm) to the tuner, which corrects every
    frequency outside the FM band with it. Nothing changes on the page or in the T command.
    The value is the error in Hz divided by the frequency in MHz: 25 when a station
    on 120.000 MHz only sounds right on 120.003, -25 when that is 119.997.
*/

'use strict';

const LIMIT = 100;                  // ppm
const MAX_REQUESTS = 5;

module.exports = (tuner) => {
    let wanted = 0;                 // 0.1 ppm, as the tuner gets it
    let confirmed = null;
    let requests = 0;

    return {
        getPpm: () => wanted / 10,

        setPpm(value) {
            const ppm = Number(value);
            const usable = Number.isFinite(ppm) && Math.abs(ppm) <= LIMIT;
            if (!usable) tuner.logWarn(`crystalPpm has to be a number from -${LIMIT} to ${LIMIT}, using 0`);
            const tenths = usable ? Math.round(ppm * 10) : 0;
            if (tenths === wanted) return;
            wanted = tenths;
            requests = 0;
        },

        handleLine(line) {
            if (line === 'OK') {
                confirmed = null;
                requests = 0;
            } else if (/^Np-?\d+$/.test(line)) {
                const value = Number(line.slice(2));
                if (value === wanted) {
                    if (value !== confirmed && (value || confirmed)) tuner.logInfo(value ? `Frequencies corrected by ${value / 10} ppm` : 'Frequency correction off');
                    requests = 0;
                }
                confirmed = value;
            }
            return false;
        },

        check() {
            // 0 is what the tuner starts with, so once is enough for that
            const most = wanted || confirmed ? MAX_REQUESTS : 1;
            if (confirmed === wanted || requests >= most || !tuner.isAlive()) return;
            if (++requests === MAX_REQUESTS && wanted) tuner.logWarn('No correction for the crystal, this needs the latest AAD3 firmware');
            tuner.send(`Np${wanted}`);
        }
    };
};
