/**
 * Shared authentication guard, session helper & API client for Restaurant POS pages.
 */
window.PosAuth = (() => {
  const API_BASE    = '../../api/';
  const AUTH_API    = API_BASE + 'auth.php';
  const LOGIN_URL   = '../../index.html';
  const PUBLIC_ROOT = '../../';

  let currentSession = null;

  const ROLE_LABELS = {
    admin: 'Administrator',
    manager: 'Manager',
    cashier: 'Cashier',
    waiter: 'Waiter',
    kitchen: 'Kitchen Staff'
  };

  function formatRole(role) {
    if (!role) return 'Staff';
    const key = String(role).toLowerCase();
    return ROLE_LABELS[key] || String(role).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  function assetUrl(relPath) {
    if (!relPath) return '';
    if (/^(https?:|data:|\/)/i.test(relPath)) return relPath;
    return PUBLIC_ROOT + String(relPath).replace(/^\/+/, '');
  }

  function formatMoney(amount, symbol) {
    const sym = symbol || (currentSession && currentSession.settings && currentSession.settings.currency_symbol) || '\u20A6';
    const num = Number(amount || 0);
    return sym + num.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function getPaymentMethods() {
    const list = currentSession && currentSession.settings && currentSession.settings.payment_methods_list;
    return Array.isArray(list) && list.length ? list : ['CASH', 'POS', 'TRANSFER'];
  }

  function setSettings(newSettings) {
    if (currentSession && newSettings) {
      currentSession.settings = newSettings;
    }
  }

  async function api(endpoint, options = {}) {
    const url = endpoint.startsWith('http') || endpoint.startsWith('/') ? endpoint : API_BASE + endpoint;
    const opts = {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options
    };

    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
      opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
      opts.body = JSON.stringify(opts.body);
    }

    const res = await fetch(url, opts);
    if (res.status === 401) {
      window.location.replace(LOGIN_URL);
      throw new Error('Authentication required');
    }

    const data = await res.json();
    if (!res.ok || data.success === false) {
      const err = new Error(data.message || 'Request failed');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function requireAuth() {
    try {
      const res = await fetch(AUTH_API + '?action=session', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!res.ok) {
        window.location.replace(LOGIN_URL);
        return null;
      }
      const data = await res.json();
      if (!data.authenticated || !data.user || !data.business) {
        window.location.replace(LOGIN_URL);
        return null;
      }
      currentSession = {
        user: data.user,
        business: data.business,
        settings: data.settings || null
      };
      return currentSession;
    } catch (err) {
      window.location.replace(LOGIN_URL);
      return null;
    }
  }

  async function logout() {
    try {
      await fetch(AUTH_API, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' })
      });
    } catch (e) {
      // Redirect even if network fails
    }
    currentSession = null;
    window.location.replace(LOGIN_URL);
  }

  function getSession() {
    return currentSession;
  }

  function getUser() {
    return currentSession ? currentSession.user : null;
  }

  function getBusiness() {
    return currentSession ? currentSession.business : null;
  }

  function getSettings() {
    return currentSession ? currentSession.settings : null;
  }

  return {
    API_BASE,
    AUTH_API,
    LOGIN_URL,
    requireAuth,
    logout,
    api,
    getSession,
    getUser,
    getBusiness,
    getSettings,
    setSettings,
    getPaymentMethods,
    formatRole,
    formatMoney,
    assetUrl
  };
})();
