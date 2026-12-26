/*
    Frequencies that are allowed outside the tuning limits of the Webserver. The Webserver
    still does all of its other checks, such as the tuner lock, for these frequencies.
    While the limits are on, commands that would get around them are blocked.
    The S command (spectrum scan) can be turned off while the tuner is on one of them.
*/

'use strict';

const { serverConfig } = require('../../server/server_config');
const { dataToSend } = require('../../server/datahandler');

const ENTRY = /^(\d{1,3}(?:\.\d+)?)(?:\s*-\s*(\d{1,3}(?:\.\d+)?))?$/;   // 119.8 or 118-137, in MHz
const SCAN_LINES = /^[ \t]*S.*[\r\n]*/gm;
const TUNING_TIME = 500;   // Until the Webserver knows the new frequency

const kHz = (text) => Math.round(Number(text) * 1000);

function isScanRequest(text) {
    try {
        const { type, value } = JSON.parse(text);
        return type === 'spectrum-graph' && /^scan/.test(value?.status);
    } catch {
        return false;
    }
}

// The Webserver only checks T. M goes to the last AM or FM frequency and K is seek.
// T1000e2 is 100 MHz for the Webserver but 1 MHz for the tuner.
function isBypass(text) {
    const lines = text.split(/[\r\n]+/).filter((line) => line.trim());
    return lines.some((line) => /^\s*[MK]/.test(line)
        || (/^\s*T/.test(line) && (lines.length > 1 || !/^T\d+(\.\d+)?\s*$/.test(line))));
}

module.exports = (tuner, wss, pluginsWss) => {
    let ranges = [];
    let active = '';
    let scanAllowed = true;
    let sent = { frequency: 0, time: 0 };

    const isException = (frequency) => ranges.some(([from, to]) => frequency >= from && frequency <= to);
    const isScanBlocked = () => !scanAllowed
        && isException(Date.now() - sent.time < TUNING_TIME ? sent.frequency : kHz(dataToSend.freq));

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

    // Scan buttons, otherwise the graph is cleared and waits for a scan that never comes
    function watchRequests(ws) {
        const emit = ws.emit;

        ws.emit = function (event, message, ...rest) {
            if (event === 'message' && isScanBlocked() && isScanRequest(String(message))) return true;
            return emit.call(this, event, message, ...rest);
        };
    }

    for (const [server, action] of [[wss, watch], [pluginsWss, watchRequests]]) {
        server?.on('connection', action);
        server?.clients.forEach((ws) => action(ws));
    }

    return {
        isException,
        filter(text) {
            const tuned = /^\s*T(\d+)/m.exec(text);
            if (tuned) sent = { frequency: Number(tuned[1]), time: Date.now() };
            return isScanBlocked() ? text.replace(SCAN_LINES, '') : text;
        },
        setScan(value) {
            if ((value !== false) === scanAllowed) return;
            scanAllowed = !scanAllowed;
            tuner.logInfo(`Spectrum scans on the frequencies of tuningExceptions ${scanAllowed ? 'enabled' : 'disabled'}`);
        },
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
