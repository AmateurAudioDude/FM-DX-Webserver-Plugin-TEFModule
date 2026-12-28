/*
    Page part of the FT8 decoder, see ft8.js. The list takes the place of the signal graph while
    it is open. Everything else in that place is only made invisible, so it goes on as before
    when the list closes. A phone has no signal graph and no plugin buttons, so there a row that
    comes with USB opens it.
*/

(() => {
    'use strict';

    const MESSAGE = 'tef-ft8';
    const FADE_TIME = 400;          // ms, as in ft8-fade
    const RECONNECT_TIME = 2000;    // ms
    const MOST_ROUNDS = 300;
    const NEAR_END = 20;            // Pixels, the list then goes on to the newest lines
    const ROUND = 15000;            // ms
    const USB = 1;
    const PHONE = '(max-width: 768px)';     // As hide-phone of the page

    const STATUS = {
        mode: 'FT8 needs USB, for example on 7.074, 14.074 or 50.313 MHz',
        sound: 'The Webserver gets no sound',
        silent: 'The Webserver gets only silence',
        error: 'The decoder had a problem, see the log of the Webserver'
    };

    const container = document.querySelector('.canvas-container');
    if (!container) return;

    const style = document.createElement('style');
    style.textContent = `
        #ft8-list {
            position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: none; opacity: 0; pointer-events: none;
            flex-direction: column; box-sizing: border-box; padding: 4px 6px 4px 14px; font-size: 13px; line-height: 18px; text-align: left; color: var(--color-5);
            transform: scale(0.96); transition: opacity 0.4s ease-in-out, transform 0.4s ease-in-out;
        }
        .ft8-fade > #ft8-list { display: flex; }
        .ft8-open > #ft8-list { opacity: 1; transform: scale(1); pointer-events: auto; }
        /* Spectrum Graph shrinks while it fades, and hides itself 0.1 s before the end */
        .ft8-fade > :not(#ft8-list) { transition: opacity 0.4s ease-in-out, transform 0.4s ease-in-out, visibility 0.1s !important; }
        .ft8-open > :not(#ft8-list) { opacity: 0 !important; pointer-events: none !important; }
        #ft8-button.active { background-color: var(--color-2) !important; filter: brightness(120%); }
        #ft8-button.ft8-dimmed { opacity: 0.5; }

        .ft8-top { display: flex; justify-content: space-between; gap: 12px; padding: 0 8px 3px 0; border-bottom: 1px solid var(--color-2-transparent); white-space: nowrap; }
        .ft8-top span:first-child { font-weight: 600; color: var(--color-4); }
        .ft8-top span:last-child { overflow: hidden; text-overflow: ellipsis; }
        .ft8-rounds { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; font-variant-numeric: tabular-nums; }
        .ft8-tuned { opacity: 0.7; padding-top: 2px; }
        .ft8-round { display: flex; gap: 12px; padding: 1px 0; }
        .ft8-round > span { flex: none; opacity: 0.7; }
        .ft8-lines { flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(255px, 1fr)); column-gap: 12px; }
        .ft8-lines > div { display: flex; gap: 8px; white-space: nowrap; overflow: hidden; }
        .ft8-lines span:first-child { flex: 0 0 42px; text-align: right; opacity: 0.7; }
        .ft8-lines span:nth-child(2) { font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
        .ft8-lines .ft8-cq span:nth-child(2) { color: var(--color-4); }
        .ft8-lines span:last-child { opacity: 0.5; }

        #ft8-phone { display: none; }
        @media ${PHONE} {
            #ft8-phone.ft8-usable {
                display: flex; align-items: center; justify-content: space-between; box-sizing: border-box;
                width: 90%; margin: 10px auto 0; padding: 10px 16px; border-radius: 15px; background: var(--color-1-transparent);
                color: var(--color-4); font-weight: 600; cursor: pointer; touch-action: manipulation; user-select: none; -webkit-user-select: none;
            }
            #ft8-phone > i { opacity: 0.6; }
            #ft8-phone.active > i { opacity: 1; }
            .canvas-container.ft8-on-phone { display: block; height: 220px; margin-top: 10px; }
        }
    `;
    document.head.appendChild(style);

    const list = document.createElement('div');
    list.id = 'ft8-list';
    list.innerHTML = '<div class="ft8-top"><span></span><span></span></div><div class="ft8-rounds"></div>';
    container.appendChild(list);
    const [tunedText, statusText] = list.querySelectorAll('.ft8-top span');
    const place = list.querySelector('.ft8-rounds');
    const phone = window.matchMedia(PHONE);

    let button = null;
    let phoneRow = null;
    let isOpen = false;
    let wasSpectrumGraph = false;   // Comes back when the list closes
    let fadeTimer = null;
    let socket = null;
    let connectAt = 0;
    let lastKhz = 0;                // Of the newest round in the list

    const spectrumGraphButton = () => document.querySelector('#spectrum-graph-button.active');
    const mpxButton = () => document.querySelector('#mpx-graph-button.active');
    const getTime = (ms) => new Date(ms).toISOString().slice(11, 19);
    const getMhz = (khz) => `${(khz / 1000).toFixed(3)} MHz`;

    function connect() {
        if (!isOpen || document.hidden) {
            const current = socket;
            socket = null;
            current?.close();
            return;
        }
        if (socket || performance.now() < connectAt) return;

        const url = new URL('data_plugins', location.href);
        url.protocol = url.protocol.replace('http', 'ws');
        const current = socket = new WebSocket(url);
        current.onopen = () => current.send(JSON.stringify({ type: MESSAGE }));
        current.onmessage = ({ data }) => {
            if (current === socket && data.startsWith(`{"type":"${MESSAGE}"`)) receive(JSON.parse(data).value);
        };
        current.onclose = () => {
            if (current !== socket) return;
            socket = null;
            connectAt = performance.now() + RECONNECT_TIME;
        };
    }

    function getStatus({ status, last }) {
        if (STATUS[status]) return STATUS[status];
        if (!last) return `Listening, the first round ends at ${getTime(Math.ceil(Date.now() / ROUND) * ROUND)} UTC`;
        const count = last.count === null ? 'not decoded' : last.count === 0 ? 'nothing heard' : `${last.count} heard`;
        return `${getTime(last.start)} UTC: ${count}`;
    }

    const createText = (text, className = '') => {
        const element = document.createElement(className === 'div' ? 'div' : 'span');
        element.textContent = text;
        return element;
    };

    function addRound({ start, khz, lines }) {
        if (khz !== lastKhz) {
            const tuned = createText(getMhz(khz), 'div');
            tuned.className = 'ft8-tuned';
            place.appendChild(tuned);
            lastKhz = khz;
        }
        const round = document.createElement('div'), all = document.createElement('div');
        round.className = 'ft8-round';
        all.className = 'ft8-lines';
        for (const { text, hz, seconds, db } of lines) {
            const line = document.createElement('div');
            line.classList.toggle('ft8-cq', text.startsWith('CQ'));
            line.title = `${text}\n${db} dB, ${hz} Hz, time ${seconds > 0 ? '+' : ''}${seconds.toFixed(1)} s`;
            line.append(createText(`${db} dB`), createText(text), createText(`${hz} Hz`));
            all.appendChild(line);
        }
        round.append(createText(getTime(start)), all);
        place.appendChild(round);
        while (place.children.length > MOST_ROUNDS) place.firstChild.remove();
    }

    function receive(value) {
        const isAtEnd = place.scrollTop + place.clientHeight >= place.scrollHeight - NEAR_END;
        tunedText.textContent = `FT8 ${value.khz ? getMhz(value.khz) : ''}`;
        statusText.textContent = getStatus(value);
        if (value.isAll) {
            place.replaceChildren();
            lastKhz = 0;
        }
        value.rounds?.forEach(addRound);
        if (isAtEnd || value.isAll) place.scrollTop = place.scrollHeight;
    }

    function open() {
        if (isOpen) return;
        if (phone.matches) container.classList.add('ft8-on-phone');
        if (!container.offsetParent) return;
        // The MPX graph can bring the spectrum graph back
        mpxButton()?.click();
        const spectrumGraph = spectrumGraphButton();
        wasSpectrumGraph = Boolean(spectrumGraph);
        spectrumGraph?.click();
        isOpen = true;
        clearTimeout(fadeTimer);
        container.classList.add('ft8-fade');
        list.getBoundingClientRect();       // Without this it does not fade in, as it was not displayed until now
        container.classList.add('ft8-open');
        for (const element of [button, phoneRow]) element?.classList.add('active');
        connect();
    }

    function close() {
        if (!isOpen) return;
        isOpen = false;
        // While everything else is still invisible, or the signal graph shows in between
        if (wasSpectrumGraph && !spectrumGraphButton() && !mpxButton() && container.offsetParent) document.getElementById('spectrum-graph-button')?.click();
        for (const element of [button, phoneRow]) element?.classList.remove('active');
        container.classList.remove('ft8-open');
        fadeTimer = setTimeout(() => container.classList.remove('ft8-fade', 'ft8-on-phone'), FADE_TIME);
        connect();
    }

    const toggle = () => (isOpen ? close() : open());

    function createPhoneRow() {
        phoneRow = document.createElement('div');
        phoneRow.id = 'ft8-phone';
        phoneRow.setAttribute('role', 'button');
        phoneRow.innerHTML = '<span>FT8 stations</span><i class="fa-solid fa-walkie-talkie"></i>';
        phoneRow.addEventListener('click', toggle);
        container.before(phoneRow);
    }

    // The setting on the server can change while the page is open, and the page loads
    // the function for buttons after the first data of the tuner
    function update() {
        const data = window.parsedData;
        const on = data?.ft8 === true;
        if (on && !button) {
            if (typeof addIconToPluginPanel !== 'function') return;
            addIconToPluginPanel('ft8-button', 'FT8', 'solid', 'walkie-talkie', 'FT8 stations, in USB');
            button = document.getElementById('ft8-button');
            if (!button) return;
            // With the focus of a click the tooltip starts a second time and stays
            button.addEventListener('mousedown', (event) => event.preventDefault());
            button.addEventListener('click', toggle);
            createPhoneRow();
        } else if (!on && button) {
            close();
            for (const element of [button, phoneRow]) element.remove();
            button = phoneRow = null;
        }
        const khz = Math.round(Number(data?.freq) * 1000);
        const isFm = khz >= 46000 && khz <= 108000 && !(data?.lowDemod && khz < data.lowEnd);
        const isUsable = data?.demod === USB && !isFm;
        button?.classList.toggle('ft8-dimmed', !isUsable);
        phoneRow?.classList.toggle('ft8-usable', isUsable || isOpen);
        connect();
    }

    document.addEventListener('visibilitychange', connect);
    setInterval(() => {
        if (isOpen && (spectrumGraphButton() || mpxButton() || !container.offsetParent)) close();
        update();
    }, 100);
    update();
})();
