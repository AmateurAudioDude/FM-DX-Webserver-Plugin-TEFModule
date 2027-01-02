/*
    Page part of the MPX spectrum, see mpx.js. The graph takes the place of the signal graph
    while it is open. Everything else in that place is only made invisible, so it goes on as
    before when the graph closes. A phone has no signal graph and no plugin buttons, so there
    a row with the levels opens it. mpx_spectrum.js calculates the spectrum beside the page, as
    that takes too long for the page itself on slow phones.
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
    const DECAYS = { fast: [30, 100], medium: [60, 250], slow: [120, 1000] };   // ms to rise and to fall
    const GLIDE = 1.1;              // Times the gap between two pictures, a bit longer as some come late
    const LONGEST_GAP = 1000;       // ms

    const DB_STEP = 20;
    const MARKERS = [[19, '19 kHz (Pilot)', '19k'], [38, '38 kHz', '38k'], [57, '57 kHz (RDS)', '57k']];
    const STATUS = { range: 'MPX spectrum is only for FM', none: 'No MPX samples from the tuner' };
    const WIDE_STATUS = { none: 'No samples from the tuner', old: '600 kHz spectrum needs newer firmware in the tuner' };
    const HOVER_REACH = 4;          // Pixels, for the highest point near the mouse

    // In the order of the clicks. The last two are the 600 or 40 kHz around the station
    const VIEWS = ['spectrum', 'scope', 'wide', 'waterfall'];
    const isWide = (view) => view === 'wide' || view === 'waterfall';

    // As in mpx_wide.js
    const WIDE_SPAN = 300;          // kHz to each side, when the server does not say it
    const WIDE_LOWEST = -40;        // dBf
    const WIDE_BYTE_STEPS = 1.5;
    const WIDE_UNITS = { dbuv: ['dB\u00B5V', -11.25], dbm: ['dBm', -120] };     // As in the settings of the Webserver
    const WIDE_AVERAGE = 8;         // Snapshots to find the noise
    const WIDE_MOVE = 300;          // ms, of the scale
    const WIDE_GAP = 300;           // ms between two snapshots, until it is known
    const WIDE_GAPS = 12;           // For the mean, as they don't come at even times
    const WIDE_STOCK = 4;           // The most that wait for their turn
    const WIDE_SLOWER = 1.1;        // Times the gap while none waits
    const WIDE_FASTER = 0.85;       // With more than one
    const WIDE_GROUP = 13;          // Points, to find the noise
    const WIDE_MARGIN = 6;          // dB, below the noise and above the highest point
    const WIDE_RANGE = 50;          // dB, the least
    const WIDE_CALM = { low: 4, high: 12 };     // dB, smaller changes leave the scale as it is
    const WIDE_STEPS = [[25, 5, 10, 20], [45, 10, 20, 40], [Infinity, 20, 40, 80, 160]];    // dB between its lines, for a scale smaller than the first number
    const WIDE_LINE_GAP = 11;       // Pixels, the least between two lines of the scale
    const WIDE_LABEL_GAP = 60;      // Pixels
    const WIDE_LABELS = [100, 200], FINE_LABELS = [5, 10, 20];  // kHz between the labels
    const WIDE_HIGHEST = 130;       // dBf
    const WIDE_LEAST = 20;          // dB, of a scale that was dragged
    const PASSBAND_ALPHA = 0.14;    // The bandwidth of the tuner behind the line
    const PASSBAND_MOVE = 120;      // ms
    const ONE_SIDE = { 1: [0, 1], 2: [-1, 0] };     // USB and LSB
    const GRIP_REACH = { mouse: 5, touch: 14 };     // Pixels to each side of the line between spectrum and waterfall
    const DRAG_START = 3;           // Pixels, less than that is a click
    const DOUBLE_TIME = 400;        // ms
    const WATERFALL_ROWS = 400;
    const WATERFALL_AVERAGE = 3;    // Snapshots for a row, the most
    const WATERFALL_NOISE = 1;      // dB above the noise, from there on it has a color
    const WATERFALL_FULL = 0.6;     // Share of the scale with the full color of the theme, it gets lighter above it

    const SCOPE_KHZ = 100;
    const SCOPE_LINES = [75, 0, -75];
    const SCOPE_STEP = 5;           // ms
    const SCOPE_LENGTHS = { 3: 3.03, 28: 27.68 };   // ms
    const OLD_WAVES = 8;
    const SCOPE_DECAYS = { fast: [40, 120], medium: [80, 300], slow: [120, 600] };  // ms to fade in and out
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
    const KHZ_LIMITS = { yellow: 75.05, red: 77.55 };   // Shown as 75.1 and 77.6
    const SOUND_LIMITS = { yellow: -0.55, red: 0.05 };  // Shown as -0.5 and 0.1 dB, the pilot needs the rest
    const SOUNDS = ['left', 'right', 'sum', 'diff'];
    const LIMITS = { peak: KHZ_LIMITS, high: KHZ_LIMITS, low: KHZ_LIMITS, ...Object.fromEntries(SOUNDS.map((key) => [key, SOUND_LIMITS])) };
    const LIMIT_TIME = 500;         // ms, a bar stays yellow or red
    const CHANNEL_LIMITS = { aci: { yellow: 40, red: 60 }, cci: { yellow: 20, red: 40 } };  // %
    const CHANNEL_SIGNAL = 30;      // dBf, ACI and CCI are mostly noise below this and grey
    const CHANNEL_STAY = { signal: 2, share: 5 };   // dB and %, a color goes away this much lower than it comes
    const TUNE_TIME = 1500;         // ms, also grey after tuning
    const GREY = '#606060';         // Bars that are doubtful
    const YELLOW = '#d6d63c';
    const RED = '#f44336';
    const CORNER_ROW = 19;
    const VECTOR_LEAST = 12;        // kHz, the vectorscope makes sound larger down to this
    const VECTOR_FADE = 500;        // ms, longer when the snapshots come slowly
    const VECTOR_KEPT = 16;         // Snapshots
    const VECTOR_TOP = 75 * Math.SQRT2;     // kHz, both channels at 0 dB
    const VECTOR_MARKS = [0, -6, -12];      // dB
    const VECTOR_TIPS = {
        automatic: ['Scale: Automatic', 'Quiet sound is enlarged, only the shape counts', 'Click for a fixed scale'],
        fixed: ['Scale: Fixed', 'At the outer edge L or R is at 0 dB (75 kHz)', 'Click for an automatic scale']
    };
    const BEAM_STEP = 60;           // ms, of its fading
    const BEAM_PIECE = 4;           // Points with the same brightness
    const BEAM_SLOW = 1;            // Pixels a point, slower parts are brighter
    const BEAM_WIDTHS = [[4, 0.12], [1.5, 0.9]];    // Pixels and strength of its glow and of the line
    const VECTOR_EDGE = 4;          // Pixels above and below, nothing else is there
    // Three points between two others, on the curve that goes through all of them
    const CURVE = [0, 0.25, 0.5, 0.75].map((share) => Array.from({ length: 8 }, (_, i) => {
        const x = Math.PI * (i - 3 - share);
        return x ? Math.sin(x) / x * Math.cos(x / 8) ** 2 : 1;
    }));
    const TEXT_WHITE = 0.2;         // Of the text with vivid colors, which makes it lighter than the bars
    const TIP_DELAY = 300;          // ms, as the tooltips of the page
    const MAX_WAIT = 2;             // Numbers, a spike in a fading signal comes before its warning

    // Beyond these the levels can be more than about 2 kHz wrong
    const LEAST_SIGNAL = 40;        // dBf
    const MOST_NOISE = 2.8;         // kHz, see getNoise() in mpx_levels.js
    const LEAST_BANDWIDTH = 200;    // kHz
    // The narrow pilot stays right longer
    const PILOT_SIGNAL = 30;        // dBf
    const PILOT_NOISE = 3.6;        // kHz
    const RDS_NOISE = 2.4;          // kHz, RDS is the first to read too high, by about 0.4 here
    const DOUBT_TIME = 2000;        // ms, a warning stays
    const DOUBT_ALPHA = 0.5;
    const AMBER = '#ffb300';

    // Bars with their scale from the bottom to the top. Those with percents can show both units, and pair
    // is the way to the middle of two that share a name
    const PILOT = { key: 'pilot', name: 'PILOT', at: 32, ticks: [0, 3, 6, 9, 12], percents: [0, 4, 8, 12, 16], highest: 12, digits: 2 };
    const RDS = { ...PILOT, key: 'rds', name: 'RDS' };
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
        vector: { side: 'left', bars: [], least: 120 },     // As wide as high, and also on phones
        channel: { side: 'right', width: 92, bars: [
            { key: 'aci', name: 'ACI', at: 34, ticks: PERCENT_TICKS, highest: 100, digits: 0, unit: '%' },
            { key: 'cci', name: 'CCI', at: 66, highest: 100, digits: 0, unit: '%' }
        ] }
    };
    const PHONE_BARS = [['pilot', 'Pilot', 12, 2], ['peak', 'MPX', 125, 1], ['rds', 'RDS', 12, 2]];

    const MENU = [
        ['view'],
        null,
        ['fill', 'Stronger Fill'],
        ['vivid', 'Vivid Colors'],
        ['blur', 'Blur Background'],
        ['levels', 'Pilot / MPX / RDS'],
        ['sides', 'MPX + / -'],
        ['sound', 'Left / Right'],
        ['vector', 'Vectorscope'],
        ['channel', 'ACI / CCI'],
        ['power', 'MPX Power'],
        ['loudness', 'Loudness (LKFS)'],
        ['bandwidth', 'Bandwidth'],
        null
    ];

    // The last line of the menu opens the settings of the display: their name, and the rows with their defaults
    const SETTINGS = {
        spectrum: ['Spectrum Settings', {
            method: 'smooth', length: 7.6, snapshots: 2, decay: 'fast', window: 'hann', detail: 300, width: 100, clean: true, floor: -80, maxKhz: LAST_KHZ
        }],
        scope: ['Oscilloscope Settings', { scopeLength: 28, scopeDecay: 'medium' }],
        wide: ['RF Spectrum Settings', { wideWidth: 'auto', wideSnapshots: 2, wideDecay: 'fast', wideWindow: 'hann' }]
    };
    const SHARP_ONLY = ['detail', 'width', 'clean'];

    // Rows of buttons in the menus
    const SNAPSHOTS = ['Snapshots', [1, 2, 4, 8, 16]];
    const DECAY = ['Decay Rate', Object.keys(DECAYS)];
    const WINDOW = ['Window', ['none', 'hann', 'blackman']];
    const CHOICES = {
        view: ['Display', VIEWS, ['MPX', 'Scope', 'RF', 'Waterfall']],
        method: ['Method', ['raw', 'smooth', 'sharp']],
        length: ['Snapshot Length (ms)', [3, 7.6]],
        snapshots: SNAPSHOTS,
        decay: DECAY,
        window: WINDOW,
        detail: ['Detail', [50, 100, 200, 300, 450]],
        width: ['Line Width (Hz)', [400, 200, 100]],
        floor: ['Spectrum Floor (dB)', [-60, -70, -80, -90, -100]],
        maxKhz: ['Max Frequency (kHz)', [60, LAST_KHZ]],
        scopeLength: ['Length (ms)', Object.keys(SCOPE_LENGTHS).map(Number)],
        scopeDecay: ['Decay Rate', Object.keys(SCOPE_DECAYS)],
        wideWidth: ['Width (kHz)', ['auto', 600]],      // Automatic is 600 on FM and 40 in the other modes
        wideSnapshots: SNAPSHOTS,
        wideDecay: DECAY,
        wideWindow: WINDOW
    };
    const MOST_SNAPSHOTS = 16;

    // What can be dragged in these views: default, least and most. The share of the height above
    // the waterfall, and the ends of the scale in dBf, which are automatic without a number
    const DRAGGED = {
        waterfallTop: [0.42, 0.2, 0.8],
        ...Object.fromEntries(['fmLow', 'fmHigh', 'amLow', 'amHigh'].map((key) => [key, [null, WIDE_LOWEST, WIDE_HIGHEST]]))
    };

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
            user-select: none; -webkit-user-select: none; transition: opacity 0.2s;
            box-sizing: border-box; max-height: calc(100vh - 16px); overflow-y: auto;
        }
        .mpx-graph-behind { opacity: 0.5; }
        .mpx-graph-menu > div { padding: 8px 14px; white-space: nowrap; }
        .mpx-graph-menu > [role] { display: flex; align-items: center; gap: 8px; cursor: pointer; outline: none; }
        .mpx-graph-menu > [role]::before { content: ''; width: 14px; font-size: 11px; }
        .mpx-graph-menu > [aria-checked="true"] { font-weight: 600; color: var(--color-main-bright); }
        .mpx-graph-menu > [aria-checked="true"]::before { content: '\\2714'; }
        .mpx-graph-menu > [role]:hover, .mpx-graph-menu > [role]:focus-visible, .mpx-graph-menu > [aria-expanded="true"] { background: var(--color-2); }
        .mpx-graph-menu > [aria-haspopup]::after { content: '\\203A'; margin-left: auto; font-size: 16px; line-height: 13px; }
        .mpx-graph-menu > [aria-disabled="true"] { opacity: 0.4; pointer-events: none; }
        .mpx-graph-menu > hr { margin: 4px 0; border: 0; border-top: 1px solid var(--color-2); }
        .mpx-graph-choices { display: flex; gap: 4px; margin-top: 6px; }
        .mpx-graph-choices button {
            flex: auto; width: auto; height: auto; min-width: 0; padding: 4px 7px; border-radius: 6px; font-size: 12px;
            background: var(--color-2); color: var(--color-5);
        }
        .mpx-graph-choices button[aria-pressed="true"] { background: var(--color-4); color: var(--color-main); font-weight: 600; }
        [aria-disabled="false"] > .mpx-graph-choices button:disabled { opacity: 0.4; }
        @media (min-width: 375px) {
            .mpx-graph-settings > div:not([role]) { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 14px; }
            .mpx-graph-settings .mpx-graph-choices { flex: none; width: 200px; margin: 0; }
        }

        /* As the tooltips of the page */
        .mpx-graph-tip {
            position: fixed; z-index: 1000; padding: 5px 25px; border: 2px solid var(--color-3); border-radius: 15px; box-sizing: border-box;
            background: var(--color-2); color: var(--color-text); font-size: 14px; text-align: center; white-space: nowrap;
            pointer-events: none; opacity: 0; transition: opacity 0.3s;
        }
        .mpx-graph-tip small { display: block; font-size: 11px; opacity: 0.6; }
        .mpx-graph-tip .mpx-graph-unsure { opacity: ${DOUBT_ALPHA}; }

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
    const options = {
        view: 'spectrum', fill: false, vivid: false, blur: false, levels: true, sides: false, percent: false, sound: true, vector: false, vectorFixed: false,
        channel: true, power: true, loudness: false, bandwidth: false,
        ...Object.assign({}, ...Object.values(SETTINGS).map(([, defaults]) => defaults)),
        ...Object.fromEntries(Object.entries(DRAGGED).map(([key, [value]]) => [key, value]))
    };
    try {
        const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY));
        const isUsable = (key, value) => {
            if (CHOICES[key]) return CHOICES[key][1].includes(value);
            return DRAGGED[key] ? Number.isFinite(value) && value >= DRAGGED[key][1] && value <= DRAGGED[key][2] : typeof value === 'boolean';
        };
        for (const key of Object.keys(options)) if (isUsable(key, saved?.[key])) options[key] = saved[key];
        if (saved?.scope === true) options.view = 'scope';  // From before there were four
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
    let hoverX = null, hoverY = null;
    let grip = null;                // What was pressed last, when it can be dragged

    let view = options.view;        // The one that is drawn, it fades out before the other comes
    let viewAlpha = 1;
    let pieces = [];                // The last snapshots, without the offset of the tuning
    let series = null, rate = 0;
    let noFine = false;             // The firmware of the tuner is too old for 7.6 ms
    let worker = null;
    let isBusy = false, isLate = false;
    let calculateAt = 0;
    let arrivedAt = 0, gap = 0;     // ms, of the snapshots
    let target = null;              // dB, the last picture
    let goal = null;                // Glides from picture to picture at an even speed
    let start = null, startedAt = 0;
    let shown = null;               // Follows the goal
    let grid = { first: 0, step: 1 };   // kHz, of the points
    let waves = [];
    let band = { high: 0, low: 0, highAt: 0, lowAt: 0 };
    let noWide = false;             // The firmware of the tuner is too old for the 600 kHz
    let isAm = false;               // Without the numbers in the corner, which are all for FM
    let rows = [];                  // Of the waterfall in dBf, the newest first
    let lastPowers = [];            // The last snapshots on this frequency
    let wideStock = [], wideGaps = [];
    let wideArrived = 0, wideAt = 0, widePace = WIDE_GAP;       // wideAt is the turn of the next one
    let wideTarget = null, wideStart = null, wideStartAt = 0;
    let wideNow = null, wideShown = null;       // Glides from picture to picture, and what follows it
    let wideGoal = null, wideRange = null;      // dBf, the scale
    let passband = null;            // kHz from the station
    const waterfall = document.createElement('canvas').getContext('2d');
    let paintedFor = '', paletteFor = '', palette = null;
    let vectors = [], vectorAt = 0, vectorGap = 250;    // The last snapshots of the vectorscope, ms between them
    let vectorReach = VECTOR_LEAST;     // kHz, of its circle
    const beam = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    let beamAt = 0;
    const meters = {};
    let power = null;
    let noise = null;
    let phase = null;               // Degrees, of RDS against the pilot
    let maxima = {}, maximaFor = '', maximaFrom = 0;
    let tip = null, tipFor = '', tipAt = 0;
    let vivid = { from: '' };
    let shortTerm = null, integrated = null;    // LKFS
    let numbers = {};
    let numbersAt = 0;
    const doubtUntil = {};
    let doubts = [];                // Why the levels may be wrong
    let ownDoubts = [];             // Pilot and RDS have their own limits
    let tunedTo = null, tunedAt = 0;
    let isChannelClear = false;     // ACI and CCI can be judged

    const spectrumGraphButton = () => document.querySelector('#spectrum-graph-button.active');

    // What the server sends: the graph with the levels, only the levels of the phone, or nothing
    function getRequest() {
        if (document.hidden) return '';
        if (isOpen) {
            const { view, sound, vector, length, scopeLength, wideWindow, wideWidth, loudness } = options;
            return JSON.stringify({ type: MESSAGE, value: { view: isWide(view) ? 'wide' : view, sound, vector, fine: length > 3, quick: scopeLength === 3, window: wideWindow, narrow: wideWidth === 'auto', loudness } });
        }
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
        pieces = [];
        current.onopen = () => { if (current === socket) connect(); };
        current.onmessage = ({ data }) => {
            if (current !== socket || !data.startsWith(`{"type":"${MESSAGE}"`)) return;
            const { value } = JSON.parse(data);
            if (value.view) current.close();    // Only the request itself came back, the server is still starting
            else receive(value);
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

    const isSound = (key) => SOUNDS.includes(key);
    const getNothing = (key) => (isSound(key) ? SILENCE : 0);

    function setMeter(key, value) {
        const now = performance.now();
        const meter = meters[key] ??= { value: getNothing(key), target: getNothing(key), held: -Infinity, heldAt: 0, highest: -Infinity };
        meter.on = Number.isFinite(value);
        if (!meter.on) return;
        meter.target = isSound(key) ? Math.max(value, meter.target) : value;
        meter.highest = Math.max(meter.highest, value);
        if (value >= meter.held) Object.assign(meter, { held: value, heldAt: now });
        if (value > LIMITS[key]?.yellow) meter.yellowUntil = now + LIMIT_TIME;
        if (value > LIMITS[key]?.red) meter.redUntil = now + LIMIT_TIME;
    }

    const getBytes = (text) => Float32Array.from(atob(text), (char) => char.charCodeAt(0) << 24 >> 24);

    // One calculation at a time, a slow phone then misses pictures
    function calculate() {
        if (!pieces.length || performance.now() < calculateAt) return;
        isLate = isBusy;
        if (isBusy) return;
        isBusy = true;
        worker ??= createWorker();
        worker.postMessage({ pieces: pieces.slice(-options.snapshots), rate, options });
    }

    function createWorker() {
        const created = new Worker('tef-module/mpx_spectrum.js');
        created.onmessage = ({ data: { points, ...place } }) => {
            isBusy = false;
            if (isLate) calculate();
            if (!pieces.length) return;
            shown ??= new Float32Array(points.length).fill(LOWEST_DB);
            if (shown.length !== points.length) shown = points.slice();
            start = goal?.length === points.length ? goal : points;
            startedAt = lastFrame;
            target = points;
            grid = place;
        };
        created.onerror = () => {
            created.terminate();
            worker = null;
            isBusy = false;
            calculateAt = performance.now() + RECONNECT_TIME;
        };
        return created;
    }

    function receive(value) {
        if (value.status) {
            status = value.status in STATUS || value.status in WIDE_STATUS ? value.status : '';
            target?.fill(LOWEST_DB);
            clearWide();
            pieces = [];
            waves = [];
            vectors = [];
            power = noise = phase = shortTerm = integrated = null;
            for (const meter of Object.values(meters)) meter.on = false;
            return;
        }
        status = '';
        if (value.samples) {
            const samples = getBytes(value.samples).map((sample) => sample - value.zero);
            if (value.series !== series || value.rate !== rate || samples.length !== pieces[0]?.length) pieces = [];
            ({ series, rate } = value);
            const now = performance.now(), passed = Math.min(now - arrivedAt, LONGEST_GAP);
            gap = pieces.length > 1 ? gap + (passed - gap) / 8 : pieces.length ? passed : 0;
            arrivedAt = now;
            pieces = [...pieces, samples].slice(-MOST_SNAPSHOTS);
            calculate();
            if (noFine !== Boolean(value.noFine)) {
                noFine = !noFine;
                updateMenu();
            }
        }
        if (value.scope) {
            const values = getBytes(value.scope);
            const now = performance.now(), high = Math.max(...values), low = Math.min(...values);
            if (high >= band.high) Object.assign(band, { high, highAt: now });
            if (low <= band.low) Object.assign(band, { low, lowAt: now });
            if (waves.length) waves.at(-1).until = now;
            waves = [...waves.filter(({ ms }) => ms === value.ms), { values, ms: value.ms, from: now }].slice(-1 - OLD_WAVES);
        }
        if (value.wide) addWide(value);
        if (value.vector) addVector(value);
        if (value.levels) {
            noWide = value.noWide === true;
            isAm = value.am === true;
            for (const key of ['pilot', 'peak', 'high', 'low', 'rds']) setMeter(key, value.levels[key]);
            for (const key of SOUNDS) if (value.levels[key] !== undefined) setMeter(key, value.levels[key]);
            power = value.levels.power ?? null;
            noise = value.levels.noise ?? null;
            phase = value.levels.phase ?? null;
            ({ shortTerm = null, integrated = null } = value.levels);
        }
    }

    const toPower = (db) => 10 ** (db / 10);
    const toDb = (power) => 10 * Math.log10(power);

    function clearWide() {
        rows = [];
        wideStock = [];
        wideTarget = wideStart = wideNow = wideShown = wideGoal = wideRange = passband = null;
    }

    const isSamePlace = (one, other) => one.khz === other?.khz && one.span === other.span;

    // After tuning the first one shows at once
    function addWide({ wide, khz, span = WIDE_SPAN }) {
        const now = performance.now(), value = { wide, khz, span };
        if (!isSamePlace(value, wideStock[0] ?? rows[0])) {
            wideStock = [];
            wideAt = now;
        } else wideGaps = [...wideGaps, Math.min(now - wideArrived, LONGEST_GAP)].slice(-WIDE_GAPS);
        wideArrived = now;
        wideStock = [...wideStock, value].slice(-WIDE_STOCK);
    }

    // One that waits evens out the times at which they come, and the delay stays the same
    function takeWide(now) {
        if (!wideStock.length || now < wideAt) return;
        showWide(wideStock.shift());
        const mean = wideGaps.length ? wideGaps.reduce((sum, ms) => sum + ms) / wideGaps.length : WIDE_GAP;
        widePace = mean * (!wideStock.length ? WIDE_SLOWER : wideStock.length > 1 ? WIDE_FASTER : 1);
        wideStartAt = now;
        wideAt = (now - wideAt < 2 * FRAME_TIME ? wideAt : now) + widePace;
    }

    function showWide({ wide, khz, span }) {
        const own = Float32Array.from(atob(wide), (char) => toPower(char.charCodeAt(0) / WIDE_BYTE_STEPS + WIDE_LOWEST));
        const isNew = !isSamePlace({ khz, span }, rows[0]);
        if (span !== rows[0]?.span) rows = [];
        lastPowers = [own, ...isNew ? [] : lastPowers].slice(0, MOST_SNAPSHOTS);
        const getMean = (count) => {
            const list = lastPowers.slice(0, count);
            return own.map((_, i) => list.reduce((sum, powers) => sum + powers[i], 0) / list.length);
        };
        rows = [{ khz, span, values: getMean(Math.min(WATERFALL_AVERAGE, options.wideSnapshots)).map(toDb), at: performance.now() }, ...rows].slice(0, WATERFALL_ROWS);
        const powers = getMean(WIDE_AVERAGE);
        wideTarget = getMean(options.wideSnapshots).map(toDb);
        if (isNew) wideNow = wideShown = wideTarget;
        wideStart = wideNow;

        // The noise is where most of the quiet parts are
        const groups = [];
        for (let i = 0; i < powers.length; i += WIDE_GROUP) groups.push(toDb(powers.slice(i, i + WIDE_GROUP).reduce((sum, power) => sum + power) / Math.min(WIDE_GROUP, powers.length - i)));
        const noise = groups.sort((a, b) => a - b)[Math.floor(groups.length / 5)];
        const low = noise - WIDE_MARGIN, high = Math.max(low + WIDE_RANGE, Math.max(...wideTarget) + WIDE_MARGIN);
        if (isNew) wideGoal = { low, high };
        if (Math.abs(low - wideGoal.low) > WIDE_CALM.low) wideGoal.low = low;
        if (high > wideGoal.high || high < wideGoal.high - WIDE_CALM.high) wideGoal.high = high;
        wideRange ??= getScale();
    }

    const getScaleKey = (end) => (isAm ? 'am' : 'fm') + end;

    // An end that was dragged stays, the other one is automatic
    function getScale() {
        const [fixedLow, fixedHigh] = ['Low', 'High'].map((end) => options[getScaleKey(end)]);
        const low = fixedLow ?? Math.min(wideGoal.low, (fixedHigh ?? Infinity) - WIDE_LEAST);
        return { low, high: Math.max(fixedHigh ?? wideGoal.high, low + WIDE_LEAST) };
    }

    // Up is the same in both channels, sideways the difference between them
    function addVector({ vector, highest }) {
        const now = performance.now(), passed = Math.min(now - vectorAt, LONGEST_GAP), values = getBytes(vector), points = [];
        vectorGap += (passed - vectorGap) / 8;
        vectorAt = now;
        const scale = highest / 127 * Math.SQRT1_2, last = values.length / 2 - 1;
        for (let i = 0; i <= last; i++) for (const shares of CURVE) {
            let left = 0, right = 0;
            shares.forEach((share, j) => {
                const k = 2 * Math.min(last, Math.max(0, i + j - 3));
                left += share * values[k];
                right += share * values[k + 1];
            });
            points.push([(right - left) * scale, (left + right) * scale]);
        }
        const reach = Math.max(...points.map(([x, y]) => Math.hypot(x, y)));
        vectors = [...vectors, { points, reach, from: now, time: vectorGap, drawn: 0 }].slice(-VECTOR_KEPT);
    }

    // After the level: CCI, ACI and the bandwidth that the chip uses now, -1 when the tuner has none
    const getSignal = () => String(window.parsedData?.sigRaw).split(',').slice(1).map((value) => (Number(value) >= 0 ? Number(value) : NaN));

    function readChannel() {
        const [cci, aci] = getSignal();
        setMeter('aci', aci);
        setMeter('cci', cci);
    }

    function colorChannel(now) {
        const { freq, sig } = window.parsedData ?? {};
        if (freq !== tunedTo) {
            tunedTo = freq;
            tunedAt = now;
        }
        isChannelClear = now - tunedAt >= TUNE_TIME && Number(sig) >= CHANNEL_SIGNAL - (isChannelClear ? CHANNEL_STAY.signal : 0);
        for (const [key, { yellow, red }] of Object.entries(CHANNEL_LIMITS)) {
            const meter = meters[key];
            if (!meter) continue;
            const { value, color } = meter;
            const isOver = (limit, stays) => Math.round(value) >= limit - (stays ? CHANNEL_STAY.share : 0);
            if (!isChannelClear) meter.color = null;
            else meter.color = isOver(red, color === RED) ? RED : isOver(yellow, color === RED || color === YELLOW) ? YELLOW : null;
        }
    }

    // The chip says 56 kHz with the filters below that, and always 3 or 4 on AM
    function getBandwidth() {
        const chosen = Number(window.parsedData?.bw) / 1000, [least, most] = isAm ? [0.1, 28] : [28, 56];
        return chosen >= least && chosen < most ? chosen : getSignal()[2];
    }

    // Glides to what the filter lets through now, and stays when that is not known for a moment
    function movePassband(passed) {
        const width = getBandwidth(), sides = (isAm && ONE_SIDE[window.parsedData?.demod]) || [-0.5, 0.5];
        if (!(width > 0)) return;
        const wanted = sides.map((side) => side * width);
        passband = passband?.map((khz, i) => follow(khz, wanted[i], passed, PASSBAND_MOVE, PASSBAND_MOVE)) ?? wanted;
    }

    function findDoubts(now) {
        const signal = Number(window.parsedData?.sig), isNarrow = getBandwidth() < LEAST_BANDWIDTH;
        const reasons = { Signal: signal < LEAST_SIGNAL, Noise: noise > MOST_NOISE, BW: isNarrow };
        const own = {
            pilot: signal < PILOT_SIGNAL || noise > PILOT_NOISE || isNarrow,
            rds: signal < LEAST_SIGNAL || noise > RDS_NOISE || isNarrow
        };
        for (const [name, isTrue] of Object.entries({ ...reasons, ...own })) if (isTrue) doubtUntil[name] = now + DOUBT_TIME;
        const isMeasured = !status && noise !== null;
        [doubts, ownDoubts] = [reasons, own].map((list) => Object.keys(list).filter((name) => isMeasured && now < doubtUntil[name]));
    }

    function isDoubtful(key) {
        if (key in CHANNEL_LIMITS) return !isChannelClear;
        return key === 'pilot' || key === 'rds' ? ownDoubts.includes(key) : doubts.length > 0;
    }

    const follow = (value, goal, passed, rise, fall) => value + (goal - value) * (1 - Math.exp(-passed / (goal > value ? rise : fall)));

    function move(now, passed) {
        findDoubts(now);
        for (const [key, meter] of Object.entries(meters)) {
            if (isSound(key)) meter.target = Math.max(SILENCE, meter.target - SOUND_FALL * passed / 1000);
            if (!meter.on) meter.target = getNothing(key);
            meter.value = follow(meter.value, meter.target, passed, BAR_RISE, isSound(key) ? BAR_RISE : BAR_FALL);
            if (now - meter.heldAt > PEAK_HOLD || !meter.on) meter.held = meter.on ? meter.target : -Infinity;
        }
        colorChannel(now);
        if (now - numbersAt < NUMBER_TIME) return;
        numbersAt = now;
        numbers = { power, phase, shortTerm, integrated, bandwidth: getBandwidth() };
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
        keepMaxima(now);
        showPhoneRow();
    }

    // Since tuning. Doubtful ones only count as long as there is nothing better
    function keepMaxima(now) {
        const { freq, ant } = window.parsedData ?? {}, place = `${freq} ${ant}`;
        if (place !== maximaFor) [maxima, maximaFor, maximaFrom] = [{}, place, now + TUNE_TIME];
        if (now < maximaFrom) return;
        for (const key of ['pilot', 'peak', 'high', 'low', 'rds']) {
            if (!Number.isFinite(numbers[key])) continue;
            const max = maxima[key] ??= { sure: -Infinity, doubtful: -Infinity, waiting: [] };
            if (isDoubtful(key)) {
                max.doubtful = Math.max(max.doubtful, numbers[key]);
                max.waiting = [];
            } else {
                max.waiting.push(numbers[key]);
                if (max.waiting.length > MAX_WAIT) max.sure = Math.max(max.sure, max.waiting.shift());
            }
        }
    }

    const getNumber = (key, digits, unit = '', scale = 1) => (Number.isFinite(numbers[key]) ? (numbers[key] * scale).toFixed(digits).replace(/^-(?=[0.]+$)/, '') + unit : '--');

    const getVectorRadius = () => canvas.clientHeight / 2 - VECTOR_EDGE;

    // What fits: the most important ones first
    function getLayout(width) {
        const layout = { left: EDGE.left, right: width - EDGE.right, groups: [] };
        for (const key of ['levels', 'vector', 'sound', 'channel']) {
            const square = 2 * getVectorRadius() + (options.vectorFixed ? 28 : 10);
            const { side, width: size = square, bars, least = LEAST_WIDTH } = GROUPS[key === 'levels' && options.sides ? 'sides' : key];
            if (!options[key] || (key === 'levels' && phoneRow?.offsetParent)) continue;
            if (layout.right - layout.left - size < least) continue;
            if (side === 'right') layout.right -= size;
            const x = side === 'left' ? layout.left - EDGE.left : layout.right + EDGE.right;
            if (side === 'left') layout.left += size;
            layout.groups.push({ key, x, size, bars });
        }
        return layout;
    }

    function drawBar(bar, x, bottom, color, now) {
        const { key, name, pair = 0, lowest = 0, highest, digits, unit = '' } = bar;
        const meter = meters[key], limits = LIMITS[key], doubtful = isDoubtful(key);
        const inPercent = options.percent && Boolean(bar.percents);
        const ticks = bar.ticks && inPercent ? bar.percents : bar.ticks;
        const getY = (value) => bottom - Math.min(1, Math.max(0, (value - lowest) / (highest - lowest))) * (bottom - BAR_TOP);
        const fill = (to, style) => {
            const y = getY(to), size = bottom - y;
            if (size < 0.5) return;
            ctx.fillStyle = style;
            ctx.fillRect(x - BAR_WIDTH / 2, y, BAR_WIDTH, size);
        };
        const getColor = (normal, value, { redUntil, yellowUntil } = {}) => {
            if (doubtful) return GREY;
            if (!limits) return color(normal);
            if (value > limits.red || now < redUntil) return RED;
            return value > limits.yellow || now < yellowUntil ? YELLOW : color(normal);
        };

        ctx.save();
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x - BAR_WIDTH / 2, BAR_TOP, BAR_WIDTH, bottom - BAR_TOP, 2);
        else ctx.rect(x - BAR_WIDTH / 2, BAR_TOP, BAR_WIDTH, bottom - BAR_TOP);
        ctx.clip();
        fill(highest, color('--color-2-transparent'));
        if (meter) {
            fill(meter.value, meter.color ?? getColor('--color-4', meter.value, meter));
            if (bar.hold && meter.held > lowest) {
                ctx.fillStyle = getColor('--color-5', meter.held);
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

    // Like the tube of an oscilloscope: the beam draws a snapshot until the next one comes, then it only fades
    function moveBeam(radius, scale, style, now) {
        const ratio = window.devicePixelRatio || 1, size = Math.round(2 * radius * ratio);
        if (beam.canvas.width !== size) beam.canvas.width = beam.canvas.height = size;
        if (now - beamAt >= BEAM_STEP) {
            const image = beam.getImageData(0, 0, size, size), { data } = image;
            const share = Math.exp((beamAt - now) / Math.max(VECTOR_FADE, 2 * vectorGap));
            // Without the 1 the rounding leaves a shadow
            for (let i = 3; i < data.length; i += 4) data[i] = data[i] * share - 1;
            beam.putImageData(image, 0, 0);
            beamAt = now;
        }
        beam.setTransform(ratio, 0, 0, ratio, size / 2, size / 2);
        beam.strokeStyle = style;
        beam.lineJoin = 'round';
        for (const vector of vectors) {
            const { points, from, time } = vector, end = Math.min(points.length - 1, Math.floor((now - from) / time * points.length));
            while (vector.drawn < end) {
                const next = Math.min(end, vector.drawn + BEAM_PIECE), line = new Path2D();
                let length = 0;
                for (let i = vector.drawn; i <= next; i++) {
                    const [x, y] = points[i];
                    line.lineTo(x * scale, -y * scale);
                    if (i > vector.drawn) length += Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) * scale;
                }
                const light = BEAM_SLOW / (BEAM_SLOW + length / (next - vector.drawn));
                for (const [width, alpha] of BEAM_WIDTHS) {
                    beam.lineWidth = width;
                    beam.globalAlpha = alpha * light;
                    beam.stroke(line);
                }
                vector.drawn = next;
            }
        }
    }

    // A channel alone is on its own diagonal. With the fixed scale the marks are where one of them has that level
    function drawVector(x, color, now, passed) {
        const radius = getVectorRadius(), middle = radius + VECTOR_EDGE, side = radius * Math.SQRT1_2;
        const top = radius * 0.95, isFixed = options.vectorFixed;
        ctx.save();
        ctx.fillStyle = color('--color-5');
        ctx.font = '10px "Titillium Web", sans-serif';
        ctx.strokeStyle = color('--color-3-transparent');
        ctx.globalAlpha = 0.6;
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (!isFixed) ctx.arc(x, middle, radius, 0, 2 * Math.PI);
        for (const [dx, dy] of isFixed ? [[top / 2, top / 2], [top / 2, -top / 2], [0, top], [top, 0]] : [[side, side], [side, -side], [0, radius], [radius, 0]]) {
            ctx.moveTo(x - dx, middle - dy);
            ctx.lineTo(x + dx, middle + dy);
        }
        for (const db of isFixed ? VECTOR_MARKS : []) {
            const size = top * 10 ** (db / 20);
            [[0, -1], [1, 0], [0, 1], [-1, 0], [0, -1]].forEach(([dx, dy], i) => ctx[i ? 'lineTo' : 'moveTo'](x + dx * size, middle + dy * size));
        }
        ctx.stroke();
        ctx.textAlign = 'left';
        if (isFixed) for (const db of VECTOR_MARKS) ctx.fillText(db, x + radius + 4, middle - top * 10 ** (db / 20) + 4);
        ctx.textAlign = 'center';
        for (const [name, way] of [['L', -1], ['R', 1]]) ctx.fillText(name, x + way * (side + 9), middle - side - 2);

        const reach = Math.max(VECTOR_LEAST, ...vectors.filter(({ from }) => now - from < BAND_HOLD).map((vector) => vector.reach));
        vectorReach = follow(vectorReach, reach, passed, BAR_RISE, BAND_HOLD);
        const doubtful = isDoubtful('vector');
        moveBeam(radius, top / (isFixed ? VECTOR_TOP : vectorReach), doubtful ? GREY : color('--color-4'), now);
        // The second time only makes the strong parts brighter than the theme
        for (const [mode, alpha] of [['source-over', 1], ['lighter', doubtful ? 0 : 0.6]]) {
            ctx.globalCompositeOperation = mode;
            ctx.globalAlpha = alpha;
            ctx.drawImage(beam.canvas, x - radius, middle - radius, 2 * radius, 2 * radius);
        }
        ctx.restore();
        drawCorners(x, radius + 4, color);
    }

    // The height and the width of the vectorscope as numbers, in the corners below it
    function drawCorners(x, side, color) {
        const bottom = canvas.clientHeight - 6;
        for (const [key, way] of [['sum', -1], ['diff', 1]]) {
            const value = numbers[key], doubtful = isDoubtful(key);
            ctx.save();
            ctx.textAlign = way < 0 ? 'left' : 'right';
            ctx.fillStyle = color('--color-5');
            ctx.font = '12px "Titillium Web", sans-serif';
            ctx.fillText(key.toUpperCase(), x + way * side, bottom);
            ctx.font = '11px "Titillium Web", sans-serif';
            if (doubtful) ctx.globalAlpha = DOUBT_ALPHA;
            else if (value > SOUND_LIMITS.yellow) ctx.fillStyle = value > SOUND_LIMITS.red ? RED : YELLOW;
            ctx.fillText(value > SILENCE ? getNumber(key, value > -9.95 ? 1 : 0) : '--', x + way * side, bottom - 12);
            ctx.restore();
        }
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
        const getX = (khz) => left + khz / options.maxKhz * (right - left);
        const getY = (db) => EDGE.top + Math.min(1, Math.max(0, db / options.floor)) * (bottom - EDGE.top);
        const lines = [];
        for (let db = 0; db > options.floor; db -= DB_STEP) lines.push(db);
        drawLines([...lines, options.floor], { left, right }, getY, color);
        ctx.textAlign = 'center';
        const isNarrow = right - left < 400;
        for (const [khz, name, short] of MARKERS) ctx.fillText(isNarrow ? short : name, getX(khz), height - 6);

        if (shown) drawCurve(shown, (i) => getX(grid.first + i * grid.step), getY, { left, right }, bottom, color);
        if (status) return;
        drawMarks(MARKERS.map(([khz]) => getX(khz)), bottom, color);
        if (shown) drawHover(shown, (x) => ((x - left) / (right - left) * options.maxKhz - grid.first) / grid.step, getY, { left, right }, color, (i, db) => `${(grid.first + i * grid.step).toFixed(1)} kHz (${db.toFixed(1)} dB)`);
    }

    function drawCurve(values, getX, getY, { left, right }, bottom, color) {
        const line = new Path2D();
        values.forEach((value, i) => line.lineTo(getX(i), getY(value)));
        const area = new Path2D(line);
        area.lineTo(getX(values.length - 1), bottom);
        area.lineTo(getX(0), bottom);
        ctx.save();
        ctx.beginPath();
        ctx.rect(left - 1, 0, right - left + 2, bottom + 1);
        ctx.clip();
        ctx.fillStyle = color(options.fill ? '--color-4-transparent' : '--color-1-transparent');
        ctx.fill(area);
        ctx.strokeStyle = color('--color-4');
        ctx.lineWidth = 1.5;
        ctx.lineJoin = 'round';
        ctx.stroke(line);
        ctx.restore();
    }

    function drawMarks(places, bottom, color) {
        ctx.save();
        ctx.globalAlpha *= 0.5;
        ctx.strokeStyle = color('--color-5');
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        for (const x of places) {
            ctx.beginPath();
            ctx.moveTo(x, EDGE.top);
            ctx.lineTo(x, bottom);
            ctx.stroke();
        }
        ctx.restore();
    }

    const getWideEnd = (bottom) => (view === 'waterfall' ? Math.round(EDGE.top + (bottom - EDGE.top) * options.waterfallTop) : bottom);

    // The 600 or 40 kHz around the station, with their last snapshots below it
    function drawWide({ left, right }, bottom, height, color, passed) {
        const hasWaterfall = view === 'waterfall', end = getWideEnd(bottom);
        if (!rows.length) return;
        const goal = getScale();
        for (const key of ['low', 'high']) wideRange[key] = follow(wideRange[key], goal[key], passed, WIDE_MOVE, WIDE_MOVE);
        const { low, high } = wideRange, { khz: middle, span } = rows[0], isFine = span < WIDE_SPAN;
        const tuned = middle + (Number(window.parsedData?.fine) || 0) / 1000;
        const getY = (db) => end - Math.min(1, Math.max(0, (db - low) / (high - low))) * (end - EDGE.top);
        const getX = (khz) => left + (khz - middle + span) / (2 * span) * (right - left);

        movePassband(passed);
        if (passband) {
            const [from, to] = passband.map((khz) => getX(tuned + khz));
            ctx.save();
            ctx.globalAlpha *= PASSBAND_ALPHA;
            ctx.fillStyle = color('--color-4');
            ctx.fillRect(from, EDGE.top, to - from, end - EDGE.top);
            ctx.restore();
        }

        const [unit, more] = WIDE_UNITS[localStorage.getItem('signalUnit')] ?? ['dBf', 0];
        const getLines = (step) => {
            const first = Math.ceil((low + more + 1) / step) * step;
            return Array.from({ length: Math.max(0, Math.ceil((high + more - 1 - first) / step)) }, (_, i) => first + i * step);
        };
        const [, ...steps] = WIDE_STEPS.find(([range]) => high - low < range);
        const step = steps.find((db) => db / (high - low) * (end - EDGE.top) >= WIDE_LINE_GAP) ?? steps.at(-1), lines = getLines(step);
        drawLines(lines.length ? lines : getLines(step / 2), { left, right }, (db) => getY(db - more), color);
        ctx.fillText(unit, right + 10, height - 6);

        const sizes = isFine ? FINE_LABELS : WIDE_LABELS, size = sizes.find((khz) => (right - left) * khz / (2 * span) >= WIDE_LABEL_GAP) ?? sizes.at(-1);
        ctx.textAlign = 'center';
        for (let khz = Math.ceil(Math.max(0, middle - span) / size) * size; khz <= middle + span; khz += size) {
            const text = (khz / 1000).toFixed(size < 10 ? 3 : isFine ? 2 : 1), x = getX(khz), half = ctx.measureText(text).width / 2;
            if (x - half < left || x + half > right) continue;
            ctx.fillText(text, x, height - 6);
            ctx.beginPath();
            ctx.moveTo(x, EDGE.top);
            ctx.lineTo(x, end);
            ctx.stroke();
        }
        if (hasWaterfall) drawWaterfall(left, end + 1, right - left, bottom - end - 1, color);
        drawCurve(wideShown, (i) => left + i / (wideShown.length - 1) * (right - left), getY, { left, right }, end, color);
        drawMarks([getX(tuned)], end, color);
        drawHover(wideShown, (x) => (x - left) / (right - left) * (wideShown.length - 1), getY, { left, right }, color, (i, db) => `${((middle - span + i * 2 * span / (wideShown.length - 1)) / 1000).toFixed(isFine ? 4 : 3)} MHz (${(db + more).toFixed(1)} ${unit})`);
    }

    // A pixel for a snapshot. After tuning the older ones move to where they belong now
    function drawWaterfall(left, top, width, height, color) {
        const count = Math.min(rows.length, Math.floor(height)), columns = rows[0].values.length, step = 2 * rows[0].span / (columns - 1), noise = wideRange.low + WIDE_MARGIN + WATERFALL_NOISE;
        const colors = getPalette(color), scale = (colors.length - 1) / (wideRange.high - noise);
        const wanted = [rows[0].at, count, noise.toFixed(1), scale.toFixed(2), paletteFor].join();
        if (wanted !== paintedFor) {
            paintedFor = wanted;
            [waterfall.canvas.width, waterfall.canvas.height] = [columns, count];
            const image = waterfall.createImageData(columns, count), pixels = new Uint32Array(image.data.buffer);
            rows.slice(0, count).forEach(({ khz, values }, y) => {
                const shift = Math.round((rows[0].khz - khz) / step);
                for (let x = Math.max(0, -shift); x < Math.min(columns, columns - shift); x++) {
                    pixels[y * columns + x] = colors[Math.min(colors.length - 1, Math.max(0, Math.round((values[x + shift] - noise) * scale)))];
                }
            });
            waterfall.putImageData(image, 0, 0);
        }
        ctx.drawImage(waterfall.canvas, left, top, width, count);
    }

    // From nothing to the color of the theme, and on to white. On a light background to black
    function getPalette(color) {
        const names = [color('--color-main'), color('--color-4')], from = names.join();
        if (from === paletteFor) return palette;
        paletteFor = from;
        const [background, accent] = names.map(toRgb), end = getLight(background) < 128 ? 255 : 0;
        palette = Uint32Array.from({ length: 256 }, (_, i) => {
            const share = i / 255, more = Math.max(0, (share - WATERFALL_FULL) / (1 - WATERFALL_FULL));
            const [red, green, blue] = accent.map((value) => Math.round(value + (end - value) * more * 0.9));
            return Math.round(Math.min(1, share / WATERFALL_FULL) * 255) << 24 | blue << 16 | green << 8 | red;
        });
        return palette;
    }

    // The place under the mouse with the highest level near it
    function drawHover(values, toPoint, getY, { left, right }, color, getText) {
        if (hoverX === null || hoverX < left || hoverX > right) return;
        const getPoint = (x) => Math.min(values.length - 1, Math.max(0, Math.round(toPoint(Math.min(x, right)))));
        const db = Math.max(...values.slice(getPoint(hoverX - HOVER_REACH), getPoint(hoverX + HOVER_REACH) + 1));
        const x = hoverX, y = getY(db);
        ctx.fillStyle = color('--color-text');
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, 2 * Math.PI);
        ctx.fill();

        const text = getText(toPoint(hoverX), db);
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
        const ms = waves.at(-1)?.ms ?? SCOPE_LENGTHS[options.scopeLength];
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
        const alpha = ctx.globalAlpha, [fadeIn, fadeOut] = SCOPE_DECAYS[options.scopeDecay];
        for (const { values, from, until = now } of waves) {
            ctx.globalAlpha = alpha * (1 - Math.exp(-Math.max(0, now - from) / fadeIn)) * Math.exp(-Math.max(0, now - until) / fadeOut);
            if (ctx.globalAlpha < 0.02) continue;
            const line = new Path2D();
            values.forEach((khz, i) => line.lineTo(left + (i + 0.5) / values.length * (right - left), getY(khz)));
            ctx.stroke(line);
        }
        ctx.restore();
    }

    // One below the other in the corner
    function drawCorner({ left, right }, color) {
        const rows = [], isNarrow = right - left < 400;
        if (options.power) rows.push(['Power', `${Number.isFinite(numbers.power) && numbers.power >= 0 ? '+' : ''}${getNumber('power', 1)}`, 'dBr']);
        if (options.loudness) rows.push([isNarrow ? 'S' : 'Short-term', getNumber('shortTerm', 1), 'LKFS'], [isNarrow ? 'I' : 'Integrated', getNumber('integrated', 1), 'LKFS']);
        if (options.bandwidth) rows.push(['BW', getNumber('bandwidth', 0), 'kHz']);
        ctx.textAlign = 'right';
        ctx.fillStyle = color('--color-5');
        ctx.font = '12px "Titillium Web", sans-serif';
        const end = right - (options.loudness ? 11 + ctx.measureText('LKFS').width : 31);
        rows.forEach(([name, value, unit], i) => {
            const y = EDGE.top + 9 + i * CORNER_ROW;
            ctx.font = '12px "Titillium Web", sans-serif';
            ctx.fillText(unit, right - 6, y);
            ctx.font = '600 16px "Titillium Web", sans-serif';
            ctx.save();
            if (name !== 'BW' && doubts.length) ctx.globalAlpha *= DOUBT_ALPHA;
            ctx.fillText(value, end, y);
            ctx.restore();
            const size = ctx.measureText(value).width;
            ctx.font = '12px "Titillium Web", sans-serif';
            ctx.fillText(name, end - 6 - size, y);
        });
        if (options.levels || options.sound || options.vector || options.power || options.loudness || phoneRow?.offsetParent) drawDoubts(right - 6, EDGE.top + 9 + rows.length * CORNER_ROW);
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

    // The bar under the mouse, or both that share a name, or the vectorscope
    function getHovered() {
        if (hoverX === null || menu) return null;
        const group = getLayout(canvas.clientWidth).groups.find(({ x, size }) => hoverX >= x && hoverX < x + size);
        if (group?.key === 'vector') return { name: 'vector', x: group.x + 5 + getVectorRadius() };
        if (group?.key !== 'levels') return null;
        const getWay = ({ at }) => Math.abs(group.x + at - hoverX);
        const nearest = group.bars.reduce((best, bar) => (getWay(bar) < getWay(best) ? bar : best));
        const bars = nearest.pair ? group.bars.filter(({ pair }) => pair) : [nearest];
        return { name: bars[0].key, bars, x: group.x + (bars[0].at + bars.at(-1).at) / 2 };
    }

    function getTipText({ name: hovered, bars }) {
        if (hovered === 'vector') return VECTOR_TIPS[options.vectorFixed ? 'fixed' : 'automatic'].map((text, i) => (i ? `<small>${text}</small>` : text)).join('');
        const getRow = (name, text, isUnsure) => `<div${isUnsure ? ' class="mpx-graph-unsure"' : ''}>${name}: ${text}</div>`;
        const rows = bars.map(({ key, pair, digits }) => {
            const { sure = -Infinity, doubtful = -Infinity, waiting = [] } = maxima[key] ?? {};
            const best = Math.max(sure, ...waiting), value = best > -Infinity ? best : doubtful;
            const text = options.percent ? `${(value / FULL_KHZ * 100).toFixed(1)}%` : `${value.toFixed(digits)} kHz`;
            return getRow(pair ? `Max ${pair > 0 ? '+' : '-'}` : 'Max', value > -Infinity ? text : '--', best === -Infinity);
        });
        if (bars[0].key === 'rds') {
            rows.push(getRow('Phase', `${numbers.phase > 0 ? '+' : ''}${getNumber('phase', 1, '\u00B0')}`, isDoubtful('rds')));
            rows.push('<small>EN 50067: 0\u00B0 or 90\u00B0, \u00B110\u00B0</small>');
        }
        return rows.join('');
    }

    function hideTip() {
        const old = tip;
        tip = null;
        tipFor = '';
        if (!old) return;
        old.style.opacity = 0;
        setTimeout(() => old.remove(), TIP_DELAY);
    }

    function showTip(now) {
        const hovered = getHovered(), name = hovered?.name ?? '';
        if (name !== tipFor) {
            hideTip();
            tipFor = name;
            tipAt = now;
        }
        if (!name || now - tipAt < TIP_DELAY) return;
        if (!tip) {
            tip = document.createElement('div');
            tip.className = 'mpx-graph-tip';
            document.body.appendChild(tip);
        }
        const text = getTipText(hovered), { left, top } = canvas.getBoundingClientRect();
        if (tip.dataset.text !== text) tip.innerHTML = tip.dataset.text = text;
        const { width, height } = tip.getBoundingClientRect();
        tip.style.left = `${Math.max(8, left + hovered.x - width / 2)}px`;
        tip.style.top = `${Math.max(8, top - height)}px`;
        tip.style.opacity = 1;
    }

    const getLight = ([red, green, blue]) => 0.3 * red + 0.59 * green + 0.11 * blue;

    function toRgb(name) {
        const context = document.createElement('canvas').getContext('2d');
        context.fillStyle = name;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }

    // The accent of the theme at its brightest and more saturated. A dark one on a light background is already strong
    function getVivid(...names) {
        const [background, accent] = names.map(toRgb);
        const isDark = getLight(accent) <= getLight(background);
        const top = Math.max(...accent), grey = Math.min(...accent) / 2;
        const strong = isDark ? accent : accent.map((value) => Math.round((value - grey) / (top - grey) * 255));
        const text = isDark ? accent : strong.map((value) => Math.round(value + (255 - value) * TEXT_WHITE));
        return { '--color-4': `rgb(${strong})`, '--color-4-transparent': `rgba(${strong}, 0.6)`, '--color-5': `rgb(${text})` };
    }

    function getColors() {
        const theme = getComputedStyle(document.documentElement);
        const get = (name) => theme.getPropertyValue(name).trim();
        if (!options.vivid) return get;
        const names = [get('--color-main'), get('--color-main-bright')], from = names.join();
        if (from !== vivid.from) vivid = { from, ...getVivid(...names) };
        return (name) => vivid[name] ?? get(name);
    }

    function draw(now, passed) {
        const width = canvas.clientWidth, height = canvas.clientHeight, ratio = window.devicePixelRatio || 1;
        const pixels = [Math.round(width * ratio), Math.round(height * ratio)];
        if (canvas.width !== pixels[0] || canvas.height !== pixels[1]) [canvas.width, canvas.height] = pixels;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const color = getColors();
        const bottom = height - EDGE.bottom, layout = getLayout(width);
        for (const { key, x, size, bars } of layout.groups) {
            for (const bar of bars) drawBar(bar, x + bar.at, bottom, color, now);
            if (key === 'vector') drawVector(x + 5 + getVectorRadius(), color, now, passed);
        }

        if (view !== options.view) {
            viewAlpha -= passed / VIEW_FADE_TIME;
            if (viewAlpha <= 0) view = options.view;
        } else {
            viewAlpha += passed / VIEW_FADE_TIME;
        }
        viewAlpha = Math.min(1, Math.max(0, viewAlpha));
        ctx.save();
        ctx.globalAlpha = viewAlpha;
        if (isWide(view)) drawWide(layout, bottom, height, color, passed);
        else if (view === 'scope') drawScope(layout, bottom, height, color, now, passed);
        else drawSpectrum(layout, bottom, height, color);
        ctx.restore();

        const text = isWide(view) ? WIDE_STATUS[status || (noWide ? 'old' : '')] : STATUS[status];
        if (text) {
            ctx.textAlign = 'center';
            ctx.font = '16px "Titillium Web", sans-serif';
            ctx.fillStyle = color('--color-5');
            ctx.fillText(text, (layout.left + layout.right) / 2, (EDGE.top + bottom) / 2 + (view === 'scope' ? -8 : 5));
        }
        if (!status && !isAm) drawCorner(layout, color);
    }

    // A hidden tab gets no frames
    function animate(now) {
        if (!canvas.offsetParent) return;
        requestAnimationFrame(animate);
        const passed = now - lastFrame;
        if (passed < FRAME_TIME - 5) return;
        lastFrame = now;
        if (shown) {
            const [rise, fall] = DECAYS[options.decay];
            const share = gap ? Math.min(1, (now - startedAt) / (gap * GLIDE)) : 1;
            goal = target.map((db, i) => start[i] + (db - start[i]) * share);
            shown = shown.map((db, i) => follow(db, goal[i], passed, rise, fall));
        }
        takeWide(now);
        if (wideShown) {
            const [rise, fall] = DECAYS[options.wideDecay];
            const share = Math.min(1, (now - wideStartAt) / (widePace * GLIDE));
            wideNow = wideTarget.map((db, i) => wideStart[i] + (db - wideStart[i]) * share);
            wideShown = wideShown.map((db, i) => follow(db, wideNow[i], passed, rise, fall));
        }
        if (options.channel) readChannel();
        move(now, Math.min(passed, 1000));
        draw(now, Math.min(passed, 1000));
        if (!grip?.isHeld) canvas.style.cursor = hoverX !== null && getGrip(hoverX, hoverY, GRIP_REACH.mouse) ? 'ns-resize' : '';
        showTip(now);
    }

    function showPhoneRow() {
        if (!phoneRow?.offsetParent) return;
        const color = options.vivid ? getColors() : () => '';
        phoneRow.classList.toggle('mpx-phone-doubt', doubts.length > 0);
        phoneRow.style.color = color('--color-5');
        PHONE_BARS.forEach(([key, , highest, digits], i) => {
            const part = phoneRow.children[i], number = getNumber(key, digits), doubtful = isDoubtful(key);
            const bar = part.querySelector('.mpx-phone-bar div').style;
            part.querySelector('span').textContent = number;
            part.querySelector('.mpx-phone-value').style.opacity = doubtful ? DOUBT_ALPHA : '';
            part.querySelector('span + span').textContent = number === '--' ? '' : 'kHz';
            bar.width = `${Math.min(1, (numbers[key] || 0) / highest) * 100}%`;
            bar.backgroundColor = doubtful ? GREY : color('--color-4');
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
            view = options.view;
            requestAnimationFrame(animate);
        }
        connect();
    }

    function close() {
        if (!isOpen) return;
        isOpen = false;
        hoverX = null;
        hideTip();
        // While everything else is still invisible, or the signal graph shows in between
        if (wasSpectrumGraph && !spectrumGraphButton() && container.offsetParent) document.getElementById('spectrum-graph-button')?.click();
        for (const element of [button, phoneRow]) element?.classList.remove('active');
        container.classList.remove('mpx-graph-open');
        fadeTimer = setTimeout(() => {
            container.classList.remove('mpx-graph-fade', 'mpx-graph-phone');
            target = goal = shown = null;
            clearWide();
            pieces = [];
            waves = [];
            vectors = [];
            band.high = band.low = 0;
            status = maximaFor = '';
        }, FADE_TIME);
        connect();
    }

    const toggle = () => (isOpen ? close() : open());

    function setOption(key, value) {
        if (key === 'view' && !isWide(options.view)) clearWide();
        options[key] = value;
        try {
            localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
        } catch {}
        if (key === 'view') [waves, pieces] = [[], []];
        canvas.classList.toggle('mpx-graph-blur', options.blur);
        connect();
        calculate();
        updateMenu();
    }

    function closeMenu() {
        menu?.forEach((element) => element.remove());
        menu = null;
    }

    const getSettings = () => SETTINGS[isWide(options.view) ? 'wide' : options.view];
    const getSettingsItem = () => menu[1].querySelector('[aria-haspopup]');

    function updateMenu() {
        if (!menu) return;
        const item = getSettingsItem(), [name] = getSettings();
        if (item.textContent !== name) {
            if (menu.length > 2) closeSettings();
            item.textContent = name;
        }
        for (const element of menu.flatMap((list) => [...list.querySelectorAll('[data-key]')])) {
            const { key, value } = element.dataset;
            const isOff = SHARP_ONLY.includes(key) && options.method !== 'sharp';
            if (value) {
                element.setAttribute('aria-pressed', String(options[key]) === value);
                element.disabled = isOff || (noFine && key === 'length' && value !== '3');
            } else {
                if (element.hasAttribute('role')) element.setAttribute('aria-checked', options[key]);
                element.setAttribute('aria-disabled', isOff);
            }
        }
    }

    function createList(close) {
        const list = document.createElement('div');
        list.className = 'mpx-graph-menu';
        list.tabIndex = -1;
        list.setAttribute('role', 'menu');
        list.addEventListener('contextmenu', (event) => event.preventDefault());
        list.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') close();
            if (['Enter', ' '].includes(event.key) && event.target.matches('[role^=menuitem]:not([aria-disabled=true])')) event.target.click();
            event.stopPropagation();
        });
        return list;
    }

    function addItem(list, name, key, onClick) {
        const item = document.createElement('div');
        item.setAttribute('role', key ? 'menuitemcheckbox' : 'menuitem');
        if (key) item.dataset.key = key;
        item.tabIndex = 0;
        item.textContent = name;
        item.addEventListener('click', onClick);
        list.appendChild(item);
        return item;
    }

    function addChoices(list, key) {
        const [name, values, texts = values] = CHOICES[key];
        const row = document.createElement('div');
        row.dataset.key = key;
        row.textContent = name;
        const choices = document.createElement('div');
        choices.className = 'mpx-graph-choices';
        for (const value of values) {
            const choice = document.createElement('button');
            choice.dataset.key = key;
            choice.dataset.value = value;
            choice.textContent = String(texts[values.indexOf(value)]).replace(/^[a-z]/, (letter) => letter.toUpperCase());
            choice.addEventListener('click', () => setOption(key, value));
            choices.appendChild(choice);
        }
        row.appendChild(choices);
        list.appendChild(row);
    }

    function placeList(list, x, y) {
        const { width, height } = list.getBoundingClientRect();
        list.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
        list.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
        list.focus();
    }

    function closeSettings() {
        const main = menu[1], item = getSettingsItem();
        menu.pop().remove();
        main.classList.remove('mpx-graph-behind');
        main.style.visibility = '';
        item.setAttribute('aria-expanded', false);
        item.focus();
    }

    // Beside the menu. Without room for that it takes its place, at the bottom so that the graph stays visible
    function openSettings() {
        if (menu.length > 2) {
            closeSettings();
            return;
        }
        const main = menu[1], item = getSettingsItem(), defaults = Object.entries(getSettings()[1]);
        const list = createList(closeSettings);
        list.classList.add('mpx-graph-settings');
        for (const [key] of defaults) {
            if (CHOICES[key]) addChoices(list, key);
            else addItem(list, 'Reduce Noise', key, () => setOption(key, !options[key]));
        }
        list.appendChild(document.createElement('hr'));
        addItem(list, 'Default', null, () => { for (const [key, value] of defaults) setOption(key, value); });
        document.body.append(list);
        menu.push(list);
        updateMenu();
        main.classList.add('mpx-graph-behind');
        item.setAttribute('aria-expanded', true);

        const { left, right } = main.getBoundingClientRect(), { width } = list.getBoundingClientRect();
        const x = right + width + 10 <= window.innerWidth ? right + 2 : left - width - 2;
        if (x < 8) main.style.visibility = 'hidden';
        placeList(list, x, x < 8 ? window.innerHeight : item.getBoundingClientRect().top - 5);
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

        const list = createList(closeMenu);
        for (const entry of MENU) {
            if (!entry) {
                list.appendChild(document.createElement('hr'));
                continue;
            }
            const [key, name] = entry;
            if (CHOICES[key]) {
                addChoices(list, key);
                continue;
            }
            if (['levels', 'sides'].includes(key) && phoneRow?.offsetParent) continue;
            addItem(list, name, key, () => {
                setOption(key, !options[key]);
                if (key === 'sides' && options.sides) setOption('levels', true);
            });
        }
        const item = addItem(list, '', null, openSettings);
        item.setAttribute('aria-haspopup', 'menu');
        item.setAttribute('aria-expanded', false);

        document.body.append(backdrop, list);
        menu = [backdrop, list];
        updateMenu();
        placeList(list, x, y);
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

    const getPlace = ({ clientX, clientY }) => {
        const { left, top } = canvas.getBoundingClientRect();
        return [clientX - left, clientY - top];
    };

    // The line between spectrum and waterfall, or the upper or lower half of the dB scale
    function getGrip(x, y, reach) {
        if (!isWide(view) || !wideRange) return null;
        const { left, right } = getLayout(canvas.clientWidth), end = getWideEnd(canvas.clientHeight - EDGE.bottom);
        if (view === 'waterfall' && x >= left && x <= right && Math.abs(y - end) <= reach) return 'split';
        if (x <= right || x > right + EDGE.right || y > end) return null;
        return y < (EDGE.top + end) / 2 ? 'High' : 'Low';
    }

    // The scale is stretched so that the value under the pointer stays there
    function drag(y) {
        const { name, key, from, end, low, high } = grip, limit = (value, least, most) => Math.min(most, Math.max(least, value));
        if (name === 'split') {
            const [, least, most] = DRAGGED[key];
            options[key] = limit((end + y - from - EDGE.top) / (canvas.clientHeight - EDGE.bottom - EDGE.top), least, most);
            return;
        }
        if (!wideRange) return;
        if (name === 'High') options[key] = limit(low + (high - low) * (end - from) / Math.max(1, end - y), wideRange.low + WIDE_LEAST, WIDE_HIGHEST);
        else options[key] = limit(high - (high - low) * (from - EDGE.top) / Math.max(1, y - EDGE.top), WIDE_LOWEST, wideRange.high - WIDE_LEAST);
        wideRange[name.toLowerCase()] = options[key];
    }

    // Before the long press of the menu, which is not for these places
    canvas.addEventListener('pointerdown', (event) => {
        if (!event.isPrimary) return;
        const [x, y] = getPlace(event), now = performance.now(), last = grip;
        const name = event.button ? null : getGrip(x, y, GRIP_REACH[event.pointerType] ?? GRIP_REACH.touch);
        grip = null;
        if (!name) return;
        event.stopImmediatePropagation();
        canvas.setPointerCapture(event.pointerId);
        canvas.style.cursor = 'ns-resize';
        grip = { name, key: name === 'split' ? 'waterfallTop' : getScaleKey(name), from: y, end: getWideEnd(canvas.clientHeight - EDGE.bottom), ...wideRange, at: now, isHeld: true, isMoved: false };
        if (last?.key !== grip.key || last.isMoved || now - last.at > DOUBLE_TIME) return;
        for (const key of name === 'split' ? [grip.key] : ['Low', 'High'].map(getScaleKey)) setOption(key, DRAGGED[key][0]);
    });
    canvas.addEventListener('pointermove', (event) => {
        if (!grip?.isHeld || !event.isPrimary) return;
        const [, y] = getPlace(event);
        grip.isMoved ||= Math.abs(y - grip.from) >= DRAG_START;
        if (grip.isMoved) drag(y);
    });
    canvas.addEventListener('lostpointercapture', () => {
        if (!grip?.isHeld) return;
        grip.isHeld = false;
        if (grip.isMoved) setOption(grip.key, options[grip.key]);
    });
    // Or the page scrolls
    canvas.addEventListener('touchstart', (event) => { if (grip?.isHeld) event.preventDefault(); }, { passive: false });

    addMenuTo(canvas);
    canvas.addEventListener('click', ({ clientX }) => {
        if (grip) return;
        const at = clientX - canvas.getBoundingClientRect().left;
        const group = getLayout(canvas.clientWidth).groups.find(({ x, size }) => at >= x && at < x + size);
        const key = { levels: 'percent', vector: 'vectorFixed' }[group?.key];
        if (key) setOption(key, !options[key]);
        else setOption('view', VIEWS[(VIEWS.indexOf(options.view) + 1) % VIEWS.length]);
    });
    canvas.addEventListener('pointermove', (event) => { if (event.pointerType === 'mouse') [hoverX, hoverY] = getPlace(event); });
    canvas.addEventListener('pointerleave', () => {
        hoverX = null;
        hideTip();
    });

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
