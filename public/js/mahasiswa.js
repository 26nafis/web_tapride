(function () {
  const root = document.getElementById("mhs-root");
  if (!root) return;

  const state = {
    demoMode: root.dataset.demoMode === "true",
    userId: Number(root.dataset.userId),
    userName: root.dataset.userName,
    userNim: root.dataset.userNim,
    userRfid: root.dataset.userRfid || "",
    userStatus: root.dataset.userStatus || "ACTIVE",
    suspendedReason: root.dataset.userSuspendedReason || "",
    stageMode: root.dataset.stageMode || "TAHAP_1",
    tab: "scan",
    stations: [],
    loans: [],
    detectedStation: null,
    selectedBikeId: null,
    demoActiveQrToken: "",
    qrStream: null,
    qrScanTimer: null,
    scanningLock: false,
    preferredFacing: "environment",
    photoStream: null,
    capturedPhoto: null,
    expandedLoanId: null,
  };

  function extractTokenFromQr(rawText) {
    const str = String(rawText || "").trim();
    const urlMatch = str.match(/[?&]qr=(P[1-9]-?[A-Z0-9]{4})/i);
    if (urlMatch) return TapRide.formatTokenInput(urlMatch[1]);
    const directMatch = str.match(/(P[1-9]-?[A-Z0-9]{4})/i);
    if (directMatch) return TapRide.formatTokenInput(directMatch[1]);
    return TapRide.formatTokenInput(str);
  }

  function playScanBeep() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(920, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } catch {
      // ignore audio autoplay restriction
    }
  }

  function headers() {
    const h = {};
    if (state.demoMode && state.userId) h["x-demo-user-id"] = String(state.userId);
    return h;
  }

  function setTab(nextTab) {
    state.tab = nextTab;
    ["cek", "scan", "riwayat"].forEach((t) => {
      document.getElementById(`mhs-tab-${t}`).classList.toggle("hidden", t !== nextTab);
    });
    document.querySelectorAll(".mhs-nav-btn").forEach((btn) => {
      const active = btn.dataset.mhsNav === nextTab;
      if (btn.dataset.mhsNav === "scan") {
        btn.className = `mhs-nav-btn flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[11px] font-bold transition ${
          active ? "bg-umy-600 text-white shadow-sm" : "bg-umy-50 text-umy-700"
        }`;
      } else {
        btn.className = `mhs-nav-btn flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[11px] font-semibold transition ${
          active ? "text-umy-700 bg-umy-50" : "text-slate-500"
        }`;
      }
    });
  }

  function formatDuration(iso) {
    const secs = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function getActiveLoan() {
    return state.loans.find((l) => ["ACTIVE", "OVERDUE", "PENDING_VERIFICATION"].includes(l.status));
  }

  function renderUserHeader() {
    document.getElementById("mhs-header-user").textContent = `${state.userName} • ${state.userNim}`;
    const badge = document.getElementById("mhs-status-badge");
    badge.textContent = state.userStatus === "SUSPENDED" ? "SUSPENDED" : "Aktif";
    badge.className = `text-[10px] font-bold px-2 py-0.5 rounded-full ${
      state.userStatus === "SUSPENDED" ? "bg-red-100 text-red-700" : "bg-umy-100 text-umy-800"
    }`;
    const banner = document.getElementById("mhs-suspended-banner");
    banner.classList.toggle("hidden", state.userStatus !== "SUSPENDED");
    document.getElementById("mhs-suspended-text").textContent =
      (state.suspendedReason || "Pelanggaran verifikasi pengembalian.") +
      " Selesaikan di Bagian Kemahasiswaan/Admisi UMY.";
    document.getElementById("mhs-rfid-badge").textContent = state.userRfid || "Belum terdaftar";
    document.getElementById("mhs-tahap2-box").classList.toggle("hidden", state.stageMode !== "TAHAP_2");
  }

  function renderStations() {
    document.getElementById("mhs-cek-subtitle").textContent =
      `Stok real-time 9 pos kampus UMY (${state.stageMode === "TAHAP_1" ? "Tahap 1: Uji Coba 2 Pos" : "Tahap 2: Smart-Lock IoT + QR"})`;
    const list = document.getElementById("mhs-stations-list");
    list.innerHTML = state.stations
      .map((st) => {
        const activePos = state.stageMode === "TAHAP_2" || st.is_trial_active;
        const badgeClass = st.is_trial_active
          ? "bg-emerald-100 text-emerald-800"
          : state.stageMode === "TAHAP_2"
            ? "bg-blue-100 text-blue-800"
            : "bg-slate-200 text-slate-600";
        const badgeText = st.is_trial_active
          ? "Aktif Uji Coba"
          : state.stageMode === "TAHAP_2"
            ? "Aktif Ekspansi"
            : "Belum Aktif";
        return `
          <div class="p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
            activePos ? "bg-white border-slate-200" : "bg-slate-50/70 border-slate-200/70 opacity-75"
          }">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="text-xs font-bold px-2 py-0.5 rounded-md bg-umy-100 text-umy-800">${TapRide.escapeHtml(st.code)}</span>
                <span class="text-sm font-semibold text-slate-900 truncate">${TapRide.escapeHtml(st.name)}</span>
              </div>
              <div class="mt-1.5">
                <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${badgeClass}">${badgeText}</span>
              </div>
            </div>
            <div class="text-right shrink-0">
              <div class="text-lg font-extrabold ${st.available_count > 0 ? "text-umy-700" : "text-slate-400"}">${st.available_count}</div>
              <div class="text-[10px] text-slate-500">unit siap pinjam</div>
            </div>
          </div>`;
      })
      .join("");

    // Update photo station select
    const photoSel = document.getElementById("mhs-photo-station");
    if (photoSel) {
      const allowed = state.stations.filter((s) => state.stageMode === "TAHAP_2" || s.is_trial_active);
      photoSel.innerHTML = allowed
        .map((s) => `<option value="${s.code}">${s.code} — ${TapRide.escapeHtml(s.name)}</option>`)
        .join("");
    }
  }

  function renderScanTab() {
    const activeLoan = getActiveLoan();
    const card = document.getElementById("mhs-active-loan-card");
    const borrowPanel = document.getElementById("mhs-borrow-panel");
    const scannerPanel = document.getElementById("mhs-scanner-panel");
    document.getElementById("mhs-nav-center-label").textContent = activeLoan ? "Kembali / Status" : "Scan QR";

    if (activeLoan) {
      const boxCls =
        activeLoan.status === "PENDING_VERIFICATION"
          ? "bg-amber-50 border-amber-300"
          : activeLoan.status === "OVERDUE"
            ? "bg-red-50 border-red-300"
            : "bg-umy-50 border-umy-200";
      const titleText =
        activeLoan.status === "PENDING_VERIFICATION"
          ? "Menunggu Verifikasi Fisik Satpam"
          : activeLoan.status === "OVERDUE"
            ? "Peminjaman Terlambat (> 18.00 WIB)"
            : "Pinjaman Sedang Berlangsung";
      card.className = `rounded-2xl p-4 border space-y-3 ${boxCls}`;
      card.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-[11px] font-bold uppercase tracking-wider text-umy-800">${titleText}</div>
            <div class="text-base font-extrabold text-slate-900 mt-0.5">Unit ${TapRide.escapeHtml(activeLoan.unit_code)} • ${TapRide.escapeHtml(activeLoan.trx_code)}</div>
          </div>
          <div class="text-right">
            <div id="mhs-live-timer" class="text-sm font-mono font-bold text-umy-800">${formatDuration(activeLoan.borrowed_at)}</div>
            <div class="text-[10px] text-slate-600">Bebas durasi • Maks 18.00 WIB</div>
          </div>
        </div>
        <div class="text-xs text-slate-700 flex items-center justify-between border-t border-black/5 pt-2">
          <span>Pos Awal: ${TapRide.escapeHtml(activeLoan.start_station_code)} (${TapRide.escapeHtml(activeLoan.start_station_name)})</span>
          <span class="font-semibold">${TapRide.escapeHtml(activeLoan.borrow_method)}</span>
        </div>
        ${
          activeLoan.status === "PENDING_VERIFICATION"
            ? `<p class="text-xs text-amber-900 bg-white/80 rounded-xl p-2.5 border border-amber-200">Bukti foto ber-watermark server telah dikirim ke Konsol Petugas Pos <strong>${TapRide.escapeHtml(activeLoan.end_station_code)}</strong>. Cek fisik maks. 15–30 menit.</p>`
            : `<button type="button" id="mhs-open-photo-btn" class="w-full py-2 px-3 rounded-xl bg-white hover:bg-slate-50 border border-umy-300 text-umy-800 text-xs font-semibold">📷 Pos tanpa petugas? Kembalikan via foto (Live Camera-Only)</button>`
        }`;
      const photoBtn = document.getElementById("mhs-open-photo-btn");
      if (photoBtn) photoBtn.addEventListener("click", openPhotoModal);
    } else {
      card.className = "hidden";
      card.innerHTML = "";
    }

    if (state.detectedStation && !activeLoan) {
      borrowPanel.classList.remove("hidden");
      scannerPanel.classList.add("hidden");
      document.getElementById("mhs-detected-code").textContent = `QR TERVERIFIKASI • ${state.detectedStation.token}`;
      document.getElementById("mhs-detected-name").textContent = `${state.detectedStation.code} — ${state.detectedStation.name}`;

      const stSelect = document.getElementById("mhs-borrow-station-select");
      const availStations = state.detectedStation.stations || [];
      if (stSelect) {
        stSelect.innerHTML = availStations
          .map((s) => `<option value="${s.code}" ${s.code === state.detectedStation.code ? "selected" : ""}>${s.code} — ${TapRide.escapeHtml(s.name)}</option>`)
          .join("");
      }

      const bikes = state.detectedStation.bikes || [];
      document.getElementById("mhs-bikes-label").textContent = `Pilih Plat Nomor Sepeda Siap Pakai (${bikes.length} unit tersedia)`;
      const grid = document.getElementById("mhs-bikes-grid");
      grid.innerHTML =
        bikes.length === 0
          ? `<div class="col-span-3 text-xs text-amber-700 bg-amber-50 p-3 rounded-xl border border-amber-200">Tidak ada unit siap pakai di pos ini.</div>`
          : bikes
              .map(
                (b) => `
                <button type="button" data-bike-id="${b.id}" class="mhs-bike-pick py-2 px-1.5 rounded-xl text-[11px] font-mono font-bold border transition whitespace-nowrap ${
                  state.selectedBikeId === b.id
                    ? "bg-umy-600 text-white border-umy-700 shadow-sm"
                    : "bg-white text-slate-800 border-slate-200 hover:border-umy-400"
                }">${TapRide.escapeHtml(b.unit_code)}</button>`
              )
              .join("");
      grid.querySelectorAll(".mhs-bike-pick").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.selectedBikeId = Number(btn.dataset.bikeId);
          renderScanTab();
          updateConfirmBorrowDisabled();
        });
      });
      updateConfirmBorrowDisabled();
    } else {
      borrowPanel.classList.add("hidden");
      scannerPanel.classList.toggle("hidden", activeLoan?.status === "PENDING_VERIFICATION");
      document.getElementById("mhs-scanner-title").textContent = activeLoan
        ? "Kamera Scan QR Pengembalian"
        : "Kamera Scan QR Pos";
      document.getElementById("mhs-scanner-sub").textContent = activeLoan
        ? "Pindai 1 QR Dinamis Pos tujuan untuk menyelesaikan transaksi otomatis."
        : "Lokasi pos otomatis terdeteksi setelah QR Dinamis 30 detik terbaca.";
      const demoBtn = document.getElementById("mhs-demo-scan-btn");
      if (demoBtn) {
        const tok = state.demoActiveQrToken || "...";
        demoBtn.textContent = activeLoan ? `Pindai QR Kembali (${tok})` : `Pindai QR Pos (${tok})`;
      }
    }
  }

  function renderHistory() {
    const list = document.getElementById("mhs-history-list");
    if (state.loans.length === 0) {
      list.innerHTML = `<div class="text-center py-8 text-xs text-slate-400">Belum ada riwayat peminjaman.</div>`;
      return;
    }
    list.innerHTML = state.loans
      .map((l) => {
        const open = state.expandedLoanId === l.id;
        const badge =
          l.status === "COMPLETED"
            ? "bg-emerald-100 text-emerald-800"
            : l.status === "ACTIVE"
              ? "bg-blue-100 text-blue-800"
              : l.status === "PENDING_VERIFICATION"
                ? "bg-amber-100 text-amber-800"
                : "bg-red-100 text-red-700";
        return `
          <div class="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <button type="button" data-toggle-loan="${l.id}" class="mhs-acc-btn w-full p-3.5 text-left flex items-center justify-between gap-2 hover:bg-slate-50">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-mono font-bold text-slate-900">${TapRide.escapeHtml(l.trx_code)}</span>
                  <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${badge}">${TapRide.escapeHtml(l.status)}</span>
                </div>
                <div class="text-xs text-slate-500 mt-0.5">Unit ${TapRide.escapeHtml(l.unit_code)} • ${TapRide.escapeHtml(l.start_station_code)}${l.end_station_code ? " → " + TapRide.escapeHtml(l.end_station_code) : " (Berlangsung)"}</div>
              </div>
              <span class="text-xs text-slate-400">${open ? "▲" : "▼"}</span>
            </button>
            ${
              open
                ? `<div class="px-3.5 pb-3.5 pt-2 border-t border-slate-100 bg-slate-50/50 space-y-2 text-[11px]">
                    <div class="grid grid-cols-2 gap-y-1 text-slate-600">
                      <span>Pinjam:</span><span class="text-right font-medium text-slate-800">${new Date(l.borrowed_at).toLocaleString("id-ID")}</span>
                      <span>Kembali:</span><span class="text-right font-medium text-slate-800">${l.returned_at ? new Date(l.returned_at).toLocaleString("id-ID") : "—"}</span>
                      <span>Metode Pinjam:</span><span class="text-right font-medium text-slate-800">${TapRide.escapeHtml(l.borrow_method)}</span>
                      <span>Metode Kembali:</span><span class="text-right font-medium text-slate-800">${TapRide.escapeHtml(l.return_method || "—")}</span>
                    </div>
                    ${l.rejection_reason ? `<div class="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700">Ditolak petugas: ${TapRide.escapeHtml(l.rejection_reason)}</div>` : ""}
                    ${
                      l.status === "COMPLETED"
                        ? `<button type="button" data-receipt-loan="${l.id}" class="mhs-receipt-open-btn w-full py-2 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 font-semibold text-xs">🧾 Lihat Bukti Pengembalian</button>`
                        : ""
                    }
                    <button type="button" data-report-loan="${l.id}" data-report-trx="${TapRide.escapeHtml(l.trx_code)}" data-report-unit="${TapRide.escapeHtml(l.unit_code)}"
                      class="mhs-report-open-btn w-full py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-semibold text-xs">
                      🔧 Laporkan Kendala Rem / Unit
                    </button>
                  </div>`
                : ""
            }
          </div>`;
      })
      .join("");

    list.querySelectorAll(".mhs-acc-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = Number(btn.dataset.toggleLoan);
        state.expandedLoanId = state.expandedLoanId === id ? null : id;
        renderHistory();
      });
    });
    list.querySelectorAll(".mhs-receipt-open-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const loan = state.loans.find((x) => x.id === Number(btn.dataset.receiptLoan));
        if (!loan) return;
        const durMin = loan.returned_at
          ? Math.max(1, Math.round((new Date(loan.returned_at).getTime() - new Date(loan.borrowed_at).getTime()) / 60_000))
          : 1;
        showReturnReceipt({
          receipt_code: `BUKTI-${loan.trx_code}`,
          trx_code: loan.trx_code,
          user_name: loan.user_name || state.userName,
          user_nim: loan.user_nim || state.userNim,
          unit_code: loan.unit_code,
          start_station: `${loan.start_station_code} — ${loan.start_station_name || ""}`,
          end_station: `${loan.end_station_code || "-"} — ${loan.end_station_name || ""}`,
          borrowed_at: loan.borrowed_at,
          returned_at: loan.returned_at,
          duration_minutes: durMin,
          return_method: loan.return_method || "DYNAMIC_QR",
          bike_status_label: "READY / SIAP DIPAKAI KEMBALI (AVAILABLE)",
        });
      });
    });
    list.querySelectorAll(".mhs-report-open-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("mhs-report-loan-id").value = btn.dataset.reportLoan;
        document.getElementById("mhs-report-sub").textContent =
          `Transaksi ${btn.dataset.reportTrx} • Unit ${btn.dataset.reportUnit} akan langsung dikunci ke mekanik.`;
        document.getElementById("mhs-report-desc").value = "";
        document.getElementById("mhs-report-err").classList.add("hidden");
        document.getElementById("mhs-report-modal").classList.remove("hidden");
      });
    });
  }

  function updateConfirmBorrowDisabled() {
    const chk = document.getElementById("mhs-brake-checkbox");
    document.getElementById("mhs-confirm-borrow-btn").disabled = !(state.selectedBikeId && chk.checked);
  }

  async function fetchAll() {
    const [stRes, loanRes] = await Promise.all([
      TapRide.apiFetch("/api/stations"),
      TapRide.apiFetch("/api/loans", { headers: headers() }),
    ]);
    if (stRes.ok) {
      state.stations = stRes.data.stations;
      state.stageMode = stRes.data.stage_mode;
    }
    if (loanRes.ok) {
      state.loans = loanRes.data.loans;
      document.getElementById("mhs-hours-banner").classList.toggle("hidden", !loanRes.data.outside_operational_hours);
    }
    renderUserHeader();
    renderStations();
    renderScanTab();
    renderHistory();
  }

  function stopQrCamera() {
    if (state.qrScanTimer) {
      clearInterval(state.qrScanTimer);
      state.qrScanTimer = null;
    }
    if (state.qrStream) {
      state.qrStream.getTracks().forEach((t) => t.stop());
      state.qrStream = null;
    }
    state.scanningLock = false;
    const video = document.getElementById("mhs-qr-video");
    video.srcObject = null;
    video.classList.add("hidden");
    document.getElementById("mhs-scan-overlay").classList.add("hidden");
    document.getElementById("mhs-cam-placeholder").classList.remove("hidden");
    document.getElementById("mhs-stop-cam-btn").classList.add("hidden");
    document.getElementById("mhs-switch-cam-btn").classList.add("hidden");
  }

  async function inspectToken(rawToken, method) {
    const formatted = extractTokenFromQr(rawToken);
    const errEl = document.getElementById("mhs-token-err");
    errEl.classList.add("hidden");
    if (!/^P[1-9]-[A-Z0-9]{4}$/.test(formatted)) {
      errEl.textContent = "Format token wajib P1-84K9 (kode pos + 4 karakter).";
      errEl.classList.remove("hidden");
      return false;
    }

    const res = await TapRide.apiFetch("/api/qr/validate", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ token_code: formatted }),
    });
    if (!res.ok) {
      errEl.textContent = res.error || "Token QR tidak valid.";
      errEl.classList.remove("hidden");
      TapRide.showToast("error", res.error || "Token QR tidak valid.");
      return false;
    }

    stopQrCamera();
    if (res.data.mode === "RETURN") {
      const ret = await TapRide.apiFetch("/api/loans/return-qr", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ token_code: formatted, return_method: method }),
      });
      if (!ret.ok) {
        TapRide.showToast("error", ret.error || "Gagal memproses pengembalian.");
        return false;
      }
      TapRide.showToast("success", `Sepeda ${ret.data.unit_code} berhasil dikembalikan & siap dipakai kembali!`);
      document.getElementById("mhs-token-input").value = "";
      state.detectedStation = null;
      if (ret.data.receipt) showReturnReceipt(ret.data.receipt);
      await fetchAll();
      return true;
    }

    state.detectedStation = {
      code: res.data.station.code,
      name: res.data.station.name,
      token: formatted,
      method,
      stations: res.data.available_stations || [res.data.station],
      bikesByStation: res.data.available_bikes_by_station || { [res.data.station.code]: res.data.available_bikes || [] },
      bikes: res.data.available_bikes || [],
    };
    state.selectedBikeId = state.detectedStation.bikes[0]?.id || null;
    document.getElementById("mhs-brake-checkbox").checked = false;
    TapRide.showToast("success", `QR valid! Silakan pilih gedung peminjaman & unit sepeda siap pakai.`);
    renderScanTab();
    return true;
  }

  async function startQrCamera() {
    stopQrCamera();
    const errBox = document.getElementById("mhs-cam-error");
    errBox.classList.add("hidden");

    if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
      errBox.textContent =
        "Akses kamera diblokir browser pada koneksi HTTP non-localhost. Buka via HTTPS/localhost atau gunakan input kode token manual di bawah.";
      errBox.classList.remove("hidden");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      errBox.textContent = "Browser tidak mendukung kamera. Gunakan input token manual di bawah.";
      errBox.classList.remove("hidden");
      return;
    }

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: state.preferredFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch {
        errBox.textContent = "Kamera tidak tersedia atau izin ditolak. Izinkan kamera di browser atau gunakan input manual token QR di bawah.";
        errBox.classList.remove("hidden");
        return;
      }
    }

    state.qrStream = stream;
    const video = document.getElementById("mhs-qr-video");
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      // autoplay fallback
    }
    video.classList.remove("hidden");
    document.getElementById("mhs-scan-overlay").classList.remove("hidden");
    document.getElementById("mhs-cam-placeholder").classList.add("hidden");
    document.getElementById("mhs-stop-cam-btn").classList.remove("hidden");
    document.getElementById("mhs-switch-cam-btn").classList.remove("hidden");

    // Dual-engine QR decoder: Native BarcodeDetector (cepat) + jsQR fallback (universal)
    let barcodeDetector = null;
    if ("BarcodeDetector" in window) {
      try {
        barcodeDetector = new window.BarcodeDetector({ formats: ["qr_code"] });
      } catch {
        barcodeDetector = null;
      }
    }

    const canvas = document.getElementById("mhs-qr-canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const viewfinder = document.getElementById("mhs-viewfinder");
    const badge = document.getElementById("mhs-scan-live-badge");

    const onDetected = async (rawValue) => {
      if (state.scanningLock) return;
      const fmt = extractTokenFromQr(rawValue);
      if (!/^P[1-9]-[A-Z0-9]{4}$/.test(fmt)) return;

      state.scanningLock = true;
      playScanBeep();
      viewfinder.classList.add("border-emerald-400");
      badge.textContent = `✓ QR Terbaca: ${fmt} — Memvalidasi...`;
      document.getElementById("mhs-token-input").value = fmt;

      const ok = await inspectToken(fmt, "DYNAMIC_QR");
      setTimeout(() => {
        viewfinder.classList.remove("border-emerald-400");
        if (!ok && state.qrStream) {
          badge.textContent = "● Memindai QR Dinamis Pos...";
          state.scanningLock = false;
        }
      }, 1500);
    };

    state.qrScanTimer = setInterval(async () => {
      if (!state.qrStream || state.scanningLock || video.readyState < 2 || !video.videoWidth) return;

      // 1. Coba Native BarcodeDetector dulu (hardware-accelerated)
      if (barcodeDetector) {
        try {
          const results = await barcodeDetector.detect(video);
          if (results && results.length > 0 && results[0].rawValue) {
            await onDetected(results[0].rawValue);
            return;
          }
        } catch {
          // fallback ke jsQR
        }
      }

      // 2. Fallback jsQR dengan downscale maks 640px & attemptBoth (sangat cepat & akurat)
      if (typeof window.jsQR === "function") {
        const scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = window.jsQR(imgData.data, imgData.width, imgData.height, {
          inversionAttempts: "attemptBoth",
        });
        if (code?.data) {
          await onDetected(code.data);
        }
      }
    }, 150);
  }

  async function confirmBorrow() {
    if (!state.detectedStation || !state.selectedBikeId) return;
    const btn = document.getElementById("mhs-confirm-borrow-btn");
    btn.disabled = true;
    btn.textContent = "Mencatat Peminjaman...";

    let coords = { latitude: null, longitude: null };
    if (navigator.geolocation) {
      coords = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ latitude: null, longitude: null }), 1500);
        navigator.geolocation.getCurrentPosition(
          (pos) => { clearTimeout(timer); resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }); },
          () => { clearTimeout(timer); resolve({ latitude: null, longitude: null }); },
          { timeout: 1400 }
        );
      });
    }

    const res = await TapRide.apiFetch("/api/loans", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        token_code: state.detectedStation.token,
        station_code: state.detectedStation.code,
        bike_id: state.selectedBikeId,
        borrow_method: state.detectedStation.method,
        brake_confirmed: true,
        latitude: coords.latitude,
        longitude: coords.longitude,
      }),
    });
    btn.textContent = "Konfirmasi & Pinjam Sepeda";
    if (!res.ok) {
      TapRide.showToast("error", res.error || "Gagal meminjam sepeda.");
      updateConfirmBorrowDisabled();
      return;
    }
    TapRide.showToast("success", `Peminjaman ${res.data.loan.trx_code} berhasil! Unit ${res.data.unit_code} siap digunakan.`);
    state.detectedStation = null;
    document.getElementById("mhs-token-input").value = "";
    await fetchAll();
  }

  // Live Camera-Only Return Photo Modal (NO <input type="file">)
  async function openPhotoModal() {
    state.capturedPhoto = null;
    document.getElementById("mhs-photo-modal").classList.remove("hidden");
    document.getElementById("mhs-photo-preview").classList.add("hidden");
    document.getElementById("mhs-photo-retake").classList.add("hidden");
    document.getElementById("mhs-photo-send").classList.add("hidden");
    document.getElementById("mhs-photo-capture").classList.remove("hidden");
    document.getElementById("mhs-photo-capture").disabled = true;
    document.getElementById("mhs-photo-fallback").classList.remove("hidden");
    document.getElementById("mhs-photo-status").textContent = "Mengaktifkan kamera langsung...";

    if (!navigator.mediaDevices?.getUserMedia) {
      document.getElementById("mhs-photo-status").textContent = "Kamera WebRTC tidak tersedia. Unggah galeri diblokir.";
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      state.photoStream = stream;
      const vid = document.getElementById("mhs-photo-video");
      vid.srcObject = stream;
      await vid.play();
      vid.classList.remove("hidden");
      document.getElementById("mhs-photo-fallback").classList.add("hidden");
      document.getElementById("mhs-photo-capture").disabled = false;
    } catch {
      document.getElementById("mhs-photo-status").textContent =
        "Izin kamera ditolak / tidak ada webcam. Unggah galeri diblokir demi keamanan anti-foto fiktif.";
    }
  }

  function closePhotoModal() {
    if (state.photoStream) {
      state.photoStream.getTracks().forEach((t) => t.stop());
      state.photoStream = null;
    }
    document.getElementById("mhs-photo-video").classList.add("hidden");
    document.getElementById("mhs-photo-modal").classList.add("hidden");
  }

  function showCapturedPhoto(dataUrl) {
    state.capturedPhoto = dataUrl;
    const prev = document.getElementById("mhs-photo-preview");
    prev.src = dataUrl;
    prev.classList.remove("hidden");
    document.getElementById("mhs-photo-video").classList.add("hidden");
    document.getElementById("mhs-photo-fallback").classList.add("hidden");
    document.getElementById("mhs-photo-capture").classList.add("hidden");
    document.getElementById("mhs-photo-retake").classList.remove("hidden");
    document.getElementById("mhs-photo-send").classList.remove("hidden");
  }

  // Event bindings
  document.querySelectorAll(".mhs-nav-btn").forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.mhsNav !== "scan") stopQrCamera();
      setTab(b.dataset.mhsNav);
    })
  );
  document.getElementById("mhs-refresh-btn").addEventListener("click", fetchAll);
  document.getElementById("mhs-start-cam-btn").addEventListener("click", startQrCamera);
  document.getElementById("mhs-stop-cam-btn").addEventListener("click", stopQrCamera);
  document.getElementById("mhs-switch-cam-btn").addEventListener("click", () => {
    state.preferredFacing = state.preferredFacing === "environment" ? "user" : "environment";
    startQrCamera();
  });
  document.getElementById("mhs-cancel-borrow").addEventListener("click", () => { state.detectedStation = null; renderScanTab(); });
  document.getElementById("mhs-borrow-station-select").addEventListener("change", (e) => {
    if (!state.detectedStation) return;
    const nextCode = e.target.value;
    const found = (state.detectedStation.stations || []).find((s) => s.code === nextCode);
    state.detectedStation.code = nextCode;
    state.detectedStation.name = found ? found.name : nextCode;
    state.detectedStation.bikes = (state.detectedStation.bikesByStation && state.detectedStation.bikesByStation[nextCode]) || [];
    state.selectedBikeId = state.detectedStation.bikes[0]?.id || null;
    renderScanTab();
  });
  document.getElementById("mhs-brake-checkbox").addEventListener("change", updateConfirmBorrowDisabled);
  document.getElementById("mhs-confirm-borrow-btn").addEventListener("click", confirmBorrow);

  const tokenInput = document.getElementById("mhs-token-input");
  tokenInput.addEventListener("input", () => {
    tokenInput.value = TapRide.formatTokenInput(tokenInput.value);
    document.getElementById("mhs-token-err").classList.add("hidden");
  });
  document.getElementById("mhs-token-submit").addEventListener("click", () => inspectToken(tokenInput.value, "MANUAL_TOKEN"));

  const demoScanBtn = document.getElementById("mhs-demo-scan-btn");
  if (demoScanBtn) {
    demoScanBtn.addEventListener("click", () => {
      if (state.demoActiveQrToken) inspectToken(state.demoActiveQrToken, "DYNAMIC_QR");
    });
  }

  document.querySelectorAll(".mhs-tap-ktm-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.userRfid) return TapRide.showToast("error", "Kartu KTM RFID belum terdaftar pada akun ini.");
      const res = await TapRide.apiFetch("/api/iot/tap-ktm", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ rfid_uid: state.userRfid, station_code: btn.dataset.tapStation, brake_confirmed: true }),
      });
      if (!res.ok) return TapRide.showToast("error", res.error || "Tap KTM ditolak.");
      TapRide.showToast("success", res.data.message);
      if (res.data.receipt) showReturnReceipt(res.data.receipt);
      await fetchAll();
    });
  });

  // Photo modal listeners
  document.getElementById("mhs-photo-close").addEventListener("click", closePhotoModal);
  document.getElementById("mhs-photo-capture").addEventListener("click", () => {
    const vid = document.getElementById("mhs-photo-video");
    const c = document.createElement("canvas");
    c.width = vid.videoWidth || 640;
    c.height = vid.videoHeight || 480;
    c.getContext("2d").drawImage(vid, 0, 0, c.width, c.height);
    showCapturedPhoto(c.toDataURL("image/jpeg", 0.85));
  });
  const demoFrameBtn = document.getElementById("mhs-photo-demo-frame");
  if (demoFrameBtn) {
    demoFrameBtn.addEventListener("click", () => {
      const st = document.getElementById("mhs-photo-station").value || "P1";
      const c = document.createElement("canvas");
      c.width = 640;
      c.height = 420;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#e6f4ec";
      ctx.fillRect(0, 0, 640, 420);
      ctx.strokeStyle = "#136a46";
      ctx.lineWidth = 8;
      ctx.beginPath(); ctx.arc(210, 220, 52, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(430, 220, 52, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(210, 220); ctx.lineTo(300, 145); ctx.lineTo(400, 145); ctx.lineTo(430, 220); ctx.lineTo(310, 220); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = "#104530";
      ctx.font = "bold 20px Arial";
      ctx.fillText(`FRAME KAMERA LANGSUNG POS ${st}`, 120, 65);
      ctx.font = "14px monospace";
      ctx.fillText(`CAPTURE-NONCE: ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, 150, 95);
      showCapturedPhoto(c.toDataURL("image/jpeg", 0.88));
    });
  }
  document.getElementById("mhs-photo-retake").addEventListener("click", openPhotoModal);
  document.getElementById("mhs-photo-send").addEventListener("click", async () => {
    if (!state.capturedPhoto) return;
    const btn = document.getElementById("mhs-photo-send");
    btn.disabled = true;
    btn.textContent = "Memproses Watermark...";
    const res = await TapRide.apiFetch("/api/loans/return-photo", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        station_code: document.getElementById("mhs-photo-station").value || "P1",
        photo_base64: state.capturedPhoto,
        capture_source: "LIVE_CAMERA",
      }),
    });
    btn.disabled = false;
    btn.textContent = "Kirim Bukti Pengembalian";
    if (!res.ok) return TapRide.showToast("error", res.error || "Gagal mengirim foto bukti.");
    TapRide.showToast("success", res.data.message);
    closePhotoModal();
    await fetchAll();
  });

  function showReturnReceipt(r) {
    const body = document.getElementById("mhs-receipt-body");
    body.innerHTML = `
      <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-center">
        <div class="text-[10px] font-semibold uppercase text-emerald-700">Kode Bukti Pengembalian</div>
        <div class="text-sm font-mono font-extrabold text-emerald-900 mt-0.5">${TapRide.escapeHtml(r.receipt_code)}</div>
      </div>
      <div class="grid grid-cols-2 gap-y-2 border-y border-slate-100 py-3 text-slate-600">
        <span>Nama &amp; NIM</span>
        <span class="text-right font-semibold text-slate-900">${TapRide.escapeHtml(r.user_name)} (${TapRide.escapeHtml(r.user_nim)})</span>
        <span>Plat Sepeda</span>
        <span class="text-right font-mono font-bold text-umy-800">${TapRide.escapeHtml(r.unit_code)}</span>
        <span>Pos Awal</span>
        <span class="text-right font-medium text-slate-800">${TapRide.escapeHtml(r.start_station)}</span>
        <span>Pos Pengembalian</span>
        <span class="text-right font-medium text-slate-800">${TapRide.escapeHtml(r.end_station)}</span>
        <span>Waktu Pinjam</span>
        <span class="text-right font-medium text-slate-800">${new Date(r.borrowed_at).toLocaleString("id-ID")}</span>
        <span>Waktu Kembali</span>
        <span class="text-right font-medium text-slate-800">${r.returned_at ? new Date(r.returned_at).toLocaleString("id-ID") : "-"}</span>
        <span>Total Durasi</span>
        <span class="text-right font-semibold text-slate-900">${r.duration_minutes} menit</span>
        <span>Metode Kembali</span>
        <span class="text-right font-medium text-slate-800">${TapRide.escapeHtml(r.return_method)}</span>
      </div>
      <div class="rounded-xl bg-umy-50 border border-umy-200 p-3 flex items-center justify-between">
        <span class="font-semibold text-umy-900">Status Unit Sepeda</span>
        <span class="text-[10px] font-bold px-2 py-1 rounded-full bg-emerald-600 text-white">${TapRide.escapeHtml(r.bike_status_label)}</span>
      </div>`;
    document.getElementById("mhs-receipt-modal").classList.remove("hidden");
  }

  document.getElementById("mhs-receipt-close").addEventListener("click", () => {
    document.getElementById("mhs-receipt-modal").classList.add("hidden");
  });

  // Report ticket modal listeners
  const closeReport = () => document.getElementById("mhs-report-modal").classList.add("hidden");
  document.getElementById("mhs-report-close").addEventListener("click", closeReport);
  document.getElementById("mhs-report-cancel").addEventListener("click", closeReport);
  document.getElementById("mhs-report-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const desc = document.getElementById("mhs-report-desc").value.trim();
    const errEl = document.getElementById("mhs-report-err");
    if (desc.length < 10) {
      errEl.textContent = "Deskripsi kendala wajib minimal 10 karakter.";
      errEl.classList.remove("hidden");
      return;
    }
    const res = await TapRide.apiFetch("/api/tickets", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        loan_id: Number(document.getElementById("mhs-report-loan-id").value),
        issue_type: document.getElementById("mhs-report-issue").value,
        description: desc,
      }),
    });
    if (!res.ok) {
      errEl.textContent = res.error || "Gagal mengirim laporan.";
      errEl.classList.remove("hidden");
      TapRide.showToast("error", res.error || "Gagal mengirim laporan.");
      return;
    }
    TapRide.showToast("success", res.data.message);
    closeReport();
    await fetchAll();
  });

  // Bridge untuk Mode Demo Sinkron (switch mahasiswa & sync active QR token)
  window.TapRideMahasiswaBridge = {
    setDemoUser(u) {
      state.userId = Number(u.id);
      state.userName = u.full_name;
      state.userNim = u.nim_or_nip;
      state.userRfid = u.rfid_uid || "";
      state.userStatus = u.account_status;
      state.suspendedReason = u.suspended_reason || "";
      state.detectedStation = null;
      fetchAll();
    },
    setActiveQrToken(tokenCode) {
      state.demoActiveQrToken = tokenCode;
      renderScanTab();
    },
    setStageMode(mode) {
      state.stageMode = mode;
      renderUserHeader();
      renderStations();
    },
  };

  TapRide.subscribeEvents(() => fetchAll());
  setInterval(() => {
    const activeLoan = getActiveLoan();
    const timerEl = document.getElementById("mhs-live-timer");
    if (activeLoan && timerEl) timerEl.textContent = formatDuration(activeLoan.borrowed_at);
  }, 1000);
  setInterval(fetchAll, 8000);

  fetchAll().then(() => {
    // Jika dibuka dari scan kamera bawaan HP (?qr=P1-84K9), otomatis proses token
    const urlQr = new URLSearchParams(window.location.search).get("qr");
    if (urlQr && !state.demoMode) {
      inspectToken(urlQr, "DYNAMIC_QR");
      return;
    }
    // Kamera-First: otomatis aktifkan kamera QR saat membuka halaman /mahasiswa
    if (!state.demoMode && state.tab === "scan" && !getActiveLoan()?.status?.includes("PENDING")) {
      startQrCamera();
    }
  });
})();
