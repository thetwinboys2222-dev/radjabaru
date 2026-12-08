/* Radja Production - safe browser storage adapter */
(function (global) {
    'use strict';

    function getStorage() {
        try {
            return global.localStorage;
        } catch {
            return null;
        }
    }

    function get(key, fallback) {
        const storage = getStorage();
        if (!storage) return fallback;
        try {
            const value = storage.getItem(key);
            return value == null ? fallback : value;
        } catch {
            return fallback;
        }
    }

    function set(key, value) {
        const storage = getStorage();
        if (!storage) return false;
        try {
            storage.setItem(key, String(value));
            return true;
        } catch {
            return false;
        }
    }

    function getJson(key, fallback) {
        try {
            const value = get(key, null);
            return value == null ? fallback : JSON.parse(value);
        } catch {
            return fallback;
        }
    }

    function setJson(key, value) {
        try {
            return set(key, JSON.stringify(value));
        } catch {
            return false;
        }
    }

    global.RPStorage = { get, set, getJson, setJson };
})(window);
