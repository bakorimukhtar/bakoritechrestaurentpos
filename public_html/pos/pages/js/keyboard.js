/**
 * public_html/pos/pages/js/keyboard.js
 * Bakori Tech Ltd - Conflict-Free Optional In-App Touchscreen Keyboard
 * - Defaults to OFF so native Windows On-Screen Keyboard, physical keyboard,
 *   and mouse input work with zero interference out of the box.
 * - Toggle ON anytime via the header "Keypad" button (persisted in localStorage).
 * - Dedicated CAPS lock key, Shift key, Symbols (!@#), and Numeric Keypad (123).
 * - Defers hiding past click release so tapping Done/Hide NEVER ghost-clicks buttons behind it.
 */
window.PosKeyboard = (() => {
  const STORAGE_KEY = 'bakori_pos_osk_v2';
  let enabled = false; // Default OFF for zero conflicts with mouse / Windows OSK
  let activeInput = null;
  let shifted = false;
  let capsLock = false;
  let mode = 'alpha'; // 'alpha' | 'sym' | 'num'
  let kbdEl = null;
  let toggleBtn = null;
  let isVisible = false;
  let lastDialogRef = null;
  let repeatTimer = null;
  let repeatInterval = null;
  let hideTimer = null;

  const SUPPORTED_TYPES = new Set(['text', 'search', 'email', 'tel', 'password', 'number', 'url']);

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === '1') enabled = true;
  } catch (_) {}

  const ALPHA_ROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'BACK'],
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['CAPS', 'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'NEXT'],
    ['SHIFT', 'z', 'x', 'c', 'v', 'b', 'n', 'm', '.', '-'],
    ['SYM', '@', 'SPACE', ',', 'CLEAR', 'HIDE']
  ];

  const SYM_ROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'BACK'],
    ['!', '@', '#', '$', '%', '&', '*', '(', ')', '_'],
    ['-', '+', '=', '/', ':', ';', '"', "'", '?', 'NEXT'],
    ['ABC', ',', '.', '\\', '|', '[', ']', '{', '}', '\u20A6'],
    ['ABC', '@', 'SPACE', '.com', 'CLEAR', 'HIDE']
  ];

  const NUM_ROWS = [
    ['7', '8', '9', 'BACK'],
    ['4', '5', '6', 'CLEAR'],
    ['1', '2', '3', 'NEXT'],
    ['0', '00', '.', 'HIDE']
  ];

  function injectStyles() {
    if (document.getElementById('posOskStyles')) return;
    const st = document.createElement('style');
    st.id = 'posOskStyles';
    st.textContent = `
      .pos-osk-fab{
        position:fixed;right:14px;bottom:14px;z-index:88;
        min-height:40px;padding:0 12px;
        background:#0c0c0c;color:#fff;border:1px solid #555;border-radius:2px;
        font-family:Montserrat,"Segoe UI",sans-serif;font-size:.76rem;font-weight:700;
        display:inline-flex;align-items:center;gap:7px;cursor:pointer;
        box-shadow:0 4px 14px rgba(0,0,0,.18);user-select:none;
      }
      .pos-osk-fab:hover{background:#222}
      .pos-osk-fab.off{background:#fff;color:#0c0c0c;border-color:#0c0c0c;opacity:.88}
      .pos-osk-fab svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}

      .pos-osk{
        position:fixed;left:0;right:0;bottom:0;top:auto;
        margin:0;padding:10px 10px 12px;width:100%;max-width:100%;
        border:0;border-top:2px solid #0c0c0c;background:#141414;color:#fff;
        font-family:Montserrat,"Segoe UI",sans-serif;
        user-select:none;-webkit-user-select:none;touch-action:manipulation;
        z-index:9999;box-shadow:0 -8px 28px rgba(0,0,0,.38);
      }
      .pos-osk:not(:popover-open){display:none}
      .pos-osk.fallback-open{display:block!important}

      .pos-osk-bar{
        max-width:960px;margin:0 auto 8px;
        display:flex;align-items:center;justify-content:space-between;gap:8px;
        font-size:.78rem;color:#b5b5b5;
      }
      .pos-osk-preview{
        flex:1;min-width:0;padding:6px 10px;
        background:#0c0c0c;border:1px solid #333;border-radius:2px;
        color:#fff;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
      }
      .pos-osk-caps-ind{
        padding:4px 8px;border-radius:2px;font-size:.7rem;font-weight:800;
        background:#fff;color:#0c0c0c;letter-spacing:.04em;flex:none;
      }
      .pos-osk-bar-btns{display:flex;gap:6px;flex:none}
      .pos-osk-bar-btn{
        min-height:34px;padding:0 11px;border:1px solid #555;border-radius:2px;
        background:#222;color:#fff;font-weight:700;font-size:.75rem;cursor:pointer;
      }
      .pos-osk-bar-btn.active{background:#fff;color:#0c0c0c;border-color:#fff}

      .pos-osk-rows{
        max-width:960px;margin:0 auto;
        display:flex;flex-direction:column;gap:6px;
      }
      .pos-osk.num-mode .pos-osk-rows,
      .pos-osk.num-mode .pos-osk-bar{max-width:460px}

      .pos-osk-row{display:flex;gap:6px;justify-content:center}
      .pos-osk-key{
        flex:1;min-width:0;min-height:50px;padding:0 6px;
        background:#262626;color:#fff;border:1px solid #424242;border-radius:2px;
        font-size:1rem;font-weight:700;cursor:pointer;
        display:flex;align-items:center;justify-content:center;
      }
      .pos-osk-key:active{background:#fff;color:#0c0c0c}
      .pos-osk-key.fn{background:#1b1b1b;border-color:#545454;font-size:.8rem;letter-spacing:.03em}
      .pos-osk-key.primary{background:#fff;color:#0c0c0c;border-color:#fff;font-weight:800}
      .pos-osk-key.active{background:#fff;color:#0c0c0c;border-color:#fff;font-weight:800}
      .pos-osk-key.wide{flex:1.45}
      .pos-osk-key.space{flex:4.2}

      body.pos-osk-open{padding-bottom:320px}

      @media(max-width:640px){
        .pos-osk{padding:6px 4px 8px}
        .pos-osk-row{gap:4px}
        .pos-osk-key{min-height:44px;font-size:.92rem;padding:0 2px}
        .pos-osk-key.fn{font-size:.7rem}
        .pos-osk-fab{bottom:74px;right:10px;min-height:36px;padding:0 10px}
      }
      @media print{
        .pos-osk,.pos-osk-fab{display:none!important}
      }
    `;
    document.head.appendChild(st);
  }

  function isEditableField(el) {
    if (!el || el.nodeType !== 1 || el.disabled || el.readOnly) return false;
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
    if (!activeInput || !document.contains(activeInput)) return;
    const el = activeInput;
    const type = (el.type || 'text').toLowerCase();
    const cur = String(el.value || '');

    if (type === 'number') {
      if (str === '.' && cur.includes('.')) return;
      if (!/^[0-9.]+$/.test(str)) return;
      setNativeValue(el, cur + str);
    } else {
      let start = cur.length;
      let end = cur.length;
      try {
        if (typeof el.selectionStart === 'number') start = el.selectionStart;
        if (typeof el.selectionEnd === 'number') end = el.selectionEnd;
      } catch (_) {}
      const maxLen = el.maxLength > 0 ? el.maxLength : Infinity;
      const next = cur.slice(0, start) + str + cur.slice(end);
      if (next.length > maxLen) return;
      setNativeValue(el, next);
      try { el.setSelectionRange(start + str.length, start + str.length); } catch (_) {}
    }

    if (shifted && !capsLock) {
      shifted = false;
      updateKeyLabels();
    }
    updatePreview();
  }

  function backspace() {
    if (!activeInput || !document.contains(activeInput)) return;
    const el = activeInput;
    const type = (el.type || 'text').toLowerCase();
    const cur = String(el.value || '');
    if (!cur) return;

    if (type === 'number') {
      setNativeValue(el, cur.slice(0, -1));
    } else {
      let start = cur.length;
      let end = cur.length;
      try {
        if (typeof el.selectionStart === 'number') start = el.selectionStart;
        if (typeof el.selectionEnd === 'number') end = el.selectionEnd;
      } catch (_) {}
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

  function stopRepeat() {
    if (repeatTimer) { clearTimeout(repeatTimer); repeatTimer = null; }
    if (repeatInterval) { clearInterval(repeatInterval); repeatInterval = null; }
  }

  function scheduleHide() {
    if (hideTimer) clearTimeout(hideTimer);
    // Defer past pointerup/click so taps on Done/Hide NEVER fall through to buttons underneath
    hideTimer = setTimeout(() => {
      hideTimer = null;
      hide();
    }, 60);
  }

  function handleNext() {
    if (!activeInput) return scheduleHide();
    const el = activeInput;
    if (el.tagName === 'TEXTAREA') {
      insertText('\n');
      return;
    }
    const container = el.form || el.closest('dialog') || document;
    const focusables = Array.from(container.querySelectorAll('input,textarea'))
      .filter(x => isEditableField(x) && x.offsetParent !== null);
    const idx = focusables.indexOf(el);
    if (idx !== -1 && idx + 1 < focusables.length) {
      focusables[idx + 1].focus();
      return;
    }
    scheduleHide();
  }

  function updatePreview() {
    const pv = document.getElementById('posOskPreview');
    if (!pv || !activeInput) return;
    const isPass = (activeInput.type || '').toLowerCase() === 'password';
    const val = String(activeInput.value || '');
    const label = activeInput.placeholder || activeInput.name || activeInput.getAttribute('aria-label') || 'Input';
    pv.textContent = val ? (isPass ? '•'.repeat(val.length) : val) : `Typing: ${label}`;
  }

  function updateKeyLabels() {
    if (!kbdEl) return;
    const upper = shifted || capsLock;
    const capsBadge = document.getElementById('posOskCapsInd');
    if (capsBadge) capsBadge.hidden = !capsLock;

    kbdEl.querySelectorAll('.pos-osk-key[data-key]').forEach(btn => {
      const k = btn.dataset.key;
      if (mode === 'alpha' && /^[a-z]$/.test(k)) {
        btn.textContent = upper ? k.toUpperCase() : k;
      } else if (k === 'CAPS') {
        btn.classList.toggle('active', capsLock);
        btn.textContent = capsLock ? 'CAPS ON' : 'CAPS';
      } else if (k === 'SHIFT') {
        btn.classList.toggle('active', shifted && !capsLock);
      }
    });
  }

  function renderKeys() {
    if (!kbdEl) return;
    kbdEl.classList.toggle('num-mode', mode === 'num');

    const rows = mode === 'num' ? NUM_ROWS : (mode === 'sym' ? SYM_ROWS : ALPHA_ROWS);
    const upper = shifted || capsLock;

    const barHtml = `
      <div class="pos-osk-bar">
        <div class="pos-osk-preview" id="posOskPreview"></div>
        <span class="pos-osk-caps-ind" id="posOskCapsInd" ${capsLock ? '' : 'hidden'}>CAPS</span>
        <div class="pos-osk-bar-btns">
          <button type="button" class="pos-osk-bar-btn ${mode === 'num' ? 'active' : ''}" data-mode="num">123</button>
          <button type="button" class="pos-osk-bar-btn ${mode === 'alpha' ? 'active' : ''}" data-mode="alpha">ABC</button>
          <button type="button" class="pos-osk-bar-btn ${mode === 'sym' ? 'active' : ''}" data-mode="sym">!@#</button>
          <button type="button" class="pos-osk-bar-btn" data-key="HIDE">Hide</button>
        </div>
      </div>`;

    const rowsHtml = rows.map(row => `
      <div class="pos-osk-row">
        ${row.map(raw => {
          let label = raw;
          let cls = 'pos-osk-key';
          if (raw === 'BACK') { label = '⌫'; cls += ' fn wide'; }
          else if (raw === 'NEXT') { label = activeInput && activeInput.tagName === 'TEXTAREA' ? '↵' : 'Next'; cls += ' primary wide'; }
          else if (raw === 'CAPS') { label = capsLock ? 'CAPS ON' : 'CAPS'; cls += ' fn wide' + (capsLock ? ' active' : ''); }
          else if (raw === 'SHIFT') { label = 'Shift'; cls += ' fn wide' + (shifted && !capsLock ? ' active' : ''); }
          else if (raw === 'SYM') { label = '!@#'; cls += ' fn wide'; }
          else if (raw === 'ABC') { label = 'ABC'; cls += ' fn wide'; }
          else if (raw === 'SPACE') { label = 'Space'; cls += ' space'; }
          else if (raw === 'CLEAR') { label = 'Clear'; cls += ' fn wide'; }
          else if (raw === 'HIDE') { label = 'Done'; cls += ' fn wide'; }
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
    if (key === 'CLEAR') {
      if (activeInput) { setNativeValue(activeInput, ''); updatePreview(); }
      return;
    }
    if (key === 'NEXT') return handleNext();
    if (key === 'HIDE') return scheduleHide();
    if (key === 'SPACE') return insertText(' ');
    if (key === 'SYM') { mode = 'sym'; renderKeys(); return; }
    if (key === 'ABC') { mode = 'alpha'; renderKeys(); return; }
    if (key === 'CAPS') {
      capsLock = !capsLock;
      shifted = false;
      updateKeyLabels();
      return;
    }
    if (key === 'SHIFT') {
      if (capsLock) { capsLock = false; shifted = false; }
      else { shifted = !shifted; }
      updateKeyLabels();
      return;
    }
    const ch = (mode === 'alpha' && (shifted || capsLock) && /^[a-z]$/.test(key)) ? key.toUpperCase() : key;
    insertText(ch);
  }

  function getOpenTopDialog() {
    const dialogs = document.querySelectorAll('dialog[open]');
    return dialogs.length ? dialogs[dialogs.length - 1] : null;
  }

  function showFor(el) {
    if (!enabled || !isEditableField(el)) return;
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    const prevInput = activeInput;
    activeInput = el;

    const t = (el.type || 'text').toLowerCase();
    const desiredMode = (t === 'number' || t === 'tel') ? 'num' : 'alpha';
    const modeChanged = desiredMode !== mode || !isVisible || (prevInput && prevInput.tagName !== el.tagName);

    if (prevInput !== el) shifted = false;
    mode = desiredMode;
    if (modeChanged) renderKeys();
    else updatePreview();

    const currentDialog = getOpenTopDialog();
    const needPromote = !isVisible || currentDialog !== lastDialogRef;
    lastDialogRef = currentDialog;

    if (!isVisible) {
      isVisible = true;
      document.body.classList.add('pos-osk-open');
    }

    if (needPromote) {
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
    }
  }

  function hide() {
    stopRepeat();
    isVisible = false;
    lastDialogRef = null;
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

    kbdEl.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();

      const modeBtn = e.target.closest('[data-mode]');
      if (modeBtn) {
        mode = modeBtn.dataset.mode;
        renderKeys();
        return;
      }

      const keyBtn = e.target.closest('[data-key]');
      if (keyBtn) {
        const key = keyBtn.dataset.key;
        handleKeyPress(key);
        if (key === 'BACK') {
          stopRepeat();
          repeatTimer = setTimeout(() => {
            repeatInterval = setInterval(backspace, 65);
          }, 420);
        }
      }
    });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach(evt => {
      kbdEl.addEventListener(evt, stopRepeat);
    });

    ['mousedown', 'click'].forEach(evt => {
      kbdEl.addEventListener(evt, e => {
        e.preventDefault();
        e.stopPropagation();
      });
    });

    toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'pos-osk-fab no-print';
    toggleBtn.title = 'Toggle optional in-app touchscreen keyboard';
    toggleBtn.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
    toggleBtn.addEventListener('click', e => { e.stopPropagation(); toggleEnabled(); });
    document.body.appendChild(toggleBtn);
    updateToggleBtn();

    document.addEventListener('click', e => {
      const btn = e.target.closest('[data-osk-toggle]');
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        toggleEnabled();
      }
    });

    document.addEventListener('focusin', e => {
      if (enabled && isEditableField(e.target)) {
        showFor(e.target);
      }
    });

    // Re-open if user taps an already-focused input while keypad is enabled
    document.addEventListener('pointerdown', e => {
      if (!enabled) return;
      if (isEditableField(e.target) && !isVisible) {
        showFor(e.target);
      }
    });

    document.addEventListener('input', e => {
      if (enabled && e.target === activeInput && isVisible) updatePreview();
    });

    document.addEventListener('pointerdown', e => {
      if (!isVisible) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      if (path.includes(kbdEl) || kbdEl.contains(e.target)) return;
      if (toggleBtn && (path.includes(toggleBtn) || toggleBtn.contains(e.target))) return;
      if (e.target.closest && e.target.closest('[data-osk-toggle]')) return;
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
