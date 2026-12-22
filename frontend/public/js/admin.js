(function () {
  const root = document.getElementById("admin-root");
  if (!root) return;

  let ticketDatePreset = "all";

  function toYmd(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function resolveDateRange(preset, fromInputId, toInputId) {
    const today = new Date();
    if (preset === "today") {
      const d = toYmd(today);
      return { from: d, to: d };
    }
    if (preset === "3d") {
      const start = new Date(today);
      start.setDate(start.getDate() - 3);
      return { from: toYmd(start), to: toYmd(today) };
    }
    if (preset === "7d") {
      const start = new Date(today);
      start.setDate(start.getDate() - 7);
      return { from: toYmd(start), to: toYmd(today) };
    }
    if (preset === "custom") {
      return {
        from: document.getElementById(fromInputId)?.value || "",
        to: document.getElementById(toInputId)?.value || "",
      };
    }
    return { from: "", to: "" };
  }

  function setTab(nextTab) {
    ["ringkasan", "log", "tiket_akun", "iot"].forEach((t) => {
      document.getElementById(`admin-tab-${t}`).classList.toggle("hidden", t !== nextTab);
    });
    document.querySelectorAll(".admin-tab-btn").forEach((btn) => {
      const active = btn.dataset.adminTab === nextTab;
      btn.classList.toggle("border-umy-600", active);
      btn.classList.toggle("text-umy-800", active);
      btn.classList.toggle("bg-umy-50/70", active);
      btn.classList.toggle("border-transparent", !active);
      btn.classList.toggle("text-slate-500", !active);
    });
  }

  async function fetchCore() {
    const tRange = resolveDateRange(ticketDatePreset, "admin-ticket-date-from", "admin-ticket-date-to");
    const tQs = new URLSearchParams();
    if (tRange.from) tQs.set("date_from", tRange.from);
    if (tRange.to) tQs.set("date_to", tRange.to);
    const tSuffix = tQs.toString() ? `?${tQs.toString()}` : "";

    const [sumRes, tRes, uRes] = await Promise.all([
      TapRide.apiFetch("/api/admin/summary"),
      TapRide.apiFetch(`/api/tickets${tSuffix}`),
      TapRide.apiFetch(`/api/admin/users${tSuffix}`),
    ]);

    if (sumRes.ok) {
      const { kpi, station_utilization, stage_mode } = sumRes.data;
      document.getElementById("admin-stage-select").value = stage_mode;
      document.getElementById("admin-kpi-grid").innerHTML = `
        <div class="p-4 rounded-2xl border border-slate-200 bg-white">
          <div class="text-xs text-slate-500">Total Transaksi</div>
          <div class="text-2xl font-extrabold text-slate-900 mt-1">${kpi.total_loans}</div>
          <div class="text-[11px] text-umy-700 mt-1">Target Bulan 1: ${kpi.target_month_1}+ transaksi</div>
        </div>
        <div class="p-4 rounded-2xl border border-slate-200 bg-white">
          <div class="text-xs text-slate-500">Rata-rata Waktu Proses</div>
          <div class="text-2xl font-extrabold text-umy-700 mt-1">${kpi.avg_process_seconds} dtk</div>
          <div class="text-[11px] text-slate-500 mt-1">Target KPI: &lt; 5 detik</div>
        </div>
        <div class="p-4 rounded-2xl border border-slate-200 bg-white">
          <div class="text-xs text-slate-500">Tiket Mekanik Terbuka</div>
          <div class="text-2xl font-extrabold text-amber-600 mt-1">${kpi.open_tickets}</div>
          <div class="text-[11px] text-slate-500 mt-1">Unit terkunci perlu cek</div>
        </div>
        <div class="p-4 rounded-2xl border border-slate-200 bg-white">
          <div class="text-xs text-slate-500">Akun Ditangguhkan</div>
          <div class="text-2xl font-extrabold text-red-600 mt-1">${kpi.suspended_users}</div>
          <div class="text-[11px] text-slate-500 mt-1">Eskalasi ke Kemahasiswaan</div>
        </div>`;

      const maxUtil = Math.max(1, ...station_utilization.map((s) => s.loan_count));
      document.getElementById("admin-util-chart").innerHTML = station_utilization
        .map((s) => {
          const pct = Math.max(4, Math.round((s.loan_count / maxUtil) * 100));
          return `
          <div class="grid grid-cols-12 items-center gap-2 text-xs">
            <div class="col-span-5 sm:col-span-4 flex items-center gap-1.5 min-w-0">
              <span class="font-mono font-bold text-slate-700">${TapRide.escapeHtml(s.code)}</span>
              <span class="truncate text-slate-700">${TapRide.escapeHtml(s.name)}</span>
              ${s.is_trial_active ? `<span class="text-[9px] font-bold px-1.5 py-0.5 rounded bg-umy-100 text-umy-800 shrink-0">Uji Coba</span>` : ""}
            </div>
            <div class="col-span-6 sm:col-span-7 h-3 rounded-full bg-slate-100 overflow-hidden">
              <div class="h-full rounded-full ${s.is_trial_active ? "bg-umy-600" : "bg-slate-400"}" style="width:${pct}%"></div>
            </div>
            <div class="col-span-1 text-right font-mono font-bold text-slate-800">${s.loan_count}</div>
          </div>`;
        })
        .join("");
    }

    let openCount = 0;
    if (tRes.ok) {
      const tickets = tRes.data.tickets || [];
      openCount = tickets.filter((t) => t.status !== "RESOLVED").length;
      document.getElementById("admin-tickets-title").textContent = `Tiket Kerusakan Mekanik (${openCount} terbuka • ${tickets.length} tampil)`;
      document.getElementById("admin-tickets-list").innerHTML =
        tickets.length === 0
          ? `<div class="py-8 text-center text-xs text-slate-400">Tidak ada tiket kerusakan pada rentang tanggal yang dipilih.</div>`
          : tickets
              .map((t) => {
          const badge =
            t.status === "RESOLVED"
              ? "bg-emerald-100 text-emerald-800"
              : t.status === "IN_PROGRESS"
                ? "bg-blue-100 text-blue-800"
                : "bg-red-100 text-red-700";
          const statusLabel =
            t.status === "RESOLVED"
              ? "Selesai"
              : t.status === "IN_PROGRESS"
                ? "In Progress"
                : "Belum Diproses";
          return `
          <div class="p-3.5 rounded-xl border space-y-2 ${t.status === "RESOLVED" ? "border-emerald-200 bg-emerald-50/30" : "border-amber-200 bg-amber-50/40"}">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-mono font-bold text-slate-900">${TapRide.escapeHtml(t.ticket_code)} • Unit ${TapRide.escapeHtml(t.unit_code)} (${TapRide.escapeHtml(t.station_code)})</span>
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${badge}">${statusLabel}</span>
            </div>
            <div class="text-xs font-semibold text-amber-900">${TapRide.escapeHtml(t.issue_type)}</div>
            <p class="text-xs text-slate-700">${TapRide.escapeHtml(t.description)}</p>
            <div class="text-[10px] text-slate-500">Pelapor: ${TapRide.escapeHtml(t.reporter_name)} (${TapRide.escapeHtml(t.reporter_nim)}) • ${new Date(t.created_at).toLocaleString("id-ID")}</div>
            ${t.resolution_note ? `<div class="text-[11px] text-emerald-800 bg-emerald-50 p-2 rounded-lg">Catatan perbaikan: ${TapRide.escapeHtml(t.resolution_note)}</div>` : ""}
            <div class="flex flex-wrap items-center gap-2 pt-1.5 border-t border-black/5">
              <select data-ticket-select="${t.id}" class="admin-ticket-status-select flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-umy-600">
                <option value="OPEN" ${t.status === "OPEN" ? "selected" : ""}>Belum Diproses (OPEN)</option>
                <option value="IN_PROGRESS" ${t.status === "IN_PROGRESS" ? "selected" : ""}>In Progress (Sedang Diproses)</option>
                <option value="RESOLVED" ${t.status === "RESOLVED" ? "selected" : ""}>Selesai (Siap Pakai)</option>
              </select>
              <button type="button"
                data-save-ticket-id="${t.id}"
                data-save-ticket-label="${TapRide.escapeHtml(t.ticket_code + ' (Unit ' + t.unit_code + ')')}"
                data-save-ticket-note="${TapRide.escapeHtml(t.resolution_note || '')}"
                class="admin-ticket-save-btn px-3.5 py-1.5 rounded-lg bg-umy-600 hover:bg-umy-700 text-white text-xs font-bold">
                Simpan Status
              </button>
            </div>
          </div>`;
        })
        .join("");

      document.querySelectorAll(".admin-ticket-save-btn").forEach((b) => {
        b.addEventListener("click", () => {
          const id = Number(b.dataset.saveTicketId);
          const sel = document.querySelector(`[data-ticket-select="${id}"]`);
          const nextStatus = sel ? sel.value : "OPEN";
          if (nextStatus === "RESOLVED") {
            document.getElementById("admin-resolve-id").value = String(id);
            document.getElementById("admin-resolve-title").textContent = `Selesaikan Tiket ${b.dataset.saveTicketLabel}`;
            document.getElementById("admin-resolve-note").value = b.dataset.saveTicketNote || "";
            document.getElementById("admin-resolve-modal").classList.remove("hidden");
          } else {
            updateTicket(id, nextStatus);
          }
        });
      });
    }

    if (uRes.ok) {
      const suspended = (uRes.data.users || []).filter((u) => u.account_status === "SUSPENDED");
      document.getElementById("admin-badge-tiket").textContent = String(openCount + suspended.length);
      document.getElementById("admin-suspended-title").textContent = `⚠ Akun Ditangguhkan & Eskalasi NIM (${suspended.length})`;
      document.getElementById("admin-suspended-list").innerHTML =
        suspended.length === 0
          ? `<div class="py-6 text-center text-xs text-slate-400">Tidak ada akun yang sedang ditangguhkan.</div>`
          : suspended
              .map(
                (u) => `
              <div class="p-3.5 rounded-xl border border-red-200 bg-red-50/40 space-y-2">
                <div class="flex items-center justify-between">
                  <div>
                    <div class="text-xs font-bold text-slate-900">${TapRide.escapeHtml(u.full_name)} (${TapRide.escapeHtml(u.nim_or_nip)})</div>
                    <div class="text-[11px] text-slate-500">${TapRide.escapeHtml(u.email)}</div>
                  </div>
                  <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-700">SUSPENDED</span>
                </div>
                <p class="text-xs text-red-800">${TapRide.escapeHtml(u.suspended_reason || "")}</p>
                <button type="button" data-unsuspend-id="${u.id}" data-unsuspend-label="${TapRide.escapeHtml(u.full_name + ' (' + u.nim_or_nip + ')')}"
                  class="admin-unsuspend-open w-full py-1.5 rounded-lg bg-white hover:bg-umy-50 border border-umy-300 text-umy-800 text-xs font-bold">
                  Pulihkan Akun (Unsuspend + Berita Acara)
                </button>
              </div>`
              )
              .join("");

      document.querySelectorAll(".admin-unsuspend-open").forEach((b) => {
        b.addEventListener("click", () => {
          document.getElementById("admin-unsuspend-id").value = b.dataset.unsuspendId;
          document.getElementById("admin-unsuspend-title").textContent = `Pulihkan Akun ${b.dataset.unsuspendLabel}`;
          document.getElementById("admin-unsuspend-note").value = "";
          document.getElementById("admin-unsuspend-modal").classList.remove("hidden");
        });
      });

      const escs = uRes.data.escalations || [];
      document.getElementById("admin-escalations-list").innerHTML =
        escs.length === 0
          ? ""
          : `<div class="text-[11px] font-bold text-slate-600 uppercase">Log Eskalasi Bagian Kemahasiswaan/Admisi</div>` +
            escs
              .slice(0, 5)
              .map(
                (e) => `
              <div class="text-[11px] p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div class="flex justify-between font-semibold">
                  <span>${TapRide.escapeHtml(e.user_name)} (${TapRide.escapeHtml(e.user_nim)}) • ${TapRide.escapeHtml(e.trx_code)}</span>
                  <span class="text-umy-700">${TapRide.escapeHtml(e.escalation_status)}</span>
                </div>
                <p class="text-slate-600 mt-0.5">${TapRide.escapeHtml(e.reason)}</p>
              </div>`
              )
              .join("");
    }
  }

  async function fetchLogs() {
    const qs = new URLSearchParams();
    const s = document.getElementById("admin-log-search").value.trim();
    const st = document.getElementById("admin-log-station").value;
    const status = document.getElementById("admin-log-status").value;
    const ov = document.getElementById("admin-log-overdue").checked;
    const logPreset = document.getElementById("admin-log-date-preset").value;
    const lRange = resolveDateRange(logPreset, "admin-log-date-from", "admin-log-date-to");
    if (s) qs.set("search", s);
    if (st) qs.set("station", st);
    if (status) qs.set("status", status);
    if (ov) qs.set("overdue", "true");
    if (lRange.from) qs.set("date_from", lRange.from);
    if (lRange.to) qs.set("date_to", lRange.to);

    const res = await TapRide.apiFetch(`/api/loans?${qs.toString()}`);
    if (!res.ok) return;
    const loans = res.data.loans || [];
    document.getElementById("admin-badge-log").textContent = String(loans.length);
    document.getElementById("admin-log-table").innerHTML = `<div class="overflow-x-auto rounded-2xl border border-slate-200"><table class="w-full text-xs text-left">
      <thead class="bg-slate-50 text-slate-600 font-semibold border-b"><tr><th class="px-3.5 py-2.5">ID Transaksi</th><th class="px-3.5 py-2.5">Mahasiswa</th><th class="px-3.5 py-2.5">Unit &amp; Rute</th><th class="px-3.5 py-2.5">Audit Lokasi &amp; Bukti</th><th class="px-3.5 py-2.5">Status</th></tr></thead>
      <tbody class="divide-y divide-slate-100">${loans
        .map((l) => {
          const badge =
            l.status === "COMPLETED"
              ? "bg-emerald-100 text-emerald-800"
              : l.status === "ACTIVE"
                ? "bg-blue-100 text-blue-700"
                : l.status === "PENDING_VERIFICATION"
                  ? "bg-amber-100 text-amber-800"
                  : "bg-red-100 text-red-700";
          return `<tr>
            <td class="px-3.5 py-2.5"><div class="font-mono font-bold">${TapRide.escapeHtml(l.trx_code)}</div><div class="text-[10px] text-slate-400">${new Date(l.borrowed_at).toLocaleString("id-ID")}</div></td>
            <td class="px-3.5 py-2.5"><div class="font-semibold">${TapRide.escapeHtml(l.user_name)}</div><div class="text-[11px] text-slate-500">${TapRide.escapeHtml(l.user_nim)}</div></td>
            <td class="px-3.5 py-2.5"><span class="font-bold text-umy-800">${TapRide.escapeHtml(l.unit_code)}</span> • ${TapRide.escapeHtml(l.start_station_code)} → ${TapRide.escapeHtml(l.end_station_code || "...")}<div class="text-[10px] text-slate-400">${TapRide.escapeHtml(l.borrow_method)} / ${TapRide.escapeHtml(l.return_method || "-")}</div></td>
            <td class="px-3.5 py-2.5 space-y-1">
              ${l.location_soft_flag ? `<span class="inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-semibold">📍 Soft-Flag GPS</span>` : `<span class="text-[10px] text-emerald-700">GPS Valid</span>`}
              ${l.return_photo_url ? `<div><a href="${TapRide.escapeHtml(l.return_photo_url)}" target="_blank" class="text-[10px] text-umy-700 underline font-semibold">Lihat Foto Watermark</a></div>` : ""}
            </td>
            <td class="px-3.5 py-2.5"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${badge}">${TapRide.escapeHtml(l.status)}</span></td>
          </tr>`;
        })
        .join("")}</tbody></table></div>`;
  }

  async function fetchIot() {
    const st = document.getElementById("admin-iot-station").value;
    const status = document.getElementById("admin-iot-status").value;
    const res = await TapRide.apiFetch(`/api/admin/iot?station=${st}&status=${status}`);
    if (!res.ok) return;
    const devices = res.data.devices || [];
    document.getElementById("admin-iot-count").textContent = `${devices.length} unit`;

    const labelMap = {
      LOCKED_12V: `<span class="text-umy-700">Terkunci 12V</span>`,
      UNLOCKED_ACTIVE: `<span class="text-blue-700">Terbuka (Aktif)</span>`,
      MECHANIC_LOCKED: `<span class="text-amber-700">Dikunci Mekanik</span>`,
      NEEDS_CHECK: `<span class="text-red-700">Perlu Cek</span>`,
      INACTIVE: `<span class="text-slate-500">Sedang Tidak Aktif</span>`,
    };

    document.getElementById("admin-iot-table").innerHTML = `<div class="overflow-x-auto rounded-2xl border border-slate-200"><table class="w-full text-xs text-left">
      <thead class="bg-slate-50 text-slate-600 font-semibold border-b"><tr><th class="px-3.5 py-2.5">Unit</th><th class="px-3.5 py-2.5">Pos</th><th class="px-3.5 py-2.5">Modul RFID &amp; Tegangan</th><th class="px-3.5 py-2.5">Solenoid</th><th class="px-3.5 py-2.5">Status Kunci</th></tr></thead>
      <tbody class="divide-y divide-slate-100">${devices
        .map((d) => {
          const lowVolt = d.iot_voltage < 11.5 && d.iot_display_category !== "INACTIVE";
          const rfidHtml =
            d.iot_display_category === "INACTIVE"
              ? `<span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[10px] font-bold">Offline / 0.0V</span>`
              : d.iot_rfid_status === "NEEDS_CHECK" || lowVolt
                ? `<span class="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-bold">⚠ Perlu Cek (${d.iot_voltage}V)</span>`
                : `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">Normal • ${d.iot_voltage}V</span>`;
          return `<tr>
            <td class="px-3.5 py-2.5 font-mono font-bold">${TapRide.escapeHtml(d.unit_code)}</td>
            <td class="px-3.5 py-2.5">${TapRide.escapeHtml(d.current_station_code)} — ${TapRide.escapeHtml(d.station_name)}</td>
            <td class="px-3.5 py-2.5">${rfidHtml}</td>
            <td class="px-3.5 py-2.5 text-slate-700">${TapRide.escapeHtml(d.solenoid_state)}</td>
            <td class="px-3.5 py-2.5 font-semibold">${labelMap[d.iot_display_category] || TapRide.escapeHtml(d.iot_display_category)}</td>
          </tr>`;
        })
        .join("")}</tbody></table></div>`;
  }

  async function updateTicket(id, status, note) {
    const res = await TapRide.apiFetch(`/api/tickets/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status, ...(note ? { resolution_note: note } : {}) }),
    });
    if (!res.ok) return TapRide.showToast("error", res.error || "Gagal memperbarui tiket.");
    TapRide.showToast("success", res.data.message);
    document.getElementById("admin-resolve-modal").classList.add("hidden");
    fetchCore();
    fetchIot();
  }

  // Bindings
  document.querySelectorAll(".admin-tab-btn").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.adminTab)));
  document.getElementById("admin-stage-select").addEventListener("change", async (e) => {
    const stage_mode = e.target.value;
    const res = await TapRide.apiFetch("/api/system/mode", {
      method: "PATCH",
      body: JSON.stringify({ stage_mode }),
    });
    if (!res.ok) return TapRide.showToast("error", res.error || "Gagal mengubah tahap.");
    TapRide.showToast("success", stage_mode === "TAHAP_1" ? "Beralih ke Tahap 1 (2 Pos Software-Only)." : "Beralih ke Tahap 2 (Smart-Lock IoT + QR).");
    if (window.TapRideMahasiswaBridge) window.TapRideMahasiswaBridge.setStageMode(stage_mode);
    fetchCore();
  });

  ["admin-log-search", "admin-log-station", "admin-log-status", "admin-log-overdue", "admin-log-date-from", "admin-log-date-to"].forEach((id) => {
    document.getElementById(id).addEventListener(id === "admin-log-search" ? "input" : "change", fetchLogs);
  });
  document.getElementById("admin-log-date-preset").addEventListener("change", (e) => {
    const isCustom = e.target.value === "custom";
    document.getElementById("admin-log-custom-dates").classList.toggle("hidden", !isCustom);
    if (isCustom && !document.getElementById("admin-log-date-from").value) {
      const today = toYmd(new Date());
      document.getElementById("admin-log-date-from").value = today;
      document.getElementById("admin-log-date-to").value = today;
    }
    fetchLogs();
  });

  document.querySelectorAll(".admin-ticket-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      ticketDatePreset = btn.dataset.ticketPreset;
      document.querySelectorAll(".admin-ticket-preset-btn").forEach((b) => {
        const active = b.dataset.ticketPreset === ticketDatePreset;
        b.className = `admin-ticket-preset-btn px-3 py-1.5 rounded-xl text-xs font-semibold ${
          active ? "bg-umy-600 text-white" : "bg-white border border-slate-200 text-slate-700 hover:bg-umy-50"
        }`;
      });
      const isCustom = ticketDatePreset === "custom";
      document.getElementById("admin-ticket-custom-dates").classList.toggle("hidden", !isCustom);
      if (isCustom && !document.getElementById("admin-ticket-date-from").value) {
        const today = toYmd(new Date());
        document.getElementById("admin-ticket-date-from").value = today;
        document.getElementById("admin-ticket-date-to").value = today;
      }
      fetchCore();
    });
  });
  ["admin-ticket-date-from", "admin-ticket-date-to"].forEach((id) => {
    document.getElementById(id).addEventListener("change", fetchCore);
  });
  ["admin-iot-station", "admin-iot-status"].forEach((id) => {
    document.getElementById(id).addEventListener("change", fetchIot);
  });

  document.getElementById("admin-resolve-cancel").addEventListener("click", () => document.getElementById("admin-resolve-modal").classList.add("hidden"));
  document.getElementById("admin-resolve-confirm").addEventListener("click", () => {
    const note = document.getElementById("admin-resolve-note").value.trim();
    if (note.length < 5) return TapRide.showToast("error", "Catatan perbaikan minimal 5 karakter.");
    updateTicket(Number(document.getElementById("admin-resolve-id").value), "RESOLVED", note);
  });

  document.getElementById("admin-unsuspend-cancel").addEventListener("click", () => document.getElementById("admin-unsuspend-modal").classList.add("hidden"));
  document.getElementById("admin-unsuspend-confirm").addEventListener("click", async () => {
    const berita_acara = document.getElementById("admin-unsuspend-note").value.trim();
    if (berita_acara.length < 10) return TapRide.showToast("error", "Berita acara minimal 10 karakter.");
    const id = Number(document.getElementById("admin-unsuspend-id").value);
    const res = await TapRide.apiFetch(`/api/admin/users/${id}/unsuspend`, {
      method: "PATCH",
      body: JSON.stringify({ berita_acara }),
    });
    if (!res.ok) return TapRide.showToast("error", res.error || "Gagal memulihkan akun.");
    TapRide.showToast("success", res.data.message);
    document.getElementById("admin-unsuspend-modal").classList.add("hidden");
    fetchCore();
  });

  const closeStaff = () => document.getElementById("admin-staff-modal").classList.add("hidden");
  document.getElementById("admin-open-staff-modal").addEventListener("click", () => document.getElementById("admin-staff-modal").classList.remove("hidden"));
  document.getElementById("admin-staff-close").addEventListener("click", closeStaff);
  document.getElementById("admin-staff-cancel").addEventListener("click", closeStaff);
  document.getElementById("admin-staff-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await TapRide.apiFetch("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({
        full_name: document.getElementById("staff-name").value.trim(),
        nim_or_nip: document.getElementById("staff-nip").value.replace(/\D/g, ""),
        email: document.getElementById("staff-email").value.trim().toLowerCase(),
        role: document.getElementById("staff-role").value,
        password: document.getElementById("staff-pass").value,
      }),
    });
    if (!res.ok) return TapRide.showToast("error", res.error || "Gagal menambahkan staf.");
    TapRide.showToast("success", res.data.message);
    e.target.reset();
    closeStaff();
    fetchCore();
  });

  TapRide.subscribeEvents(() => {
    fetchCore();
    fetchLogs();
    fetchIot();
  });

  fetchCore();
  fetchLogs();
  fetchIot();
})();
