/*
    The settings page for admins: /tef-module-plugin/settings. The page (settings_page.html) makes
    its fields from the list below, so a new setting only needs an entry here and its default in
    pluginTEFModule_server.js. Saving writes TEFModule.json, and the plugin loads that by itself.
    adminPageEnabled is not on the page: false in TEFModule.json turns the page off.
*/

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const endpoints = require('../../server/endpoints');
const helpers = require('../../server/helpers');
const { isEntry } = require('./tuning');

const ADDRESS = '/tef-module-plugin';
const PAGE = path.join(__dirname, 'settings_page.html');
const MOST_ENTRIES = 200;

// Fields without a section are in the one of the field above. isKept: "Reset to Defaults" leaves it alone
const SETTINGS = [
    {
        tab: 'General', section: 'RDS', key: 'weakSignalRDS', type: 'select', label: 'Weak Signal RDS',
        hint: 'Decodes RDS on the server, which also works with weaker signals than the decoder of the tuner. Original is the decoder of TEF6686_ESP32 by PE5PVB, Maximum finds the most.',
        options: [['max', 'Maximum'], ['original', 'Original'], ['off', 'Off (tuner)']]
    },
    {
        tab: 'General', section: 'Main Page', key: 'peakDeviation', type: 'boolean', label: 'Deviation Meter',
        hint: 'Peak deviation on FM and modulation on AM, in the panel at the top.'
    },
    {
        tab: 'General', key: 'fmNarrowBandwidths', type: 'boolean', label: 'Narrow FM Bandwidths',
        hint: 'Adds 28, 32, 36, 42 and 48 kHz to the bandwidth list.'
    },
    {
        tab: 'General', key: 'noiseBlankerButton', type: 'boolean', label: 'Noise Blanker Button',
        hint: 'Shows "Blanker" with the plugin buttons, for admins only, to change and save the noise blanker settings. Saved settings are also used without the button.'
    },
    {
        tab: 'MPX', section: 'MPX Graph', key: 'mpxSpectrum', type: 'boolean', label: 'MPX Spectrum',
        hint: 'MPX spectrum, oscilloscope and levels on the main page, without a soundcard.'
    },
    {
        tab: 'MPX', section: 'Calibration', key: 'mpxOffsetKhz', type: 'number', min: -10, max: 10, step: 0.01, unit: 'kHz', label: 'Peak Offset',
        hint: 'A higher value raises the + peak and lowers the - peak by the same amount. Set it with a station or generator that has equal peaks.'
    },
    {
        tab: 'MPX', key: 'loudnessOffsetDb', type: 'number', min: -60, max: 60, step: 0.1, unit: 'dB', label: 'Loudness Offset',
        hint: 'Added to the LKFS values. A 1 kHz mono tone with 75 kHz deviation should read -0.4 LKFS.'
    },
    {
        tab: 'SSB, CW & FT8', section: 'Modes', key: 'ssb', type: 'boolean', label: 'SSB, CW, NFM and SAM',
        hint: 'These modes and the fine tuning outside the FM band.'
    },
    {
        tab: 'SSB, CW & FT8', key: 'fmOnlyFromMhz', type: 'number', min: 46, max: 87.5, step: 0.1, unit: 'MHz', label: 'Only FM From',
        hint: 'From 46 MHz to this frequency the other modes can be selected as well as FM. From here to 108 MHz there is only FM.'
    },
    {
        tab: 'SSB, CW & FT8', key: 'noiseQuieting', type: 'boolean', label: 'Noise Quieting',
        hint: 'Less noise on AM and SSB when there is no station.'
    },
    {
        tab: 'SSB, CW & FT8', section: 'Decoders', key: 'cwDecoder', type: 'boolean', label: 'CW Decoder',
        hint: 'Shows Morse code as text in place of the RadioText, in the CW mode.'
    },
    {
        tab: 'SSB, CW & FT8', key: 'ft8Decoder', type: 'boolean', label: 'FT8 Decoder',
        hint: 'Lists the FT8 stations that are heard in USB, for example on 14.074 or 50.313 MHz. The clock of the server has to be right within 2 seconds.'
    },
    {
        tab: 'SSB, CW & FT8', key: 'ft8LogDays', type: 'number', min: 1, max: 3650, step: 1, unit: 'days', label: 'Keep FT8 Logs',
        hint: 'Older files in plugins_configs/TEFModule are deleted, also right after this is lowered.'
    },
    {
        tab: 'Tuning', section: 'Frequency', key: 'crystalPpm', type: 'number', min: -100, max: 100, step: 0.1, unit: 'ppm', label: 'Crystal Correction', isKept: true,
        hint: 'The error in Hz divided by the frequency in MHz: 25 when a station on 120.000 MHz only sounds right on 120.003, -25 when that is 119.997. Also used for the + and - peaks of the MPX graph.'
    },
    {
        tab: 'Tuning', section: 'Outside the Tuning Limits', key: 'tuningExceptions', type: 'list', label: 'Tuning Exceptions', placeholder: '119.8\n118-137',
        hint: 'Frequencies and ranges in MHz that are allowed outside the tuning limits of the Webserver, one per line. For example 119.8 or 118-137.'
    },
    {
        tab: 'Tuning', key: 'tuningExceptionsScan', type: 'boolean', label: 'Allow Spectrum Scans',
        hint: 'While the tuner is on one of these frequencies.'
    },
    {
        tab: 'Tuning', key: 'tuningExceptionsScanner', type: 'boolean', label: 'Allow Scanner',
        hint: 'Search and auto-scan of the Scanner plugin while the tuner is on one of these frequencies.'
    }
];

// What the plugin makes of the value in the file, which can also be missing or wrong
function getShown({ key, type, options, min, max }, config, defaults) {
    const value = config[key], fallback = defaults[key];
    if (type === 'boolean') return fallback ? value !== false : value === true;
    if (type === 'list') return [].concat(value ?? []).map((entry) => String(entry).trim());
    if (type === 'number') {
        const number = Number(value ?? NaN);
        return number >= min && number <= max ? number : fallback;
    }
    const name = String(value).toLowerCase().replace('false', 'off');
    return options.some(([option]) => option === name) ? name : fallback;
}

function getProblem({ type, label, options, min, max }, value) {
    if (type === 'boolean') return typeof value === 'boolean' ? '' : `${label} can only be on or off.`;
    if (type === 'select') return options.some(([option]) => option === value) ? '' : `${label} does not have this choice.`;
    if (type === 'number') return Number.isFinite(value) && value >= min && value <= max ? '' : `${label} has to be a number from ${min} to ${max}.`;
    if (!Array.isArray(value) || value.length > MOST_ENTRIES) return `${label} can have up to ${MOST_ENTRIES} lines.`;
    const wrong = value.map(String).filter((entry) => !isEntry(entry));
    return wrong.length ? `Not a frequency or range in MHz: ${wrong[0].slice(0, 40)}` : '';
}

module.exports = (tuner, configFile, readConfig, defaults, version) => {
    const getAll = (config) => Object.fromEntries(SETTINGS.map((setting) => [setting.key, getShown(setting, config, defaults)]));

    function isEnabled() {
        try {
            return readConfig().adminPageEnabled === true;
        } catch {
            return false;
        }
    }

    function checkAdmin(req, res, next) {
        if (!isEnabled()) next('route');
        else if (req.session?.isAdminAuthenticated === true) next();
        else res.status(401).send('Admin login required. Log in on the main page, then reload this page.');
    }

    endpoints.get(`${ADDRESS}/settings`, checkAdmin, (req, res) => {
        req.session.tefModuleToken ||= crypto.randomBytes(24).toString('hex');
        const data = { version, token: req.session.tefModuleToken, settings: SETTINGS, config: getAll(readConfig()), defaults: getAll(defaults) };
        const html = fs.readFileSync(PAGE, 'utf8').replace('PAGE_DATA', () => JSON.stringify(data).replace(/</g, '\\u003c'));
        res.set({ 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' }).type('html').send(html);
    });

    // Gets the settings that were changed on the page, the others stay as they are in the file
    endpoints.post(`${ADDRESS}/api/config`, checkAdmin, (req, res) => {
        const token = req.session.tefModuleToken;
        if (!token || !req.is('application/json') || req.get('X-TEF-Module-Token') !== token) {
            return res.status(403).json({ error: 'This page has expired. Reload it and try again.' });
        }

        const body = req.body || {};
        const sent = SETTINGS.filter(({ key }) => Object.hasOwn(body, key));
        for (const setting of sent) {
            const error = getProblem(setting, body[setting.key]);
            if (error) return res.status(400).json({ key: setting.key, error });
        }

        try {
            const config = readConfig();
            const changed = sent.map(({ key }) => key).filter((key) => JSON.stringify(config[key]) !== JSON.stringify(body[key]));
            if (changed.length) {
                for (const key of changed) config[key] = body[key];
                fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
                tuner.logInfo(`Settings changed on the admin page by ${helpers.getClientIp?.(req) ?? req.ip}: ${changed.join(', ')}`);
            }
            res.json({ success: true });
        } catch (error) {
            tuner.logWarn(`Settings not saved: ${error.message}`);
            res.status(500).json({ error: 'Saving failed, see the log of the Webserver.' });
        }
    });
};
