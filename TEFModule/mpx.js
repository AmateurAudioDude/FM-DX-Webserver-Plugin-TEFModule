/*
    MPX spectrum, oscilloscope and levels on the page, without a soundcard. The tuner is only asked
    for samples while somebody looks at them, and every visitor only gets what is on their page. The
    page part is in mpx_page.js, which the page loads when it finds mpxSpectrum in the data of the
    Webserver.
*/

'use strict';

const fs = require('fs');
const path = require('path');

const { dataToSend } = require('../../server/datahandler');
const { serverConfig } = require('../../server/server_config');
const { SAMPLES, getScale } = require('./mpx_math');
const createLevels = require('./mpx_levels');
const createScope = require('./mpx_scope');
const getPoints = require('./mpx_spectrum');

const MESSAGE = 'tef-mpx';
const PAGE_FILE = 'mpx_page.js';
const METRICS_MONITOR_CONFIG = path.join(__dirname, '../../plugins_configs/metricsmonitor.json');
const VIEWS = ['spectrum', 'scope', 'levels'];

const REQUEST_INTERVAL = 100;
const LEVELS_INTERVAL = 300;        // While nobody has more than the levels on the page
const TIMING_SPREAD = 20;           // Keeps the samples out of step with a 50 Hz tone
const ANSWER_TIMEOUT = 1000;
const MAX_UNANSWERED = 5;
const RETRY_LATER = 30000;
const PAUSE = 250;
const SETTLE_TIME = 150;            // After tuning
const MAX_BUFFERED = 64 * 1024;     // Bytes, a slow connection misses pictures
const LOWEST_FREQUENCY = 46000;
const HIGHEST_FREQUENCY = 108000;
const DEFAULT_OFFSET = 0.35;        // kHz, the chip gives everything this much too low, measured on one V205
const MOST_OFFSET = 10;
const PIECES = 4;                   // Snapshots for the spectrum

const SCOPE_PACE = 180;
const SCOPE_SLOW_PACE = 240;        // When the stock of pictures runs low
const SCOPE_STOCK = 2;
const SCOPE_KHZ = 127;              // Of the highest byte of a picture
const METER_INTERVAL = 600;         // The longest time without a normal snapshot
const SOUND_INTERVAL = 250;         // The same with the left and right levels on the page
const NO_SCOPE_TIME = 60000;

// Its MPXInputCard "tuner" uses the same samples
function isMetricsMonitorUsingTuner() {
    if (!serverConfig.plugins?.some((name) => name.startsWith('MetricsMonitor/'))) return false;
    try {
        return /^\s*["']?tuner["']?\s*$/i.test(JSON.parse(fs.readFileSync(METRICS_MONITOR_CONFIG, 'utf8')).MPXInputCard);
    } catch {
        return false;
    }
}

module.exports = (tuner, pluginsWss, getPpm) => {
    const levels = createLevels();
    const scope = createScope();
    const viewers = new Map();      // Connection and what it shows
    let offset = DEFAULT_OFFSET;
    let enabled = false;
    let hasRoute = false;
    let hasCanvas = false;
    let status = '';
    let timer = null;
    let running = false, waiting = false;
    let unanswered = 0;
    let lastRequest = 0, lastHeader = 0, lastMeasure = 0;
    let settledAt = 0;
    let frequency = null;
    let frame = null;
    let pieces = [];
    let last = {};

    let askedLong = false;
    let noScopeUntil = 0;
    let pictures = [];
    let pictureTimer = null;
    let lastPicture = 0;

    const hasView = (view) => [...viewers.values()].some((viewer) => viewer.view === view);
    const getKhz = () => frequency ?? Number(dataToSend.freq) * 1000;

    function broadcast(value, isFor = () => true) {
        const text = JSON.stringify({ type: MESSAGE, value });
        for (const [ws, viewer] of viewers) {
            if (isFor(viewer) && ws.readyState === 1 && ws.bufferedAmount < MAX_BUFFERED) ws.send(text);
        }
    }

    function setStatus(value) {
        if (value === status) return;
        status = value;
        if (status) broadcast({ status });
    }

    function clear() {
        levels.clear();
        scope.clear();
        pieces = [];
        pictures = [];
        last = {};
    }

    function startOver() {
        clear();
        if (frame) frame.usable = false;
        settledAt = Date.now() + SETTLE_TIME;
    }

    function schedule(delay) {
        clearTimeout(timer);
        timer = setTimeout(request, delay);
    }

    function stop() {
        clearTimeout(timer);
        clearTimeout(pictureTimer);
        pictureTimer = null;
        if (running) tuner.send('Nm0');
        running = waiting = false;
        frame = null;
    }

    // A long snapshot only shows the waveform, the rest needs normal ones in between
    function isNextLong() {
        const now = Date.now();
        if (!hasView('scope') || !scope.isReady() || now < noScopeUntil) return false;
        if (hasView('spectrum')) return !askedLong;
        const withSound = [...viewers.values()].some((viewer) => viewer.sound);
        return pictures.length <= SCOPE_STOCK && now - lastMeasure < (withSound ? SOUND_INTERVAL : METER_INTERVAL);
    }

    function request() {
        // Also during a spectrum scan
        if (!tuner.isAlive()) {
            schedule(PAUSE);
            return;
        }

        const khz = getKhz();
        if (!(khz >= LOWEST_FREQUENCY && khz <= HIGHEST_FREQUENCY)) {
            setStatus('range');
            waiting = false;
            unanswered = 0;
            schedule(PAUSE);
            return;
        }

        if (waiting && ++unanswered === MAX_UNANSWERED) {
            tuner.logWarn('No MPX samples from the tuner, this needs a TEF668X with version V205 and AAD3 firmware');
            setStatus('none');
        }
        askedLong = isNextLong();
        running = waiting = true;
        lastRequest = Date.now();
        frame = null;
        tuner.send(askedLong ? scope.COMMAND : 'Nm1');
        schedule(unanswered >= MAX_UNANSWERED ? RETRY_LATER : ANSWER_TIMEOUT);
    }

    function handleHeader(data) {
        const now = Date.now();
        const [high, low, speed, time, words] = data.match(/.{4}/g).map((value) => parseInt(value, 16));
        // The chip gives a higher frequency as a lower value, here and in the samples
        const highest = -(low << 16 >> 16), lowest = -(high << 16 >> 16);
        const rate = Math.round(speed * 1125 / 128);
        frame = { samples: [], rate, time: time * 4 / 1000, usable: now >= settledAt && rate > 150000 && rate < 180000 };

        // The highest and lowest are from the whole time since the last header
        if (frame.usable && highest > lowest && lastHeader >= settledAt && now - lastHeader < ANSWER_TIMEOUT) {
            last.peak = levels.addPeaks(highest, lowest, rate);
        }
        lastHeader = now;

        if (time && frame.usable && !(words === scope.WORDS && scope.fits(frame.time, rate))) {
            stopScope(`The tuner stored ${words} of ${scope.WORDS} values in ${Math.round(frame.time)} ms`);
            frame.usable = false;
        }
    }

    // The oscilloscope then shows the 3 ms of the normal snapshots
    function stopScope(problem) {
        tuner.logWarn(`${problem}, the MPX oscilloscope shows only 3 ms for a minute`);
        noScopeUntil = Date.now() + NO_SCOPE_TIME;
        pictures = [];
    }

    // 6 bits in a character from '0' on
    function addSamples(text) {
        let bits = 0, count = 0;
        for (const char of text) {
            bits = (bits << 6 | char.charCodeAt(0) - 48) & 0xFFFF;
            count += 6;
            if (count >= 8) {
                count -= 8;
                frame.samples.push(~(bits >> count) << 24 >> 24);
            }
        }
    }

    // The long snapshots don't come at even times, so a few pictures wait here for their turn
    function sendPicture() {
        pictureTimer = null;
        if (!pictures.length) return;
        const pace = pictures.length >= SCOPE_STOCK ? SCOPE_PACE : SCOPE_SLOW_PACE;
        const wait = lastPicture + pace - Date.now();
        if (wait <= 0) {
            lastPicture = Date.now();
            const { ms, values } = pictures.shift();
            const bytes = Int8Array.from(values, (khz) => Math.round(Math.min(SCOPE_KHZ, Math.max(-SCOPE_KHZ, khz))));
            broadcast({ scope: Buffer.from(bytes.buffer).toString('base64'), ms }, ({ view }) => view === 'scope');
        }
        pictureTimer = setTimeout(sendPicture, wait > 0 ? wait : SCOPE_PACE);
    }

    function addPicture(values, ms) {
        pictures.push({ values, ms: Number(ms.toFixed(2)) });
        clearTimeout(pictureTimer);
        sendPicture();
    }

    function getLevels() {
        const round = (value, digits) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : undefined);
        const { pilot, rds, peak, high, low, power, left, right, noise } = last;
        return {
            pilot: round(pilot, 3), rds: round(rds, 3), peak: round(peak, 1), high: round(high, 1), low: round(low, 1),
            power: round(power, 2), left: round(left, 1), right: round(right, 1), noise: round(noise, 2)
        };
    }

    function measure({ samples, rate, time }) {
        const now = Date.now();
        const zero = levels.getZero(samples);
        const values = samples.map((value) => value - zero);
        const { peak } = last;
        // The firmware corrects the crystal only outside the FM band
        const sides = peak === undefined ? {} : levels.getSides(getPpm() * getKhz() / 1e6 - offset);
        const loudest = peak === undefined ? undefined : Math.max(...Object.values(levels.getSides((zero + 0.5) * getScale(rate))));
        status = '';

        if (time) {
            last = { ...last, ...sides, power: levels.getPower(values, now), left: undefined, right: undefined };
            broadcast({ levels: getLevels() });
            const picture = scope.getPicture(samples, rate, time, zero, now);
            if (picture) addPicture(picture, picture.length * scope.INTERVAL);
            return;
        }

        lastMeasure = now;
        // rdsMode is RBDS, where the de-emphasis is 75 us
        last = { peak, ...sides, ...levels.add(values, rate, now, serverConfig.webserver.rdsMode ? 75 : 50, loudest) };
        pieces.push(values);
        if (pieces.length > PIECES) pieces.shift();

        if (hasView('spectrum')) {
            broadcast({ levels: getLevels(), points: Buffer.from(getPoints(pieces, rate)).toString('base64') }, ({ view }) => view === 'spectrum');
        }
        broadcast({ levels: getLevels() }, ({ view }) => view !== 'spectrum');
        if (hasView('scope')) {
            pictures = pictures.slice(-SCOPE_STOCK);
            if (now >= noScopeUntil) scope.learn(pieces);
            else addPicture(values.map((value) => value * getScale(rate)), SAMPLES / rate * 1000);
        }
    }

    function handleMpxLine(data) {
        if (/^!([0-9A-F]{12}|[0-9A-F]{20})$/.test(data)) {
            handleHeader(data.slice(1));
            return;
        }
        if (data === '0' && waiting && askedLong) {
            stopScope('The firmware of the tuner is older than this plugin');
            schedule(0);
            return;
        }
        if (!frame || !/^([0-o]{32}|[0-o]{11})$/.test(data)) return;

        addSamples(data);
        if (data.length === 32 && frame.samples.length < SAMPLES) return;

        const complete = frame;
        frame = null;
        if (!viewers.size) return;
        waiting = false;
        if (complete.samples.length === SAMPLES) {
            unanswered = 0;
            if (complete.usable) measure(complete);
        }
        const interval = hasView('spectrum') || hasView('scope') ? REQUEST_INTERVAL : LEVELS_INTERVAL;
        schedule(Math.max(0, lastRequest + interval - Date.now()) + Math.random() * TIMING_SPREAD);
    }

    // For the first visitor who opens it and the last who closes it, the levels of a phone don't count
    function logCanvas() {
        const isOpen = hasView('spectrum') || hasView('scope');
        if (isOpen !== hasCanvas) tuner.logInfo(`MPX canvas ${isOpen ? 'running' : 'closed'}`);
        hasCanvas = isOpen;
    }

    function setViewer(ws, { view, sound } = {}) {
        if (!enabled) return;
        const isNew = !viewers.has(ws);
        viewers.set(ws, { view: VIEWS.includes(view) ? view : 'spectrum', sound: sound === true });
        logCanvas();
        if (!isNew || viewers.size > 1) {
            if (status) ws.send(JSON.stringify({ type: MESSAGE, value: { status } }));
            return;
        }
        status = '';
        unanswered = 0;
        clear();
        schedule(0);
    }

    function removeViewer(ws) {
        if (viewers.delete(ws) && !viewers.size) stop();
        logCanvas();
    }

    // The Webserver would send the request on to every visitor
    function watch(ws) {
        const emit = ws.emit;

        ws.emit = function (event, message, ...rest) {
            if (event === 'close') removeViewer(ws);
            if (event === 'message' && message.length < 100) {
                try {
                    const { type, value } = JSON.parse(String(message));
                    if (type === MESSAGE) {
                        setViewer(ws, Object(value));
                        return true;
                    }
                } catch {}
            }
            return emit.call(this, event, message, ...rest);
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
        title: 'MPX spectrum',
        defaultValue: false,
        getState: (value) => value === true,
        defaultOffset: DEFAULT_OFFSET,

        // mpxOffsetKhz, which goes on top of every value of the chip
        setOffset(value = DEFAULT_OFFSET) {
            const khz = Number(value);
            const usable = Number.isFinite(khz) && Math.abs(khz) <= MOST_OFFSET;
            if (!usable) tuner.logWarn(`mpxOffsetKhz has to be a number from -${MOST_OFFSET} to ${MOST_OFFSET}, using ${DEFAULT_OFFSET}`);
            offset = usable ? khz : DEFAULT_OFFSET;
        },

        setEnabled(state) {
            enabled = false;
            if (!state) {
                delete dataToSend.mpxSpectrum;
                stop();
                viewers.clear();
                logCanvas();
            } else if (!pluginsWss) {
                tuner.logWarn('This Webserver is too old for the MPX spectrum');
            } else if (isMetricsMonitorUsingTuner()) {
                tuner.logWarn('The MPX spectrum stays off, MetricsMonitor already uses the MPX samples (MPXInputCard "tuner")');
            } else {
                enabled = true;
                addRoute();
                dataToSend.mpxSpectrum = true;
            }
        },

        handleLine(line) {
            if (/^T\d/.test(line)) {
                const khz = parseInt(line.slice(1), 10);
                if (khz !== frequency) startOver();
                frequency = khz;
            } else if (line.startsWith('Z')) {
                startOver();
            } else if (enabled && line.startsWith('Nm')) {
                handleMpxLine(line.slice(2));
                return true;
            }
            return false;
        }
    };
};
