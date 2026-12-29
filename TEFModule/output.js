/*
    Everything for the tuner goes through write() of one connection, whether it comes from
    a page, a plugin or the Webserver itself. filter(text) returns the text to send.
*/

'use strict';

const { Duplex } = require('stream');

module.exports = (pluginsApi, filter) => {
    const filtered = new WeakSet();

    // Also needed after a reconnect to xdrd, a socket gets its own write() back then
    function watch(output) {
        if (!output || filtered.has(output.write)) return;

        const write = output.write;
        output.write = function (data, ...rest) {
            const text = typeof data === 'string' ? data : Buffer.from(data).toString();
            const passed = filter(text);
            return passed === '' ? true : write.call(this, passed === text ? data : passed, ...rest);
        };
        filtered.add(output.write);
    }

    // The Webserver keeps the current connection to itself, so an empty command shows which
    // one it is. Nothing is sent, also not later if there is no connection yet.
    function findCurrent() {
        const write = Duplex.prototype.write;
        let current = null;
        let searching = true;
        const command = {
            toString() {
                if (!searching) throw new Error('No connection');
                return '';
            }
        };
        Duplex.prototype.write = function () {
            current = this;
            return true;
        };
        try {
            pluginsApi.sendPrivilegedCommand(command, true).catch(() => {});
        } finally {
            Duplex.prototype.write = write;
            searching = false;
        }
        return current;
    }

    const setOutput = pluginsApi.setOutput;
    pluginsApi.setOutput = function (output) {
        watch(output);
        return setOutput.apply(this, arguments);
    };
    watch(findCurrent());
};
