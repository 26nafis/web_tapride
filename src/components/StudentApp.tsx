import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bike,
  Camera,
  Check,
  ChevronDown,
  Lock,
  LogOut,
  Radio,
  Receipt,
  ScanLine,
  User,
  Wrench,
} from 'lucide-react';
import type { StudentAppProps } from '../types/tapride';
import {
  getCurrentStudent,
  getReadyBikesAtStation,
  getStation,
  getStationReadyDisplayCount,
  getStudentActiveLoan,
  getVisibleStations,
  isValidUmyEmail,
} from '../core/engine';
import { CameraQrModal } from './CameraQrModal';
import { LivePhotoCapture } from './LivePhotoCapture';

function shortTimeLabel(t: string | undefined): string {
  return t && t.length >= 5 ? `${t.slice(0, 5)} WIB` : t || '-';
}

export function StudentApp({
  state,
  activeTab,
  onTabChange,
  onLoginEmail,
  onLoginPreset: _onLoginPreset,
  onLogout,
  onSwitchStudent,
  onScanToken,
  onCancelScanState,
  onBorrowBike,
  onSubmitPhotoReturn,
  onReportDamage,
  onNotify,
}: StudentAppProps) {
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [photoReturnOpen, setPhotoReturnOpen] = useState(false);
  const [selectedBikeId, setSelectedBikeId] = useState('');
  const [safetyChecked, setSafetyChecked] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Record<string, boolean>>({});
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const bodyInnerRef = useRef<HTMLDivElement | null>(null);
  const bounceOffsetRef = useRef(0);
  const edgeAnchorYRef = useRef<number | null>(null);
  const wheelAccumRef = useRef(0);
  const wheelTimerRef = useRef<number | null>(null);
  const springRafRef = useRef<number | null>(null);

  const applyBounceTransform = (offset: number) => {
    bounceOffsetRef.current = offset;
    const inner = bodyInnerRef.current;
    if (!inner) return;
    inner.style.transform =
      offset === 0 ? 'translate3d(0, 0, 0)' : `translate3d(0, ${offset.toFixed(2)}px, 0)`;
  };

  const cancelSpringReturn = () => {
    if (springRafRef.current !== null) {
      window.cancelAnimationFrame(springRafRef.current);
      springRafRef.current = null;
    }
  };

  const rubberBand = (delta: number, max = 56): number => {
    const abs = Math.abs(delta);
    return Math.sign(delta) * ((max * abs) / (abs + max * 1.4));
  };

  const startSpringReturn = () => {
    cancelSpringReturn();
    let lastTime = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const current = bounceOffsetRef.current;
      const next = current * Math.exp(-11 * dt);
      if (Math.abs(next) < 0.25) {
        applyBounceTransform(0);
        springRafRef.current = null;
        return;
      }
      applyBounceTransform(next);
      springRafRef.current = window.requestAnimationFrame(step);
    };
    springRafRef.current = window.requestAnimationFrame(step);
  };

  useEffect(() => {
    return () => {
      if (springRafRef.current !== null) {
        window.cancelAnimationFrame(springRafRef.current);
      }
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current);
      }
    };
  }, []);

  // Login form state
  const [loginName, setLoginName] = useState('');
  const [loginNim, setLoginNim] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginError, setLoginError] = useState('');

  const headerRef = useRef<HTMLDivElement | null>(null);
  const student = getCurrentStudent(state);
  const activeLoan = getStudentActiveLoan(state, student.id);
  const visibleStations = getVisibleStations(state);
  const currentOfficerStation =
    visibleStations.find((s) => s.id === state.activeStationId) ?? visibleStations[0] ?? state.stations[0];
  const currentToken = state.qrTokens[currentOfficerStation.id]?.token ?? 'P1-84K9';

  // Reset local interactive modals when account switches or loan status changes
  const loanSignature = activeLoan ? `${activeLoan.id}:${activeLoan.status}` : 'none';
  useEffect(() => {
    setScannerOpen(false);
    setPhotoReturnOpen(false);
    setSafetyChecked(false);
  }, [state.activeStudentId, loanSignature]);

  // Close account popover on outside click or Escape
  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleClick = (ev: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(ev.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [accountMenuOpen]);

  // Keep selectedBikeId pointed at a valid ready unit at the scanned station
  useEffect(() => {
    if (!state.scannedStationId) return;
    const ready = getReadyBikesAtStation(state, state.scannedStationId);
    if (!ready.some((b) => b.id === selectedBikeId)) {
      setSelectedBikeId(ready[0]?.id ?? '');
    }
  }, [state, state.scannedStationId, selectedBikeId]);

  const handleOpenScanner = () => {
    if (student.status === 'Auto-Suspended') {
      onTabChange('borrow');
      onNotify('Akun ditangguhkan. Tidak dapat meminjam atau memindai QR');
      return;
    }
    if (activeLoan && activeLoan.status === 'Menunggu Verifikasi Fisik') {
      onTabChange('borrow');
      onNotify('Pengembalian masih menunggu verifikasi fisik petugas');
      return;
    }
    onTabChange('borrow');
    setPhotoReturnOpen(false);
    setSafetyChecked(false);
    setScannerOpen(true);
  };

  const handleScanResult = (rawToken: string, method: 'qr' | 'rfid' = 'qr') => {
    const res = onScanToken(rawToken, method, currentOfficerStation.id);
    if (res.ok) {
      setScannerOpen(false);
      setPhotoReturnOpen(false);
      setSafetyChecked(false);
    }
  };

  const handleEmailSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!loginName.trim() || !loginNim.trim()) {
      setLoginError('Nama lengkap dan NIM wajib diisi.');
      return;
    }
    if (!isValidUmyEmail(loginEmail)) {
      setLoginError('Gunakan email kampus resmi @mail.umy.ac.id.');
      return;
    }
    const res = onLoginEmail({
      name: loginName.trim(),
      nim: loginNim.trim(),
      email: loginEmail.trim(),
    });
    if (!res.ok) {
      setLoginError(res.message);
      return;
    }
    setLoginError('');
    setLoginName('');
    setLoginNim('');
    setLoginEmail('');
    onTabChange('borrow');
  };

  // Logged-out view
  if (state.loggedOut) {
    return (
      <div className="phone-frame">
        <div className="phone-screen">
          <div className="phone-notch-bar">
            <span className="phone-notch" />
          </div>
          <div className="phone-header">
            <div className="phone-header-row">
              <span className="phone-brand">
                <Bike className="icon" aria-hidden="true" />
                TapRide UMY
              </span>
              <span className="badge badge-accent">Mahasiswa</span>
            </div>
          </div>
          <div className="phone-body">
            <form className="phone-card" onSubmit={handleEmailSubmit} noValidate>
              <div className="card-header" style={{ marginBottom: 10 }}>
                <div>
                  <h3 className="card-title">Masuk Akun Mahasiswa</h3>
                  <p className="card-desc">Gunakan email kampus UMY tanpa titip KTM/KTP</p>
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="loginName">Nama Lengkap</label>
                <input
                  id="loginName"
                  className="input"
                  type="text"
                  placeholder="Contoh: Dimas Pratama"
                  value={loginName}
                  onChange={(e) => setLoginName(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="loginNim">NIM</label>
                <input
                  id="loginNim"
                  className="input mono"
                  type="text"
                  placeholder="Contoh: 20240140155"
                  value={loginNim}
                  onChange={(e) => setLoginNim(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="loginEmail">Email Kampus</label>
                <input
                  id="loginEmail"
                  className="input mono"
                  type="email"
                  placeholder="nama@mail.umy.ac.id"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                />
              </div>

              {loginError && (
                <div className="alert-banner alert-negative" style={{ marginBottom: 10 }}>
                  {loginError}
                </div>
              )}

              <button type="submit" className="btn btn-primary btn-block">
                Masuk dengan Email UMY
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  const centerLabel = activeLoan
    ? activeLoan.status === 'Sedang Dipinjam'
      ? 'Kembali'
      : 'Status'
    : 'Scan QR';

  const renderBorrowTab = () => {
    if (!activeLoan) {
      if (state.scannedStationId) {
        const detectedStation = getStation(state, state.scannedStationId);
        const readyBikes = getReadyBikesAtStation(state, state.scannedStationId);
        const chosenBikeId = readyBikes.some((b) => b.id === selectedBikeId)
          ? selectedBikeId
          : readyBikes[0]?.id ?? '';

        return (
          <div className="phone-card">
            <div className="card-header">
              <div>
                <h3 className="card-title">{detectedStation.shortName}</h3>
                <p className="card-desc">
                  Pos terdeteksi · <span className="mono">{state.scannedToken}</span>
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  onCancelScanState();
                  handleOpenScanner();
                }}
              >
                Scan ulang
              </button>
            </div>

            <div className="field-group">
              <label className="field-label">
                Pilih nomor unit ({readyBikes.length} siap pakai)
              </label>
              {readyBikes.length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>
                  Tidak ada unit siap pakai di pos ini saat ini
                </p>
              ) : (
                <div className="bike-grid">
                  {readyBikes.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className={`bike-chip ${chosenBikeId === b.id ? 'selected' : ''}`}
                      onClick={() => setSelectedBikeId(b.id)}
                    >
                      {b.id}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <label className="safety-box">
              <input
                type="checkbox"
                checked={safetyChecked}
                onChange={(e) => setSafetyChecked(e.target.checked)}
              />
              <span>
                Rem depan &amp; belakang berfungsi baik, dan bersedia mengembalikan unit ke pos
                resmi UMY
              </span>
            </label>

            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={student.status === 'Auto-Suspended' || readyBikes.length === 0}
              onClick={() => {
                const res = onBorrowBike(chosenBikeId, safetyChecked);
                if (res.ok) setSafetyChecked(false);
              }}
            >
              {state.scannedToken?.startsWith('RFID-') ? (
                <Lock className="icon" aria-hidden="true" />
              ) : (
                <Check className="icon" aria-hidden="true" />
              )}
              <span>Pinjam Unit {chosenBikeId}</span>
            </button>
          </div>
        );
      }

      if (scannerOpen) {
        return (
          <CameraQrModal
            mode="borrow"
            phase={state.phase}
            activeStationToken={currentToken}
            activeStationName={currentOfficerStation.shortName}
            qrSecondsLeft={state.qrSecondsLeft}
            onSubmitToken={handleScanResult}
            onCancel={() => setScannerOpen(false)}
          />
        );
      }

      const hasActiveStation = visibleStations.length > 0;
      const hasActiveIotStation = visibleStations.some(
        (s) => s.id === currentOfficerStation.id && s.iotEnabled,
      );

      return (
        <div className="phone-card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Pinjam Sepeda</h3>
              <p className="card-desc">
                Buka kamera untuk memindai QR pos. Lokasi otomatis terdeteksi setelah scan
              </p>
            </div>
          </div>

          {!hasActiveStation && (
            <div className="alert-banner alert-warning" style={{ marginBottom: 10 }}>
              Semua pos sedang dinonaktifkan sementara oleh Admin.
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={student.status === 'Auto-Suspended' || !hasActiveStation}
            onClick={handleOpenScanner}
          >
            <Camera className="icon" aria-hidden="true" />
            <span>Buka Kamera Scan QR</span>
          </button>

          {state.phase === 'iot' && hasActiveIotStation && (
            <div className="card-divider">
              <button
                type="button"
                className="btn btn-secondary btn-block btn-sm"
                disabled={student.status === 'Auto-Suspended'}
                onClick={() => handleScanResult('', 'rfid')}
              >
                <Radio className="icon" aria-hidden="true" />
                <span>Tap KTM di Dok Pos ({currentOfficerStation.code})</span>
              </button>
            </div>
          )}
        </div>
      );
    }

    if (activeLoan.status === 'Sedang Dipinjam') {
      if (scannerOpen) {
        return (
          <CameraQrModal
            mode="return"
            phase={state.phase}
            activeStationToken={currentToken}
            activeStationName={currentOfficerStation.shortName}
            bikeId={activeLoan.bikeId}
            qrSecondsLeft={state.qrSecondsLeft}
            onSubmitToken={handleScanResult}
            onCancel={() => setScannerOpen(false)}
          />
        );
      }

      if (photoReturnOpen) {
        return (
          <LivePhotoCapture
            bikeId={activeLoan.bikeId}
            stationCode={currentOfficerStation.code}
            stationName={currentOfficerStation.shortName}
            studentNim={activeLoan.nim}
            onSubmit={(dataUrl) => {
              const res = onSubmitPhotoReturn(currentOfficerStation.id, dataUrl);
              if (res.ok) setPhotoReturnOpen(false);
            }}
            onCancel={() => setPhotoReturnOpen(false)}
          />
        );
      }

      return (
        <div className="phone-card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Unit {activeLoan.bikeId}</h3>
              <p className="card-desc">
                Dari {getStation(state, activeLoan.fromStation).shortName} · {activeLoan.startedAt}
              </p>
            </div>
            <span className="badge badge-positive">
              <span className="dot" />
              Dipinjam
            </span>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => {
              setPhotoReturnOpen(false);
              setScannerOpen(true);
            }}
          >
            <Camera className="icon" aria-hidden="true" />
            <span>Scan QR Pos untuk Kembalikan</span>
          </button>

          {state.phase === 'iot' && (
            <div className="card-divider">
              <button
                type="button"
                className="btn btn-secondary btn-block btn-sm"
                onClick={() => handleScanResult('', 'rfid')}
              >
                <Lock className="icon" aria-hidden="true" />
                <span>Kunci ke Dok IoT (Tap KTM)</span>
              </button>
            </div>
          )}

          <div className="card-divider">
            <button
              type="button"
              className="btn btn-secondary btn-block btn-sm"
              onClick={() => {
                setScannerOpen(false);
                setPhotoReturnOpen(true);
              }}
            >
              <Camera className="icon" aria-hidden="true" />
              <span>Pos tanpa petugas? Kembalikan via foto</span>
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="phone-card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Menunggu cek fisik</h3>
            <p className="card-desc">
              Unit {activeLoan.bikeId} ·{' '}
              {getStation(state, activeLoan.toStation ?? activeLoan.fromStation).shortName}
            </p>
          </div>
          <span className="badge badge-warning">
            <span className="dot" />
            Pending
          </span>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', margin: '0 0 10px' }}>
          Foto bukti parkir telah terkirim. Selesaikan verifikasi fisik di pos sebelum meminjam
          unit lain.
        </p>
        {activeLoan.photoDataUrl && (
          <img
            src={activeLoan.photoDataUrl}
            alt={`Bukti parkir unit ${activeLoan.bikeId}`}
            className="photo-preview-img"
            style={{ marginBottom: 10 }}
          />
        )}
        <div className="proof-thumb" style={{ fontSize: 11, marginBottom: 8 }}>
          {activeLoan.watermark}
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
          Konfirmasi atau penolakan dilakukan dari panel Petugas Pos.
        </p>
      </div>
    );
  };

  const renderStockTab = () => {
    const phaseStations =
      state.phase === 'pilot' ? state.stations.filter((s) => s.pilot) : state.stations;
    const activeStations = phaseStations.filter((s) => s.active !== false);
    const deactivatedStations = phaseStations.filter((s) => s.active === false);
    const expansionStations =
      state.phase === 'pilot' ? state.stations.filter((s) => !s.pilot) : [];
    const totalReady = activeStations.reduce(
      (sum, s) => sum + getStationReadyDisplayCount(state, s),
      0,
    );

    return (
      <>
        <div className="phone-card">
          <div className="card-header" style={{ marginBottom: 10 }}>
            <div>
              <h3 className="card-title">Cek Sepeda</h3>
              <p className="card-desc">Jumlah unit yang tersedia dan siap dipinjam</p>
            </div>
            <span className="badge badge-neutral tabular">{activeStations.length} pos aktif</span>
          </div>
          <div className="stock-summary-strip">
            <div className="stock-metric">
              <span className="stock-metric-value">{totalReady}</span>
              <span className="stock-metric-label">Unit siap dipinjam</span>
            </div>
            <div className="stock-metric">
              <span className="stock-metric-value">{activeStations.length}</span>
              <span className="stock-metric-label">Pos aktif</span>
            </div>
          </div>
        </div>

        <div className="stock-section-label">
          {state.phase === 'pilot' ? 'Pos uji coba aktif' : 'Seluruh pos aktif'}
        </div>

        {activeStations.length === 0 ? (
          <div className="phone-card">
            <p className="muted" style={{ margin: 0, textAlign: 'center', fontSize: 13 }}>
              Belum ada pos sepeda yang aktif saat ini.
            </p>
          </div>
        ) : (
          activeStations.map((s) => {
            const readyCount = getStationReadyDisplayCount(state, s);
            const pct = Math.min(100, Math.round((readyCount / s.totalFleet) * 100));
            return (
              <div key={s.id} className="stock-station-card">
                <div className="stock-station-top">
                  <div>
                    <span className="stock-station-code">{s.code}</span>
                    <div className="stock-station-name">{s.shortName}</div>
                  </div>
                  <div className="stock-ready-hero">
                    <span className="stock-ready-num tabular">{readyCount}</span>
                    <span className="stock-ready-unit">siap dipinjam</span>
                  </div>
                </div>
                <div className="stock-bar-track">
                  <div className="stock-bar-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })
        )}

        {deactivatedStations.length > 0 && (
          <>
            <div className="stock-section-label">Pos nonaktif</div>
            {deactivatedStations.map((s) => (
              <div key={s.id} className="stock-station-card off">
                <div className="stock-station-top">
                  <div>
                    <span className="stock-station-code">{s.code}</span>
                    <div className="stock-station-name">{s.shortName}</div>
                  </div>
                  <span className="badge">Nonaktif</span>
                </div>
                <div className="stock-bar-track">
                  <div className="stock-bar-fill" style={{ width: '0%' }} />
                </div>
                <div style={{ fontSize: 11.5, marginTop: 6, color: '#8f9e96' }}>
                  Pos dimatikan sementara oleh Admin
                </div>
              </div>
            ))}
          </>
        )}

        {expansionStations.length > 0 && (
          <>
            <div className="stock-section-label">Pos lainnya (opsi ekspansi)</div>
            {expansionStations.map((s) => {
              const isOff = s.active === false;
              return (
                <div
                  key={s.id}
                  className={`stock-station-card ${isOff ? 'off' : 'inactive'}`}
                >
                  <div className="stock-station-top" style={{ marginBottom: 4 }}>
                    <div>
                      <span className="stock-station-code">{s.code}</span>
                      <div className="stock-station-name">{s.shortName}</div>
                    </div>
                    <span className="badge badge-neutral">
                      {isOff ? 'Nonaktif' : 'Belum aktif'}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {isOff ? 'Pos dimatikan sementara oleh Admin' : 'Menunggu evaluasi KPI'}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </>
    );
  };

  const renderHistoryTab = () => {
    const studentHistory = state.history.filter(
      (h) => h.studentId === student.id || h.nim === student.nim,
    );
    return (
      <>
        <div className="phone-card">
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div>
              <h3 className="card-title">Riwayat Perjalanan</h3>
              <p className="card-desc">Ketuk transaksi untuk melihat rincian</p>
            </div>
            <span className="badge badge-neutral tabular">{studentHistory.length} transaksi</span>
          </div>
        </div>

        {studentHistory.length === 0 ? (
          <div className="phone-card">
            <p className="muted" style={{ margin: 0 }}>Belum ada riwayat perjalanan</p>
          </div>
        ) : (
          studentHistory.map((h) => {
            const isOpen = !!expandedHistoryIds[h.id];
            return (
              <div key={h.id} className="history-detail-card">
                <button
                  type="button"
                  className="history-toggle-btn"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setExpandedHistoryIds((prev) => ({ ...prev, [h.id]: !prev[h.id] }))
                  }
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="history-route">{h.route}</div>
                    <div className="history-summary-meta">
                      <span className="mono">{h.bikeId}</span> · {shortTimeLabel(h.returnedAt)} ·{' '}
                      {h.duration}
                    </div>
                  </div>
                  <div className="history-toggle-right">
                    <span
                      className={`badge ${
                        h.result === 'Selesai' ? 'badge-positive' : 'badge-negative'
                      }`}
                    >
                      {h.result}
                    </span>
                    <ChevronDown
                      size={16}
                      style={{
                        transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 160ms var(--ease)',
                        color: 'var(--ink-muted)',
                      }}
                      aria-hidden="true"
                    />
                  </div>
                </button>

                {isOpen && (
                  <>
                    <div className="history-meta-grid">
                      <div className="history-meta-item">
                        <span className="history-meta-label">Kode Transaksi</span>
                        <span className="history-meta-value mono">{h.id}</span>
                      </div>
                      <div className="history-meta-item">
                        <span className="history-meta-label">Unit Sepeda</span>
                        <span className="history-meta-value mono">{h.bikeId}</span>
                      </div>
                      <div className="history-meta-item">
                        <span className="history-meta-label">Waktu Pinjam</span>
                        <span className="history-meta-value mono">{h.startedAt}</span>
                      </div>
                      <div className="history-meta-item">
                        <span className="history-meta-label">Waktu Kembali</span>
                        <span className="history-meta-value mono">{h.returnedAt}</span>
                      </div>
                      <div className="history-meta-item">
                        <span className="history-meta-label">Durasi</span>
                        <span className="history-meta-value tabular">{h.duration}</span>
                      </div>
                      <div className="history-meta-item">
                        <span className="history-meta-label">Metode</span>
                        <span className="history-meta-value">{h.returnMethod}</span>
                      </div>
                      <div className="history-meta-item full">
                        <span className="history-meta-label">Token Terpakai</span>
                        <span className="history-meta-value mono">{h.tokenUsed}</span>
                      </div>
                      <div className="history-meta-item full">
                        <span className="history-meta-label">Verifikasi</span>
                        <span className="history-meta-value">{h.verifiedBy}</span>
                      </div>
                    </div>

                    {h.note && <div className="history-note">{h.note}</div>}

                    {h.damageReported ? (
                      <div className="lock-notice">
                        <Check className="icon" aria-hidden="true" />
                        <span>Kendala unit telah dilaporkan ke mekanik</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost-danger btn-block btn-sm"
                        onClick={() => onReportDamage(h.id)}
                      >
                        <Wrench className="icon" aria-hidden="true" />
                        <span>Laporkan Kendala Rem / Unit</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })
        )}
      </>
    );
  };

  return (
    <div className="phone-frame">
      <div className="phone-screen">
        <div className="phone-notch-bar">
          <span className="phone-notch" />
        </div>

        <div className="phone-header" ref={headerRef}>
          <div className="phone-header-row">
            <span className="phone-brand">
              <Bike className="icon" aria-hidden="true" />
              TapRide UMY
            </span>
            <div className="phone-header-actions">
              <button
                type="button"
                className="header-account-btn"
                aria-expanded={accountMenuOpen}
                aria-label="Pilih akun mahasiswa"
                onClick={() => setAccountMenuOpen((open) => !open)}
              >
                <span
                  className={`account-status-dot ${
                    student.status === 'Aktif' ? 'active' : 'suspended'
                  }`}
                  aria-hidden="true"
                />
                <span>{student.name.split(' ')[0]}</span>
                <User size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="header-logout-btn"
                title="Keluar akun"
                aria-label="Keluar akun"
                onClick={() => {
                  setAccountMenuOpen(false);
                  setLogoutConfirmOpen(true);
                }}
              >
                <LogOut size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {accountMenuOpen && (
            <div className="account-popover" role="menu">
              <div className="account-popover-title">Akun mahasiswa</div>
              {state.students.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="menuitem"
                  className={`account-option ${s.id === state.activeStudentId ? 'active' : ''}`}
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onSwitchStudent(s.id);
                  }}
                >
                  <div className="account-option-info">
                    <div className="account-option-name">{s.name}</div>
                    <div className="account-option-meta mono">{s.email}</div>
                  </div>
                  <span
                    className={`badge ${
                      s.status === 'Aktif' ? 'badge-positive' : 'badge-negative'
                    }`}
                  >
                    {s.status === 'Aktif' ? 'Aktif' : 'Ditangguhkan'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div
          className="phone-body"
          ref={bodyScrollRef}
          onTouchStart={(e) => {
            if (e.touches.length === 1) {
              cancelSpringReturn();
              edgeAnchorYRef.current = null;
            }
          }}
          onTouchMove={(e) => {
            const el = bodyScrollRef.current;
            if (!el || e.touches.length !== 1) return;
            const currentY = e.touches[0].clientY;
            const atTop = el.scrollTop <= 0;
            const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
            if (!atTop && !atBottom) {
              edgeAnchorYRef.current = null;
              if (bounceOffsetRef.current !== 0) {
                applyBounceTransform(0);
              }
              return;
            }
            if (edgeAnchorYRef.current === null) {
              edgeAnchorYRef.current = currentY;
              return;
            }
            const delta = currentY - edgeAnchorYRef.current;
            if ((atTop && delta > 0) || (atBottom && delta < 0)) {
              cancelSpringReturn();
              applyBounceTransform(rubberBand(delta, 58));
            } else {
              edgeAnchorYRef.current = null;
              if (bounceOffsetRef.current !== 0) {
                applyBounceTransform(0);
              }
            }
          }}
          onTouchEnd={() => {
            edgeAnchorYRef.current = null;
            if (bounceOffsetRef.current !== 0) {
              startSpringReturn();
            }
          }}
          onTouchCancel={() => {
            edgeAnchorYRef.current = null;
            if (bounceOffsetRef.current !== 0) {
              startSpringReturn();
            }
          }}
          onWheel={(e) => {
            const el = bodyScrollRef.current;
            if (!el) return;
            const atTop = el.scrollTop <= 0;
            const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
            if ((atTop && e.deltaY < 0) || (atBottom && e.deltaY > 0)) {
              cancelSpringReturn();
              wheelAccumRef.current = Math.max(
                -220,
                Math.min(220, wheelAccumRef.current - e.deltaY * 0.55),
              );
              applyBounceTransform(rubberBand(wheelAccumRef.current, 46));
              if (wheelTimerRef.current !== null) {
                window.clearTimeout(wheelTimerRef.current);
              }
              wheelTimerRef.current = window.setTimeout(() => {
                wheelAccumRef.current = 0;
                startSpringReturn();
              }, 95);
            }
          }}
        >
          <div className="phone-body-inner" ref={bodyInnerRef}>
            {student.status === 'Auto-Suspended' && (
              <div className="alert-banner alert-negative">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, marginBottom: 4 }}>
                  <AlertTriangle size={14} aria-hidden="true" />
                  <span>Akun ditangguhkan</span>
                </div>
                Verifikasi fisik pengembalian sebelumnya tidak sesuai. Log NIM{' '}
                <span className="mono">{student.nim}</span> diteruskan ke Kemahasiswaan UMY.
              </div>
            )}

            {activeTab === 'stock' && renderStockTab()}
            {activeTab === 'borrow' && renderBorrowTab()}
            {activeTab === 'history' && renderHistoryTab()}
          </div>
        </div>

        <nav className="phone-bottom-nav" aria-label="Navigasi aplikasi mahasiswa">
          <button
            type="button"
            className={`bottom-nav-item ${activeTab === 'stock' ? 'active' : ''}`}
            onClick={() => onTabChange('stock')}
          >
            <span className="bottom-nav-icon">
              <Bike size={18} aria-hidden="true" />
            </span>
            <span>Cek Sepeda</span>
          </button>

          <button
            type="button"
            className={`bottom-nav-center ${activeTab === 'borrow' ? 'active' : ''}`}
            onClick={handleOpenScanner}
          >
            <span className="bottom-nav-fab">
              <ScanLine size={20} aria-hidden="true" />
            </span>
            <span>{centerLabel}</span>
          </button>

          <button
            type="button"
            className={`bottom-nav-item ${activeTab === 'history' ? 'active' : ''}`}
            aria-label="Riwayat"
            onClick={() => onTabChange('history')}
          >
            <span className="bottom-nav-icon">
              <Receipt size={18} aria-hidden="true" />
            </span>
            <span>Riwayat</span>
          </button>
        </nav>

        {logoutConfirmOpen ? (
          <div
            className="confirm-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="logoutConfirmTitle"
          >
            <div className="confirm-modal-card">
              <h3 id="logoutConfirmTitle" className="card-title" style={{ marginBottom: 6 }}>
                Keluar dari Akun?
              </h3>
              <p className="muted" style={{ margin: '0 0 16px', fontSize: 13 }}>
                Anda harus login kembali untuk mengakses TapRide UMY.
              </p>
              <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setLogoutConfirmOpen(false)}
                >
                  Batal
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    setLogoutConfirmOpen(false);
                    onLogout();
                  }}
                >
                  Ya, Keluar
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
