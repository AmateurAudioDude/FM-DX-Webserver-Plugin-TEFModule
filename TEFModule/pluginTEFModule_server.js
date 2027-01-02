/*
    TEF Module v0.1.0 by AAD
    ------------------------
    Extras of a TEF668X module with AAD3 firmware. Every feature has its own
    file here and can be turned off in plugins_configs/TEFModule.json or on
    the page /tef-module-plugin/settings, see settings.js.
    GPL-3.0, see LICENSE, and NOTICE for the work of others in it.
*/

'use strict';

const pluginName = 'TEF Module';

const fs = require('fs');
const path = require('path');

const { logInfo, logWarn } = require('../../server/console');
const dataHandler = require('../../server/datahandler');
const pluginsApi = require('../../server/plugins_api');

const CHECK_INTERVAL = 1000;
const TUNER_ALIVE_TIMEOUT = 1500;   // Signal lines stop during a spectrum scan

const rootDir = path.dirname(require.main.filename);
const configFolderPath = path.join(rootDir, 'plugins_configs');
const configFilePath = path.join(configFolderPath, 'TEFModule.json');

let lastSignal = 0;

const tuner = {
    logInfo: (text) => logInfo(`[${pluginName}] ${text}`),
    logWarn: (text) => logWarn(`[${pluginName}] ${text}`),
    send: (command) => pluginsApi.sendPrivilegedCommand(command, true),
    isAlive: () => Date.now() - lastSignal <= TUNER_ALIVE_TIMEOUT
};

/*
    The names are the settings in TEFModule.json. A feature has:
    title              for the log
    defaultValue       optional, the setting in a new file, otherwise true
    getState(value)    optional, turns the setting into a state, otherwise only false is off
    setEnabled(state)  true, false or what getState gave, starts as off
    handleLine(line)   gets every line of the tuner, true keeps it from the Webserver
    check()            optional, once a second, also when it is off
    takeLines()        optional, lines for the Webserver as if the tuner sent them
*/
const crystal = require('./crystal')(tuner);
const features = {
    weakSignalRDS: require('./weak_rds')(tuner),
    ssb: require('./ssb')(tuner),
    cwDecoder: require('./cw')(tuner),
    peakDeviation: require('./deviation')(tuner),
    fmNarrowBandwidths: require('./narrow')(tuner),
    noiseQuieting: require('./quiet')(tuner),
    mpxSpectrum: require('./mpx')(tuner, pluginsApi.getPluginsWss?.(), crystal.getPpm),
    ft8Decoder: require('./ft8')(tuner, pluginsApi.getPluginsWss?.(), path.join(configFolderPath, 'TEFModule')),
    noiseBlankerButton: require('./blanker')(tuner, saveSetting)
};
const exact = require('./exact')(tuner, pluginsApi.getWss?.());
const featureList = [...Object.values(features), crystal, exact];

require('./guard')(tuner, pluginsApi.getWss?.());
const tuning = require('./tuning')(tuner, pluginsApi.getWss?.(), pluginsApi.getPluginsWss?.());
pluginsApi.isTuningException = tuning.isTunedException;     // In kHz, for Region Restrict
require('./output')(pluginsApi, (text) => features.noiseBlankerButton.filter(tuning.filter(exact.filter(text))));

const originalHandleData = dataHandler.handleData;

dataHandler.handleData = function (wss, receivedData, rdsWss) {
    if (typeof receivedData !== 'string') return originalHandleData.call(this, wss, receivedData, rdsWss);

    const passed = receivedData.split('\n').filter((received) => {
        const line = received.trim();
        if (line.startsWith('S')) lastSignal = Date.now();
        return !featureList.map((feature) => feature.handleLine(line)).includes(true);
    });
    if (passed.some((line) => line !== '')) originalHandleData.call(this, wss, passed.join('\n'), rdsWss);

    // From the start of the chain, so that every plugin sees these lines
    const added = featureList.flatMap((feature) => (feature.takeLines ? feature.takeLines() : []));
    if (added.length) dataHandler.handleData(wss, `${added.join('\n')}\n`, rdsWss);
};

setInterval(() => featureList.forEach((feature) => feature.check && feature.check()), CHECK_INTERVAL);

const names = Object.keys(features);
const defaults = {
    ...Object.fromEntries(names.map((name) => [name, features[name].defaultValue ?? true])),
    ft8LogDays: features.ft8Decoder.defaultLogDays,
    fmOnlyFromMhz: features.ssb.defaultEnd,
    crystalPpm: 0,
    mpxOffsetKhz: features.mpxSpectrum.defaultOffset,
    loudnessOffsetDb: features.mpxSpectrum.defaultLoudnessOffset,
    noiseBlanker: {},
    tuningExceptions: [],
    tuningExceptionsScan: true,
    tuningExceptionsScanner: true,
    adminPageEnabled: true
};

const switches = Object.keys(defaults).filter((name) => typeof defaults[name] === 'boolean');

// "true" and "false" with quotes are the same as without
function readConfig() {
    const config = JSON.parse(fs.readFileSync(configFilePath, 'utf8'));
    for (const name of switches) {
        const text = String(config[name]).trim().toLowerCase();
        if (text === 'true' || text === 'false') config[name] = text === 'true';
    }
    return config;
}

function saveSetting(name, value) {
    fs.writeFileSync(configFilePath, JSON.stringify({ ...readConfig(), [name]: value }, null, 2));
}

let version = '';
try {
    ({ version } = require('../TEFModule.js').pluginConfig);
} catch {}
require('./settings')(tuner, configFilePath, readConfig, defaults, version);

let active = null;

function loadConfig() {
    let config = {};
    let readable = true;
    try {
        config = readConfig();
    } catch (error) {
        if (error.code !== 'ENOENT') {
            readable = false;
            tuner.logWarn(`${path.basename(configFilePath)} not loaded: ${error.message}`);
            if (active) return;
        }
    }

    if (readable && Object.keys(defaults).some((name) => config[name] === undefined)) {
        const complete = { ...defaults, ...config };
        fs.mkdirSync(configFolderPath, { recursive: true });
        fs.writeFileSync(configFilePath, JSON.stringify(complete, null, 2));
    }

    for (const name of switches.filter((name) => config[name] !== undefined && typeof config[name] !== 'boolean')) {
        tuner.logWarn(`${name} has to be true or false, not ${JSON.stringify(config[name])}`);
    }

    const states = {};
    for (const name of names) {
        const feature = features[name];
        const state = states[name] = feature.getState ? feature.getState(config[name]) : config[name] !== false;
        if (state === (active ? active[name] : false)) continue;
        if (active) tuner.logInfo(`${feature.title} ${state ? 'enabled' : 'disabled'}${typeof state === 'string' ? `, mode "${state}"` : ''}`);
        feature.setEnabled(state);
    }
    active = states;
    features.ft8Decoder.setLogDays(config.ft8LogDays);
    features.ssb.setEnd(config.fmOnlyFromMhz);
    crystal.setPpm(config.crystalPpm ?? 0);
    features.mpxSpectrum.setOffset(config.mpxOffsetKhz);
    features.mpxSpectrum.setLoudnessOffset(config.loudnessOffsetDb);
    features.noiseBlankerButton.setSaved(config.noiseBlanker);
    tuning.setExceptions(config.tuningExceptions);
    tuning.setAllowed('scan', config.tuningExceptionsScan);
    tuning.setAllowed('scanner', config.tuningExceptionsScanner);
}

let configTimer = null;

function watchConfig() {
    fs.watch(configFolderPath, (eventType, fileName) => {
        if (fileName !== path.basename(configFilePath)) return;
        clearTimeout(configTimer);
        configTimer = setTimeout(loadConfig, 500);
    });
}

loadConfig();
watchConfig();
