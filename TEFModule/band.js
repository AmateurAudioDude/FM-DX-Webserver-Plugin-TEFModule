/*
    Where the tuner is in FM: from 46 to 108 MHz. Below lowEnd it can also have the other modes,
    then lowDemod is true. Both are in the data of the Webserver (see ssb.js).
*/

'use strict';

const { dataToSend } = require('../../server/datahandler');

const LOWEST = 46000, HIGHEST = 108000;     // kHz

module.exports = {
    isFm: (mhz) => {
        const khz = Math.round(mhz * 1000);
        return khz >= LOWEST && khz <= HIGHEST && !(dataToSend.lowDemod && khz < dataToSend.lowEnd);
    }
};
