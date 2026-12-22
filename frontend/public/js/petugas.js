(function () {
  const root = document.getElementById("petugas-root");
  if (!root) return;

  const QR_TTL = 300; // 5 menit

  const state = {
    tab: "qr",
    station: "P1",
    countdown: QR_TTL,
    loans: [],
    historyLoans: [],
    historyPreset: "all",
    alerts: [],
  };

  function toYmd(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function resolvePetugasDateRange() {
    const today = new Date();
    if (state.historyPreset === "today") {
      const d = toYmd(today);
      return { from: d, to: d };
    }
    if (state.historyPreset === "3d") {
      const start = new Date(today);
      start.setDate(start.getDate() - 3);
      return { from: toYmd(start), to: toYmd(today) };
    }
    if (state.historyPreset === "7d") {
      const start = new Date(today);
      start.setDate(start.getDate() - 7);
      return { from: toYmd(start), to: toYmd(today) };
    }
    if (state.historyPreset === "custom") {
      return {
        from: document.getElementById("petugas-date-from")?.value || "",
        to: document.getElementById("petugas-date-to")?.value || "",
      };
    }
    return { from: "", to: "" };
  }

  function setTab(nextTab) {
    state.tab = nextTab;
    ["qr", "verifikasi", "aktif", "riwayat"].forEach((t) => {
      document.getElementById(`petugas-tab-${t}`).classList.toggle("hidden", t !== nextTab);
    });
    document.querySelectorAll(".petugas-tab-btn").forEach((btn) => {
      const active = btn.dataset.petugasTab === nextTab;
      btn.classList.toggle("border-umy-600", active);
      btn.classList.toggle("text-umy-800", active);
      btn.classList.toggle("bg-umy-50/70", active);
      btn.classList.toggle("border-transparent", !active);
      btn.classList.toggle("text-slate-500", !active);
    });
  }

  async function fetchQr(force = false) {
    const res = await TapRide.apiFetch(`/api/stations/${state.station}/qr`, {
      method: force ? "POST" : "GET",
    });
    if (res.ok && res.data.qr) {
      const qr = res.data.qr;
      document.getElementById("petugas-qr-img").src = qr.qr_data_url;
      document.getElementById("petugas-qr-code").textContent = qr.token_code;
      state.countdown = qr.seconds_remaining ?? QR_TTL;
      renderCountdown();
      if (window.TapRideMahasiswaBridge) {
        window.TapRideMahasiswaBridge.setActiveQrToken(qr.token_code);
      }
    }
  }

  function renderCountdown() {
    const mins = Math.floor(Math.max(0, state.countdown) / 60);
    const secs = Math.max(0, state.countdown) % 60;
    const formatted = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    document.getElementById("petugas-qr-countdown").textContent = `Berganti dalam ${formatted}`;
    const bar = document.getElementById("petugas-qr-bar");
    bar.style.width = `${Math.min(100, (state.countdown / QR_TTL) * 100)}%`;
    bar.className = `h-full transition-all duration-1000 ${state.countdown <= 30 ? "bg-amber-500" : "bg-umy-600"}`;
  }

  function renderAlerts() {
    const box = document.getElementById("petugas-scan-alerts");
    if (state.alerts.length === 0) return;
    box.innerHTML = state.alerts
      .map(
        (a) => `
      <div class="p-3 rounded-xl border border-umy-200 bg-umy-50/60 space-y-1">
        <div class="flex items-center justify-between text-xs">
          <span class="font-bold text-umy-900">${TapRide.escapeHtml(a.action_label)} • Unit ${TapRide.escapeHtml(a.unit_code)}</span>
          <span class="text-[10px] font-mono text-slate-500">${TapRide.escapeHtml(a.time)}</span>
        </div>
        <div class="text-xs text-slate-800"><strong>${TapRide.escapeHtml(a.user_name)}</strong> (${TapRide.escapeHtml(a.user_nim)}) • ${TapRide.escapeHtml(a.trx_code)}</div>
        ${
          a.location_soft_flag
            ? `<div class="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">📍 Soft-Flag Lokasi: ${TapRide.escapeHtml(a.location_flag_note || "> 50m dari pos")}</div>`
            : ""
        }
      </div>`
      )
      .join("");
  }

  function getSlaRemaining(deadlineIso) {
    if (!deadlineIso) return "15–30 mnt";
    const diff = Math.ceil((new Date(deadlineIso).getTime() - Date.now()) / 60_000);
    return diff <= 0 ? "SLA Terlewat!" : `Sisa ${diff} menit`;
  }

  function renderLoans() {
    const pending = state.loans.filter((l) => l.status === "PENDING_VERIFICATION");
    const active = state.loans.filter((l) => l.status === "ACTIVE" || l.status === "OVERDUE");
    const history = state.historyLoans.filter((l) => l.status === "COMPLETED" || l.status === "REJECTED_FRAUD");

    const verifBadge = document.getElementById("petugas-badge-verif");
    verifBadge.textContent = String(pending.length);
    verifBadge.className = `text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
      pending.length > 0 ? "bg-red-500 text-white" : "bg-slate-200 text-slate-700"
    }`;
    document.getElementById("petugas-badge-aktif").textContent = String(active.length);
    document.getElementById("petugas-badge-riwayat").textContent = String(history.length);

    // Tab Verifikasi
    const verifList = document.getElementById("petugas-verif-list");
    if (pending.length === 0) {
      verifList.innerHTML = `<div class="md:col-span-2 rounded-2xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-400">Tidak ada antrean verifikasi foto saat ini.</div>`;
    } else {
      verifList.innerHTML = pending
        .map(
          (l) => `
        <div class="rounded-2xl border border-amber-200 bg-amber-50/30 p-4 space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-xs font-mono font-bold text-slate-900">${TapRide.escapeHtml(l.trx_code)} • Unit ${TapRide.escapeHtml(l.unit_code)}</div>
              <div class="text-xs text-slate-700">${TapRide.escapeHtml(l.user_name)} (${TapRide.escapeHtml(l.user_nim)})</div>
              <div class="text-[11px] text-slate-500">Dikembalikan ke Pos ${TapRide.escapeHtml(l.end_station_code)} (${TapRide.escapeHtml(l.end_station_name)})</div>
            </div>
            <span class="text-[10px] font-bold px-2 py-1 rounded-full bg-amber-100 text-amber-800 shrink-0">⏱ ${getSlaRemaining(l.verification_deadline_at)}</span>
          </div>
          ${l.return_photo_url ? `<div class="rounded-xl overflow-hidden border border-slate-200 bg-slate-900"><img src="${TapRide.escapeHtml(l.return_photo_url)}" alt="Bukti" class="w-full h-44 object-cover" /></div>` : ""}
          <div class="grid grid-cols-2 gap-2">
            <button type="button" data-approve-id="${l.id}" class="petugas-approve-btn py-2 px-3 rounded-xl bg-umy-600 hover:bg-umy-700 text-white text-xs font-bold">✓ Konfirmasi Fisik Valid</button>
            <button type="button" data-reject-id="${l.id}" data-reject-label="${TapRide.escapeHtml(l.trx_code + ' (' + l.user_name + ' / ' + l.user_nim + ')')}" class="petugas-reject-open-btn py-2 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold">✕ Fiktif / Tolak &amp; Suspend</button>
          </div>
        </div>`
        )
        .join("");

      verifList.querySelectorAll(".petugas-approve-btn").forEach((b) => {
        b.addEventListener("click", () => verifyLoan(Number(b.dataset.approveId), "APPROVE"));
      });
      verifList.querySelectorAll(".petugas-reject-open-btn").forEach((b) => {
        b.addEventListener("click", () => {
          document.getElementById("petugas-reject-loan-id").value = b.dataset.rejectId;
          document.getElementById("petugas-reject-sub").textContent =
            `Transaksi ${b.dataset.rejectLabel}. Menolak verifikasi akan otomatis Auto-Suspend akun & eskalasi Kemahasiswaan.`;
          document.getElementById("petugas-reject-reason").value = "";
          document.getElementById("petugas-reject-modal").classList.remove("hidden");
        });
      });
    }

    // Tab Aktif
    document.getElementById("petugas-aktif-title").textContent = `Sepeda Sedang Keluar (${active.length} unit)`;
    document.getElementById("petugas-aktif-table").innerHTML =
      active.length === 0
        ? `<div class="rounded-2xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-400">Tidak ada sepeda yang sedang dipinjam saat ini.</div>`
        : `<div class="overflow-x-auto rounded-2xl border border-slate-200"><table class="w-full text-xs text-left">
            <thead class="bg-slate-50 text-slate-600 font-semibold border-b"><tr><th class="px-3.5 py-2.5">TRX</th><th class="px-3.5 py-2.5">Mahasiswa</th><th class="px-3.5 py-2.5">Unit &amp; Pos</th><th class="px-3.5 py-2.5">Pinjam</th><th class="px-3.5 py-2.5">Status</th><th class="px-3.5 py-2.5 text-right">Aksi Petugas</th></tr></thead>
            <tbody class="divide-y divide-slate-100">${active
              .map(
                (l) => `<tr>
                <td class="px-3.5 py-2.5 font-mono font-bold">${TapRide.escapeHtml(l.trx_code)}</td>
                <td class="px-3.5 py-2.5"><div class="font-semibold">${TapRide.escapeHtml(l.user_name)}</div><div class="text-[11px] text-slate-500">${TapRide.escapeHtml(l.user_nim)}</div></td>
                <td class="px-3.5 py-2.5"><span class="font-bold text-umy-800">${TapRide.escapeHtml(l.unit_code)}</span> • ${TapRide.escapeHtml(l.start_station_code)}</td>
                <td class="px-3.5 py-2.5 text-slate-600">${new Date(l.borrowed_at).toLocaleTimeString("id-ID")}</td>
                <td class="px-3.5 py-2.5">${
                  l.is_overdue || l.status === "OVERDUE"
                    ? `<span class="px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold text-[10px]">⚠ Terlambat (&gt; 18.00 WIB)</span>`
                    : `<span class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px]">Berlangsung</span>`
                }</td>
                <td class="px-3.5 py-2.5 text-right">
                  <button type="button"
                    data-manual-return-id="${l.id}"
                    data-manual-return-label="${TapRide.escapeHtml(l.trx_code + ' • ' + l.unit_code + ' (' + l.user_name + ')')}"
                    class="petugas-manual-return-open px-2.5 py-1.5 rounded-lg bg-umy-600 hover:bg-umy-700 text-white text-[11px] font-bold whitespace-nowrap">
                    ✓ Kembali Lewat Petugas
                  </button>
                </td>
              </tr>`
              )
              .join("")}</tbody></table></div>`;

    document.querySelectorAll(".petugas-manual-return-open").forEach((b) => {
      b.addEventListener("click", () => {
        document.getElementById("petugas-manual-return-id").value = b.dataset.manualReturnId;
        document.getElementById("petugas-manual-return-sub").textContent =
          `Konfirmasi pengembalian fisik sepeda ${b.dataset.manualReturnLabel} melalui petugas yang berjaga.`;
        document.getElementById("petugas-manual-return-station").value = state.station;
        document.getElementById("petugas-manual-return-modal").classList.remove("hidden");
      });
    });

    // Tab Riwayat
    const overdueCount = active.filter((l) => l.is_overdue || l.status === "OVERDUE").length;
    document.getElementById("petugas-audit-banner").textContent =
      `Rekap Audit Sore (Batas 18.00 WIB): ${history.length} transaksi selesai/ditolak tampil • ${overdueCount} sedang terlambat`;
    document.getElementById("petugas-riwayat-table").innerHTML =
      history.length === 0
        ? `<div class="rounded-2xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-400">Tidak ada riwayat transaksi pada rentang tanggal yang dipilih.</div>`
        : `<div class="overflow-x-auto rounded-2xl border border-slate-200"><table class="w-full text-xs text-left">
      <thead class="bg-slate-50 text-slate-600 font-semibold border-b"><tr><th class="px-3.5 py-2.5">TRX &amp; Tanggal</th><th class="px-3.5 py-2.5">Mahasiswa</th><th class="px-3.5 py-2.5">Unit</th><th class="px-3.5 py-2.5">Rute &amp; Metode</th><th class="px-3.5 py-2.5">Status</th></tr></thead>
      <tbody class="divide-y divide-slate-100">${history
        .map(
          (l) => `<tr>
          <td class="px-3.5 py-2.5"><div class="font-mono font-bold">${TapRide.escapeHtml(l.trx_code)}</div><div class="text-[10px] text-slate-400">${new Date(l.borrowed_at).toLocaleString("id-ID")}</div></td>
          <td class="px-3.5 py-2.5">${TapRide.escapeHtml(l.user_name)} <span class="text-slate-400">(${TapRide.escapeHtml(l.user_nim)})</span></td>
          <td class="px-3.5 py-2.5 font-mono font-semibold">${TapRide.escapeHtml(l.unit_code)}</td>
          <td class="px-3.5 py-2.5 text-slate-600">${TapRide.escapeHtml(l.start_station_code)} → ${TapRide.escapeHtml(l.end_station_code || "-")} (${l.return_method === "MANUAL_PETUGAS" ? "Lewat Petugas" : TapRide.escapeHtml(l.return_method || "-")})</td>
          <td class="px-3.5 py-2.5"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${l.status === "COMPLETED" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-700"}">${TapRide.escapeHtml(l.status)}</span></td>
        </tr>`
        )
        .join("")}</tbody></table></div>`;
  }

  async function verifyLoan(loanId, decision, reason) {
    const res = await TapRide.apiFetch(`/api/loans/${loanId}/verify`, {
      method: "POST",
      body: JSON.stringify({ decision, ...(decision === "REJECT" ? { rejection_reason: reason } : {}) }),
    });
    if (!res.ok) return TapRide.showToast("error", res.error || "Gagal memproses verifikasi.");
    TapRide.showToast(decision === "APPROVE" ? "success" : "warning", res.data.message);
    document.getElementById("petugas-reject-modal").classList.add("hidden");
    await fetchLoans();
  }

  async function fetchLoans() {
    const range = resolvePetugasDateRange();
    const qs = new URLSearchParams();
    if (range.from) qs.set("date_from", range.from);
    if (range.to) qs.set("date_to", range.to);
    const histUrl = qs.toString() ? `/api/loans?${qs.toString()}` : "/api/loans";

    const [allRes, histRes] = await Promise.all([
      TapRide.apiFetch("/api/loans"),
      qs.toString() ? TapRide.apiFetch(histUrl) : Promise.resolve(null),
    ]);
    if (allRes.ok) {
      state.loans = allRes.data.loans;
      state.historyLoans = histRes && histRes.ok ? histRes.data.loans : allRes.data.loans;
      renderLoans();
    }
  }

  // Bindings
  document.querySelectorAll(".petugas-tab-btn").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.petugasTab)));
  document.querySelectorAll(".petugas-date-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.historyPreset = btn.dataset.petugasPreset;
      document.querySelectorAll(".petugas-date-preset-btn").forEach((b) => {
        const active = b.dataset.petugasPreset === state.historyPreset;
        b.className = `petugas-date-preset-btn px-3 py-1.5 rounded-xl text-xs font-semibold ${
          active ? "bg-umy-600 text-white" : "bg-white border border-slate-200 text-slate-700 hover:bg-umy-50"
        }`;
      });
      const isCustom = state.historyPreset === "custom";
      document.getElementById("petugas-custom-dates").classList.toggle("hidden", !isCustom);
      if (isCustom && !document.getElementById("petugas-date-from").value) {
        const today = toYmd(new Date());
        document.getElementById("petugas-date-from").value = today;
        document.getElementById("petugas-date-to").value = today;
      }
      fetchLoans();
    });
  });
  ["petugas-date-from", "petugas-date-to"].forEach((id) => {
    document.getElementById(id).addEventListener("change", fetchLoans);
  });
  document.getElementById("petugas-station-select").addEventListener("change", (e) => {
    state.station = e.target.value;
    fetchQr(false);
  });
  document.getElementById("petugas-qr-rotate-btn").addEventListener("click", () => fetchQr(true));
  document.getElementById("petugas-reject-cancel").addEventListener("click", () => {
    document.getElementById("petugas-reject-modal").classList.add("hidden");
  });
  document.getElementById("petugas-reject-confirm").addEventListener("click", () => {
    const reason = document.getElementById("petugas-reject-reason").value.trim();
    if (reason.length < 10) return TapRide.showToast("error", "Alasan penolakan wajib minimal 10 karakter.");
    verifyLoan(Number(document.getElementById("petugas-reject-loan-id").value), "REJECT", reason);
  });
  document.getElementById("petugas-manual-return-cancel").addEventListener("click", () => {
    document.getElementById("petugas-manual-return-modal").classList.add("hidden");
  });
  document.getElementById("petugas-manual-return-confirm").addEventListener("click", async () => {
    const id = Number(document.getElementById("petugas-manual-return-id").value);
    const station_code = document.getElementById("petugas-manual-return-station").value;
    const res = await TapRide.apiFetch(`/api/loans/${id}/return-manual`, {
      method: "POST",
      body: JSON.stringify({ station_code }),
    });
    if (!res.ok) return TapRide.showToast("error", res.error || "Gagal memproses pengembalian lewat petugas.");
    TapRide.showToast("success", res.data.message);
    document.getElementById("petugas-manual-return-modal").classList.add("hidden");
    await fetchLoans();
  });

  TapRide.subscribeEvents((ev) => {
    if (ev.type === "LOAN_CREATED" || ev.type === "LOAN_RETURNED") {
      const p = ev.payload || {};
      state.alerts.unshift({
        trx_code: p.trx_code || "TRX",
        user_name: p.user_name || "Mahasiswa",
        user_nim: p.user_nim || "-",
        unit_code: p.unit_code || "-",
        action_label: p.action_label || ev.type,
        location_soft_flag: Boolean(p.location_soft_flag),
        location_flag_note: p.location_flag_note || null,
        time: new Date().toLocaleTimeString("id-ID"),
      });
      state.alerts = state.alerts.slice(0, 5);
      renderAlerts();
      fetchLoans();
      fetchQr(false);
    } else if (ev.type !== "CONNECTED") {
      fetchLoans();
      if (ev.type === "QR_ROTATED" && (!ev.stationCode || ev.stationCode === state.station)) fetchQr(false);
    }
  });

  setInterval(() => {
    state.countdown -= 1;
    if (state.countdown <= 0) {
      state.countdown = QR_TTL;
      fetchQr(false);
    }
    renderCountdown();
  }, 1000);
  setInterval(fetchLoans, 10_000);

  fetchQr(false);
  fetchLoans();
})();
