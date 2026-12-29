/*
    Frequencies that are allowed outside the tuning limits of the Webserver. The Webserver
    still does all of its other checks, such as the tuner lock, for these frequencies.
    Spectrum scans and the Scanner plugin can be turned off while the tuner is on one of them.
*/

'use strict';

const { serverConfig } = require('../../server/server_config');
const { dataToSend } = require('../../server/datahandler');
const { isFm } = require('./band');

const FM_STEP = 10;        // kHz, on 50.313 MHz the tuner says 50.310 in FM
const ENTRY = /^(\d{1,3}(?:\.\d+)?)(?:\s*-\s*(\d{1,3}(?:\.\d+)?))?$/;   // 119.8 or 118-137, in MHz
const TUNING_TIME = 500;   // Until the Webserver knows the new frequency
const LATE_TIME = 3000;    // Scanner can still step on from a frequency that the tuner has left

// The commands for the tuner and the requests of the page. Scanner only seeks with K if it is set to,
// the original version with C, which is the rotator here. So the request is what counts for it
const SWITCHES = {
    scan: {
        title: 'Spectrum scans',
        lines: /^[ \t]*S.*[\r\n]*/gm,
        isRequest: (type, value) => type === 'spectrum-graph' && /^scan/.test(value?.status)
    },
    scanner: {
        title: 'Search and auto-scan of Scanner',
        lines: /^[ \t]*K[12][ \t]*$[\r\n]*/gm,
        isRequest: (type, value) => type === 'Scanner' && value?.status === 'command' && Boolean(value.Search || value.Scan === 'on')
    }
};

const kHz = (text) => Math.round(Number(text) * 1000);

function isIgnored(text) {
    const lines = text.split(/[\r\n]+/).filter((line) => line.trim());
    return lines.some((line) => /^\s*[MK]/.test(line)
        || (/^\s*T/.test(line) && (lines.length > 1 || !/^T\d+(\.\d+)?\s*$/.test(line))));
}

const isEntry = (text) => ENTRY.test(text);

module.exports = (tuner, wss, pluginsWss) => {
    let ranges = [];
    let active = '';
    let sent = { frequency: 0, time: 0 };
    let exceptionTime = 0;
    const off = new Set();

    const isException = (frequency) => ranges.some(([from, to]) => frequency >= from && frequency <= to);
    // For the frequency that the tuner is on
    function isTunedException(frequency) {
        const step = isFm(frequency / 1000) ? FM_STEP : 1;
        return ranges.some(([from, to]) => frequency >= Math.floor(from / step) * step && frequency <= to);
    }
    const isOnException = () => isTunedException(Date.now() - sent.time < TUNING_TIME ? sent.frequency : kHz(dataToSend.freq));
    const getBlocked = () => (off.size && isOnException() ? [...off] : []);

    function isOutside(frequency) {
        const { tuningLimit, tuningLowerLimit, tuningUpperLimit } = serverConfig.webserver;
        return tuningLimit && !isException(frequency) && (frequency < kHz(tuningLowerLimit) || frequency > kHz(tuningUpperLimit));
    }

    function isBlockedRequest(text) {
        const blocked = getBlocked();
        if (!blocked.length) return false;
        try {
            const { type, value } = JSON.parse(text);
            return blocked.some(({ isRequest }) => isRequest(type, value));
        } catch {
            return false;
        }
    }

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
            if (isIgnored(text)) return true;

            const frequency = /^T(\d+)\s*$/.exec(text);
            return frequency && isException(Number(frequency[1])) ? withoutLimit(pass) : pass();
        };
    }

    // Without this the graph is cleared and waits for a scan that never comes,
    // and Scanner searches by tuning, which looks like any other tuning to the tuner
    function watchRequests(ws) {
        const emit = ws.emit;

        ws.emit = function (event, message, ...rest) {
            if (event === 'message' && isBlockedRequest(String(message))) return true;
            return emit.call(this, event, message, ...rest);
        };
    }

    for (const [server, action] of [[wss, watch], [pluginsWss, watchRequests]]) {
        server?.on('connection', action);
        server?.clients.forEach((ws) => action(ws));
    }

    return {
        isTunedException,
        filter(text) {
            const frequency = Number(/^\s*T(\d+)/m.exec(text)?.[1]);
            if (frequency > 0) {    // T0 stays where it is
                if (isOnException()) exceptionTime = Date.now();
                const isLate = Date.now() - exceptionTime < LATE_TIME;
                // From a search of Scanner that was already running
                if (off.has(SWITCHES.scanner) && isLate && isOutside(frequency)) return '';
                sent = { frequency, time: Date.now() };
            }
            return getBlocked().reduce((rest, { lines }) => rest.replace(lines, ''), text);
        },
        setAllowed(name, value) {
            const item = SWITCHES[name];
            const allowed = value !== false;
            if (allowed === !off.has(item)) return;
            if (allowed) off.delete(item);
            else off.add(item);
            tuner.logInfo(`${item.title} on the frequencies of tuningExceptions ${allowed ? 'enabled' : 'disabled'}`);
        },
        setExceptions(value) {
            const entries = [].concat(value ?? []).map((entry) => String(entry).trim());
            if (entries.join() === active) return;
            active = entries.join();

            const valid = entries.filter(isEntry);
            ranges = valid.map((entry) => {
                const [, from, to = from] = ENTRY.exec(entry);
                return [kHz(from), kHz(to)].sort((a, b) => a - b);
            });

            // For the page, no line starts with MHz or the dash
            if (valid.length && wss) {
                dataToSend.tuningExceptions = ranges.map((range) => [...new Set(range)].map((khz) => `${khz / 1000}\u00a0MHz`).join('\u00a0-\u00a0')).join(', ');
            } else {
                delete dataToSend.tuningExceptions;
            }

            for (const entry of entries.filter((entry) => !isEntry(entry))) {
                tuner.logWarn(`Not a frequency or range in MHz in tuningExceptions: ${JSON.stringify(entry)}`);
            }
            if (valid.length && !wss) tuner.logWarn('This Webserver is too old for tuningExceptions');
            else tuner.logInfo(`Allowed outside the tuning limits: ${valid.length ? `${valid.join(', ')} MHz` : 'nothing'}`);
        }
    };
};

module.exports.isEntry = isEntry;
