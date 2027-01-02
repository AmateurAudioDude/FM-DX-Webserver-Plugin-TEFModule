/*
    TEF Module v0.1.0 by AAD
    ------------------------
    Every feature with controls on the page has its own part here. The settings are on
    the server, a feature that is off there leaves the page as it is.
    GPL-3.0, see LICENSE, and NOTICE for the work of others in it.
*/

// SSB, CW, narrow FM and synchronous AM: outside the FM band the cEQ and iMS buttons make room for
// the modes and the fine tuning, and the bandwidth list gets the ones for the mode. From 46 MHz to
// fmOnlyFromMhz the modes are next to WFM, where the two buttons and the bandwidths of FM stay
(() => {
    'use strict';

    const BUTTON_STEP = 50;     // Hz
    const WHEEL_STEP = 10;      // Hz
    const SEND_INTERVAL = 100;  // ms
    const ANSWER_TIME = 1500;   // ms, the tuner needs half a second for some changes

    const AM = 0, USB = 1, LSB = 2, NFM = 3, SAM = 4, CW = 5, WFM = 6;
    const MODES = ['AM', 'USB', 'LSB', 'NFM', 'SAM', 'CW', 'WFM'];
    const MENU_ORDER = [WFM, AM, SAM, USB, LSB, CW, NFM];
    const WIDTHS = [
        [200, '200 Hz', [CW]],
        [1500, '1.5 kHz', [USB, LSB, CW]],
        [1800, '1.8 kHz', [AM, SAM]],
        [2000, '2 kHz', [AM, SAM]],
        [2100, '2.1 kHz', [USB, LSB, CW]],
        [2400, '2.4 kHz', [AM, SAM]],
        [2700, '2.7 kHz', [USB, LSB, CW]],
        [3000, '3 kHz', [AM, SAM, NFM]],
        [3500, '3.5 kHz', [AM, SAM, NFM]],
        [4000, '4 kHz', [AM, SAM, USB, LSB, CW, NFM]],
        [4700, '4.7 kHz', [AM, SAM, NFM]],
        [5100, '5.1 kHz', [AM, SAM, NFM]],
        [6000, '6 kHz', [AM, SAM, NFM]],
        [7000, '7 kHz', [AM, SAM, NFM]],
        [8000, '8 kHz', [AM, SAM, NFM]],
        [10000, '10 kHz', [AM, SAM, NFM]],
        [12000, '12 kHz', [AM, SAM, NFM]],
        [17000, '17 kHz', [AM, SAM, NFM]]
    ];
    const hasFineTuning = (mode) => [USB, LSB, CW].includes(mode);
    let lowEnd = 0;             // kHz, 0 when the firmware has only FM from 46 to 108 MHz
    const isShared = (khz) => khz >= 46000 && khz < lowEnd;     // WFM or the other modes
    const isFmBand = (khz) => khz >= 46000 && khz <= 108000;
    const canTune = (khz) => (khz >= 10 && khz <= 32760) || isShared(khz) || (khz > 108000 && khz <= 327100);

    const style = document.createElement('style');
    style.textContent = `
        .ssb-hidden,
        .data-bw.ssb-active > .options:not(.ssb-widths),
        .data-bw:not(.ssb-active) > .ssb-widths { display: none !important; }
        .data-bw.ssb-active > .ssb-widths > .option:not(.ssb-hidden) {
            display: list-item !important; padding-left: 0; padding-right: 0; white-space: nowrap;
        }

        .dropdown.ssb-mode { width: 100%; height: 48px; }
        .button-eq > .ssb-mode.ssb-beside { width: calc(100% - 15px); margin-left: 0; }
        .button-eq.ssb-wide { width: 100%; }
        .ssb-mode.ssb-first { order: -1; flex: 0 0 65px; margin: 0 15px 0 0; }
        .button-eq.ssb-shared { display: flex; flex: 1 1 80px; }
        .button-eq.ssb-shared > .data-eq { flex: 1; min-width: 0; }
        .data-ant:has(~ .button-eq.ssb-shared), .button-eq.ssb-shared ~ .button-ims { flex: 1 1 0; }

        @media (min-width: 1181px) {
            .data-ant ~ .button-eq.ssb-shared { flex: 0 0 140px; }
            .data-ant ~ .button-eq.ssb-shared ~ .button-ims { flex: 0 0 60px; }
            .button-eq.ssb-wide { flex: 0 0 80px; }
            .button-eq:has(> .ssb-beside) { flex: 0 0 80px; }
            .button-ims:has(> .ssb-fine:not(.ssb-hidden)) { flex: 0 0 120px; }
            .data-ant:has(~ .button-eq > .ssb-mode:not(.ssb-hidden)) { flex: 1; }
        }

        .ssb-fine { display: flex; width: 100%; height: 48px; }
        .ssb-fine button { width: 25%; flex: none; padding: 0; }
        .ssb-fine button:first-child { border-radius: 15px 0 0 15px; }
        .ssb-fine button:last-child { border-radius: 0 15px 15px 0; }
        .ssb-fine span {
            flex: 1; min-width: 0; display: flex; align-items: center; justify-content: center;
            background-color: var(--color-1-transparent); color: var(--color-text);
            font-size: 13px; white-space: nowrap; cursor: pointer; user-select: none;
        }

        #popup-panel-mobile-settings .ssb-mode { width: 150px; margin: 0 5px; }
        #popup-panel-mobile-settings .ssb-mode.ssb-first { flex: 0 0 80px; margin: 0 10px 0 0; }
        #popup-panel-mobile-settings .ssb-fine { width: 170px; margin: 0 5px; }
    `;
    document.head.appendChild(style);

    const modeMenus = [], fineControls = [], widthMenus = [];
    const local = { mode: AM, khz: 0, hz: 0, low: false };      // low = not WFM where both are possible
    let hasModes = false;
    const asked = new Set();    // Frequencies from here that the tuner has not answered yet
    let holdUntil = 0;
    let tunedKhz = 0;
    let serverKhz = 0;
    let sendTimer = null;
    let lastSent = 0;
    let pageReady = false;

    function send(command) {
        if (window.socket && window.socket.readyState === WebSocket.OPEN) window.socket.send(command);
    }

    function selectMode(mode) {
        const low = isShared(local.khz) ? mode !== WFM : local.low;
        if (mode !== WFM) {
            local.mode = mode;
            send(`Nd${mode}`);
        }
        if (low !== local.low) send(low ? 'Nb1' : 'Nb0');
        Object.assign(local, { low, hz: 0 });
        holdUntil = Date.now() + ANSWER_TIME;
        show();
    }

    function sendTuning() {
        sendTimer = null;
        lastSent = Date.now();
        if (local.khz !== tunedKhz) send(`T${local.khz}`);
        tunedKhz = local.khz;
        asked.add(local.khz);
        send(`Nf${local.hz}`);
    }

    // Past 500 Hz it goes on from the next kHz
    function tuneFine(change) {
        let { khz, hz } = local;
        hz += change;
        if (Math.abs(hz) > 500) {
            const next = khz + Math.sign(hz);
            if (canTune(next)) {
                hz -= Math.sign(hz) * 1000;
                khz = next;
            } else {
                hz = Math.sign(hz) * 500;
            }
        }
        Object.assign(local, { khz, hz });
        holdUntil = Date.now() + ANSWER_TIME;
        if (!sendTimer) sendTimer = setTimeout(sendTuning, Math.max(0, lastSent + SEND_INTERVAL - Date.now()));
        show();
    }

    function createModeMenu(id, dropUp) {
        const menu = document.createElement('div');
        menu.id = id;
        menu.className = `no-bg dropdown ssb-mode ssb-hidden${dropUp ? ' dropdown-up' : ''}`;
        menu.innerHTML = `<input type="text" placeholder="AM" readonly tabindex="0" aria-label="Mode">
            <ul class="options open-top" tabindex="-1">${MENU_ORDER.map((mode) => `<li data-value="${mode}" class="option" tabindex="0">${MODES[mode]}</li>`).join('')}</ul>`;
        menu.querySelectorAll('li').forEach((item, n) => item.addEventListener('click', () => selectMode(MENU_ORDER[n])));
        modeMenus.push({ menu, wide: menu.querySelector(`[data-value="${WFM}"]`) });
        return menu;
    }

    function createFineControl() {
        const control = document.createElement('div');
        control.className = 'ssb-fine ssb-hidden tooltip';
        control.dataset.tooltip = `<strong>Fine tuning in steps of ${BUTTON_STEP} Hz.</strong><br><br>The mouse wheel has steps of ${WHEEL_STEP} Hz,<br>a click on the value sets it to 0.`;
        control.innerHTML = `<button aria-label="Fine tune down"><i class="fa-solid fa-minus"></i></button><span></span>
            <button aria-label="Fine tune up"><i class="fa-solid fa-plus"></i></button>`;
        const [down, up] = control.querySelectorAll('button');
        down.addEventListener('click', () => tuneFine(-BUTTON_STEP));
        up.addEventListener('click', () => tuneFine(BUTTON_STEP));
        control.querySelector('span').addEventListener('click', () => tuneFine(-local.hz));
        control.addEventListener('wheel', (event) => {
            event.preventDefault();
            if (event.deltaY) tuneFine(event.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP);
        }, { passive: false });
        fineControls.push(control);
        return control;
    }

    function addWidths(menu) {
        const list = document.createElement('ul');
        list.className = `${menu.querySelector('.options').className} ssb-widths`;
        list.tabIndex = -1;
        // The page looks for data-value2 below 500
        list.innerHTML = WIDTHS.map(([width, name]) => `<li data-value="${width}"${width < 500 ? ` data-value2="${width}"` : ''} class="option" tabindex="0">${name}</li>`).join('');
        menu.appendChild(list);
        widthMenus.push({ menu, items: list.querySelectorAll('li'), others: menu.querySelectorAll('.options:not(.ssb-widths) > .option') });
    }

    const cells = { eq: document.querySelector('.filter-controls .button-eq'), ims: document.querySelector('.filter-controls .button-ims') };
    const popup = document.getElementById('popup-panel-mobile-settings');
    const filters = document.querySelectorAll('.data-eq, .data-ims');

    if (cells.eq && cells.ims) {
        cells.eq.appendChild(createModeMenu('ssb-mode', true));
        cells.ims.appendChild(createFineControl());
    }
    const phoneFilter = popup && popup.querySelector('.data-ims');
    if (phoneFilter) phoneFilter.after(createModeMenu('ssb-mode-phone', false), createFineControl());
    document.querySelectorAll('.data-bw').forEach(addWidths);

    function show() {
        const shared = hasModes && isShared(local.khz);
        const active = shared ? local.low : hasModes && !isFmBand(local.khz);
        const fine = active && hasFineTuning(local.mode);
        filters.forEach((button) => button.classList.toggle('ssb-hidden', active));
        if (cells.eq && cells.ims) {
            cells.eq.classList.toggle('ssb-wide', active && !fine);
            cells.eq.classList.toggle('ssb-shared', shared && !active);
            cells.ims.classList.toggle('ssb-hidden', active && !fine);
        }

        modeMenus.forEach(({ menu, wide }) => {
            menu.classList.toggle('ssb-hidden', !active && !shared);
            menu.classList.toggle('ssb-beside', fine);
            menu.classList.toggle('ssb-first', shared && !active);
            menu.querySelector('input').value = MODES[active ? local.mode : WFM];
            wide.classList.toggle('ssb-hidden', !shared);
            if (pageReady) wide.classList.toggle('option', shared);
        });
        fineControls.forEach((control) => {
            control.classList.toggle('ssb-hidden', !fine);
            control.querySelector('span').textContent = `${local.hz > 0 ? '+' : ''}${local.hz} Hz`;
        });
        widthMenus.forEach(({ menu, items, others }) => {
            menu.classList.toggle('ssb-active', active);
            if (pageReady) others.forEach((item) => item.classList.toggle('option', !active));
            items.forEach((item, index) => {
                const usable = active && WIDTHS[index][2].includes(local.mode);
                if (pageReady) item.classList.toggle('option', usable);
                item.classList.toggle('ssb-hidden', !usable);
            });
        });
    }

    let shown = '';

    // The arrow keys of the page go through everything with the class option,
    // but it also needs that class to make the items work while it loads
    window.addEventListener('load', () => setTimeout(() => {
        pageReady = true;
        shown = '';
    }, 500));

    setInterval(() => {
        const data = window.parsedData;
        if (!data) return;

        const khz = Math.round(Number(data.freq) * 1000);
        const low = data.lowDemod === true;
        const answered = data.demod === local.mode && khz === local.khz && data.fine === local.hz && low === local.low;
        const tunedElsewhere = khz !== serverKhz && !asked.has(khz);
        serverKhz = khz;
        if (answered || tunedElsewhere) holdUntil = 0;
        if (Date.now() >= holdUntil) {
            clearTimeout(sendTimer);
            sendTimer = null;
            asked.clear();
            Object.assign(local, { mode: data.demod || AM, khz, hz: data.fine || 0, low });
            tunedKhz = khz;
        }
        hasModes = data.demod !== undefined && khz > 0;
        lowEnd = data.lowEnd || 0;

        const state = JSON.stringify([hasModes, lowEnd, local]);
        if (state === shown) return;
        shown = state;
        show();
    }, 100);
})();

// FM bandwidths under 56 kHz, in the bandwidth list of the page
(() => {
    'use strict';

    const WIDTHS = [28, 32, 36, 42, 48];    // kHz

    const style = document.createElement('style');
    style.textContent = '.fm-narrow-off { display: none !important; }';
    document.head.appendChild(style);

    const lists = [];
    document.querySelectorAll('.data-bw').forEach((menu) => {
        const next = menu.querySelector('.options:not(.ssb-widths) > [data-value="56000"]');
        if (!next) return;
        const items = WIDTHS.map((width) => {
            const item = document.createElement('li');
            item.className = 'option fm-narrow-off';
            item.tabIndex = 0;
            item.dataset.value = width * 1000;
            item.textContent = `${width} kHz`;
            next.before(item);
            return item;
        });
        lists.push({ menu, items });
    });
    if (!lists.length) return;

    // As above, the class option is for the arrow keys and has to be there while the page loads
    window.addEventListener('load', () => setTimeout(() => setInterval(() => {
        const on = window.parsedData?.fmNarrow === true;
        lists.forEach(({ menu, items }) => {
            const usable = on && !menu.classList.contains('ssb-active');
            items.forEach((item) => {
                item.classList.toggle('fm-narrow-off', !on);
                item.classList.toggle('option', usable);
            });
        });
    }, 250), 500));
})();

// Without "Manual decimals" the page only knows 100 to 109 MHz as three digits, 110 turns into 11.0
(() => {
    'use strict';

    const LOWEST = 110, HIGHEST = 327;  // MHz

    const input = document.getElementById('commandinput');
    if (!input) return;

    // In the capture phase, so before the page looks at the value
    input.addEventListener('keyup', (event) => {
        if (event.key === 'Backspace' || window.parsedData?.demod === undefined || localStorage.getItem('extendedFreqRange') === 'true') return;
        const [, mhz, rest] = /^(\d{3})(\d*)$/.exec(input.value) || [];
        if (mhz >= LOWEST && mhz <= HIGHEST) input.value = `${mhz}.${rest}`;
    }, true);
})();

// The frequencies of tuningExceptions, after the tuning limits in the description
(() => {
    'use strict';

    const limits = document.querySelector('.tuner-desc > .text-small > .color-4');
    if (!limits) return;

    // Separate, because other plugins read the limits from that text
    const exceptions = document.createElement('span');
    exceptions.className = 'color-4';
    limits.after(exceptions);

    setInterval(() => {
        const list = window.parsedData?.tuningExceptions;
        const text = list ? `, ${list}` : '';
        if (exceptions.textContent !== text) exceptions.textContent = text;
    }, 1000);
})();

// Peak deviation of FM and the modulation of AM, in the panel at the top
(() => {
    'use strict';

    const PEAK_HOLD = 2000;         // ms
    const FULL_SCALE = 120;         // kHz or %
    const NOISE_FIELD = 4;          // Of the signal line: ultrasonic noise in 0.1 %
    const TOO_NOISY = 300;
    const FULL_DEVIATION = 75;      // kHz, 100 % on FM
    const PERCENT_KEY = 'tefModuleDeviationPercent';

    const style = document.createElement('style');
    style.textContent = `
        .deviation-meter {
            display: flex; flex-direction: column; align-items: center; justify-content: center;
            height: 48px; padding: 0 10px; margin: 0 6px; color: var(--color-4); font-weight: 600; user-select: none; cursor: default;
        }
        .deviation-meter.deviation-off { display: none; }
        .deviation-meter.deviation-noisy { opacity: 0.4; }
        .deviation-meter.deviation-fm { cursor: pointer; }
        .deviation-meter .deviation-value { font-size: 16px; line-height: 18px; white-space: nowrap; }
        .deviation-meter .deviation-value span + span { font-size: 10px; margin-left: 3px; }
        .deviation-meter .deviation-bar { position: relative; width: 72px; height: 4px; margin: 4px 0 3px; border-radius: 2px; background: var(--color-2); }
        .deviation-meter .deviation-bar div { height: 100%; width: 0; border-radius: 2px; background: var(--color-4); }
        .deviation-meter .deviation-bar div + div { position: absolute; top: -1px; width: 2px; height: 6px; background: var(--color-5); }
        .deviation-meter .deviation-name { font-size: 10px; }
        @media only screen and (max-width: 768px) { .deviation-meter { display: none; } }
        @media only screen and (min-width: 769px) {
            .dashboard-panel-plugin-content:has(> .deviation-meter:not(.deviation-off)) { display: flex; align-items: center; }
        }
    `;
    document.head.appendChild(style);

    let panel = null;
    let part;
    let peak = -1, peakAt = 0, tuned = '';
    let isFm = false;
    let tooltip = '';
    let fmPercent = localStorage.getItem(PERCENT_KEY) === 'true';

    function toggleUnit() {
        if (!isFm) return;
        fmPercent = !fmPercent;
        localStorage.setItem(PERCENT_KEY, fmPercent);
        show(window.parsedData);
    }

    function build() {
        const place = document.querySelector('.dashboard-panel .panel-100-real .dashboard-panel-plugin-content');
        if (!place) return;
        panel = document.createElement('div');
        panel.className = 'deviation-meter br-15 tooltip';
        panel.dataset.tooltipPlacement = 'bottom';
        panel.innerHTML = `<div class="deviation-value"><span></span><span></span></div>
            <div class="deviation-bar"><div></div><div></div></div><div class="deviation-name"></div>`;
        const [value, unit] = panel.querySelectorAll('span'), [bar, mark] = panel.querySelectorAll('.deviation-bar div');
        part = { value, unit, bar, mark, name: panel.querySelector('.deviation-name') };
        panel.addEventListener('click', toggleUnit);
        place.prepend(panel);
    }

    // jQuery keeps the first text that it read, so the attribute alone is not enough
    function setTooltip(text) {
        if (text === tooltip) return;
        tooltip = text;
        $(panel).attr('data-tooltip', text).data('tooltip', text);
        if (typeof initTooltips === 'function') initTooltips(panel);
    }

    function show(data) {
        const khz = Math.round(Number(data.freq) * 1000);
        isFm = khz >= 46000 && khz <= 108000 && !(data.lowDemod && khz < data.lowEnd);
        const now = Date.now();
        const value = data.deviation / 10;
        if (data.freq !== tuned || value < 0) peak = -1;
        tuned = data.freq;
        if (value >= 0 && (value >= peak || now - peakAt > PEAK_HOLD)) {
            peak = value;
            peakAt = now;
        }

        const noise = parseInt(String(data.sigRaw).split(',')[NOISE_FIELD], 10);
        const noisy = isFm && noise >= TOO_NOISY;
        const width = (n) => `${Math.min(Math.max(n, 0) / FULL_SCALE, 1) * 100}%`;
        const percent = !isFm || fmPercent;
        const shown = isFm && fmPercent ? peak / FULL_DEVIATION * 100 : peak;
        part.value.textContent = peak < 0 ? '--' : shown.toFixed(1);
        part.unit.textContent = peak < 0 ? '' : percent ? '%' : 'kHz';
        part.bar.style.width = width(value);
        part.mark.style.left = `calc(${width(peak)} - 1px)`;
        part.name.textContent = percent ? 'Modulation' : 'Deviation';
        panel.classList.toggle('deviation-noisy', noisy);
        panel.classList.toggle('deviation-fm', isFm);
        const about = noisy ? 'Weak signal, the noise is part of this value.' : `Highest ${isFm ? 'deviation' : 'modulation'} of the last ${PEAK_HOLD / 1000} seconds.`;
        const hint = isFm ? `<br><strong>Click to switch between kHz and %.</strong><br>${FULL_DEVIATION} kHz is 100 %.` : '';
        setTooltip(about + hint);
    }

    setInterval(() => {
        const data = window.parsedData;
        if (!data || document.hidden) return;
        const on = data.deviation !== undefined;
        if (on && !panel) build();
        if (!panel) return;
        panel.classList.toggle('deviation-off', !on);
        if (on) show(data);
    }, 100);
})();

// MPX spectrum, the list of FT8 stations and the noise blanker settings, each in its own file that is only loaded when the setting is on
(() => {
    'use strict';

    for (const [name, file] of [['mpxSpectrum', 'mpx_page.js'], ['ft8', 'ft8_page.js'], ['blanker', 'blanker_page.js']]) {
        const check = setInterval(() => {
            if (window.parsedData?.[name] !== true) return;
            clearInterval(check);
            const script = document.createElement('script');
            script.src = `tef-module/${file}`;
            document.head.appendChild(script);
        }, 250);
    }
})();

// Digital audio stops while the tuner restarts for another band or mode. The player of the page
// then stays behind and drops everything until a reload, so here it gets a new start
(() => {
    'use strict';

    const LOST_AFTER = 250;     // ms, audio that was only late has caught up by then
    const FORGET_AFTER = 2000;  // ms

    const player = window.LiveAudioPlayer && window.LiveAudioPlayer.prototype;
    if (!player) return;

    const pushBuffer = player.PushBuffer;
    let firstLate = 0;
    let lastLate = -Infinity;

    player.PushBuffer = function (buffer) {
        if (this.NextScheduleTime > 0 && this.NextScheduleTime <= this.Audio.currentTime) {
            const now = performance.now();
            if (now - lastLate > FORGET_AFTER) firstLate = now;
            lastLate = now;
            if (now - firstLate > LOST_AFTER) {
                this.Reset();
                lastLate = -Infinity;
            }
        }
        return pushBuffer.call(this, buffer);
    };
})();
