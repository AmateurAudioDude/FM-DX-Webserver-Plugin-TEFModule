/*
 * Turns the raw RDS bits of the tuner into the same P and R lines that the tuner sends itself.
 * GPL-3.0, see rdsraw.js
 */
const { RdsRaw } = require('./rdsraw');
const { RdsText } = require('./rdstext');

const BIT_RATE = 1187.5;
const PI_HISTORY = 64;

/*
 * The modes of weakSignalRDS in TEFModule.json, each with its own settings.
 * SURE: a PI code from the sums keeps a question mark this long, and until its repeats agree this well.
 * PE5PVB trusts it at once, very weak signals can then give a wrong one without a question mark.
 */
const MODES = {
    original: {
        Decoder: RdsRaw,            // PS and RT, PE5PVB original
        STATION_QUALITY: 1.95,      // PI, PE5PVB original: 1.95
        DATA_QUALITY: 1.8,          // PS and RT, PE5PVB original: 1.8
        B_ERRORS: 3,                // PS and RT, PE5PVB original: 3
        SURE_BITS: 2 * BIT_RATE,    // 2 seconds, PE5PVB original: no such check, same as 0
        SURE_QUALITY: 2.2           // PE5PVB original: no such check, same as 0
    },
    max: {
        Decoder: RdsText,           // PS and RT, PE5PVB original: RdsRaw. Its settings are in rdstext.js
        STATION_QUALITY: 1.9,       // PI, PE5PVB original: 1.95. Below 1.9 noise gives false PI codes
        DATA_QUALITY: 1.6,          // PS and RT until the PI is known, PE5PVB original: 1.8
        B_ERRORS: 4,                // PS and RT until the PI is known, PE5PVB original: 3
        SURE_BITS: 1.5 * BIT_RATE,  // PE5PVB original: no such check, same as 0
        SURE_QUALITY: 2.2           // PE5PVB original: no such check, same as 0
    }
};

const hex = (value, digits) => value.toString(16).toUpperCase().padStart(digits, '0');

// Same rules as RdsPiBuffer of FM-DX-Tuner, returns the number of question marks or null
class PiBuffer {
    constructor() { this.clear(); }
    clear() { this.list = []; }
    add(pi, error) {
        this.list.push({ pi, error });
        if (this.list.length > PI_HISTORY) this.list.shift();
        const same = this.list.filter((entry) => entry.pi === pi);
        const good = same.filter((entry) => !entry.error).length;
        if (good >= 2) return 0;
        if (same.length >= 2 && good) return 1;
        if (same.length >= 3) return 2;
        return same.length === 2 || good ? 3 : null;
    }
}

class WeakRds {
    constructor(send, mode = 'max') {
        this.send = send;
        this.settings = MODES[mode];
        this.raw = new this.settings.Decoder(this.settings);
        this.piBuffer = new PiBuffer();
        this.clear();
    }

    // For another station
    clear() {
        this.raw.clear();
        this.piBuffer.clear();
        this.time = 0;
        this.candidate = null;
        this.certain = false;
    }

    // After lost bits
    restart() { this.raw.reset(); }

    // 32 bits, the oldest one first
    add(bits) {
        const { raw } = this;
        this.time += 32;
        raw.add(bits);
        let group;
        while ((group = raw.get())) this.sendGroup(group);
    }

    sendGroup({ block, errors }) {
        const { SURE_BITS, SURE_QUALITY } = this.settings;
        const pi = block[0];
        const level = errors >> 6;
        let doubt = level < 3 ? this.piBuffer.add(pi, level !== 0) : null;

        if (this.raw.sure(pi)) {
            if (this.candidate !== pi) {
                this.candidate = pi;
                this.since = this.time;
                this.certain = false;
            }
            if (doubt === 0) this.certain = true;
            if (!this.certain && this.time - this.since >= SURE_BITS && this.raw.quality() >= SURE_QUALITY) this.certain = true;
            doubt = this.certain ? 0 : 1;
            errors = (errors & 0x3F) | (this.certain ? 0 : 1 << 6);
        }

        if (doubt !== null) this.send(`P${hex(pi, 4)}${'?'.repeat(doubt)}`);
        this.send(`R${block.map((value) => hex(value, 4)).join('')}${hex(errors, 2)}`);
    }
}

module.exports = { WeakRds, PiBuffer, MODES };
