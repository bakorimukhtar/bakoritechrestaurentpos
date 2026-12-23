/**
 * Restaurant POS Dashboard controller.
 * Loads authenticated user & business details, renders navigation tiles, clock, and sign-out.
 */
(() => {
  const $ = id => document.getElementById(id);

  // [title, hint, link, accent colour, class, SVG icon path, allowedRoles (null = all)]
  const TILES = [
    ["Start selling", "Open the sales console", "console.html", "#0c0c0c", "sell", "M3 4h2l2.5 11h11L21 7H6M9 20h.01M17 20h.01", ["admin", "manager", "cashier", "waiter"]],
    ["Reports", "Sales and performance", "reports.html", "#2563a8", "", "M4 20V10M10 20V4M16 20v-7M22 20H2", ["admin", "manager"]],
    ["Transactions", "Past sales and receipts", "transactions.html", "#0f8a5f", "", "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", ["admin", "manager", "cashier"]],
    ["Refunds", "Return a payment", "refunds.html", "#c5362b", "", "M9 7L4 12l5 5M4 12h10a6 6 0 016 6", ["admin", "manager"]],
    ["Menu", "Items and prices", "menu.html", "#b4571b", "", "M12 6c-2-2-5-2-9-1v14c4-1 7-1 9 1 2-2 5-2 9-1V5c-4-1-7-1-9 1zM12 6v14", ["admin", "manager"]],
    ["Tables", "Seating and open orders", "tables.html", "#7a4bb0", "wide", "M3 9h18M5 9l-1 11M19 9l1 11M7 4h10l4 5H3z", null],
    ["Settings", "Account, printers, taxes", "settings.html", "#52625c", "wide", "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4", null]
  ];

  function getInitials(name) {
    return String(name || "POS")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0] || "")
      .join("")
      .toUpperCase() || "POS";
  }

  function renderLogo(business) {
    const logoImg = $("bizLogo");
    const logoBox = $("logoBox");
    const fallback = () => {
      logoBox.innerHTML = `<span class="logo-fallback">${getInitials(business.business_name)}</span>`;
    };

    if (!business.logo_path) {
      fallback();
      return;
    }

    logoImg.alt = business.business_name;
    logoImg.onerror = fallback;
    logoImg.src = window.PosAuth.assetUrl(business.logo_path);
  }

  function renderTiles(userRole) {
    const role = String(userRole || '').toLowerCase();
    const container = $("tiles");
    container.innerHTML = "";
    TILES.forEach(([title, hint, url, colour, cls, icon, allowed]) => {
      if (allowed && !allowed.includes(role)) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tile" + (cls ? " " + cls : "");
      b.style.setProperty("--c", colour);
      const displayHint = (url === "settings.html" && !["admin", "manager"].includes(role)) ? "Change your password" : hint;
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg><span><strong>${title}</strong><small>${displayHint}</small></span>`;
      b.onclick = () => { window.location.href = url; };
      container.appendChild(b);
    });
  }

  function tick() {
    const now = new Date();
    $("time").textContent = now.toLocaleTimeString("en-NG", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true
    });
    $("date").textContent = now.toLocaleDateString("en-NG", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    });
  }

  async function updateFullscreenLabel() {
    if (window.PosDesktop && window.PosDesktop.isFullscreen) {
      const fs = await window.PosDesktop.isFullscreen();
      $("full").textContent = fs ? "Exit full screen" : "Full screen";
    } else {
      $("full").textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
    }
  }

  async function init() {
    const session = await window.PosAuth.requireAuth();
    if (!session) return;

    const { user, business } = session;

    $("bizName").textContent = business.business_name;
    $("name").textContent = user.full_name || user.username;
    $("role").textContent = user.role_label || window.PosAuth.formatRole(user.role);
    document.title = `${business.business_name} | POS Dashboard`;
    renderLogo(business);

    renderTiles(user.role);
    tick();
    setInterval(tick, 1000);

    $("full").onclick = async () => {
      if (window.PosDesktop && window.PosDesktop.toggleFullscreen) {
        const fs = await window.PosDesktop.toggleFullscreen();
        $("full").textContent = fs ? "Exit full screen" : "Full screen";
      } else if (document.fullscreenElement) {
        document.exitFullscreen();
      } else {
        document.documentElement.requestFullscreen();
      }
    };
    document.addEventListener("fullscreenchange", updateFullscreenLabel);
    updateFullscreenLabel();

    $("signout").onclick = () => $("confirm").showModal();
    $("stay").onclick = () => $("confirm").close();
    $("leave").onclick = async () => {
      $("leave").disabled = true;
      await window.PosAuth.logout();
    };

    document.body.classList.remove("auth-loading");
  }

  init();
})();
