/*
    Keeps the exact frequency where it gets rounded:
    - Scanner goes back to the last frequency when a visitor returns, but only knows it with two
      decimals, or one from 74 MHz, and without the fine tuning. 50.313 MHz becomes 50.31 and
      144.174 becomes 144.2.
    - FM has steps of 10 kHz, so 50.313 MHz is 50.31 there, also after choosing USB.
    And ignores a bandwidth that is not for the mode. Scanner and the "Auto BW" of the Webserver
    don't look at the mode, and W0 would give 2.7 kHz in USB, and W4000 56 kHz in FM.
*/

'use strict';

const { dataToSend } = require('../../server/datahandler');
const { serverConfig } = require('../../server/server_config');
const { isFm } = require('./band');

const RETURN_TIME = 5000;           // ms, after the first visitor is back
const TUNING_TIME = 1000;           // ms, until the Webserver knows the new frequency
const ONE_DECIMAL_FROM = 74000;     // kHz
const LOWEST_SHARED = 46000;        // kHz, FM and the other modes up to lowEnd (see ssb.js)
const HIGHEST_OTHER = 20000;        // Hz, FM has 0 (automatic) or more than this

module.exports = (tuner, wss) => {
    let isVisitor = false;
    let left = { khz: 0, hz: 0 };   // What the last visitor asked for, or where the tuner went after that
    let asked = 0;                  // By anyone
    let askedTime = 0;
    let repeated = 0;
    let hadVisitors = false;
    let returned = 0;

    // Everything that the Webserver sends while this runs comes from a visitor
    function watch(ws) {
        const emit = ws.emit;
        ws.emit = function (event, ...rest) {
            if (event !== 'message') return emit.call(this, event, ...rest);
            isVisitor = true;
            try {
                return emit.call(this, event, ...rest);
            } finally {
                isVisitor = false;
            }
        };
    }

    wss?.on('connection', watch);
    wss?.clients.forEach((ws) => watch(ws));

    function updateVisitors() {
        const hasVisitors = Number(dataToSend.users) > 0;
        if (hasVisitors && !hadVisitors) returned = Date.now();
        if (!hasVisitors && hadVisitors && Date.now() - returned >= RETURN_TIME) {
            // A search or scan can have moved the tuner since a visitor tuned
            const khz = Math.round(Number(dataToSend.freq) * 1000);
            if (!isFm(khz / 1000) || khz !== Math.floor(left.khz / 10) * 10) left = { khz, hz: dataToSend.fine || 0 };
        }
        hadVisitors = hasVisitors;
    }

    function isLeft(khz) {
        const step = left.khz < ONE_DECIMAL_FROM ? 10 : 100;
        return khz === left.khz || (khz % step === 0 && Math.abs(khz - left.khz) <= step / 2);
    }

    function isForMode(width) {
        const isInFm = isFm(Date.now() - askedTime < TUNING_TIME ? asked / 1000 : Number(dataToSend.freq));
        return isInFm === (width === 0 || width > HIGHEST_OTHER);
    }

    return {
        // Gets everything for the tuner, returns what to send
        filter(text) {
            updateVisitors();
            const [, name, digits] = /^(T|W|Nf|Nd)(-?\d+)\s*$/.exec(text) || [];
            const value = Number(digits);

            if (name === 'W' && value >= 0 && !isVisitor && !isForMode(value)) return '';
            if (name === 'Nf' && isVisitor) left.hz = value;
            if (name === 'Nd' && isVisitor) left.hz = 0;
            if (name !== 'T' || !(value > 0)) return text;

            asked = value;
            askedTime = Date.now();
            if (isVisitor) {
                left = { khz: value, hz: 0 };
                return text;
            }
            const isReturn = hadVisitors && Date.now() - returned < RETURN_TIME && serverConfig.enableDefaultFreq !== true;
            if (!isReturn || !isLeft(value)) return text;
            asked = left.khz;
            return `T${left.khz}\n${left.hz ? `Nf${left.hz}\n` : ''}`;
        },

        handleLine(line) {
            updateVisitors();
            const khz = Number(/^T(\d+)/.exec(line)?.[1]);
            if (!(khz > 0)) return false;

            if (khz === asked || Math.floor(asked / 10) * 10 !== khz) {
                asked = khz;
                repeated = 0;
            } else if (dataToSend.lowDemod && khz >= LOWEST_SHARED && khz < dataToSend.lowEnd && repeated !== asked) {
                // Another mode than FM now, which can be on the exact frequency
                repeated = asked;
                tuner.send(`T${asked}`);
            }
            return false;
        }
    };
};
