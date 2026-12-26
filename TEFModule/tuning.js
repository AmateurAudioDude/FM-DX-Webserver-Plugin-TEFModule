/*
    Frequencies that are allowed outside the tuning limits of the Webserver. The Webserver
    still does all of its other checks, such as the tuner lock, for these frequencies.
    While the limits are on, commands that would get around them are blocked.
*/

'use strict';

const { serverConfig } = require('../../server/server_config');

const ENTRY = /^(\d{1,3}(?:\.\d+)?)(?:\s*-\s*(\d{1,3}(?:\.\d+)?))?$/;   // 119.8 or 118-137, in MHz

const kHz = (text) => Math.round(Number(text) * 1000);

// The Webserver only checks T. M goes to the last AM or FM frequency and K is seek.
// T1000e2 is 100 MHz for the Webserver but 1 MHz for the tuner.
function isBypass(text) {
    const lines = text.split(/[\r\n]+/).filter((line) => line.trim());
    return lines.some((line) => /^\s*[MK]/.test(line)
        || (/^\s*T/.test(line) && (lines.length > 1 || !/^T\d+(\.\d+)?\s*$/.test(line))));
}

module.exports = (tuner, wss) => {
    let ranges = [];
    let active = '';

    const isException = (frequency) => ranges.some(([from, to]) => frequency >= from && frequency <= to);

    function withoutLimit(action) {
        const { webserver } = serverConfig;
        // toJSON keeps the real limits in config.json if the Webserver saves it meanwhile
        const shown = { tuningLimit: false, toJSON: () => webserver };
        serverConfig.webserver = new Proxy(webserver, {
            get: (target, name) => (Object.hasOwn(shown, name) ? shown[name] : target[name])
        });
        try {
            return action();
        } finally {
            serverConfig.webserver = webserver;
        }
    }

    function watch(ws) {
        const emit = ws.emit;

        ws.emit = function (event, message, ...rest) {
            const pass = () => emit.call(this, event, message, ...rest);
            if (event !== 'message' || !serverConfig.webserver.tuningLimit) return pass();

            const text = String(message);
            if (isBypass(text)) return true;

            const frequency = /^T(\d+)\s*$/.exec(text);
            return frequency && isException(Number(frequency[1])) ? withoutLimit(pass) : pass();
        };
    }

    if (wss) {
        wss.on('connection', watch);
        wss.clients.forEach(watch);
    }

    return {
        isException,
        setExceptions(value) {
            const entries = [].concat(value ?? []).map((entry) => String(entry).trim());
            if (entries.join() === active) return;
            active = entries.join();

            const valid = entries.filter((entry) => ENTRY.test(entry));
            ranges = valid.map((entry) => {
                const [, from, to = from] = ENTRY.exec(entry);
                return [kHz(from), kHz(to)].sort((a, b) => a - b);
            });

            for (const entry of entries.filter((entry) => !ENTRY.test(entry))) {
                tuner.logWarn(`Not a frequency or range in MHz in tuningExceptions: ${JSON.stringify(entry)}`);
            }
            if (valid.length && !wss) tuner.logWarn('This Webserver is too old for tuningExceptions');
            else tuner.logInfo(`Allowed outside the tuning limits: ${valid.length ? `${valid.join(', ')} MHz` : 'nothing'}`);
        }
    };
};
