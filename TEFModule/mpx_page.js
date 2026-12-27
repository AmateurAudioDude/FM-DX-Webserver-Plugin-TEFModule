/*
    Page part of the MPX spectrum, see mpx.js. The graph takes the place of the signal graph
    while it is open. Everything else in that place is only made invisible, so it goes on as
    before when the graph closes. A phone has no signal graph and no plugin buttons, so there
    a row with the levels opens it.
*/

(() => {
    'use strict';

    const MESSAGE = 'tef-mpx';
    const OPTIONS_KEY = 'mpxGraphOptions';
    const FADE_TIME = 400;          // ms, as in mpx-graph-fade
    const VIEW_FADE_TIME = 150;     // ms
    const RECONNECT_TIME = 2000;    // ms
    const FRAME_TIME = 33;          // ms
    const LONG_PRESS = 500;         // ms, the right-click of a touch screen
    const PHONE = '(max-width: 768px)';     // As hide-phone of the page

    // As in mpx_spectrum.js
    const LAST_KHZ = 73;
    const LOWEST_DB = -100;
    const STEPS = 2;
    const RISE_TIME = 60;           // ms
    const FALL_TIME = 250;          // ms

    const FLOORS = [-60, -70, -80, -90, -100];
    const DB_STEP = 20;
    const MARKERS = [[19, '19 kHz (Pilot)', '19k'], [38, '38 kHz', '38k'], [57, '57 kHz (RDS)', '57k']];
    const STATUS = { range: 'MPX spectrum is only for FM', none: 'No MPX samples from the tuner' };
    const HOVER_REACH = 4;          // Pixels, for the highest point near the mouse

    const SCOPE_KHZ = 100;
    const SCOPE_LINES = [75, 0, -75];
    const SCOPE_STEP = 5;           // ms
    const OLD_WAVES = 2;
    const OLD_WAVE_TIME = 250;      // ms
    const BAND_HOLD = 1500;         // ms, the area between the highest and lowest values
    const BAND_HALF = 3000;         // ms

    const EDGE = { left: 10, right: 45, top: 12, bottom: 22 };
    const LEAST_WIDTH = 220;        // Of the graph, bars that leave less are not shown
    const BAR_TOP = 22;
    const BAR_WIDTH = 8;
    const BAR_RISE = 80;            // ms
    const BAR_FALL = 400;           // ms
    const PEAK_HOLD = 2000;         // ms
    const NUMBER_TIME = 500;        // ms
    const SOUND_FALL = 12;          // dB a second
    const SILENCE = -60;            // dB
    const FULL_KHZ = 75;            // 100 %
    const LIMITS = { peak: FULL_KHZ, high: FULL_KHZ, low: FULL_KHZ, left: 0, right: 0 };
    const LIMIT_TIME = 500;         // ms, a bar stays red
    const RED = '#f44336';
    const CORNER_ROW = 19;

    // Beyond these the levels can be more than about 2 kHz wrong
    const LEAST_SIGNAL = 40;        // dBf
    const MOST_NOISE = 4;           // kHz, see getNoise() in mpx_levels.js
    const LEAST_BANDWIDTH = 200;    // kHz
    const DOUBT_TIME = 2000;        // ms, a warning stays
    const DOUBT_ALPHA = 0.5;
    const AMBER = '#ffb300';

    // Bars with their scale from the bottom to the top. Those with percents can show both units, and pair
    // is the way to the middle of two that share a name
    const PILOT = { key: 'pilot', name: 'PILOT', at: 32, ticks: [0, 3, 6, 9, 12], highest: 12, digits: 2 };
    const RDS = { ...PILOT, key: 'rds', name: 'RDS', percents: [0, 4, 8, 12, 16] };
    const MPX = { at: 80, ticks: [0, 25, 50, 75, 100, 125], percents: [0, 25, 50, 75, 100, 125, 150], highest: 125, digits: 1, hold: true };
    const DB_TICKS = [-30, -25, -20, -15, -10, -5, 0];
    const PERCENT_TICKS = [0, 25, 50, 75, 100];
    const GROUPS = {
        levels: { side: 'left', width: 146, bars: [PILOT, { ...MPX, key: 'peak', name: 'MPX' }, { ...RDS, at: 124 }] },
        sides: { side: 'left', width: 180, bars: [
            PILOT, { ...MPX, key: 'high', name: '+ MPX -', at: 81, pair: 13 }, { ...MPX, key: 'low', at: 107, pair: -13, ticks: null }, { ...RDS, at: 158 }
        ] },
        sound: { side: 'left', width: 90, bars: [
            { key: 'left', name: 'L', at: 36, ticks: DB_TICKS, lowest: -30, highest: 3, digits: 1, hold: true },
            { key: 'right', name: 'R', at: 68, lowest: -30, highest: 3, digits: 1, hold: true }
        ] },
        channel: { side: 'right', width: 92, bars: [
            { key: 'aci', name: 'ACI', at: 34, ticks: PERCENT_TICKS, highest: 100, digits: 0, unit: '%' },
            { key: 'cci', name: 'CCI', at: 66, highest: 100, digits: 0, unit: '%' }
        ] }
    };
    const PHONE_BARS = [['pilot', 'Pilot', 12, 2], ['peak', 'MPX', 125, 1], ['rds', 'RDS', 12, 2]];

    const MENU = [
        ['scope', 'Oscilloscope'],
        null,
        ['fill', 'Stronger Fill'],
        ['blur', 'Blur Background'],
        ['levels', 'Pilot / MPX / RDS'],
        ['sides', 'MPX + / -'],
        ['sound', 'Left / Right'],
        ['channel', 'ACI / CCI'],
        ['power', 'MPX Power'],
        ['bandwidth', 'Bandwidth'],
        null
    ];

    const container = document.querySelector('.canvas-container');
    if (!container) return;

    const style = document.createElement('style');
    style.textContent = `
        #mpx-graph {
            position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: none; opacity: 0; pointer-events: none;
            transform: scale(0.96); transition: opacity 0.4s ease-in-out, transform 0.4s ease-in-out;
            cursor: pointer; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation;
        }
        #mpx-graph.mpx-graph-blur {
            background: var(--color-1-transparent); border-radius: 15px; -webkit-backdrop-filter: blur(5px); backdrop-filter: blur(5px);
        }
        .mpx-graph-fade > #mpx-graph { display: block; }
        .mpx-graph-open > #mpx-graph { opacity: 1; transform: scale(1); pointer-events: auto; }
        /* Spectrum Graph shrinks while it fades, and hides itself 0.1 s before the end */
        .mpx-graph-fade > :not(#mpx-graph) { transition: opacity 0.4s ease-in-out, transform 0.4s ease-in-out, visibility 0.1s !important; }
        .mpx-graph-open > :not(#mpx-graph) { opacity: 0 !important; pointer-events: none !important; }
        #mpx-graph-button.active { background-color: var(--color-2) !important; filter: brightness(120%); }
        #mpx-graph-button.mpx-graph-dimmed { opacity: 0.5; }

        .mpx-graph-backdrop { position: fixed; inset: 0; z-index: 1001; }
        .mpx-graph-menu {
            position: fixed; z-index: 1002; min-width: 190px; padding: 4px 0; background: var(--color-1); border: 1px solid var(--color-2);
            border-radius: 8px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4); font-size: 13px; color: var(--color-5); outline: none;
            user-select: none; -webkit-user-select: none;
        }
        .mpx-graph-menu > div { padding: 8px 14px; white-space: nowrap; }
        .mpx-graph-menu > [role] { display: flex; align-items: center; gap: 8px; cursor: pointer; outline: none; }
        .mpx-graph-menu > [role]::before { content: ''; width: 14px; font-size: 11px; }
        .mpx-graph-menu > [aria-checked="true"] { font-weight: 600; color: var(--color-main-bright); }
        .mpx-graph-menu > [aria-checked="true"]::before { content: '\\2714'; }
        .mpx-graph-menu > [role]:hover, .mpx-graph-menu > [role]:focus-visible { background: var(--color-2); }
        .mpx-graph-menu > hr { margin: 4px 0; border: 0; border-top: 1px solid var(--color-2); }
        .mpx-graph-floors { display: flex; gap: 4px; margin-top: 6px; }
        .mpx-graph-floors button {
            flex: auto; width: auto; height: auto; min-width: 0; padding: 4px 7px; border-radius: 6px; font-size: 12px;
            background: var(--color-2); color: var(--color-5);
        }
        .mpx-graph-floors button[aria-pressed="true"] { background: var(--color-4); color: var(--color-main); font-weight: 600; }

        #mpx-phone { display: none; }
        @media ${PHONE} {
            #mpx-phone {
                display: flex; align-items: center; justify-content: space-around; gap: 14px; box-sizing: border-box;
                width: 90%; margin: 10px auto 0; padding: 8px 16px; border-radius: 15px; background: var(--color-1-transparent);
                color: var(--color-4); font-weight: 600; cursor: pointer; touch-action: manipulation;
                user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
            }
            #mpx-phone > div { flex: 1; text-align: center; }
            #mpx-phone > i { opacity: 0.6; }
            #mpx-phone.active > i { opacity: 1; }
            .mpx-phone-value { font-size: 16px; line-height: 18px; white-space: nowrap; }
            .mpx-phone-value span + span { font-size: 10px; margin-left: 3px; }
            .mpx-phone-bar { height: 4px; margin: 4px 0 3px; border-radius: 2px; background: var(--color-2); overflow: hidden; }
            .mpx-phone-bar div { height: 100%; width: 0; border-radius: 2px; background: var(--color-4); }
            .mpx-phone-name { font-size: 10px; }
            .mpx-phone-name i { display: none; margin-right: 3px; font-size: 9px; color: ${AMBER}; }
            .mpx-phone-doubt .mpx-phone-name i { display: inline; }
            .canvas-container.mpx-graph-phone { display: block; height: 140px; margin-top: 10px; }
            .mpx-graph-phone > :not(#mpx-graph) { opacity: 0 !important; }
        }
    `;
    document.head.appendChild(style);

    const canvas = document.createElement('canvas');
    canvas.id = 'mpx-graph';
    container.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const phone = window.matchMedia(PHONE);

    // For new visitors, the browser keeps what they change
    const DEFAULT_FLOOR = -100;
    const options = {
        scope: false, fill: false, blur: false, levels: true, sides: false, percent: false, sound: true, channel: true,
        power: true, bandwidth: false, floor: DEFAULT_FLOOR
    };
    try {
        const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY));
        for (const key of Object.keys(options)) if (typeof saved?.[key] === typeof options[key]) options[key] = saved[key];
        if (!FLOORS.includes(options.floor)) options.floor = DEFAULT_FLOOR;
    } catch {}
    canvas.classList.toggle('mpx-graph-blur', options.blur);

    let button = null;
    let phoneRow = null;
    let menu = null;
    let isOpen = false;
    let wasSpectrumGraph = false;   // Comes back when this graph closes
    let fadeTimer = null;
    let socket = null;
    let asked = '';
    let connectAt = 0;
    let status = '';
    let lastFrame = 0;
    let hoverX = null;

    let view = options.scope;       // The one that is drawn, it fades out before the other comes
    let viewAlpha = 1;
    let target = null;              // dB
    let shown = null;
    let waves = [];
    let band = { high: 0, low: 0, highAt: 0, lowAt: 0 };
    const meters = {};
    let power = null;
    let noise = null;
    let numbers = {};
    let numbersAt = 0;
    const doubtUntil = {};
    let doubts = [];                // Why the levels may be wrong

    const spectrumGraphButton = () => document.querySelector('#spectrum-graph-button.active');

    // What the server sends: the graph with the levels, only the levels of the phone, or nothing
    function getRequest() {
        if (document.hidden) return '';
        if (isOpen) return JSON.stringify({ type: MESSAGE, value: { view: options.scope ? 'scope' : 'spectrum', sound: options.sound } });
        return phoneRow?.offsetParent ? JSON.stringify({ type: MESSAGE, value: { view: 'levels' } }) : '';
    }

    function connect() {
        const request = getRequest();
        if (!request) {
            disconnect();
            return;
        }
        if (socket) {
            if (socket.readyState === WebSocket.OPEN && request !== asked) socket.send(asked = request);
            return;
        }
        if (performance.now() < connectAt) return;

        const url = new URL('data_plugins', location.href);
        url.protocol = url.protocol.replace('http', 'ws');
        const current = socket = new WebSocket(url);
        asked = '';
        current.onopen = () => { if (current === socket) connect(); };
        current.onmessage = ({ data }) => {
            if (current === socket && data.startsWith(`{"type":"${MESSAGE}"`)) receive(JSON.parse(data).value);
        };
        current.onclose = () => {
            if (current !== socket) return;
            socket = null;
            connectAt = performance.now() + RECONNECT_TIME;
        };
    }

    function disconnect() {
        const current = socket;
        socket = null;
        current?.close();
    }

    const isSound = (key) => key === 'left' || key === 'right';
    const getNothing = (key) => (isSound(key) ? SILENCE : 0);

    function setMeter(key, value) {
        const now = performance.now();
        const meter = meters[key] ??= { value: getNothing(key), target: getNothing(key), held: -Infinity, heldAt: 0, highest: -Infinity };
        meter.on = Number.isFinite(value);
        if (!meter.on) return;
        meter.target = isSound(key) ? Math.max(value, meter.target) : value;
        meter.highest = Math.max(meter.highest, value);
        if (value >= meter.held) Object.assign(meter, { held: value, heldAt: now });
        if (value > LIMITS[key]) meter.redUntil = now + LIMIT_TIME;
    }

    function receive(value) {
        if (value.status) {
            status = STATUS[value.status] || '';
            target?.fill(LOWEST_DB);
            waves = [];
            power = noise = null;
            for (const meter of Object.values(meters)) meter.on = false;
            return;
        }
        status = '';
        if (value.points) {
            target = Float32Array.from(atob(value.points), (char) => char.charCodeAt(0) / STEPS + LOWEST_DB);
            shown ??= new Float32Array(target.length).fill(LOWEST_DB);
        }
        if (value.scope) {
            const values = Float32Array.from(atob(value.scope), (char) => char.charCodeAt(0) << 24 >> 24);
            const now = performance.now(), high = Math.max(...values), low = Math.min(...values);
            if (high >= band.high) Object.assign(band, { high, highAt: now });
            if (low <= band.low) Object.assign(band, { low, lowAt: now });
            if (waves.length) waves.at(-1).until = now;
            waves = [...waves, { values, ms: value.ms }].slice(-1 - OLD_WAVES);
        }
        if (value.levels) {
            for (const key of ['pilot', 'peak', 'high', 'low', 'rds']) setMeter(key, value.levels[key]);
            for (const key of ['left', 'right']) if (value.levels[key] !== undefined) setMeter(key, value.levels[key]);
            power = value.levels.power ?? null;
            noise = value.levels.noise ?? null;
        }
    }

    // After the level: CCI, ACI and the bandwidth that the chip uses now, -1 when the tuner has none
    const getSignal = () => String(window.parsedData?.sigRaw).split(',').slice(1).map((value) => (Number(value) >= 0 ? Number(value) : NaN));

    function readChannel() {
        const [cci, aci] = getSignal();
        setMeter('aci', aci);
        setMeter('cci', cci);
    }

    // The chip says 56 kHz with the filters below that
    function getBandwidth() {
        const chosen = Number(window.parsedData?.bw) / 1000;
        return chosen >= 28 && chosen < 56 ? chosen : getSignal()[2];
    }

    function findDoubts(now) {
        const found = {
            Signal: Number(window.parsedData?.sig) < LEAST_SIGNAL,
            Noise: noise > MOST_NOISE,
            BW: getBandwidth() < LEAST_BANDWIDTH
        };
        for (const [name, isTrue] of Object.entries(found)) if (isTrue) doubtUntil[name] = now + DOUBT_TIME;
        doubts = status || noise === null ? [] : Object.keys(found).filter((name) => now < doubtUntil[name]);
    }

    // Noise hardly changes the narrow pilot
    const isDoubtful = (key) => (key === 'pilot' ? doubts.includes('BW') : key !== 'aci' && key !== 'cci' && doubts.length > 0);

    const follow = (value, goal, passed, rise, fall) => value + (goal - value) * (1 - Math.exp(-passed / (goal > value ? rise : fall)));

    function move(now, passed) {
        findDoubts(now);
        for (const [key, meter] of Object.entries(meters)) {
            if (isSound(key)) meter.target = Math.max(SILENCE, meter.target - SOUND_FALL * passed / 1000);
            if (!meter.on) meter.target = getNothing(key);
            meter.value = follow(meter.value, meter.target, passed, BAR_RISE, isSound(key) ? BAR_RISE : BAR_FALL);
            if (now - meter.heldAt > PEAK_HOLD || !meter.on) meter.held = meter.on ? meter.target : -Infinity;
        }
        if (now - numbersAt < NUMBER_TIME) return;
        numbersAt = now;
        numbers = { power, bandwidth: getBandwidth() };
        for (const [key, meter] of Object.entries(meters)) {
            // The peaks are the highest of a second, the others are steady enough
            if (key in LIMITS) {
                numbers[key] = meter.on ? Math.max(meter.highest, meter.before ?? -Infinity) : null;
                meter.before = meter.highest;
                meter.highest = -Infinity;
                if (numbers[key] === -Infinity) numbers[key] = meter.target;
            } else {
                numbers[key] = meter.on ? meter.target : null;
            }
        }
        showPhoneRow();
    }

    const getNumber = (key, digits, unit = '', scale = 1) => (Number.isFinite(numbers[key]) ? (numbers[key] * scale).toFixed(digits).replace(/^-(?=[0.]+$)/, '') + unit : '--');

    // What fits: the most important ones first
    function getLayout(width) {
        const layout = { left: EDGE.left, right: width - EDGE.right, groups: [] };
        for (const key of ['levels', 'sound', 'channel']) {
            const { side, width: size, bars } = GROUPS[key === 'levels' && options.sides ? 'sides' : key];
            if (!options[key] || (key === 'levels' && phoneRow?.offsetParent)) continue;
            if (layout.right - layout.left - size < LEAST_WIDTH) continue;
            if (side === 'right') layout.right -= size;
            const x = side === 'left' ? layout.left - EDGE.left : layout.right + EDGE.right;
            if (side === 'left') layout.left += size;
            layout.groups.push({ key, x, size, bars });
        }
        return layout;
    }

    function drawBar(bar, x, bottom, color, now) {
        const { key, name, pair = 0, lowest = 0, highest, digits, unit = '' } = bar;
        const meter = meters[key], limit = LIMITS[key], doubtful = isDoubtful(key);
        const inPercent = options.percent && Boolean(bar.percents);
        const ticks = bar.ticks && inPercent ? bar.percents : bar.ticks;
        const getY = (value) => bottom - Math.min(1, Math.max(0, (value - lowest) / (highest - lowest))) * (bottom - BAR_TOP);
        const fill = (to, style) => {
            const y = getY(to), size = bottom - y;
            if (size < 0.5) return;
            ctx.fillStyle = style;
            ctx.fillRect(x - BAR_WIDTH / 2, y, BAR_WIDTH, size);
        };

        ctx.save();
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x - BAR_WIDTH / 2, BAR_TOP, BAR_WIDTH, bottom - BAR_TOP, 2);
        else ctx.rect(x - BAR_WIDTH / 2, BAR_TOP, BAR_WIDTH, bottom - BAR_TOP);
        ctx.clip();
        fill(highest, color('--color-2-transparent'));
        if (meter) {
            fill(meter.value, !doubtful && (meter.value > limit || now < meter.redUntil) ? RED : color('--color-4'));
            if (bar.hold && meter.held > lowest) {
                ctx.fillStyle = !doubtful && meter.held > limit ? RED : color('--color-5');
                ctx.fillRect(x - BAR_WIDTH / 2, getY(meter.held) - 1, BAR_WIDTH, 2);
            }
        }
        ctx.restore();

        ctx.fillStyle = color('--color-5');
        ctx.textAlign = 'center';
        ctx.font = '12px "Titillium Web", sans-serif';
        if (name) ctx.fillText(name, x + pair, bottom + 16);
        if (pair) ctx.textAlign = pair > 0 ? 'right' : 'left';
        const numberX = x + pair - 2 * Math.sign(pair);
        ctx.save();
        if (doubtful) ctx.globalAlpha = DOUBT_ALPHA;
        if (inPercent) ctx.fillText(getNumber(key, 1, '%', 100 / FULL_KHZ), numberX, BAR_TOP - 7);
        else if (digits !== undefined) ctx.fillText(getNumber(key, digits, unit), numberX, BAR_TOP - 7);
        ctx.restore();
        if (!ticks) return;
        ctx.save();
        ctx.globalAlpha = 0.6;
        ctx.textAlign = 'right';
        ctx.font = '10px "Titillium Web", sans-serif';
        const share = inPercent ? FULL_KHZ / 100 : 1;
        for (const tick of ticks) ctx.fillText(tick, x - BAR_WIDTH / 2 - 4, Math.min(bottom, getY(tick * share) + 3.5));
        ctx.restore();
    }

    function drawLines(lines, layout, getY, color) {
        ctx.font = '12px "Titillium Web", sans-serif';
        ctx.fillStyle = color('--color-5');
        ctx.strokeStyle = color('--color-2-transparent');
        ctx.lineWidth = 0.5;
        ctx.textAlign = 'left';
        for (const value of lines) {
            const y = getY(value);
            ctx.fillText(value, layout.right + 10, y + 4);
            ctx.beginPath();
            ctx.moveTo(layout.left, y);
            ctx.lineTo(layout.right, y);
            ctx.stroke();
        }
    }

    function drawSpectrum({ left, right }, bottom, height, color) {
        const getX = (khz) => left + khz / LAST_KHZ * (right - left);
        const getY = (db) => EDGE.top + Math.min(1, Math.max(0, db / options.floor)) * (bottom - EDGE.top);
        const lines = [];
        for (let db = 0; db > options.floor; db -= DB_STEP) lines.push(db);
        drawLines([...lines, options.floor], { left, right }, getY, color);
        ctx.textAlign = 'center';
        const isNarrow = right - left < 400;
        for (const [khz, name, short] of MARKERS) ctx.fillText(isNarrow ? short : name, getX(khz), height - 6);

        if (shown) {
            const line = new Path2D();
            shown.forEach((db, i) => line.lineTo(getX((i + 0.5) * LAST_KHZ / shown.length), getY(db)));
            const area = new Path2D(line);
            area.lineTo(right, bottom);
            area.lineTo(left, bottom);
            ctx.fillStyle = color(options.fill ? '--color-4-transparent' : '--color-1-transparent');
            ctx.fill(area);
            ctx.strokeStyle = color('--color-4');
            ctx.lineWidth = 1.5;
            ctx.lineJoin = 'round';
            ctx.stroke(line);
        }
        if (status) return;

        ctx.save();
        ctx.globalAlpha *= 0.5;
        ctx.strokeStyle = color('--color-5');
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        for (const [khz] of MARKERS) {
            ctx.beginPath();
            ctx.moveTo(getX(khz), EDGE.top);
            ctx.lineTo(getX(khz), bottom);
            ctx.stroke();
        }
        ctx.restore();
        drawHover(left, right, getX, getY, color);
    }

    // The highest point near the mouse
    function drawHover(left, right, getX, getY, color) {
        if (hoverX === null || !shown || hoverX < left || hoverX > right) return;
        const toPoint = (x) => (x - left) / (right - left) * shown.length;
        const first = Math.max(0, Math.floor(toPoint(hoverX - HOVER_REACH))), last = Math.min(shown.length - 1, Math.floor(toPoint(hoverX + HOVER_REACH)));
        let best = first;
        for (let i = first; i <= last; i++) if (shown[i] > shown[best]) best = i;

        // A line between two points belongs to both
        let sum = 0, place = 0;
        for (let i = Math.max(0, best - 1); i <= Math.min(shown.length - 1, best + 1); i++) {
            const share = 10 ** (shown[i] / 10);
            sum += share;
            place += share * (i + 0.5);
        }
        const khz = place / sum * LAST_KHZ / shown.length, db = shown[best];
        const x = getX((best + 0.5) * LAST_KHZ / shown.length), y = getY(db);
        ctx.fillStyle = color('--color-text');
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, 2 * Math.PI);
        ctx.fill();

        const text = `${khz.toFixed(1)} kHz (${db.toFixed(1)} dB)`;
        ctx.font = '12px "Titillium Web", sans-serif';
        const half = ctx.measureText(text).width / 2;
        const isHigh = y - 10 < EDGE.top + 10, isRight = x + 2 * half + 14 > right;
        ctx.textAlign = isHigh ? (isRight ? 'right' : 'left') : 'center';
        const textX = isHigh ? x + (isRight ? -9 : 9) : Math.min(right - half, Math.max(left + half, x));
        ctx.save();
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = color('--color-main');
        ctx.strokeText(text, textX, isHigh ? y + 4 : y - 10);
        ctx.restore();
        ctx.fillText(text, textX, isHigh ? y + 4 : y - 10);
    }

    function drawScope({ left, right }, bottom, height, color, now, passed) {
        const middle = (EDGE.top + bottom) / 2;
        const getY = (khz) => middle - khz / SCOPE_KHZ * (bottom - EDGE.top) / 2;
        drawLines(SCOPE_LINES, { left, right }, getY, color);
        ctx.fillText('kHz', right + 10, height - 6);
        const ms = waves.at(-1)?.ms ?? 27.68;
        const getX = (time) => left + time / ms * (right - left);
        ctx.textAlign = 'center';
        const step = ms > 2 * SCOPE_STEP ? SCOPE_STEP : 1;
        for (let time = step; time < ms - step / 5; time += step) ctx.fillText(`${time} ms`, getX(time), height - 6);
        if (status) return;

        const fall = (at) => 0.5 ** (Math.max(0, Math.min(passed, now - at - BAND_HOLD)) / BAND_HALF);
        band.high *= fall(band.highAt);
        band.low *= fall(band.lowAt);
        ctx.fillStyle = color(options.fill ? '--color-2-transparent' : '--color-1-transparent');
        ctx.fillRect(left, getY(band.high), right - left, getY(band.low) - getY(band.high));

        ctx.save();
        ctx.beginPath();
        ctx.rect(left, 0, right - left, height);
        ctx.clip();
        ctx.strokeStyle = color('--color-4');
        ctx.lineWidth = 1.2;
        ctx.lineJoin = 'round';
        const alpha = ctx.globalAlpha;
        for (const { values, until } of waves) {
            ctx.globalAlpha = alpha * (until ? 0.5 * Math.exp(-(now - until) / OLD_WAVE_TIME) : 1);
            if (ctx.globalAlpha < 0.02) continue;
            const line = new Path2D();
            values.forEach((khz, i) => line.lineTo(left + (i + 0.5) / values.length * (right - left), getY(khz)));
            ctx.stroke(line);
        }
        ctx.restore();
    }

    // One below the other in the corner
    function drawCorner({ right }, color) {
        const rows = [];
        if (options.power) rows.push(['Power', `${Number.isFinite(numbers.power) && numbers.power >= 0 ? '+' : ''}${getNumber('power', 1)}`, 'dBr']);
        if (options.bandwidth) rows.push(['BW', getNumber('bandwidth', 0), 'kHz']);
        ctx.textAlign = 'right';
        ctx.fillStyle = color('--color-5');
        rows.forEach(([name, value, unit], i) => {
            const y = EDGE.top + 9 + i * CORNER_ROW;
            ctx.font = '12px "Titillium Web", sans-serif';
            ctx.fillText(unit, right - 6, y);
            ctx.font = '600 16px "Titillium Web", sans-serif';
            ctx.save();
            if (name === 'Power' && doubts.length) ctx.globalAlpha *= DOUBT_ALPHA;
            ctx.fillText(value, right - 31, y);
            ctx.restore();
            const size = ctx.measureText(value).width;
            ctx.font = '12px "Titillium Web", sans-serif';
            ctx.fillText(name, right - 37 - size, y);
        });
        if (options.levels || options.sound || options.power || phoneRow?.offsetParent) drawDoubts(right - 6, EDGE.top + 9 + rows.length * CORNER_ROW);
    }

    function drawDoubts(right, y) {
        if (!doubts.length) return;
        const text = doubts.join(', ');
        ctx.font = '12px "Titillium Web", sans-serif';
        ctx.fillText(text, right, y);
        const x = right - ctx.measureText(text).width - 12;
        ctx.fillStyle = AMBER;
        ctx.fill(new Path2D(`M${x} ${y - 10}l6.5 11h-13z`));
        ctx.fillStyle = '#000';
        ctx.fillRect(x - 0.75, y - 6.5, 1.5, 4);
        ctx.fillRect(x - 0.75, y - 1.5, 1.5, 1.5);
    }

    function draw(now, passed) {
        const width = canvas.clientWidth, height = canvas.clientHeight, ratio = window.devicePixelRatio || 1;
        const pixels = [Math.round(width * ratio), Math.round(height * ratio)];
        if (canvas.width !== pixels[0] || canvas.height !== pixels[1]) [canvas.width, canvas.height] = pixels;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const theme = getComputedStyle(document.documentElement);
        const color = (name) => theme.getPropertyValue(name).trim();
        const bottom = height - EDGE.bottom, layout = getLayout(width);
        for (const { x, bars } of layout.groups) for (const bar of bars) drawBar(bar, x + bar.at, bottom, color, now);

        if (view !== options.scope) {
            viewAlpha -= passed / VIEW_FADE_TIME;
            if (viewAlpha <= 0) view = options.scope;
        } else {
            viewAlpha += passed / VIEW_FADE_TIME;
        }
        viewAlpha = Math.min(1, Math.max(0, viewAlpha));
        ctx.save();
        ctx.globalAlpha = viewAlpha;
        if (view) drawScope(layout, bottom, height, color, now, passed);
        else drawSpectrum(layout, bottom, height, color);
        ctx.restore();

        if (status) {
            ctx.textAlign = 'center';
            ctx.font = '16px "Titillium Web", sans-serif';
            ctx.fillStyle = color('--color-5');
            ctx.fillText(status, (layout.left + layout.right) / 2, (EDGE.top + bottom) / 2 + (view ? -8 : 5));
        } else drawCorner(layout, color);
    }

    // A hidden tab gets no frames
    function animate(now) {
        if (!canvas.offsetParent) return;
        requestAnimationFrame(animate);
        const passed = now - lastFrame;
        if (passed < FRAME_TIME - 5) return;
        lastFrame = now;
        shown?.forEach((db, i) => { shown[i] = follow(db, target[i], passed, RISE_TIME, FALL_TIME); });
        if (options.channel) readChannel();
        move(now, Math.min(passed, 1000));
        draw(now, Math.min(passed, 1000));
    }

    function showPhoneRow() {
        if (!phoneRow?.offsetParent) return;
        phoneRow.classList.toggle('mpx-phone-doubt', doubts.length > 0);
        PHONE_BARS.forEach(([key, , highest, digits], i) => {
            const part = phoneRow.children[i], number = getNumber(key, digits);
            part.querySelector('span').textContent = number;
            part.querySelector('.mpx-phone-value').style.opacity = isDoubtful(key) ? DOUBT_ALPHA : '';
            part.querySelector('span + span').textContent = number === '--' ? '' : 'kHz';
            part.querySelector('.mpx-phone-bar div').style.width = `${Math.min(1, (numbers[key] || 0) / highest) * 100}%`;
        });
    }

    function open() {
        if (isOpen) return;
        if (phone.matches) container.classList.add('mpx-graph-phone');
        if (!container.offsetParent) return;
        const spectrumGraph = spectrumGraphButton();
        wasSpectrumGraph = Boolean(spectrumGraph);
        spectrumGraph?.click();
        isOpen = true;
        const wasFading = container.classList.contains('mpx-graph-fade');
        clearTimeout(fadeTimer);
        container.classList.add('mpx-graph-fade');
        canvas.getBoundingClientRect();     // Without this it does not fade in, as it was not displayed until now
        container.classList.add('mpx-graph-open');
        for (const element of [button, phoneRow]) element?.classList.add('active');
        if (!wasFading) {
            view = options.scope;
            requestAnimationFrame(animate);
        }
        connect();
    }

    function close() {
        if (!isOpen) return;
        isOpen = false;
        hoverX = null;
        // While everything else is still invisible, or the signal graph shows in between
        if (wasSpectrumGraph && !spectrumGraphButton() && container.offsetParent) document.getElementById('spectrum-graph-button')?.click();
        for (const element of [button, phoneRow]) element?.classList.remove('active');
        container.classList.remove('mpx-graph-open');
        fadeTimer = setTimeout(() => {
            container.classList.remove('mpx-graph-fade', 'mpx-graph-phone');
            target = shown = null;
            waves = [];
            band.high = band.low = 0;
            status = '';
        }, FADE_TIME);
        connect();
    }

    const toggle = () => (isOpen ? close() : open());

    function setOption(key, value) {
        options[key] = value;
        try {
            localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
        } catch {}
        waves = key === 'scope' ? [] : waves;
        canvas.classList.toggle('mpx-graph-blur', options.blur);
        connect();
    }

    function closeMenu() {
        menu?.forEach((element) => element.remove());
        menu = null;
    }

    // The backdrop closes it, so nothing listens page-wide
    function openMenu(x, y) {
        closeMenu();
        const opened = performance.now();
        const backdrop = document.createElement('div');
        backdrop.className = 'mpx-graph-backdrop';
        backdrop.addEventListener('pointerdown', (event) => { if (event.button === 0) closeMenu(); });
        backdrop.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            // The end of a long press can get here too
            if (performance.now() - opened > LONG_PRESS) closeMenu();
        });

        const list = document.createElement('div');
        list.className = 'mpx-graph-menu';
        list.tabIndex = -1;
        list.setAttribute('role', 'menu');
        list.addEventListener('contextmenu', (event) => event.preventDefault());
        list.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') closeMenu();
            if ((event.key === 'Enter' || event.key === ' ') && event.target.getAttribute('role') === 'menuitemcheckbox') event.target.click();
            event.stopPropagation();
        });

        const items = {};
        for (const entry of MENU) {
            if (!entry) {
                list.appendChild(document.createElement('hr'));
                continue;
            }
            const [key, name] = entry;
            if (['levels', 'sides'].includes(key) && phoneRow?.offsetParent) continue;
            const item = document.createElement('div');
            item.setAttribute('role', 'menuitemcheckbox');
            item.setAttribute('aria-checked', options[key]);
            item.tabIndex = 0;
            item.textContent = name;
            item.addEventListener('click', () => {
                setOption(key, !options[key]);
                if (key === 'sides' && options.sides) setOption('levels', true);
                for (const [other, element] of Object.entries(items)) element.setAttribute('aria-checked', options[other]);
            });
            items[key] = item;
            list.appendChild(item);
        }

        const floor = document.createElement('div');
        floor.textContent = 'Spectrum Floor (dB)';
        const choices = document.createElement('div');
        choices.className = 'mpx-graph-floors';
        for (const db of FLOORS) {
            const choice = document.createElement('button');
            choice.textContent = db;
            choice.setAttribute('aria-pressed', db === options.floor);
            choice.addEventListener('click', () => {
                setOption('floor', db);
                for (const other of choices.children) other.setAttribute('aria-pressed', other === choice);
            });
            choices.appendChild(choice);
        }
        floor.appendChild(choices);
        list.appendChild(floor);

        document.body.append(backdrop, list);
        const { width, height } = list.getBoundingClientRect();
        list.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
        list.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
        list.focus();
        menu = [backdrop, list];
    }

    // Right-click, or a long press as some touch screens have no event for it
    function addMenuTo(element) {
        let timer = null, wasLong = false;
        element.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            if (!menu) openMenu(event.clientX, event.clientY);
        });
        element.addEventListener('pointerdown', ({ pointerType, clientX, clientY }) => {
            wasLong = false;
            if (pointerType === 'mouse') return;
            clearTimeout(timer);
            timer = setTimeout(() => {
                wasLong = true;
                if (!menu) openMenu(clientX, clientY);
            }, LONG_PRESS);
        });
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) element.addEventListener(type, () => clearTimeout(timer));
        element.addEventListener('click', (event) => {
            if (wasLong) event.stopImmediatePropagation();
            wasLong = false;
        });
    }

    addMenuTo(canvas);
    canvas.addEventListener('click', ({ clientX }) => {
        const at = clientX - canvas.getBoundingClientRect().left;
        const group = getLayout(canvas.clientWidth).groups.find(({ x, size }) => at >= x && at < x + size);
        const key = group?.key === 'levels' ? 'percent' : 'scope';
        setOption(key, !options[key]);
    });
    canvas.addEventListener('pointermove', ({ pointerType, clientX }) => {
        if (pointerType === 'mouse') hoverX = clientX - canvas.getBoundingClientRect().left;
    });
    canvas.addEventListener('pointerleave', () => { hoverX = null; });

    function createPhoneRow() {
        phoneRow = document.createElement('div');
        phoneRow.id = 'mpx-phone';
        phoneRow.setAttribute('role', 'button');
        phoneRow.setAttribute('aria-label', 'MPX spectrum');
        phoneRow.innerHTML = `${PHONE_BARS.map(([key, name]) => `<div><div class="mpx-phone-value"><span>--</span><span></span></div>
            <div class="mpx-phone-bar"><div></div></div><div class="mpx-phone-name">${key === 'peak' ? '<i class="fa-solid fa-triangle-exclamation"></i>' : ''}${name}</div></div>`).join('')}<i class="fa-solid fa-chart-column"></i>`;
        addMenuTo(phoneRow);
        phoneRow.addEventListener('click', toggle);
        container.before(phoneRow);
    }

    // The setting on the server can change while the page is open, and the page loads
    // the function for buttons after the first data of the tuner
    function update() {
        const on = window.parsedData?.mpxSpectrum === true;
        if (on && !button) {
            if (typeof addIconToPluginPanel !== 'function') return;
            addIconToPluginPanel('mpx-graph-button', 'MPX', 'solid', 'chart-column',
                `MPX Spectrum<div style='font-size: 11px; opacity: 0.6; margin-top: 2px;'>Right-click for display options</div>`);
            button = document.getElementById('mpx-graph-button');
            if (!button) return;
            addMenuTo(button);
            // With the focus of a click the tooltip starts a second time and stays
            button.addEventListener('mousedown', (event) => event.preventDefault());
            button.addEventListener('click', toggle);
            createPhoneRow();
        } else if (!on && button) {
            closeMenu();
            close();
            for (const element of [button, phoneRow]) element.remove();
            button = phoneRow = null;
        }
        button?.classList.toggle('mpx-graph-dimmed', !container.offsetParent);

        // The graph moves the numbers while it is open
        if (phoneRow?.offsetParent && !canvas.offsetParent) move(performance.now(), 100);
        connect();
    }

    document.addEventListener('visibilitychange', connect);
    setInterval(() => {
        if (isOpen && (spectrumGraphButton() || !container.offsetParent)) close();
        update();
    }, 100);
    update();
})();
