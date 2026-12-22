window.TapRide = (function () {
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatTokenInput(raw) {
    const clean = String(raw || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 6);
    if (clean.length <= 2) return clean;
    return clean.slice(0, 2) + "-" + clean.slice(2);
  }

  function showToast(type, message) {
    const container = document.getElementById("toast-container");
    if (!container) return;
    const colors = {
      success: "bg-emerald-700 text-white border-emerald-800",
      error: "bg-red-600 text-white border-red-700",
      warning: "bg-amber-500 text-slate-950 border-amber-600",
      info: "bg-slate-800 text-white border-slate-900",
    };
    const el = document.createElement("div");
    el.className = `toast-enter pointer-events-auto flex items-start gap-2 rounded-xl border px-3.5 py-3 shadow-lg text-sm leading-snug ${colors[type] || colors.info}`;
    el.innerHTML = `<span class="flex-1">${escapeHtml(message)}</span><button type="button" class="opacity-75 hover:opacity-100 font-bold ml-1">&times;</button>`;
    el.querySelector("button").addEventListener("click", () => el.remove());
    container.appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    const json = await res.json().catch(() => ({ ok: false, error: "Respons server tidak valid." }));
    return { status: res.status, ok: res.ok && json.ok, data: json.data, error: json.error, fieldErrors: json.fieldErrors };
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }

  let sseInstance = null;
  const sseListeners = new Set();

  function subscribeEvents(fn) {
    sseListeners.add(fn);
    if (!sseInstance) {
      sseInstance = new EventSource("/api/events");
      sseInstance.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data);
          sseListeners.forEach((cb) => cb(parsed));
        } catch {
          // ignore
        }
      };
    }
    return () => sseListeners.delete(fn);
  }

  function syncThemeButton() {
    const isDark = document.documentElement.classList.contains("dark");
    const icon = document.getElementById("theme-toggle-icon");
    const label = document.getElementById("theme-toggle-label");
    if (icon) icon.textContent = isDark ? "☀️" : "🌙";
    if (label) label.textContent = isDark ? "Mode Terang" : "Mode Gelap";
  }

  function toggleTheme() {
    const isDark = document.documentElement.classList.toggle("dark");
    try {
      localStorage.setItem("tapride-theme", isDark ? "dark" : "light");
    } catch {
      // ignore storage error
    }
    syncThemeButton();
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-toggle-password]");
    if (!btn) return;
    const input = document.getElementById(btn.dataset.togglePassword);
    if (!input) return;
    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";
    btn.textContent = isHidden ? "🙈" : "👁";
    btn.setAttribute("aria-label", isHidden ? "Sembunyikan kata sandi" : "Lihat kata sandi");
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncThemeButton);
  } else {
    syncThemeButton();
  }

  return { escapeHtml, formatTokenInput, showToast, apiFetch, logout, subscribeEvents, toggleTheme };
})();
