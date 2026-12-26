/*
    Morse decoder for the tone that the tuner sends in CW mode, 250 times a second.
    Table of the characters by PE5PVB (TEF6686_ESP32 v3.0.0), GPL-3.0.
*/

'use strict';

// The place is a 1, then a 0 for every dot and a 1 for every dash
const CHARACTERS = '**ETIANMSURWDKGOHVF*L*PJBXCYZQ**54*3***2**+****16=/*****7***8*90';
const LONGER = { 76: '?', 82: '"', 85: '.', 90: '@', 94: '\'', 106: ';', 109: ')', 115: ',', 120: ':', 97: '-' };

const SAMPLE_TIME = 4;              // ms
const SETTLE_SAMPLES = 50;
const START_DOT = 60;              // ms, 20 words a minute
const SHORTEST_DOT = 20, LONGEST_DOT = 200;
const LONGEST_MARK = 750;           // ms, a longer one is a carrier
const PAUSE = 1500;                 // ms, the next one can have another speed
const MOST_SIGNS = 8;               // The sign for a mistake is 8 dots
const LENGTHS_KEPT = 16;
const NOISE_PART = 0.3;             // The noise is the level that this part of the time is below
const NOISE_SPEED = 0.04;
const ABOVE_NOISE = 2.1;            // For the key
const SIGNAL_ABOVE_NOISE = 3;
const LOWEST_LEVEL = 60;

const limit = (value, low, high) => Math.max(low, Math.min(high, value));
const average = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;

class Morse {
    constructor(add) {
        this.add = add;
        this.clear();
    }

    clear() {
        this.dot = START_DOT;
        this.sizes = [];
        this.time = 0;
        this.lastMs = null;
        this.noise = 0;
        this.unsettled = SETTLE_SAMPLES;
        this.top = 0;
        this.down = false;
        this.changed = 0;           // Of the key, and since when it looks different
        this.edge = 0;
        this.marks = [];
        this.gaps = [];
        this.signs = [];            // Lengths of the character that is received
        this.first = '';            // A character of one sign, waits for the next one
        this.unknown = 0;
        this.spaced = true;
    }

    // After an interruption, the speed stays
    restart() {
        this.sizes = [];
        this.lastMs = null;
        this.down = false;
        this.signs = [];
        this.changed = this.edge = this.time;
    }

    // ms is the clock of the tuner, 0 to 255
    sample(ms, re, im) {
        this.time += this.lastMs === null ? SAMPLE_TIME : (ms - this.lastMs) & 255;
        this.lastMs = ms;

        // The average of half a dot has much less noise than one sample
        this.sizes.push(Math.hypot(re, im));
        const count = limit(Math.round(this.dot * 0.55 / SAMPLE_TIME), 2, 14);
        if (this.sizes.length > count) this.sizes.splice(0, this.sizes.length - count);
        const level = average(this.sizes);

        // Everything stands out from a noise that is not known yet
        if (this.unsettled) {
            this.unsettled--;
            this.noise += (level - this.noise) * 0.1;
            this.changed = this.edge = this.time;
            return;
        }

        const speed = NOISE_SPEED * START_DOT / this.dot;
        this.noise *= level < this.noise ? 1 - speed * (1 - NOISE_PART) : 1 + speed * NOISE_PART * (this.down ? 0.1 : 1);
        this.noise = Math.max(1, this.noise);

        // What was there before a much stronger signal is noise
        if (this.down && level > this.top * 2.5) {
            this.changed = this.edge = this.time;
            this.signs = [];
        }

        // The top follows the signal while there is one, and goes down slowly in between
        if (level > this.top) this.top += (level - this.top) * 0.5;
        else if (this.down || level > this.noise * SIGNAL_ABOVE_NOISE) this.top += (level - this.top) * SAMPLE_TIME / (3 * this.dot);
        else this.top *= 1 - SAMPLE_TIME / 3000;

        const middle = Math.max((this.noise + this.top) / 2, this.noise * ABOVE_NOISE, LOWEST_LEVEL);
        const key = level > (this.down ? middle * 0.9 : middle * 1.05);

        if (key === this.down) {
            this.edge = this.time;
        } else if (this.time - this.edge >= limit(this.dot * 0.3, 6, 40)) {
            const length = this.edge - this.changed;
            this.down = key;
            this.changed = this.edge;
            if (key) this.endGap(length); else this.endMark(length);
        }

        if (!this.down && !key) this.wait(this.time - this.changed);
        // With a wrong speed the average can hide all the gaps
        if (this.down && this.time - this.changed > LONGEST_MARK) this.forgetSpeed();
    }

    forgetSpeed() {
        this.dot = START_DOT;
        this.marks = [];
        this.gaps = [];
        this.signs = [];
        this.first = '';
    }

    endMark(length) {
        if (length > LONGEST_MARK) return;
        this.keep(this.marks, length);
        this.signs.push(length);
        this.spaced = false;
        // No character has this many, so the gaps were taken for shorter ones
        if (this.signs.length > MOST_SIGNS) this.forgetSpeed();
        else this.measure();
    }

    endGap(length) {
        if (length < 4 * this.dot) this.keep(this.gaps, length);
    }

    keep(list, length) {
        list.push(length);
        if (list.length > LENGTHS_KEPT) list.shift();
    }

    // The length of a dot, from the best division of the last marks in dots and dashes
    measure() {
        const sorted = [...this.marks].sort((a, b) => a - b);
        let best = null;
        for (let i = 1; i < sorted.length; i++) {
            const dots = average(sorted.slice(0, i)), dashes = average(sorted.slice(i));
            if (dashes < dots * 1.9 || dashes > dots * 5) continue;
            const error = sorted.reduce((sum, length, n) => sum + Math.log(length / (n < i ? dots : dashes)) ** 2, 0);
            if (!best || error < best.error) best = { error, dot: (dots + dashes / 3) / 2 };
        }
        if (best) {
            this.dot = limit(best.dot, SHORTEST_DOT, LONGEST_DOT);
        } else if (this.gaps.length) {
            // All the same: the gaps in a character are as long as a dot
            const mark = average(sorted), gap = Math.min(...this.gaps);
            this.dot = limit(mark > gap * 2 ? mark / 3 : mark, SHORTEST_DOT, LONGEST_DOT);
        }
    }

    wait(gap) {
        if (this.signs.length && gap > 2 * this.dot) {
            const code = this.signs.reduce((sum, length) => sum * 2 + (length > 2 * this.dot ? 1 : 0), 1);
            const character = LONGER[code] || CHARACTERS[code];
            if (this.marks.length === 1) {
                this.first = character;
            } else if (character && character !== '*') {
                [...this.first, character].forEach(this.add);
                this.first = '';
                this.unknown = 0;
            } else if (++this.unknown === 3) {
                this.forgetSpeed();
                this.unknown = 0;
            }
            this.signs = [];
        }
        if (!this.spaced && !this.signs.length && gap > 5 * this.dot) {
            // One dot or dash with nothing beside it is noise
            if (this.first) this.forgetSpeed();
            else this.add(' ');
            this.spaced = true;
        }
        if (this.marks.length && gap > Math.max(PAUSE, 12 * this.dot)) this.forgetSpeed();
    }
}

module.exports = { Morse };
