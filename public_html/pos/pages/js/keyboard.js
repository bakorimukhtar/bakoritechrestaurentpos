/**
 * public_html/pos/pages/js/keyboard.js
 * Bakori Tech Ltd - In-App Touchscreen Virtual Keyboard (QWERTY + Symbols + Numeric Keypad)
 * Uses native Popover Top-Layer so it renders cleanly ABOVE <dialog> modals too.
 * Zero external dependencies, Bakori Tech monochrome branding, responsive for touch & desktop.
 */
window.PosKeyboard = (() => {
  const STORAGE_KEY = 'bakori_pos_osk_enabled';
  let enabled = true;
  let activeInput = null;
  let shifted = false;
  let capsLock = false;
  let mode = 'alpha'; // 'alpha' | 'sym' | 'num'
  let kbdEl = null;
  let toggleBtn = null;
  let isVisible = false;

  const SUPPORTED_TYPES = new Set(['text', 'search', 'email', 'tel', 'password', 'number', 'url']);

  // Default ON inside Desktop app or coarse-pointer touch screens; remember user toggle
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === '0') enabled = false;
    else if (saved === '1') enabled = true;
    else enabled = Boolean((window.PosDesktop && window.PosDesktop.isDesktop) || window.matchMedia('(pointer: coarse)').matches);
  } catch (_) {}

  const ALPHA_ROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'BACK'],
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ENTER'],
    ['SHIFT', 'z', 'x', 'c', 'v', 'b', 'n', 'm', '.', '-'],
    ['SYM', '@', 'SPACE', ',', 'CLEAR', 'HIDE']
  ];

  const SYM_ROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'BACK'],
    ['!', '@', '#', '$', '%', '&', '*', '(', ')', '_'],
    ['-', '+', '=', '/', ':', ';', '"', "'", '?', 'ENTER'],
    ['ABC', ',', '.', '\\', '|', '[', ']', '{', '}', '\u20A6'],
    ['ABC', '@', 'SPACE', '.com', 'CLEAR', 'HIDE']
  ];

  const NUM_ROWS = [
    ['7', '8', '9', 'BACK'],
    ['4', '5', '6', 'CLEAR'],
    ['1', '2', '3', 'ENTER'],
    ['0', '00', '.', 'HIDE']
  ];

  function injectStyles() {
    if (document.getElementById('posOskStyles')) return;
    const st = document.createElement('style');
    st.id = 'posOskStyles';
    st.textContent = `
      .pos-osk-fab{
        position:fixed;right:14px;bottom:14px;z-index:88;
        min-height:42px;padding:0 12px;
        background:#0c0c0c;color:#fff;border:1px solid #555;border-radius:2px;
        font-family:Montserrat,"Segoe UI",sans-serif;font-size:.78rem;font-weight:700;
        display:inline-flex;align-items:center;gap:7px;cursor:pointer;
        box-shadow:0 4px 14px rgba(0,0,0,.22);user-select:none;
      }
      .pos-osk-fab:hover{background:#222}
      .pos-osk-fab.off{background:#fff;color:#0c0c0c;border-color:#0c0c0c;opacity:.82}
      .pos-osk-fab svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}

      .pos-osk{
        position:fixed;left:0;right:0;bottom:0;top:auto;
        margin:0;padding:10px 10px 12px;width:100%;max-width:100%;
        border:0;border-top:2px solid #0c0c0c;background:#141414;color:#fff;
        font-family:Montserrat,"Segoe UI",sans-serif;
        user-select:none;-webkit-user-select:none;touch-action:manipulation;
        z-index:9999;box-shadow:0 -8px 28px rgba(0,0,0,.35);
      }
      .pos-osk:not(:popover-open){display:none}
      .pos-osk.fallback-open{display:block!important}

      .pos-osk-bar{
        max-width:940px;margin:0 auto 8px;
        display:flex;align-items:center;justify-content:space-between;gap:10px;
        font-size:.78rem;color:#b5b5b5;
      }
      .pos-osk-preview{
        flex:1;min-width:0;padding:6px 10px;
        background:#0c0c0c;border:1px solid #333;border-radius:2px;
        color:#fff;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
      }
      .pos-osk-bar-btns{display:flex;gap:6px;flex:none}
      .pos-osk-bar-btn{
        min-height:32px;padding:0 10px;border:1px solid #555;border-radius:2px;
        background:#222;color:#fff;font-weight:700;font-size:.74rem;cursor:pointer;
      }
      .pos-osk-bar-btn.active{background:#fff;color:#0c0c0c;border-color:#fff}

      .pos-osk-rows{
        max-width:940px;margin:0 auto;
        display:flex;flex-direction:column;gap:6px;
      }
      .pos-osk.num-mode .pos-osk-rows,
      .pos-osk.num-mode .pos-osk-bar{max-width:460px}

      .pos-osk-row{display:flex;gap:6px;justify-content:center}
      .pos-osk-key{
        flex:1;min-width:0;min-height:50px;padding:0 6px;
        background:#262626;color:#fff;border:1px solid #404040;border-radius:2px;
        font-size:1rem;font-weight:700;cursor:pointer;
        display:flex;align-items:center;justify-content:center;
        transition:background .06s,transform .05s;
      }
      .pos-osk-key:active{background:#fff;color:#0c0c0c;transform:scale(.97)}
      .pos-osk-key.fn{background:#1b1b1b;border-color:#525252;font-size:.82rem;letter-spacing:.03em}
      .pos-osk-key.primary{background:#fff;color:#0c0c0c;border-color:#fff;font-weight:800}
      .pos-osk-key.active{background:#fff;color:#0c0c0c;border-color:#fff}
      .pos-osk-key.wide{flex:1.5}
      .pos-osk-key.space{flex:4.2}

      body.pos-osk-open{padding-bottom:310px}

      @media(max-width:640px){
        .pos-osk{padding:6px 4px 8px}
        .pos-osk-row{gap:4px}
        .pos-osk-key{min-height:44px;font-size:.92rem;padding:0 2px}
        .pos-osk-key.fn{font-size:.72rem}
        .pos-osk-fab{bottom:74px;right:10px;min-height:38px;padding:0 10px}
      }
      @media print{
        .pos-osk,.pos-osk-fab{display:none!important}
      }
    `;
    document.head.appendChild(st);
  }

  function isEditableField(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.dataset && el.dataset.noKeyboard === '1') return false;
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      return SUPPORTED_TYPES.has(t);
    }
    return false;
  }

  function setNativeValue(el, val) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function insertText(str) {
    if (!activeInput) return;
    const el = activeInput;
    const type = (el.type || 'text').toLowerCase();
    const cur = String(el.value || '');

    // type="number" doesn't support selectionStart in Chromium
    if (type === 'number') {
      if (str === '.' && cur.includes('.')) return;
      setNativeValue(el, cur + str);
    } else {
      const start = el.selectionStart ?? cur.length;
      const end = el.selectionEnd ?? cur.length;
      const maxLen = el.maxLength > 0 ? el.maxLength : Infinity;
      const next = cur.slice(0, start) + str + cur.slice(end);
      if (next.length > maxLen) return;
      setNativeValue(el, next);
      try { el.setSelectionRange(start + str.length, start + str.length); } catch (_) {}
    }

    if (shifted && !capsLock) {
      shifted = false;
      renderKeys();
    }
    updatePreview();
  }

  function backspace() {
    if (!activeInput) return;
    const el = activeInput;
    const type = (el.type || 'text').toLowerCase();
    const cur = String(el.value || '');
    if (!cur) return;

    if (type === 'number') {
      setNativeValue(el, cur.slice(0, -1));
    } else {
      const start = el.selectionStart ?? cur.length;
      const end = el.selectionEnd ?? cur.length;
      if (start !== end) {
        setNativeValue(el, cur.slice(0, start) + cur.slice(end));
        try { el.setSelectionRange(start, start); } catch (_) {}
      } else if (start > 0) {
        setNativeValue(el, cur.slice(0, start - 1) + cur.slice(start));
        try { el.setSelectionRange(start - 1, start - 1); } catch (_) {}
      }
    }
    updatePreview();
  }

  function handleEnter() {
    if (!activeInput) return hide();
    const el = activeInput;
    if (el.tagName === 'TEXTAREA') {
      insertText('\n');
      return;
    }
    const form = el.form;
    if (form) {
      const focusables = Array.from(form.querySelectorAll('input,textarea,select,button'))
        .filter(x => !x.disabled && !x.hidden && x.offsetParent !== null && x.type !== 'hidden');
      const idx = focusables.indexOf(el);
      const nextInput = focusables.slice(idx + 1).find(x => isEditableField(x));
      if (nextInput) {
        nextInput.focus();
        return;
      }
      if (typeof form.requestSubmit === 'function') {
        hide();
        form.requestSubmit();
        return;
      }
    }
    hide();
  }

  function updatePreview() {
    const pv = document.getElementById('posOskPreview');
    if (!pv || !activeInput) return;
    const isPass = (activeInput.type || '').toLowerCase() === 'password';
    const val = String(activeInput.value || '');
    const label = activeInput.placeholder || activeInput.name || activeInput.getAttribute('aria-label') || 'Input';
    pv.textContent = val ? (isPass ? '•'.repeat(val.length) : val) : `Typing: ${label}`;
  }

  function renderKeys() {
    if (!kbdEl) return;
    kbdEl.classList.toggle('num-mode', mode === 'num');

    const rows = mode === 'num' ? NUM_ROWS : (mode === 'sym' ? SYM_ROWS : ALPHA_ROWS);
    const upper = shifted || capsLock;

    const barHtml = `
      <div class="pos-osk-bar">
        <div class="pos-osk-preview" id="posOskPreview"></div>
        <div class="pos-osk-bar-btns">
          <button type="button" class="pos-osk-bar-btn ${mode === 'num' ? 'active' : ''}" data-mode="num">123</button>
          <button type="button" class="pos-osk-bar-btn ${mode === 'alpha' ? 'active' : ''}" data-mode="alpha">ABC</button>
          <button type="button" class="pos-osk-bar-btn" data-key="HIDE">Close</button>
        </div>
      </div>`;

    const rowsHtml = rows.map(row => `
      <div class="pos-osk-row">
        ${row.map(raw => {
          let label = raw;
          let cls = 'pos-osk-key';
          if (raw === 'BACK') { label = '⌫'; cls += ' fn wide'; }
          else if (raw === 'ENTER') { label = 'Done'; cls += ' primary wide'; }
          else if (raw === 'SHIFT') { label = capsLock ? 'CAPS' : 'Shift'; cls += ' fn wide' + (upper ? ' active' : ''); }
          else if (raw === 'SYM') { label = '!@#'; cls += ' fn wide'; }
          else if (raw === 'ABC') { label = 'ABC'; cls += ' fn wide'; }
          else if (raw === 'SPACE') { label = 'Space'; cls += ' space'; }
          else if (raw === 'CLEAR') { label = 'Clear'; cls += ' fn wide'; }
          else if (raw === 'HIDE') { label = 'Hide'; cls += ' fn wide'; }
          else if (mode === 'alpha' && /^[a-z]$/.test(raw)) {
            label = upper ? raw.toUpperCase() : raw;
          }
          return `<button type="button" class="${cls}" data-key="${raw.replace(/"/g, '&quot;')}">${label}</button>`;
        }).join('')}
      </div>
    `).join('');

    kbdEl.innerHTML = barHtml + `<div class="pos-osk-rows">${rowsHtml}</div>`;
    updatePreview();
  }

  function handleKeyPress(key) {
    if (key === 'BACK') return backspace();
    if (key === 'CLEAR') { if (activeInput) { setNativeValue(activeInput, ''); updatePreview(); } return; }
    if (key === 'ENTER') return handleEnter();
    if (key === 'HIDE') return hide();
    if (key === 'SPACE') return insertText(' ');
    if (key === 'SYM') { mode = 'sym'; renderKeys(); return; }
    if (key === 'ABC') { mode = 'alpha'; renderKeys(); return; }
    if (key === 'SHIFT') {
      if (!shifted && !capsLock) shifted = true;
      else if (shifted && !capsLock) { capsLock = true; shifted = false; }
      else { capsLock = false; shifted = false; }
      renderKeys();
      return;
    }
    const ch = (mode === 'alpha' && (shifted || capsLock) && /^[a-z]$/.test(key)) ? key.toUpperCase() : key;
    insertText(ch);
  }

  function showFor(el) {
    if (!enabled || !isEditableField(el)) return;
    activeInput = el;
    const t = (el.type || 'text').toLowerCase();
    mode = (t === 'number' || t === 'tel') ? 'num' : 'alpha';
    shifted = false;
    capsLock = false;
    renderKeys();

    if (!isVisible) {
      isVisible = true;
      document.body.classList.add('pos-osk-open');
    }

    // Re-invoke popover so it ALWAYS layers above any newly opened <dialog>.showModal()!
    if (typeof kbdEl.showPopover === 'function') {
      try {
        if (kbdEl.matches(':popover-open')) kbdEl.hidePopover();
        kbdEl.showPopover();
      } catch (_) {
        kbdEl.classList.add('fallback-open');
      }
    } else {
      kbdEl.classList.add('fallback-open');
    }

    setTimeout(() => {
      try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
    }, 60);
  }

  function hide() {
    isVisible = false;
    document.body.classList.remove('pos-osk-open');
    if (kbdEl) {
      kbdEl.classList.remove('fallback-open');
      if (typeof kbdEl.hidePopover === 'function') {
        try { if (kbdEl.matches(':popover-open')) kbdEl.hidePopover(); } catch (_) {}
      }
    }
  }

  function renderToggleHtml() {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="1"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8"/></svg>
      <span>${enabled ? 'Keypad: ON' : 'Keypad: OFF'}</span>`;
  }

  function syncInlineToggles() {
    const inlineBtns = document.querySelectorAll('[data-osk-toggle]');
    inlineBtns.forEach(btn => {
      btn.classList.toggle('off', !enabled);
      btn.innerHTML = renderToggleHtml();
    });
    if (toggleBtn) {
      toggleBtn.hidden = inlineBtns.length > 0;
    }
  }

  function updateToggleBtn() {
    if (toggleBtn) {
      toggleBtn.classList.toggle('off', !enabled);
      toggleBtn.innerHTML = renderToggleHtml();
    }
    syncInlineToggles();
  }

  function toggleEnabled() {
    enabled = !enabled;
    try { localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0'); } catch (_) {}
    updateToggleBtn();
    if (!enabled) hide();
    else if (document.activeElement && isEditableField(document.activeElement)) showFor(document.activeElement);
  }

  function init() {
    if (kbdEl) return;
    injectStyles();

    kbdEl = document.createElement('div');
    kbdEl.className = 'pos-osk';
    kbdEl.setAttribute('popover', 'manual');
    kbdEl.setAttribute('role', 'region');
    kbdEl.setAttribute('aria-label', 'Touchscreen Keyboard');
    document.body.appendChild(kbdEl);

    // Prevent stealing focus from active input when tapping keys
    kbdEl.addEventListener('pointerdown', e => {
      e.preventDefault();
      const modeBtn = e.target.closest('[data-mode]');
      if (modeBtn) {
        mode = modeBtn.dataset.mode;
        renderKeys();
        return;
      }
      const keyBtn = e.target.closest('[data-key]');
      if (keyBtn) {
        handleKeyPress(keyBtn.dataset.key);
      }
    });

    // Floating fallback toggle button (auto-hidden when page has an inline [data-osk-toggle] header button)
    toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'pos-osk-fab no-print';
    toggleBtn.title = 'Toggle in-app touchscreen keyboard';
    toggleBtn.addEventListener('click', toggleEnabled);
    document.body.appendChild(toggleBtn);
    updateToggleBtn();

    // Delegate clicks on any inline [data-osk-toggle] header buttons (including dynamically rendered ones)
    document.addEventListener('click', e => {
      const btn = e.target.closest('[data-osk-toggle]');
      if (btn) {
        e.preventDefault();
        toggleEnabled();
      }
    });

    // Auto-open on input focus
    document.addEventListener('focusin', e => {
      if (isEditableField(e.target)) {
        showFor(e.target);
      }
    });

    // Sync preview if hardware keyboard types
    document.addEventListener('input', e => {
      if (e.target === activeInput && isVisible) updatePreview();
    });

    // Tap outside inputs & keyboard to hide
    document.addEventListener('pointerdown', e => {
      if (!isVisible) return;
      if (kbdEl.contains(e.target) || toggleBtn.contains(e.target)) return;
      if (isEditableField(e.target)) return;
      hide();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    show: showFor,
    hide,
    syncToggles: syncInlineToggles,
    setEnabled(val) {
      enabled = Boolean(val);
      try { localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0'); } catch (_) {}
      updateToggleBtn();
      if (!enabled) hide();
    },
    isEnabled: () => enabled,
  };
})();
