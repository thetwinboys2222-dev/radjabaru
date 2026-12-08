/* Radja Production - safe browser storage adapter */
(function (global) {
    'use strict';

    function getStorage() {
        try {
            return global.localStorage;
        } catch (error) {
            return null;
        }
    }

    function get(key, fallback) {
        const storage = getStorage();
        if (!storage) return fallback;
        try {
            const value = storage.getItem(key);
            return value == null ? fallback : value;
        } catch (error) {
            return fallback;
        }
    }

    function set(key, value) {
        const storage = getStorage();
        if (!storage) return false;
        try {
            storage.setItem(key, String(value));
            return true;
        } catch (error) {
            return false;
        }
    }

    function getJson(key, fallback) {
        try {
            const value = get(key, null);
            return value == null ? fallback : JSON.parse(value);
        } catch (error) {
            return fallback;
        }
    }

    function setJson(key, value) {
        try {
            return set(key, JSON.stringify(value));
        } catch (error) {
            return false;
        }
    }

    global.RPStorage = { get, set, getJson, setJson };
})(window);
