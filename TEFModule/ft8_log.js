/*
    The stations of the FT8 decoder in a text file for every day, in UTC. After a restart the list
    of the page is read from them. See ft8.js.
*/

'use strict';

const fs = require('fs');
const path = require('path');

const FILE = /^ft8_(\d{4}-\d\d-\d\d)\.txt$/;
const LINE = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) +([\d.]+) MHz +(-?\d+) dB +(\d+) Hz +([-+]?[\d.]+) s {2}(.+)$/;

const getDay = (ms) => new Date(ms).toISOString().slice(0, 10);

module.exports = (tuner, folder) => {
    let problem = '';

    const getFile = (day) => path.join(folder, `ft8_${day}.txt`);

    function setProblem(error) {
        const text = error ? error.message : '';
        if (text && text !== problem) tuner.logWarn(`Problem with the FT8 log: ${text}`);
        problem = text;
    }

    function getDays() {
        try {
            return fs.readdirSync(folder).map((name) => FILE.exec(name)?.[1]).filter(Boolean).sort();
        } catch {
            return [];      // Nothing was saved yet
        }
    }

    async function add({ start, khz, lines }) {
        const time = new Date(start).toISOString().slice(0, 19).replace('T', ' ');
        const rows = lines.map(({ text, hz, seconds, db }) => [
            time, `${(khz / 1000).toFixed(3)} MHz`.padStart(11), `${db} dB`.padStart(6), `${hz} Hz`.padStart(7),
            `${seconds > 0 ? '+' : ''}${seconds.toFixed(1)} s`.padStart(6), text
        ].join('  '));
        try {
            await fs.promises.mkdir(folder, { recursive: true });
            await fs.promises.appendFile(getFile(getDay(start)), `${rows.join('\n')}\n`);
            setProblem(null);
        } catch (error) {
            setProblem(error);
        }
    }

    // The newest rounds, with some more lines than asked for so that none of those is incomplete
    function read(count) {
        const texts = [];
        for (const day of getDays().reverse()) {
            if (texts.length > count) break;
            try {
                texts.unshift(...fs.readFileSync(getFile(day), 'utf8').split('\n').slice(-2 * count));
            } catch (error) {
                setProblem(error);
            }
        }
        const rounds = [];
        for (const line of texts) {
            const [, day, time, mhz, db, hz, seconds, text] = LINE.exec(line) || [];
            const start = Date.parse(`${day}T${time}Z`), khz = Math.round(mhz * 1000);
            if (Number.isNaN(start)) continue;
            if (rounds.at(-1)?.start !== start || rounds.at(-1).khz !== khz) rounds.push({ start, khz, lines: [] });
            rounds.at(-1).lines.push({ text, hz: Number(hz), seconds: Number(seconds), db: Number(db) });
        }
        return rounds;
    }

    function removeBefore(oldest) {
        for (const day of getDays().filter((day) => day < oldest)) fs.unlink(getFile(day), (error) => error && setProblem(error));
    }

    return { add, read, removeBefore };
};

module.exports.getDay = getDay;
