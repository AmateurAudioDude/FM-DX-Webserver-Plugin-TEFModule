/*
    Weak signal RDS: decodes the raw RDS bits of the tuner on the server.
    Decoder by PE5PVB (TEF6686_ESP32 v3.0.0), GPL-3.0.
    weakSignalRDS in TEFModule.json: "off" (the tuner decodes RDS itself), "original" or "max",
    the settings of these two are in decoder.js
*/

'use strict';

const dataHandler = require('../../server/datahandler');
const { WeakRds, MODES } = require('./decoder');

const DEFAULT_MODE = 'max';
const NO_BITS_TIMEOUT = 3000;       // Ask for the raw bits after this long without them
const MAX_REQUESTS = 5;
const RETRY_LATER = 60000;
const LOWEST_FM_FREQUENCY = 46;
const HIGHEST_FM_FREQUENCY = 108;

module.exports = (tuner) => {
    let mode = false;
    let rawMode = false;
    let lastBits = 0;
    let lastRequest = 0;
    let requests = 0;
    let frequency = null;
    let lines = [];

    const newDecoder = (name) => new WeakRds((line) => lines.push(line), name);
    let decoder = newDecoder(DEFAULT_MODE);

    function startOver() {
        decoder.clear();
        lines = [];
    }

    const isFm = (mhz) => mhz >= LOWEST_FM_FREQUENCY && mhz <= HIGHEST_FM_FREQUENCY;

    // Tuning to the same frequency makes the Webserver clear the RDS that came from the other decoder
    function clearPage() {
        const mhz = Number(dataHandler.dataToSend.freq);
        if (isFm(mhz)) lines = [`T${Math.round(mhz * 1000)}`];
    }

    function handleRawLine(data) {
        if (/^[0-9A-F]{8}$/.test(data)) {
            lastBits = Date.now();
            requests = 0;
            if (mode) decoder.add(parseInt(data, 16));
        } else if (data === '!') {
            decoder.restart();
        } else if (data === '1' || data === '0') {
            const active = data === '1';
            if (active && !mode) {
                tuner.send('Nr0');  // Turned off while the tuner was turning it on
                return;
            }
            const changed = active !== rawMode;
            if (changed) tuner.logInfo(active ? `Decoding the raw RDS bits of the tuner, mode "${mode}"` : 'The tuner decodes RDS itself');
            rawMode = active;
            startOver();
            if (changed) clearPage();
        }
    }

    return {
        title: 'Weak signal RDS',
        defaultValue: DEFAULT_MODE,

        // true and false are from before there were modes
        getState(value) {
            const name = String(value).toLowerCase();
            if (name === 'off' || name === 'false') return false;
            if (Object.hasOwn(MODES, name)) return name;
            if (value !== undefined && name !== 'true') {
                tuner.logWarn(`weakSignalRDS can be "off", "${Object.keys(MODES).join('" or "')}", not ${JSON.stringify(value)}. Using "${DEFAULT_MODE}"`);
            }
            return DEFAULT_MODE;
        },

        setEnabled(state) {
            mode = state;
            requests = 0;
            if (mode) decoder = newDecoder(mode);
            startOver();
            if (!rawMode) lastBits = 0;
            else if (mode) clearPage();
            else tuner.send('Nr0');
        },

        handleLine(line) {
            if (line.startsWith('Nr')) {
                handleRawLine(line.slice(2).trim());
                return true;
            }
            if (line.startsWith('T')) {
                const newFrequency = parseInt(line.slice(1), 10);
                if (newFrequency !== frequency) startOver();
                frequency = newFrequency;
            } else if (line.startsWith('Z')) {
                startOver();
            }
            return false;
        },

        takeLines() {
            const list = lines;
            lines = [];
            return list;
        },

        check() {
            const now = Date.now();
            if (!mode || !tuner.isAlive() || now - lastBits < NO_BITS_TIMEOUT) return;
            if (!isFm(Number(dataHandler.dataToSend.freq))) return;
            if (requests >= MAX_REQUESTS && now - lastRequest < RETRY_LATER) return;

            if (++requests === MAX_REQUESTS) tuner.logWarn('No raw RDS bits from the tuner, this needs AAD3 firmware. RDS works as before');
            lastRequest = now;
            tuner.send('Nr1');
        }
    };
};
