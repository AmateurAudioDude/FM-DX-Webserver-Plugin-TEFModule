/*
    CW decoder: turns the tone of the CW mode into text, which every visitor sees in the
    place of the RadioText. The frequency has to be right within about 100 Hz.
*/

'use strict';

const { dataToSend } = require('../../server/datahandler');
const { Morse } = require('./morse');

const LINE_LENGTH = 64;
const INTERRUPTION = 1000;          // ms without tone, for example during a spectrum scan

const signed = (hex) => parseInt(hex, 16) << 16 >> 16;

module.exports = () => {
    let enabled = false;
    let active = false;
    let lines = [''];
    let khz = 0;
    let lastTone = 0;

    const decoder = new Morse((character) => {
        const text = lines[lines.length - 1];
        if (character === ' ' && (text === '' || text.endsWith(' '))) return;
        if (text.length < LINE_LENGTH) {
            lines[lines.length - 1] += character;
            return;
        }
        // The last word goes along to the next line
        const start = character === ' ' ? text.length : text.lastIndexOf(' ') + 1;
        const word = start > 0 ? text.slice(start) : '';
        lines[lines.length - 1] = text.slice(0, text.length - word.length);
        lines = [...lines.slice(-1), character === ' ' ? '' : word + character];
    });

    function show(texts) {
        [0, 1].forEach((n) => {
            const text = texts[n] || '';
            dataToSend[`rt${n}`] = text;
            dataToSend[`rt${n}_errors`] = Array(text.length).fill(0).join(',');
        });
    }

    function clear() {
        decoder.clear();
        lines = [''];
    }

    function stop() {
        if (active) show([]);
        active = false;
        clear();
    }

    function handleTone(data) {
        if (!enabled || !/^[0-9A-F]{10}$/.test(data)) return;
        const now = Date.now();
        if (now - lastTone > INTERRUPTION) decoder.restart();
        lastTone = now;
        active = true;
        decoder.sample(parseInt(data.slice(0, 2), 16), signed(data.slice(2, 6)), signed(data.slice(6)));
    }

    return {
        title: 'CW decoder',

        setEnabled(state) {
            enabled = state;
            stop();
        },

        handleLine(line) {
            if (line.startsWith('Nc')) {
                handleTone(line.slice(2));
                return true;
            }
            if (line.startsWith('S')) {
                if (active) show(lines);
            } else if (line.startsWith('T')) {
                // Fine tuning can go on in the next kHz
                const newKhz = parseInt(line.slice(1), 10);
                if (Math.abs(newKhz - khz) > 1) stop();
                khz = newKhz;
            } else if (line === 'OK' || /^N(d[0-4]|b[01])$/.test(line)) {
                stop();
            }
            return false;
        }
    };
};
