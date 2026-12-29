/*
    Noise blanker settings. With noiseBlankerButton admins get a "Blanker" button on the main page
    to change them, see blanker_page.js. Its Save button writes them to noiseBlanker in
    TEFModule.json, only the values that differ from the firmware. The tuner gets those after every
    start, also without the button.
*/

'use strict';

const { dataToSend } = require('../../server/datahandler');

const PAGE_FILE = 'blanker_page.js';
const ADDRESS = '/tef-module-plugin/api/blanker';
const ANSWER_TIME = 1500;           // ms
const LOG_DELAY = 3000;             // ms, for the last value of a slider
const MAX_REQUESTS = 5;

/*
    The commands Nk0 to Nk3 with their values in the order of the TEF668X manual, chapters 3.9 to
    3.12. The chip gets value x scale, and normal is what the firmware has in Lithio.hpp or else
    the default of the chip. That manual is for V102. For V205 every firmware sends 1000 where it
    says "don't care", and one more blank time. When something was changed, the command has at
    least as many values as the firmware sends itself (least), and the later ones only if needed.
*/
const COMMANDS = [
    { band: 'fm', name: 'FM_Set_NoiseBlanker', least: 4, values: [
        { key: 'fmOn', isMain: true, normal: true },
        { key: 'fmSensitivity', label: 'Sensitivity', unit: '%', scale: 10, min: 50, max: 150, normal: 125,
            hint: 'Higher removes more pulses. Too high also cuts into the sound' },
        { key: 'fmValue3', label: 'Sensitivity 2', unit: '%', scale: 10, min: 50, max: 150, normal: 100,
            hint: 'Not in the manual, found by ear. Higher removes more crackling on a weak station. Too high also cuts into the sound' },
        { key: 'fmModulation', label: 'Modulation', unit: '%', scale: 10, min: 16, max: 166, normal: 95,
            hint: 'The sensitivity goes down with louder sound and is at its lowest here. Higher keeps it more sensitive' },
        { key: 'fmOffset', label: 'Offset', unit: '%', scale: 10, min: 0, max: 25, step: 0.1, normal: 0.1,
            hint: 'Higher ignores small pulses on a good signal' },
        { key: 'fmAttack', label: 'Attack', unit: '\u00b5s', scale: 1, min: 15, max: 1200, normal: 140,
            hint: 'How fast the average noise that pulses are compared with goes up. Slower should find more pulses that are close together' },
        { key: 'fmDecay', label: 'Decay', unit: '\u00b5s', scale: 1, min: 300, max: 6000, step: 10, normal: 2800,
            hint: 'How fast that average goes down again. Faster should find more pulses that are close together' }
    ] },
    { band: 'fm', name: 'FM_Set_NoiseBlanker_Options', least: 4, values: [
        { key: 'fmBlankTime', label: 'Blank time, quiet sound', unit: '\u00b5s', scale: 1, min: 75, max: 300, normal: 225,
            hint: 'How long each pulse is cut out below the limit' },
        { key: 'fmBlankTime2', label: 'Blank time, loud sound', unit: '\u00b5s', scale: 1, min: 75, max: 300, normal: 112,
            hint: 'How long each pulse is cut out above the limit' },
        { key: 'fmBlankModulation', label: 'Limit between them', unit: '%', scale: 10, min: 16, max: 166, normal: 25,
            hint: 'The modulation where the blank time changes, 100 % is 75 kHz' },
        { key: 'fmBlankTime3', label: 'Blank time 3', unit: '\u00b5s', scale: 1, min: 75, max: 300, normal: 225,
            hint: 'Not in the manual, found by ear. Longer removes more crackling on a weak station. Too long also cuts into the sound' }
    ] },
    { band: 'am', name: 'AM_Set_NoiseBlanker', least: 2, values: [
        { key: 'amRadioOn', label: 'Radio blanker', normal: true, hint: 'Works on the radio signal' },
        { key: 'amSensitivity', label: 'Sensitivity', unit: '%', scale: 10, min: 50, max: 150, normal: 100,
            hint: 'Higher removes more pulses. Too high also cuts into the station' },
        { key: 'amGain', label: 'Sensitivity, weak signal', unit: '%', scale: 10, min: 60, max: 160, normal: 100,
            hint: 'The same for weak signals and noise' },
        { key: 'amBlankTime', label: 'Blank time', unit: '\u00b5s', scale: 1, min: 25, max: 250, normal: 56,
            hint: 'How long each pulse is cut out' }
    ] },
    { band: 'am', name: 'AM_Set_NoiseBlanker_Audio', least: 2, values: [
        { key: 'amAudioOn', label: 'Audio blanker', normal: true, hint: 'Works on the sound' },
        { key: 'amAudioSensitivity', label: 'Sensitivity', unit: '%', scale: 10, min: 50, max: 150, normal: 100,
            hint: 'Higher removes more pulses. Too high also cuts into the sound' },
        1000,
        { key: 'amAudioBlankTime', label: 'Blank time', unit: '\u00b5s', scale: 1, min: 400, max: 1200, normal: 800,
            hint: 'How long each pulse is cut out' }
    ] }
];

const MAIN = { fm: 'fmOn', am: 'amOn' };    // The big button, on AM for both blankers

const settings = [
    ...COMMANDS.flatMap(({ band, values }) => values.filter(({ key }) => key).map((setting) => ({ ...setting, band }))),
    { key: MAIN.am, band: 'am', isMain: true, normal: true }
];

const isUsable = ({ scale, min, max }, value) => (scale ? Number.isFinite(value) && value >= min && value <= max : typeof value === 'boolean');
const isAdmin = (req) => req.session?.isAdminAuthenticated === true;

// Every setting, or those of one band, the ones that are not in values as in the firmware
const getAll = (values, band) => Object.fromEntries(settings.filter((setting) => !band || setting.band === band).map(({ key, normal }) => [key, values[key] ?? normal]));
const getChanged = (values) => Object.fromEntries(settings.filter(({ key, normal }) => (values[key] ?? normal) !== normal).map(({ key }) => [key, values[key]]));
const describe = (values) => Object.entries(values).map(([key, value]) => `${key} ${value}`).join(', ') || 'the ones of the firmware';

function getValues({ band, values }, current) {
    return values.map((setting) => {
        if (!setting.key) return setting;
        return setting.scale ? Math.round(current[setting.key] * setting.scale) : Number(current[setting.key] && current[MAIN[band]]);
    });
}

const normalValues = COMMANDS.map((command) => getValues(command, getAll({})));

module.exports = (tuner, saveSetting) => {
    const current = getAll({});
    let saved = {};
    let savedText = '{}';
    let enabled = false;
    let hasRoutes = false;

    let sent = [];              // What the tuner got, and what of it was answered
    let confirmed = [];
    let requests = 0;
    let lastMode = '';
    let logTimer = null;
    let warned = false;

    // How many values each command has, 0 when the tuner doesn't need it. The chip keeps a value
    // that isn't sent, so one that was changed is also sent when it is back to normal
    const lengths = COMMANDS.map(() => 0);

    function getCommand(i) {
        const values = getValues(COMMANDS[i], current);
        values.forEach((value, n) => {
            if (value !== normalValues[i][n]) lengths[i] = Math.max(lengths[i], COMMANDS[i].least, n + 1);
        });
        return lengths[i] ? `Nk${i},${values.slice(0, lengths[i]).join(',')}` : '';
    }

    const findNext = () => COMMANDS.findIndex((command, i) => {
        const text = getCommand(i);
        return text && confirmed[i] !== text;
    });

    // One at a time, all four together are longer than what the Nano can hold
    function sendNext() {
        const i = findNext();
        if (i < 0) return;
        sent[i] = getCommand(i);
        tuner.send(sent[i]);
    }

    // The chip has the settings of the firmware again
    function startAgain() {
        if (findNext() < 0) lengths.fill(0);
        sent = [];
        confirmed = [];
        requests = 0;
    }

    function change(values) {
        Object.assign(current, values);
        requests = 0;
        if (tuner.isAlive()) sendNext();
    }

    const getList = (band) => COMMANDS.flatMap((command, i) => {
        if (command.band !== band) return [];
        getCommand(i);
        return `${command.name} ${getValues(command, current).slice(0, lengths[i] || command.least).join(', ')}`;
    });

    function logLater(band) {
        clearTimeout(logTimer);
        logTimer = setTimeout(() => tuner.logInfo(getList(band).join(' | ')), LOG_DELAY);
    }

    async function getState(req) {
        const end = Date.now() + ANSWER_TIME;
        while (findNext() >= 0 && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
        req.session.tefModuleToken ||= require('crypto').randomBytes(24).toString('hex');
        return {
            token: req.session.tefModuleToken, settings, main: MAIN, current, saved: getAll(saved),
            isConfirmed: findNext() < 0,
            lists: { fm: getList('fm'), am: getList('am') }
        };
    }

    function save(req) {
        const values = getChanged(current);
        saveSetting('noiseBlanker', values);
        saved = values;
        savedText = JSON.stringify(values);
        const ip = require('../../server/helpers').getClientIp?.(req) ?? req.ip;
        tuner.logInfo(`Noise blanker settings saved by ${ip}: ${describe(values)}`);
    }

    function checkAdmin(req, res, next) {
        res.set('Cache-Control', 'no-store');
        if (!enabled) next('route');
        else if (isAdmin(req)) next();
        else res.status(401).json({ error: 'Log in as admin again' });
    }

    function addRoutes() {
        if (hasRoutes) return;
        hasRoutes = true;
        const endpoints = require('../../server/endpoints');

        // Without an error for visitors, it would show in the console of their browser
        endpoints.get(`/tef-module/${PAGE_FILE}`, (req, res) => {
            res.set('Cache-Control', 'no-store');
            if (enabled && isAdmin(req)) res.sendFile(PAGE_FILE, { root: __dirname });
            else res.type('js').send('');
        });

        endpoints.get(ADDRESS, checkAdmin, async (req, res) => res.json(await getState(req)));

        // { key, value }, { defaults: band }, { reset: band } to what is saved, or { save: true }
        endpoints.post(ADDRESS, checkAdmin, async (req, res) => {
            const token = req.session.tefModuleToken;
            if (!token || !req.is('application/json') || req.get('X-TEF-Module-Token') !== token) {
                return res.status(403).json({ error: 'Close this and open it again' });
            }

            const { key, value, defaults, reset, save: isSave } = req.body || {};
            const setting = settings.find((entry) => entry.key === key);
            const band = Object.keys(MAIN).find((name) => name === (defaults ?? reset));
            if (setting) {
                if (!isUsable(setting, value)) return res.status(400).json({ error: 'Value out of range' });
                change({ [key]: value });
                logLater(setting.band);
            } else if (band) {
                change(getAll(defaults ? {} : saved, band));
                logLater(band);
            } else if (isSave === true) {
                try {
                    save(req);
                } catch (error) {
                    tuner.logWarn(`Noise blanker settings not saved: ${error.message}`);
                    return res.status(500).json({ error: 'Not saved, see the log of the Webserver' });
                }
            } else {
                return res.status(400).json({ error: 'Unknown setting' });
            }
            res.json(await getState(req));
        });
    }

    return {
        title: 'Blanker button',
        defaultValue: false,
        getState: (value) => value === true,

        setEnabled(state) {
            enabled = state;
            if (state) {
                addRoutes();
                dataToSend.blanker = true;
            } else {
                delete dataToSend.blanker;
                change(getAll(saved));
            }
        },

        // noiseBlanker, only used when it has changed, as every other setting also loads the file
        setSaved(value) {
            const text = JSON.stringify(value ?? {});
            if (text === savedText) return;
            savedText = text;

            const given = Object(value);
            for (const [key, entry] of Object.entries(given)) {
                const setting = settings.find((entry) => entry.key === key);
                if (!setting) tuner.logWarn(`Not a setting of noiseBlanker: ${JSON.stringify(key)}`);
                else if (!isUsable(setting, entry)) tuner.logWarn(`${key} in noiseBlanker has to be ${setting.scale ? `a number from ${setting.min} to ${setting.max}` : 'true or false'}, not ${JSON.stringify(entry)}`);
            }
            const usable = settings.filter((setting) => Object.hasOwn(given, setting.key) && isUsable(setting, given[setting.key]));
            saved = getChanged(Object.fromEntries(usable.map(({ key }) => [key, given[key]])));
            change(getAll(saved));
            tuner.logInfo(`Noise blanker settings: ${describe(saved)}`);
        },

        // Only the current settings go to the tuner. No other command has a k in it
        filter(text) {
            if (!text.includes('k')) return text;
            const own = COMMANDS.map((command, i) => `${getCommand(i)}\n`);
            return text.split(/(?<=\n)/).filter((line) => {
                if (!line.includes('k') || own.includes(line)) return true;
                if (!warned) tuner.logWarn(`Not sent to the tuner, the noise blanker has its own settings: ${JSON.stringify(line.slice(0, 40))}`);
                warned = true;
                return false;
            }).join('');
        },

        handleLine(line) {
            // After a scan the chip can have started again
            if (line === 'OK' || line.startsWith('U')) startAgain();

            const answer = line.match(/^Nk([0-3])$/);
            if (!answer) return false;
            const i = Number(answer[1]);
            if (sent[i]) {
                confirmed[i] = sent[i];
                requests = 0;
                sendNext();
            }
            return true;
        },

        check() {
            const { freq, demod, lowDemod } = dataToSend;
            const khz = Math.round(Number(freq) * 1000);
            const mode = [khz < 46000, khz > 108000, demod, lowDemod].join();
            if (mode !== lastMode) {
                lastMode = mode;
                startAgain();
                return;
            }
            if (findNext() < 0 || requests >= MAX_REQUESTS || !tuner.isAlive()) return;
            if (++requests === MAX_REQUESTS) tuner.logWarn('No answer from the tuner, the noise blanker settings need the latest AAD3 firmware');
            sendNext();
        }
    };
};
