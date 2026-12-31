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
        var mainHandlers = { message: [], error: [] };
        worker.addEventListener = function (type, fn) {
            if (mainHandlers[type] && typeof fn === 'function') mainHandlers[type].push(fn);
        };
        worker.removeEventListener = function (type, fn) {
            var list = mainHandlers[type];
            if (!list) return;
            var i = list.indexOf(fn);
            if (i !== -1) list.splice(i, 1);
        };
        var globalHandlers = { message: [] };
        var global = {
            onmessage: null,
            addEventListener: function (type, fn) {
                if (globalHandlers[type] && typeof fn === 'function') globalHandlers[type].push(fn);
            },
            removeEventListener: function (type, fn) {
                var list = globalHandlers[type];
                if (!list) return;
                var i = list.indexOf(fn);
                if (i !== -1) list.splice(i, 1);
            }
        };
        var inbound = [];
        var outbound = [];
        var loaded = false;
        function emit(handler, handlers, context, event) {
            if (typeof handler === 'function') handler.call(context, event);
            for (var i = 0; i < handlers.length; i++) handlers[i].call(context, event);
        }
        function deliver(handler, handlers, data) {
            emit(handler, handlers, worker, { data: data });
        }
        function fail(message) {
            emit(worker.onerror, mainHandlers.error, worker, { message: message });
        }
        function toMain(data) {
            if (loaded) deliver(worker.onmessage, mainHandlers.message, data);
            else inbound.push(data);
        }
        function toWorker(data) {
            if (!loaded) {
                outbound.push(data);
                return;
            }
            emit(global.onmessage, globalHandlers.message, global, { data: data });
        }
        global.postMessage = toMain;
        global.self = global;
        global.close = function () {};
        function runCode(code) {
            try {
                var fn = new Function('self', 'postMessage', 'importScripts', 'with (self) {\\n' + code + '\\n}');
                fn(global, toMain, global.importScripts);
            } catch (error) {
                fail(String((error && error.message) || error));
            }
        }
        global.importScripts = function () {
            for (var i = 0; i < arguments.length; i++) {
                var xhr = new XMLHttpRequest();
                xhr.open('GET', arguments[i], false);
                xhr.send();
                runCode(xhr.responseText);
            }
        };
        var source = String(url);
        fetch(source)
            .then(function (response) {
                if (!response.ok) throw new Error('Worker load failed: ' + response.status);
                return response.text();
            })
            .then(function (code) {
                runCode(code);
                loaded = true;
                var pendingIn = inbound.slice();
                var pendingOut = outbound.slice();
                inbound = [];
                outbound = [];
                for (var i = 0; i < pendingIn.length; i++) deliver(worker.onmessage, mainHandlers.message, pendingIn[i]);
                for (var j = 0; j < pendingOut.length; j++) toWorker(pendingOut[j]);
            })
            .catch(function (error) {
                fail(String((error && error.message) || error));
            });
        worker.postMessage = toWorker;
        worker.terminate = function () {
            loaded = false;
        };
        return worker;
    }
    // Prefer the real Worker. In an opaque-origin frame some browsers construct
    // it successfully and only fail asynchronously, so keep the messages queued
    // until the native worker proves it is alive and fall back to the in-page
    // implementation the first time it errors.
    function HybridWorker(url, options) {
        var listeners = { message: [], error: [] };
        var api = {
            onmessage: null,
            onerror: null,
            postMessage: function (data) {
                if (terminated) return;
                if (usingFake) {
                    if (fake) fake.postMessage(data);
                    return;
                }
                queued.push(data);
                if (native) {
                    try {
                        native.postMessage(data);
                    } catch (error) {
                        switchToFake();
                    }
                }
            },
            terminate: function () {
                terminated = true;
                queued = [];
                if (native) {
                    try {
                        native.terminate();
                    } catch (error) {}
                    native = null;
                }
                if (fake) fake.terminate();
            },
            addEventListener: function (type, fn) {
                if (listeners[type] && typeof fn === 'function') listeners[type].push(fn);
            },
            removeEventListener: function (type, fn) {
                var list = listeners[type];
                if (!list) return;
                var i = list.indexOf(fn);
                if (i !== -1) list.splice(i, 1);
            }
        };
        var queued = [];
        var native = null;
        var fake = null;
        var usingFake = false;
        var nativeAlive = false;
        var terminated = false;

        function emit(type, event) {
            if (terminated) return;
            var handler = type === 'message' ? api.onmessage : api.onerror;
            if (typeof handler === 'function') handler.call(api, event);
            var list = listeners[type];
            for (var i = 0; i < list.length; i++) list[i].call(api, event);
        }

        function switchToFake() {
            if (usingFake || terminated) return;
            usingFake = true;
            if (native) {
                try {
                    native.terminate();
                } catch (error) {}
                native = null;
            }
            fake = new FakeWorker(url);
            fake.onmessage = function (event) {
                emit('message', event);
            };
            fake.onerror = function (event) {
                emit('error', event);
            };
            var pending = queued.slice();
            queued = [];
            for (var i = 0; i < pending.length; i++) fake.postMessage(pending[i]);
        }

        try {
            native = new NativeWorker(url, options);
            native.onmessage = function (event) {
                if (terminated) return;
                nativeAlive = true;
                queued = [];
                emit('message', event);
            };
            native.onerror = function () {
                if (terminated || nativeAlive) return;
                switchToFake();
            };
        } catch (error) {
            switchToFake();
        }
        return api;
    }

    w.Worker = function (url, options) {
        return new HybridWorker(url, options);
    };
})();`;
