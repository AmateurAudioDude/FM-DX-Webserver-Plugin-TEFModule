/*
    Only admins can send every N command. Visitors have the ones of the page: Nd (mode), Nb (the
    mode also from 46 MHz to fmOnlyFromMhz) and Nf (fine tuning). The Webserver doesn't know N and
    would let all of them through. Plugins on the server are not limited, they don't use these
    connections.
*/

'use strict';

const ALLOWED = /^N(d[0-5]|b[01]|f-?\d{1,3})$/;

module.exports = (tuner, wss) => {
    function isBlocked(message) {
        // The Webserver removes line breaks, older ones send every line
        const text = String(message);
        return [text.replace(/[\r\n]+/g, ''), ...text.split(/[\r\n]+/)]
            .map((command) => command.trim())
            .some((command) => command.startsWith('N') && !ALLOWED.test(command));
    }

    function protect(ws, request) {
        const emit = ws.emit;
        let warned = false;

        ws.emit = function (event, message, ...rest) {
            if (event !== 'message' || request?.session?.isAdminAuthenticated || !isBlocked(message)) {
                return emit.call(this, event, message, ...rest);
            }
            if (!warned) {
                const ip = String(request?.headers['x-forwarded-for'] || request?.socket?.remoteAddress || 'unknown').split(',')[0];
                tuner.logWarn(`Blocked an admin command of ${ip}: ${JSON.stringify(String(message).slice(0, 32))}`);
            }
            warned = true;
            return true;
        };
    }

    if (!wss) {
        tuner.logWarn('This Webserver is too old to keep N commands for admins');
        return;
    }
    wss.on('connection', protect);
    // Connected before the plugin was loaded, so it is not known whether these are admins
    wss.clients.forEach((ws) => protect(ws));
};
