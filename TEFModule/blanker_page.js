/*
    Page part of the noise blanker settings, see blanker.js. Only admins get this file. Shows the
    settings of FM or of the other modes, what the tuner is in now.
*/

(() => {
    'use strict';

    const ADDRESS = 'tef-module-plugin/api/blanker';
    const CHECK_INTERVAL = 300;     // ms
    const NAMES = { fm: 'FM', am: 'AM and SSB' };

    const style = document.createElement('style');
    style.textContent = `
        #blanker-panel {
            position: fixed; right: 16px; bottom: 16px; z-index: 16; width: 370px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow-y: auto;
            box-sizing: border-box; padding: 12px 16px; border: 1px solid var(--color-2); border-radius: 15px; background: var(--color-1);
            color: var(--color-5); font-size: 13px; line-height: 18px; text-align: left;
        }
        #blanker-panel[hidden] { display: none; }
        #blanker-panel .blanker-top { margin-bottom: 8px; cursor: move; touch-action: none; user-select: none; -webkit-user-select: none; }
        #blanker-panel .blanker-top b { color: var(--color-4); font-size: 15px; white-space: nowrap; }
        #blanker-panel .blanker-buttons { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin-bottom: 8px; }
        #blanker-panel button { width: auto; height: 32px; padding: 0 12px; border: 0; border-radius: 10px; background: var(--color-2); color: var(--color-5); font: inherit; font-weight: 600; cursor: pointer; }
        #blanker-panel button:disabled { opacity: 0.4; cursor: default; }
        #blanker-panel button.blanker-on { background: var(--color-4); color: var(--color-1); }
        #blanker-panel .blanker-main { width: 100%; height: 40px; margin-bottom: 8px; font-size: 15px; }
        #blanker-panel .blanker-row { display: grid; grid-template-columns: 150px 1fr 62px; align-items: center; gap: 8px; min-height: 28px; user-select: none; -webkit-user-select: none; }
        #blanker-panel .blanker-row.blanker-part { margin-top: 6px; font-weight: 600; color: var(--color-4); }
        #blanker-panel .blanker-row button { height: 24px; grid-column: 3; padding: 0; }
        #blanker-panel .blanker-row input { width: 100%; min-width: 0; height: 6px; margin: 0; border-radius: 3px; overflow: visible; background: var(--color-2); cursor: pointer; }
        #blanker-panel .blanker-row input::-webkit-slider-thumb { width: 16px; height: 16px; border: 0; outline: 0; border-radius: 50%; background: var(--color-4); box-shadow: none; }
        #blanker-panel .blanker-row input::-moz-range-track { width: 100%; height: 6px; border-radius: 3px; background: var(--color-2); }
        #blanker-panel .blanker-row input::-moz-range-thumb { width: 16px; height: 16px; border: 0; outline: 0; border-radius: 50%; background: var(--color-4); box-shadow: none; }
        #blanker-panel .blanker-row span:last-child { text-align: right; font-variant-numeric: tabular-nums; }
        #blanker-panel .blanker-changed span:last-child { color: var(--color-4); font-weight: 600; }
        #blanker-panel .blanker-list { margin: 8px 0 0; font-size: 11px; line-height: 15px; opacity: 0.8; user-select: text; -webkit-user-select: text; overflow-wrap: anywhere; }
        #blanker-panel .blanker-state { margin-top: 6px; }
        #blanker-button.active { background-color: var(--color-2) !important; filter: brightness(120%); }
    `;
    document.head.appendChild(style);

    let button = null;
    let panel = null;
    let state = null;
    let band = '';
    let isBusy = false;
    let isSending = false;
    const waiting = new Map();      // The newest value of each slider that still has to go out

    function getBand() {
        const data = window.parsedData;
        const khz = Math.round(Number(data?.freq) * 1000);
        return khz >= 46000 && khz <= 108000 && !(data.lowDemod && khz < data.lowEnd) ? 'fm' : 'am';
    }

    async function request(body) {
        const options = body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TEF-Module-Token': state.token }, body: JSON.stringify(body) } : {};
        const response = await fetch(ADDRESS, options);
        if (response.ok) return response.json();
        const { error } = await response.json().catch(() => ({}));
        throw new Error(error || `Error ${response.status}`);
    }

    async function send(name, body) {
        if (!state) return;
        waiting.set(name, body);
        if (isSending) return;
        isSending = true;
        while (isBusy) await new Promise((resolve) => setTimeout(resolve, 50));
        isBusy = true;
        try {
            while (waiting.size) {
                const [first, next] = waiting.entries().next().value;
                waiting.delete(first);
                state = await request(next);
                if (!waiting.size) show();
            }
        } catch (error) {
            waiting.clear();
            setStatus(error.message);
        }
        isBusy = isSending = false;
    }

    function setStatus(text) {
        panel.querySelector('.blanker-state').textContent = text;
    }

    const format = ({ step, unit }, value) => `${value.toFixed(step < 1 ? 1 : 0)} ${unit}`;

    function createRow(setting) {
        const row = document.createElement('div'), label = document.createElement('span');
        row.className = 'blanker-row';
        row.dataset.key = setting.key;
        row.title = setting.hint;
        label.textContent = setting.label;
        row.appendChild(label);

        if (!setting.scale) {
            const control = document.createElement('button');
            row.classList.add('blanker-part');
            control.type = 'button';
            control.addEventListener('click', () => state && send(setting.key, { key: setting.key, value: !state.current[setting.key] }));
            row.appendChild(control);
            return row;
        }

        const slider = document.createElement('input'), text = document.createElement('span');
        Object.assign(slider, { type: 'range', min: setting.min, max: setting.max, step: setting.step ?? 1 });
        slider.setAttribute('aria-label', setting.label);
        const set = (value) => {
            slider.value = value;
            text.textContent = format(setting, value);
            send(setting.key, { key: setting.key, value });
        };
        slider.addEventListener('input', () => set(Number(slider.value)));
        row.addEventListener('dblclick', () => set(setting.normal));
        row.title += `. Double-click for the default, ${format(setting, setting.normal)}`;
        row.append(slider, text);
        return row;
    }

    function build() {
        band = getBand();
        panel.querySelector('b').textContent = `Noise blanker, ${NAMES[band]}`;
        panel.querySelector('.blanker-rows').replaceChildren(...state.settings.filter((setting) => setting.band === band && !setting.isMain).map(createRow));
        show();
    }

    function show() {
        const { settings, current, saved } = state;
        const isOn = current[state.main[band]], main = panel.querySelector('.blanker-main');
        main.textContent = isOn ? 'On (click for off)' : 'Off (click for on)';
        main.classList.toggle('blanker-on', isOn);

        const unsaved = Object.keys(NAMES).filter((name) => settings.some((setting) => setting.band === name && current[setting.key] !== saved[setting.key]));
        panel.querySelector('.blanker-default').disabled = !settings.some((setting) => setting.band === band && current[setting.key] !== setting.normal);
        panel.querySelector('.blanker-reset').disabled = !unsaved.includes(band);
        panel.querySelector('.blanker-save').disabled = !unsaved.length;

        for (const row of panel.querySelectorAll('.blanker-row')) {
            const setting = settings.find(({ key }) => key === row.dataset.key), value = current[setting.key];
            row.classList.toggle('blanker-changed', value !== setting.normal);
            if (setting.scale) {
                row.children[1].value = value;
                row.lastChild.textContent = format(setting, value);
            } else {
                row.lastChild.textContent = value ? 'On' : 'Off';
                row.lastChild.classList.toggle('blanker-on', value);
            }
        }

        panel.querySelector('.blanker-list').replaceChildren(...state.lists[band].map((text) => Object.assign(document.createElement('div'), { textContent: text })));
        const problem = 'No answer from the tuner. This needs the latest AAD3 firmware';
        const note = unsaved.includes(band) ? ', not saved yet' : unsaved.length ? `, ${NAMES[unsaved[0]]} not saved yet` : '';
        setStatus(state.isConfirmed ? `The tuner has these settings${note}` : problem);
    }

    async function open() {
        panel.hidden = false;
        button.classList.add('active');
        try {
            state = await request();
            build();
        } catch (error) {
            state = null;
            setStatus(error.message);
        }
    }

    function close() {
        panel.hidden = true;
        button.classList.remove('active');
    }

    function makeMovable(top) {
        let from = null;
        top.addEventListener('pointerdown', (event) => {
            if (event.target.closest('button')) return;
            const { left, top: up } = panel.getBoundingClientRect();
            from = { x: event.clientX - left, y: event.clientY - up };
            top.setPointerCapture(event.pointerId);
        });
        top.addEventListener('pointermove', (event) => {
            if (!from) return;
            const x = Math.min(Math.max(0, event.clientX - from.x), innerWidth - panel.offsetWidth);
            const y = Math.min(Math.max(0, event.clientY - from.y), innerHeight - 60);
            Object.assign(panel.style, { left: `${x}px`, top: `${y}px`, right: 'auto', bottom: 'auto' });
        });
        for (const name of ['pointerup', 'pointercancel']) top.addEventListener(name, () => { from = null; });
    }

    function createPanel() {
        panel = document.createElement('div');
        panel.id = 'blanker-panel';
        panel.hidden = true;
        panel.innerHTML = `
            <div class="blanker-top"><b>Noise blanker</b></div>
            <button type="button" class="blanker-main"></button>
            <div class="blanker-buttons">
                <button type="button" class="blanker-default" title="Back to the settings of the firmware" disabled>Default</button>
                <button type="button" class="blanker-reset" title="Back to the saved settings" disabled>Reset</button>
                <button type="button" class="blanker-save" title="Saves the settings of FM and of AM and SSB, for every start of the Webserver" disabled>Save</button>
            </div>
            <div class="blanker-rows"></div>
            <div class="blanker-list"></div>
            <div class="blanker-state">Asking the tuner...</div>`;
        document.body.appendChild(panel);
        makeMovable(panel.querySelector('.blanker-top'));
        panel.querySelector('.blanker-main').addEventListener('click', () => state && send('main', { key: state.main[band], value: !state.current[state.main[band]] }));
        panel.querySelector('.blanker-default').addEventListener('click', () => send('all', { defaults: band }));
        panel.querySelector('.blanker-reset').addEventListener('click', () => send('all', { reset: band }));
        panel.querySelector('.blanker-save').addEventListener('click', () => send('save', { save: true }));
    }

    // The setting on the server can change while the page is open
    function update() {
        const on = window.parsedData?.blanker === true;
        if (on && !button) {
            if (typeof addIconToPluginPanel !== 'function') return;
            addIconToPluginPanel('blanker-button', 'Blanker', 'solid', 'wave-square', 'Noise blanker settings, for admins');
            button = document.getElementById('blanker-button');
            if (!button) return;
            // With the focus of a click the tooltip starts a second time and stays
            button.addEventListener('mousedown', (event) => event.preventDefault());
            button.addEventListener('click', () => (panel.hidden ? open() : close()));
            if (!panel) createPanel();
        } else if (!on && button) {
            close();
            button.remove();
            button = null;
        }
    }

    async function check() {
        update();
        if (!button || panel.hidden || !state || isBusy) return;
        const isOther = getBand() !== band;
        if (!isOther && state.isConfirmed) return;
        isBusy = true;
        try {
            state = await request();
            if (isOther) build();
            else if (!waiting.size) show();
        } catch (error) {
            state = null;
            setStatus(error.message);
        }
        isBusy = false;
    }

    setInterval(check, CHECK_INTERVAL);
})();
