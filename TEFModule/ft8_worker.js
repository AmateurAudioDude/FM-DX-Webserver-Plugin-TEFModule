/*
    Decodes FT8 beside the Webserver, where it would stop the audio for a moment every time.
*/

'use strict';

const { parentPort } = require('worker_threads');

const createDecoder = require('./ft8_decoder');
const getSound = require('./ft8_sound');

const decoder = createDecoder();

parentPort.on('message', (round) => {
    const sound = getSound(round);
    const isSilent = !sound.some((value) => value !== 0);
    const found = isSilent ? [] : decoder.decodeRound(sound);
    parentPort.postMessage({
        start: round.start, khz: round.khz, isSilent,
        found: found.map(({ text, hz, seconds, db }) => ({ text, hz: Math.round(hz), seconds: Number(seconds.toFixed(1)), db: Math.round(db) }))
    });
});
