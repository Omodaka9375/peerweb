export const PEERWEB_COMPAT_SCRIPT = `(function () {
    var w = window;
    function memoryStorage() {
        var store = Object.create(null);
        return {
            getItem: function (k) { k = String(k); return k in store ? store[k] : null; },
            setItem: function (k, v) { store[String(k)] = String(v); },
            removeItem: function (k) { delete store[String(k)]; },
            clear: function () { store = Object.create(null); },
            key: function (i) { var keys = Object.keys(store); return i < keys.length ? keys[i] : null; },
            get length() { return Object.keys(store).length; }
        };
    }
    function canRead(name, target) {
        try { void target[name]; return true; } catch (e) { return false; }
    }
    function patchStorage(name) {
        if (canRead(name, w)) return;
        var value = memoryStorage();
        try { Object.defineProperty(w, name, { value: value, configurable: true }); return; } catch (e) {}
        try { Object.defineProperty(Object.getPrototypeOf(w), name, { value: value, configurable: true }); } catch (e) {}
    }
    patchStorage('localStorage');
    patchStorage('sessionStorage');
    if (!canRead('cookie', document)) {
        try { Object.defineProperty(document, 'cookie', { value: '', writable: true, configurable: true }); } catch (e) {}
    }

    var NativeWorker = w.Worker;
    if (typeof NativeWorker !== 'function') return;
    function FakeWorker(url) {
        var worker = { onmessage: null, onerror: null };
        var global = { onmessage: null, addEventListener: function () {}, removeEventListener: function () {} };
        var inbound = [];
        var outbound = [];
        var loaded = false;
        function deliver(handler, data) {
            if (typeof handler === 'function') handler({ data: data });
        }
        function toMain(data) {
            if (loaded) deliver(worker.onmessage, data);
            else inbound.push(data);
        }
        function toWorker(data) {
            if (!loaded) { outbound.push(data); return; }
            if (typeof global.onmessage === 'function') global.onmessage({ data: data });
        }
        global.postMessage = toMain;
        global.self = global;
        global.close = function () {};
        global.importScripts = function () {
            for (var i = 0; i < arguments.length; i++) {
                var xhr = new XMLHttpRequest();
                xhr.open('GET', arguments[i], false);
                xhr.send();
                new Function('self', 'postMessage', 'importScripts', xhr.responseText).call(global, global, toMain, global.importScripts);
            }
        };
        var source = String(url);
        fetch(source)
            .then(function (response) {
                if (!response.ok) throw new Error('Worker load failed: ' + response.status);
                return response.text();
            })
            .then(function (code) {
                new Function('self', 'postMessage', 'importScripts', code).call(global, global, toMain, global.importScripts);
                loaded = true;
                var pendingIn = inbound.slice();
                var pendingOut = outbound.slice();
                inbound = [];
                outbound = [];
                for (var i = 0; i < pendingIn.length; i++) deliver(worker.onmessage, pendingIn[i]);
                for (var j = 0; j < pendingOut.length; j++) toWorker(pendingOut[j]);
            })
            .catch(function (error) { deliver(worker.onerror, { message: String((error && error.message) || error) }); });
        worker.postMessage = toWorker;
        worker.terminate = function () { loaded = false; };
        return worker;
    }
    w.Worker = function (url, options) {
        try {
            return new NativeWorker(url, options);
        } catch (error) {
            return new FakeWorker(url);
        }
    };
})();`;
