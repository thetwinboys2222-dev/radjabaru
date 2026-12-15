(() => {
  const KEY = 'radja_auth_transition_active';
  const LABEL_KEY = 'radja_auth_transition_label';
  const root = document.documentElement;
  const isPayrollReturn = new URLSearchParams(window.location.search).get('return') === 'payroll';
  if (isPayrollReturn) root.classList.add('radja-payroll-return-transition');
  const scriptUrl =
    document.currentScript?.src ||
    document.querySelector('script[src*="auth-transition.js"]')?.src ||
    location.href;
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
    overlay.innerHTML =
      '<div class="auth-transition-content"><div class="auth-transition-mark" aria-hidden="true"><span class="auth-transition-logo"><img alt=""></span></div><div class="auth-transition-brand"><strong>RADJA PRODUCTION</strong><span>INVENTORY &amp; PRODUCTION SYSTEM</span></div><strong class="auth-transition-copy">MEMERIKSA PIN DAN MENYIAPKAN AKSES...</strong><div class="auth-transition-dots" aria-hidden="true"><i></i><i></i><i></i></div></div>';
    const logo = overlay.querySelector('img');
    logo.src = new URL('../assets/loading-icon-spool.png', scriptUrl).href;
    root.appendChild(overlay);
    return overlay;
  }

  function update(message) {
    const node = mount();
    if (message) {
      node.querySelector('.auth-transition-copy').textContent = message;
      try {
        sessionStorage.setItem(LABEL_KEY, message);
      } catch {}
    }
    node.classList.remove('is-hiding');
    active = true;
  }

  function begin(message = 'MEMERIKSA PIN DAN MENYIAPKAN AKSES...') {
    try {
      sessionStorage.setItem(KEY, '1');
    } catch {}
    window.clearTimeout(removeTimer);
    root.classList.add('radja-auth-transitioning');
    update(message);
  }

  function finish() {
    try {
      sessionStorage.removeItem(KEY);
    } catch {}
    try {
      sessionStorage.removeItem(LABEL_KEY);
    } catch {}
    active = false;
    root.classList.remove('radja-auth-transitioning');
    if (!overlay?.isConnected) return;
    overlay.classList.add('is-hiding');
    window.clearTimeout(removeTimer);
    removeTimer = window.setTimeout(() => {
      overlay?.remove();
      overlay = null;
      root.classList.remove('radja-payroll-return-transition');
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
