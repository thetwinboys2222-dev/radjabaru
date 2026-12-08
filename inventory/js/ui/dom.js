/* Radja Production - small DOM helpers used by feature modules */
(function (global) {
    'use strict';

    function $(selector, root) {
        return (root || document).querySelector(selector);
    }

    function byId(id) {
        return document.getElementById(id);
    }

    function setText(elementOrId, value) {
        const element = typeof elementOrId === 'string' ? byId(elementOrId) : elementOrId;
        if (element) element.textContent = value == null ? '' : String(value);
        return element;
    }

    function setVisible(elementOrId, visible, display = '') {
        const element = typeof elementOrId === 'string' ? byId(elementOrId) : elementOrId;
        if (element) element.style.display = visible ? display : 'none';
        return element;
    }

    function on(elementOrId, eventName, handler, options) {
        const element = typeof elementOrId === 'string' ? byId(elementOrId) : elementOrId;
        if (element) element.addEventListener(eventName, handler, options);
        return element;
    }

    function delegate(root, eventName, selector, handler) {
        return on(root, eventName, (event) => {
            const target = event.target.closest(selector);
            if (target && root.contains(target)) handler(event, target);
        });
    }

    global.RPDom = { $, byId, setText, setVisible, on, delegate };
})(window);
