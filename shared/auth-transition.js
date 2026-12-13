(() => {
  const KEY = 'radja_auth_transition_active';
  const LABEL_KEY = 'radja_auth_transition_label';
  const root = document.documentElement;
  const scriptUrl = document.currentScript?.src || document.querySelector('script[src*="auth-transition.js"]')?.src || location.href;
  let overlay = null;
  let active = false;
  let removeTimer = 0;

  function mount() {
    if (overlay?.isConnected) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'radja-auth-transition';
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.setAttribute('aria-busy', 'true');
    overlay.innerHTML = '<div class="auth-transition-content"><div class="auth-transition-topline"><span>RADJA / PRODUCTION FLOOR</span><b>LIVE</b></div><div class="auth-transition-brand"><strong>RADJA PRODUCTION</strong><span>INVENTORY &amp; PRODUCTION SYSTEM</span></div><div class="auth-transition-mark" aria-hidden="true"><span class="auth-transition-grid"></span><span class="auth-transition-ring outer"></span><span class="auth-transition-ring"></span><span class="auth-transition-logo"><img alt=""></span></div><div class="auth-transition-readout"><span class="auth-transition-readout-label">SYSTEM STATUS</span><strong class="auth-transition-copy">MEMERIKSA PIN DAN MENYIAPKAN AKSES...</strong><span class="auth-transition-signal" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span></div><div class="auth-transition-steps" aria-hidden="true"><span class="active"><i>01</i> AUTH</span><span><i>02</i> DATA</span><span><i>03</i> READY</span></div><div class="auth-transition-progress" aria-hidden="true"></div></div>';
    const logo = overlay.querySelector('img');
    logo.src = new URL('../assets/loading-icon-spool.png', scriptUrl).href;
    root.appendChild(overlay);
    return overlay;
  }

  function update(message) {
    const node = mount();
    if (message) {
      node.querySelector('.auth-transition-copy').textContent = message;
      try { sessionStorage.setItem(LABEL_KEY, message); } catch {}
    }
    node.classList.remove('is-hiding');
    active = true;
  }

  function begin(message = 'MEMERIKSA PIN DAN MENYIAPKAN AKSES...') {
    try { sessionStorage.setItem(KEY, '1'); } catch {}
    window.clearTimeout(removeTimer);
    root.classList.add('radja-auth-transitioning');
    update(message);
  }

  function finish() {
    try { sessionStorage.removeItem(KEY); } catch {}
    try { sessionStorage.removeItem(LABEL_KEY); } catch {}
    active = false;
    root.classList.remove('radja-auth-transitioning');
    if (!overlay?.isConnected) return;
    overlay.classList.add('is-hiding');
    window.clearTimeout(removeTimer);
    removeTimer = window.setTimeout(() => {
      overlay?.remove();
      overlay = null;
    }, 320);
  }

  window.RadjaAuthTransition = {
    begin,
    update,
    finish,
    isActive: () => active || root.classList.contains('radja-auth-transitioning'),
  };

  try {
    if (sessionStorage.getItem(KEY) === '1') {
      root.classList.add('radja-auth-transitioning');
      update(sessionStorage.getItem(LABEL_KEY) || 'MENYIAPKAN BAGIAN TUJUAN...');
    }
  } catch {}
})();
