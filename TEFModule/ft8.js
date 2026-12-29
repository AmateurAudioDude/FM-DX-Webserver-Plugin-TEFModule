/*
    FT8 decoder: a list of the stations that are heard, for every visitor. It works by itself while
    the tuner is in USB, from the sound that the Webserver gets. FT8 is sent in rounds of 15 seconds,
    so the clock of the server has to be right within about 2 seconds. The page part is in
    ft8_page.js, which the page loads when it finds ft8 in the data of the Webserver. Everything
    that is heard is also saved for some days, see ft8_log.js.
*/

'use strict';

const path = require('path');
const { Worker } = require('worker_threads');

const { dataToSend } = require('../../server/datahandler');
const { isFm } = require('./band');
const createLog = require('./ft8_log');

const { getDay } = createLog;

const MESSAGE = 'tef-ft8';
const PAGE_FILE = 'ft8_page.js';
const USB = 1;

const ROUND = 15000;                // ms
const WAIT = 600;                   // After the end of a round, for stations that are late
const KEEP = 2500;                  // From before a round, for stations that are early
const LEAST_SOUND = 7000;           // Of a round after tuning, with less nothing can be read
const SETTLE_TIME = 300;            // After tuning, the sound from before is still on its way
const BYTES_PER_MS = 96;            // Of one channel, 48000 samples a second with 16 bits
const MOST_LINES = 500;
const MOST_ERRORS = 3;
const MOST_BUSY = 60000;            // ms
const MOST_BUFFERED = 256 * 1024;   // Bytes, a connection that is behind misses a round
const DAY = 86400000;               // ms
const DEFAULT_LOG_DAYS = 14;
const MOST_LOG_DAYS = 3650;

module.exports = (tuner, pluginsWss, logFolder) => {
    const log = createLog(tuner, logFolder);
    const viewers = new Set();
    let enabled = false;
    let hasRoute = false;
    let active = false;
    let khz = 0;

    let worker = null;
    let errors = 0;
    let busySince = 0;

    let audioServer = null;
    let stream = null;
    let pieces = [];
    let total = 0;
    let usableFrom = 0;
    let timer = null;

    let rounds = [];                // With their lines, the newest one last
    let last = null;                // The newest one, also without lines
    let status = 'mode';
    let logDays = 0;                // 0 removes nothing
    let oldestDay = '';

    const getKhz = () => khz || Math.round(Number(dataToSend.freq) * 1000);
    const getState = () => ({ status, khz: getKhz(), last });

    function send(ws, value) {
        if (ws.readyState === 1 && ws.bufferedAmount < MOST_BUFFERED) ws.send(JSON.stringify({ type: MESSAGE, value }));
    }

    function broadcast(value) {
        viewers.forEach((ws) => send(ws, value));
    }

    function setStatus(value) {
        status = value;
        broadcast(getState());
    }

    function addPiece(chunk) {
        pieces.push({ chunk, from: total, to: total + chunk.length, time: Date.now() });
        total += chunk.length;
    }

    // The Webserver starts its recording program again when that stops
    function findStream() {
        if (active) audioServer ??= require('../../server/stream/3las.server');
        const current = active ? audioServer.Server?.StdIn : null;
        const next = current && current !== process.stdin ? current : null;
        if (next === stream) return;
        stream?.off('data', addPiece);
        stream = next;
        pieces = [];
        total = 0;
        stream?.on('data', addPiece);
    }

    // finished: the round before, as a timer can be a bit early
    function schedule(finished) {
        clearTimeout(timer);
        let start = Math.floor((Date.now() - WAIT) / ROUND) * ROUND;
        if (start === finished) start += ROUND;
        timer = setTimeout(finishRound, start + ROUND + WAIT - Date.now(), start);
    }

    function finishRound(start) {
        schedule(start);
        const used = pieces;
        pieces = pieces.filter(({ time }) => time >= start + ROUND - KEEP);
        last = { start, count: null };

        if (busySince && Date.now() - busySince > MOST_BUSY) stopWorker('no answer');
        const bytes = used.reduce((sum, { chunk, time }) => (time >= start ? sum + chunk.length : sum), 0);
        const channels = audioServer.Server?.Channels || 2;

        if (errors >= MOST_ERRORS) {
            setStatus('error');
        } else if (usableFrom > start + ROUND - LEAST_SOUND) {
            broadcast(getState());
        } else if (bytes / (channels * BYTES_PER_MS) < LEAST_SOUND / 2) {
            setStatus('sound');
        } else if (busySince) {
            tuner.logWarn(`An FT8 round is left out, this computer needs more than ${Math.floor((Date.now() - busySince) / 1000)} s for the one before`);
            broadcast(getState());
        } else {
            startDecoding(start, used, channels);
        }
    }

    function startDecoding(start, used, channels) {
        const data = new Uint8Array(used.reduce((sum, { chunk }) => sum + chunk.length, 0));
        let at = 0;
        for (const { chunk } of used) {
            data.set(chunk, at);
            at += chunk.length;
        }
        busySince = Date.now();
        getWorker().postMessage({
            data, start, usableFrom, channels, khz: getKhz(), pieces: used.map(({ from, to, time }) => ({ from, to, time }))
        }, [data.buffer]);
    }

    function setRounds(list) {
        let count = list.reduce((sum, { lines }) => sum + lines.length, 0);
        while (list.length > 1 && count > MOST_LINES) count -= list.shift().lines.length;
        rounds = list;
    }

    // Once a day, and when the setting changes
    function removeOld() {
        if (!enabled || !logDays) return;
        const oldest = getDay(Date.now() - logDays * DAY);
        if (oldest === oldestDay) return;
        oldestDay = oldest;
        log.removeBefore(oldest);
        rounds = rounds.filter(({ start }) => getDay(start) >= oldest);
    }

    function handleResult({ start, khz: tuned, found, isSilent }) {
        busySince = 0;
        errors = 0;
        if (found.length) {
            const round = { start, khz: tuned, lines: found };
            log.add(round);
            setRounds([...rounds, round]);
        }
        if (active) {
            status = isSilent ? 'silent' : 'on';
            if (tuned === getKhz()) last = { start, count: found.length };
        }
        broadcast({ ...getState(), rounds: found.length ? rounds.slice(-1) : [] });
    }

    function getWorker() {
        if (worker) return worker;
        const current = worker = new Worker(path.join(__dirname, 'ft8_worker.js'));
        current.on('message', (result) => { if (current === worker) handleResult(result); });
        current.on('error', (error) => { if (current === worker) stopWorker(error.message); });
        current.unref();
        return current;
    }

    // The next round starts a new one
    function stopWorker(problem) {
        worker.terminate();
        worker = null;
        busySince = 0;
        errors++;
        tuner.logWarn(`The FT8 decoder had a problem: ${problem}${errors >= MOST_ERRORS ? '. It stays off until the Webserver starts again' : ''}`);
    }

    // What came before is from another station
    function startOver() {
        usableFrom = Date.now() + SETTLE_TIME;
    }

    function update() {
        const isUsb = enabled && dataToSend.demod === USB && !isFm(getKhz() / 1000);
        if (isUsb !== active) {
            active = isUsb;
            tuner.logInfo(`FT8 decoder ${active ? 'running' : 'stopped'}`);
            last = null;
            clearTimeout(timer);
            if (active) {
                startOver();
                schedule();
            }
            setStatus(active ? 'on' : 'mode');
        }
        findStream();
        removeOld();
    }

    function isRequest(message) {
        if (!message.includes(MESSAGE) && !message.includes('\\u')) return false;
        try {
            return JSON.parse(String(message))?.type === MESSAGE;
        } catch {
            return false;
        }
    }

    function watch(ws) {
        const emit = ws.emit;

        ws.emit = function (event, message, ...rest) {
            if (event === 'close') viewers.delete(ws);
            if (event !== 'message' || !isRequest(message)) return emit.call(this, event, message, ...rest);
            if (enabled && !viewers.has(ws)) {
                viewers.add(ws);
                send(ws, { ...getState(), rounds, isAll: true });
            }
            return true;
        };
    }

    // On Linux the Webserver only links the main file of a plugin into its web folder
    function addRoute() {
        if (hasRoute) return;
        hasRoute = true;
        require('../../server/endpoints').get(`/tef-module/${PAGE_FILE}`, (req, res) => {
            if (enabled) res.sendFile(PAGE_FILE, { root: __dirname });
            else res.sendStatus(404);
        });
    }

    pluginsWss?.on('connection', watch);
    pluginsWss?.clients.forEach((ws) => watch(ws));

    return {
        title: 'FT8 decoder',
        defaultValue: false,
        defaultLogDays: DEFAULT_LOG_DAYS,
        getState: (value) => value === true,

        // ft8LogDays
        setLogDays(value = DEFAULT_LOG_DAYS) {
            const days = Number(value);
            const usable = days >= 1 && days <= MOST_LOG_DAYS;
            if (!usable) tuner.logWarn(`ft8LogDays has to be a number from 1 to ${MOST_LOG_DAYS}, no old FT8 logs are removed`);
            logDays = usable ? days : 0;
        },

        setEnabled(state) {
            enabled = false;
            if (!state) {
                delete dataToSend.ft8;
                update();
                viewers.clear();
                worker?.terminate();
                worker = null;
                busySince = errors = 0;
                rounds = [];
            } else if (!pluginsWss) {
                tuner.logWarn('This Webserver is too old for the FT8 decoder');
            } else {
                enabled = true;
                setRounds(log.read(MOST_LINES));
                addRoute();
                dataToSend.ft8 = true;
            }
        },

        handleLine(line) {
            if (/^T\d/.test(line)) {
                const tuned = parseInt(line.slice(1), 10);
                if (tuned !== khz) {
                    khz = tuned;
                    last = null;
                    startOver();
                    if (active) broadcast(getState());
                }
            } else if (/^(Z|Nd|Nb|OK$)/.test(line)) {
                startOver();
            }
            return false;
        },

        check: update
    };
};
