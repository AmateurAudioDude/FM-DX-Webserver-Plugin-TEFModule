/*
    MPX spectrum, oscilloscope and levels on the page, without a soundcard. The tuner is only asked
    for samples while somebody looks at them, and every visitor only gets what is on their page. The
    page part is in mpx_page.js, which the page loads when it finds mpxSpectrum in the data of the
    Webserver. The browser makes the spectrum from the samples (mpx_spectrum.js), so every visitor
    can have their own settings for it.
*/

'use strict';

const fs = require('fs');
const path = require('path');

const { dataToSend } = require('../../server/datahandler');
const { serverConfig } = require('../../server/server_config');
const { isFm } = require('./band');
const { SAMPLES, getScale } = require('./mpx_math');
const createLevels = require('./mpx_levels');
const createScope = require('./mpx_scope');
const createLoudness = require('./loudness');

const MESSAGE = 'tef-mpx';
const PAGE_FILES = ['mpx_page.js', 'mpx_spectrum.js', 'mpx_math.js'];
const METRICS_MONITOR_CONFIG = path.join(__dirname, '../../plugins_configs/metricsmonitor.json');
const VIEWS = ['spectrum', 'scope', 'levels'];

const REQUEST_INTERVAL = 100;
const FINE_COMMAND = 'Nm3';         // Snapshots of 7.6 instead of 3 ms, for finer lines
const FINE_SAMPLES = 1280;
const FINE_INTERVAL = 250;          // Leaves room for the other lines of the tuner
const LEVELS_INTERVAL = 300;        // While nobody has more than the levels on the page
const TIMING_SPREAD = 20;           // Keeps the samples out of step with a 50 Hz tone
const ANSWER_TIMEOUT = 1000;
const MAX_UNANSWERED = 5;
const RETRY_LATER = 30000;
const PAUSE = 250;
const SETTLE_TIME = 150;            // After tuning
const MAX_BUFFERED = 64 * 1024;     // Bytes, a slow connection misses pictures
const DEFAULT_OFFSET = 0.35;        // kHz, the chip gives everything this much too low, measured on one V205
const MOST_OFFSET = 10;
const DEFAULT_LOUDNESS_OFFSET = 3.2;    // dB, measured with the digital audio of one V205
const MOST_LOUDNESS_OFFSET = 60;
const PIECES = 4;                   // Snapshots for the oscilloscope

const SCOPE_PACE = 180;
const SCOPE_SLOW_PACE = 240;        // When the stock of pictures runs low
const SCOPE_STOCK = 2;
const SCOPE_KHZ = 127;              // Of the highest byte of a picture
const METER_INTERVAL = 600;         // The longest time without a normal snapshot
const SOUND_INTERVAL = 250;         // The same with the left and right levels on the page
const OLD_FIRMWARE_TIME = 60000;    // Until the next try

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
    const loudness = createLoudness();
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
    let series = 0;                 // Samples with another number don't belong together
    let last = {};

    let askedFine = false;
    let noFineUntil = 0;
    let stoppedAt = 0;

    let askedLong = false;
    let noScopeUntil = 0;
    let pictures = [];
    let pictureTimer = null;
    let lastPicture = 0;

    const hasView = (view) => [...viewers.values()].some((viewer) => viewer.view === view);
    const getKhz = () => frequency ?? Number(dataToSend.freq) * 1000;
    const checkLoudness = () => loudness.check([...viewers.values()].some((viewer) => viewer.loudness));

    function getUsable(name, value, fallback, most) {
        const number = Number(value);
        if (Number.isFinite(number) && Math.abs(number) <= most) return number;
        tuner.logWarn(`${name} has to be a number from -${most} to ${most}, using ${fallback}`);
        return fallback;
    }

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
        series++;
        pictures = [];
        last = {};
    }

    function startOver() {
        clear();
        loudness.startOver();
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
        if (running) {
            tuner.send('Nm0');
            stoppedAt = Date.now();
        }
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

    const isFineViewer = ({ view, fine }) => view === 'spectrum' && fine;
    const isNextFine = () => [...viewers.values()].some(isFineViewer) && Date.now() >= noFineUntil;

    function request() {
        // Also during a spectrum scan
        if (!tuner.isAlive()) {
            schedule(PAUSE);
            return;
        }

        if (!isFm(getKhz() / 1000)) {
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
        askedFine = !askedLong && isNextFine();
        running = waiting = true;
        lastRequest = Date.now();
        frame = null;
        tuner.send(askedLong ? scope.COMMAND : askedFine ? FINE_COMMAND : 'Nm1');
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
        noScopeUntil = Date.now() + OLD_FIRMWARE_TIME;
        pictures = [];
    }

    // Only the first time in the log
    function stopFine() {
        if (!noFineUntil) tuner.logWarn('The firmware of the tuner is older than this plugin, MPX snapshots stay at 3 ms');
        noFineUntil = Date.now() + OLD_FIRMWARE_TIME;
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
        const { shortTerm, integrated } = loudness.getValues();
        return {
            pilot: round(pilot, 3), rds: round(rds, 3), peak: round(peak, 1), high: round(high, 1), low: round(low, 1),
            power: round(power, 2), left: round(left, 1), right: round(right, 1), noise: round(noise, 2),
            shortTerm: round(shortTerm, 1), integrated: round(integrated, 1)
        };
    }

    function sendSamples(samples, details, isFor) {
        const text = Buffer.from(Int8Array.from(samples).buffer).toString('base64');
        broadcast({ levels: getLevels(), samples: text, ...details }, (viewer) => viewer.view === 'spectrum' && isFor(viewer));
    }

    // Everything except the fine spectrum only needs the first 3 ms
    function measure({ samples: all, rate, time }) {
        const now = Date.now();
        const samples = all.slice(0, SAMPLES);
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
            const details = { zero: Number(zero.toFixed(3)), rate, series };
            sendSamples(samples, details, (viewer) => !isFineViewer(viewer));
            sendSamples(all, now < noFineUntil ? { ...details, noFine: true } : details, isFineViewer);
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
        // Not when it can still be the answer to Nm0
        if (data === '0' && waiting && (askedLong || askedFine) && Date.now() - stoppedAt > ANSWER_TIMEOUT) {
            if (askedLong) stopScope('The firmware of the tuner is older than this plugin');
            else stopFine();
            schedule(0);
            return;
        }
        if (!frame || !/^([0-o]{32}|[0-o]{11})$/.test(data)) return;

        // The last line is shorter
        addSamples(data);
        if (data.length === 32 && frame.samples.length < FINE_SAMPLES) return;

        const complete = frame;
        frame = null;
        if (!viewers.size) return;
        waiting = false;
        if (complete.samples.length === (askedFine ? FINE_SAMPLES : SAMPLES)) {
            unanswered = 0;
            if (askedFine) noFineUntil = 0;
            if (complete.usable) measure(complete);
        }
        const interval = askedFine ? FINE_INTERVAL : hasView('spectrum') || hasView('scope') ? REQUEST_INTERVAL : LEVELS_INTERVAL;
        schedule(Math.max(0, lastRequest + interval - Date.now()) + Math.random() * TIMING_SPREAD);
    }

    // For the first visitor who opens it and the last who closes it, the levels of a phone don't count
    function logCanvas() {
        const isOpen = hasView('spectrum') || hasView('scope');
        if (isOpen !== hasCanvas) tuner.logInfo(`MPX canvas ${isOpen ? 'running' : 'closed'}`);
        hasCanvas = isOpen;
    }

    function setViewer(ws, { view, sound, fine, loudness: withLoudness } = {}) {
        if (!enabled) return;
        const isNew = !viewers.has(ws);
        viewers.set(ws, { view: VIEWS.includes(view) ? view : 'spectrum', sound: sound === true, fine: fine === true, loudness: withLoudness === true });
        logCanvas();
        checkLoudness();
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

    function getRequest(message) {
        if (!message.includes(MESSAGE) && !message.includes('\\u')) return null;
        try {
            const request = JSON.parse(String(message));
            return request?.type === MESSAGE ? request : null;
        } catch {
            return null;
        }
    }

    function watch(ws) {
        const emit = ws.emit;

        ws.emit = function (event, message, ...rest) {
            if (event === 'close') removeViewer(ws);
            const asked = event === 'message' ? getRequest(message) : null;
            if (!asked) return emit.call(this, event, message, ...rest);
            setViewer(ws, Object(asked.value));
            return true;
        };
    }

    // On Linux the Webserver only links the main file of a plugin into its web folder, and mpx_page.js
    // starts the other two
    function addRoute() {
        if (hasRoute) return;
        hasRoute = true;
        for (const file of PAGE_FILES) {
            require('../../server/endpoints').get(`/tef-module/${file}`, (req, res) => {
                if (enabled) res.sendFile(file, { root: __dirname });
                else res.sendStatus(404);
            });
        }
    }

    pluginsWss?.on('connection', watch);
    pluginsWss?.clients.forEach((ws) => watch(ws));

    return {
        title: 'MPX spectrum',
        defaultValue: false,
        getState: (value) => value === true,
        defaultOffset: DEFAULT_OFFSET,
        defaultLoudnessOffset: DEFAULT_LOUDNESS_OFFSET,

        // mpxOffsetKhz, which goes on top of every value of the chip
        setOffset(value = DEFAULT_OFFSET) {
            offset = getUsable('mpxOffsetKhz', value, DEFAULT_OFFSET, MOST_OFFSET);
        },

        setLoudnessOffset(value = DEFAULT_LOUDNESS_OFFSET) {
            loudness.setOffset(getUsable('loudnessOffsetDb', value, DEFAULT_LOUDNESS_OFFSET, MOST_LOUDNESS_OFFSET));
        },

        setEnabled(state) {
            enabled = false;
            if (!state) {
                delete dataToSend.mpxSpectrum;
                stop();
                viewers.clear();
                loudness.stop();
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

        check: checkLoudness,

        handleLine(line) {
            if (/^T\d/.test(line)) {
                const khz = parseInt(line.slice(1), 10);
                if (khz !== frequency) startOver();
                frequency = khz;
            } else if (/^[ZM]/.test(line)) {
                startOver();
            } else if (enabled && line.startsWith('Nm')) {
                handleMpxLine(line.slice(2));
                return true;
            }
            return false;
        }
    };
};
