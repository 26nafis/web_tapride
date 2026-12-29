import { useEffect, useRef, useState } from 'react';
import {
  Bike,
  Check,
  ChevronDown,
  ClipboardCheck,
  Lock,
  LogOut,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
} from 'lucide-react';
import type { OfficerConsoleProps, OfficerTab } from '../types/tapride';
import { buildQrPayload, renderQrDataUrl } from '../core/qr';
import {
  getOfficerAccessList,
  getStation,
  getStationReadyDisplayCount,
  getVisibleStations,
} from '../core/engine';

const QR_PERIOD_SECONDS = 30;
const QR_ROTATE_HIGHLIGHT_MS = 700;

const OFFICER_TABS: ReadonlyArray<{ id: OfficerTab; label: string }> = [
  { id: 'qr', label: 'QR Pos' },
  { id: 'verify', label: 'Verifikasi' },
  { id: 'active', label: 'Peminjaman Aktif' },
  { id: 'history', label: 'Riwayat' },
];

export function OfficerConsole({
  state,
  activeTab,
  onTabChange,
  onSelectStation,
  onVerifyReturn,
  onRotateQrManual,
  lockedStationId = null,
  officerDevice = null,
  mobileMode = false,
  onLogoutRequest,
}: OfficerConsoleProps) {
  const visibleStations = getVisibleStations(state);
  const resolvedStationId = lockedStationId
    ? lockedStationId
    : visibleStations.some((s) => s.id === state.activeStationId)
      ? state.activeStationId
      : (visibleStations[0]?.id ?? state.activeStationId);
  const station = getStation(state, resolvedStationId);
  const isStationActive = station.active !== false;
  const readyDisplayCount = getStationReadyDisplayCount(state, station);
  const grantedDeviceForStation =
    officerDevice ??
    getOfficerAccessList(state).find(
      (entry) => entry.status === 'active' && entry.stationId === station.id,
    ) ??
    null;
  const officerDisplayName = officerDevice?.name
    ? officerDevice.name.replace(/^(Bpk\.?|Pak|Ibu\.?|Bu)\s+/i, '').split(' ')[0] || station.code
    : station.code;
  const tokenObj = state.qrTokens[station.id] ??
    state.qrTokens['pos-f'] ?? { token: 'P1-0000', usedCount: 0 };

  const pendingLoans = state.activeLoans.filter(
    (loan) => loan.status === 'Menunggu Verifikasi Fisik',
  );
  const activeLoans = state.activeLoans.filter((loan) => loan.status === 'Sedang Dipinjam');

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(true);
  const [qrError, setQrError] = useState(false);
  const [rotated, setRotated] = useState(false);
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Record<string, boolean>>({});
  const prevTokenRef = useRef<string | null>(null);

  // Elastic rubber-band scroll (mirrors StudentApp.tsx; zero React state updates while scrolling)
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

  // Render a real scannable QR for the active station token.
  // The cancellation flag guarantees a slow, stale render can never overwrite
  // the image for a newer token/station.
  useEffect(() => {
    if (!isStationActive) {
      setQrDataUrl(null);
      setQrLoading(false);
      setQrError(false);
      return;
    }

    let cancelled = false;
    setQrDataUrl(null);
    setQrLoading(true);
    setQrError(false);

    renderQrDataUrl(buildQrPayload(station.id, tokenObj.token))
      .then((dataUrl) => {
        if (cancelled) return;
        setQrDataUrl(dataUrl);
        setQrLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setQrDataUrl(null);
        setQrError(true);
        setQrLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isStationActive, station.id, tokenObj.token]);

  // Spotlight the QR frame briefly whenever the single-use token rotates.
  useEffect(() => {
    if (prevTokenRef.current === null) {
      prevTokenRef.current = tokenObj.token;
      return;
    }
    if (prevTokenRef.current === tokenObj.token) return;

    prevTokenRef.current = tokenObj.token;
    setRotated(true);
    const timer = window.setTimeout(() => setRotated(false), QR_ROTATE_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [tokenObj.token]);

  const countdownFraction = Math.min(
    1,
    Math.max(0, state.qrSecondsLeft / QR_PERIOD_SECONDS),
  );
  const countdownLow = state.qrSecondsLeft <= 7;

  const badgeCount = (tab: OfficerTab): number => {
    switch (tab) {
      case 'verify':
        return pendingLoans.length;
      case 'active':
        return activeLoans.length;
      case 'history':
        return state.history.length;
      default:
        return 0;
    }
  };

  const stationDeactivatedMessage = `Pos ${station.code} (${station.shortName}) sedang dinonaktifkan oleh Admin. Kode QR dikunci sementara hingga diaktifkan kembali.`;

  const qrLockedCard = (
    <div className="card officer-qr-locked" role="status">
      <div className="officer-qr-locked-icon">
        <Lock size={22} aria-hidden="true" />
      </div>
      <h3 className="card-title">QR Pos Dinonaktifkan</h3>
      <p className="card-desc">
        Pos {station.code} ({station.shortName}) sedang dinonaktifkan oleh Admin. Kode QR tidak
        dapat dipindai hingga pos diaktifkan kembali.
      </p>
    </div>
  );

  const qrActiveCard = (
    <div className="card">
      <div className="qr-single-wrap">
        <div className={`qr-box${rotated ? ' rotated' : ''}`}>
          <div className="qr-box-head">
            <QrCode className="icon" aria-hidden="true" />
            <span>QR Dinamis Pos (Pinjam &amp; Kembali)</span>
          </div>

          <div className="qr-img-wrap">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR dinamis ${station.code} token ${tokenObj.token}`}
              />
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 6,
                  color: 'var(--ink-muted)',
                  fontSize: 12,
                  textAlign: 'center',
                }}
              >
                {qrError ? (
                  <>
                    <TriangleAlert className="icon" aria-hidden="true" />
                    <span>Gagal memuat QR</span>
                  </>
                ) : (
                  <>
                    <QrCode className="icon" aria-hidden="true" />
                    <span>{qrLoading ? 'Menyiapkan QR…' : 'QR belum tersedia'}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="token-pill">{tokenObj.token}</div>

          <div
            className="countdown-track"
            role="progressbar"
            aria-label="Sisa waktu token QR"
            aria-valuemin={0}
            aria-valuemax={QR_PERIOD_SECONDS}
            aria-valuenow={Math.max(0, state.qrSecondsLeft)}
          >
            <div
              className={`countdown-fill${countdownLow ? ' low' : ''}`}
              style={{ transform: `scaleX(${countdownFraction})` }}
            />
          </div>

          <p className="qr-meta">
            <strong className="tabular">{state.qrSecondsLeft} dtk</strong> ·{' '}
            {tokenObj.usedCount}x dipakai · Berlaku untuk peminjaman dan pengembalian
          </p>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onRotateQrManual(station.id)}
          >
            <RefreshCw className="icon" aria-hidden="true" />
            <span>Ganti QR Sekarang</span>
          </button>
        </div>
      </div>
    </div>
  );

  if (mobileMode) {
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
              <div className="phone-header-actions">
                <div
                  className="header-account-btn"
                  role="status"
                  aria-label={`Petugas pos ${station.code}`}
                >
                  <span
                    className={`account-status-dot ${isStationActive ? 'active' : 'suspended'}`}
                    aria-hidden="true"
                  />
                  <span>{officerDisplayName}</span>
                  <ShieldCheck size={14} aria-hidden="true" />
                </div>
                <button
                  type="button"
                  className="header-logout-btn"
                  title="Keluar akun"
                  aria-label="Keluar akun"
                  onClick={() => onLogoutRequest?.()}
                >
                  <LogOut size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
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
              {!isStationActive ? (
                <div className="alert-banner alert-warning" role="alert">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontWeight: 700,
                      marginBottom: 4,
                    }}
                  >
                    <Lock size={14} aria-hidden="true" />
                    <span>Pos Dinonaktifkan</span>
                  </div>
                  {stationDeactivatedMessage}
                </div>
              ) : null}

              {activeTab === 'qr' ? (
                <>
                  <div className="card officer-mobile-card">
                    <div className="officer-station-top">
                      <div>
                        <div className="officer-station-code mono">{station.code}</div>
                        <div className="officer-station-name">{station.shortName}</div>
                        <div className="officer-card-meta">{station.name}</div>
                      </div>
                      <span className="officer-station-ready tabular">
                        {readyDisplayCount} siap
                      </span>
                    </div>
                    <div className="officer-card-row">
                      <span
                        className={`badge ${
                          isStationActive ? 'badge-positive' : 'badge-warning'
                        }`}
                      >
                        {isStationActive ? (
                          <>
                            <span className="dot" />
                            Pos Aktif
                          </>
                        ) : (
                          'Nonaktif'
                        )}
                      </span>
                      {!lockedStationId ? (
                        <select
                          className="select select-compact officer-station-select"
                          aria-label="Pilih pos petugas"
                          value={station.id}
                          onChange={(event) => onSelectStation(event.target.value)}
                        >
                          {visibleStations.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </div>
                  </div>

                  {isStationActive ? qrActiveCard : qrLockedCard}
                </>
              ) : null}

              {activeTab === 'verify' ? (
                <>
                  <div className="card officer-mobile-card">
                    <div className="card-header" style={{ marginBottom: 0 }}>
                      <div>
                        <h3 className="card-title">Antrean verifikasi fisik</h3>
                        <p className="card-desc">
                          Periksa keberadaan sepeda di rak sebelum menutup pengembalian
                        </p>
                      </div>
                      <span
                        className={`badge tabular ${
                          pendingLoans.length ? 'badge-warning' : 'badge-neutral'
                        }`}
                      >
                        {pendingLoans.length} menunggu
                      </span>
                    </div>
                  </div>

                  {pendingLoans.length === 0 ? (
                    <div className="card officer-mobile-card officer-empty-card">
                      <ClipboardCheck className="icon" aria-hidden="true" />
                      <p className="muted" style={{ margin: 0 }}>
                        Tidak ada pengembalian yang menunggu verifikasi fisik
                      </p>
                    </div>
                  ) : (
                    pendingLoans.map((loan) => (
                      <div className="pending-item officer-pending-item" key={loan.id}>
                        <div className="pending-top">
                          <div className="officer-pending-title">
                            <strong>{loan.studentName}</strong>{' '}
                            <span className="mono muted">({loan.nim})</span>
                            <div className="officer-card-meta">
                              Unit <strong className="mono">{loan.bikeId}</strong> ·{' '}
                              <span className="mono">{loan.id}</span>
                            </div>
                          </div>
                          <span className="badge badge-warning">Pending fisik</span>
                        </div>

                        {loan.photoDataUrl ? (
                          <img
                            className="photo-preview-img officer-pending-photo"
                            src={loan.photoDataUrl}
                            alt={`Foto pengembalian ${loan.studentName} unit ${loan.bikeId}`}
                          />
                        ) : null}

                        <div className="proof-thumb">
                          {loan.watermark ?? 'Watermark tidak tersedia'}
                        </div>

                        <div className="officer-pending-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => onVerifyReturn(loan.id, true)}
                          >
                            <Check className="icon" aria-hidden="true" />
                            <span>Konfirmasi Fisik Valid</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost-danger btn-sm"
                            onClick={() => onVerifyReturn(loan.id, false)}
                          >
                            <TriangleAlert className="icon" aria-hidden="true" />
                            <span>Tolak &amp; Tangguhkan Akun</span>
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </>
              ) : null}

              {activeTab === 'active' ? (
                <>
                  <div className="card officer-mobile-card">
                    <div className="card-header" style={{ marginBottom: 0 }}>
                      <div>
                        <h3 className="card-title">Peminjaman aktif</h3>
                        <p className="card-desc">Unit yang sedang digunakan di lapangan</p>
                      </div>
                      <span className="badge badge-neutral tabular">
                        {activeLoans.length} aktif
                      </span>
                    </div>
                  </div>

                  {activeLoans.length === 0 ? (
                    <div className="card officer-mobile-card officer-empty-card">
                      <Bike className="icon" aria-hidden="true" />
                      <p className="muted" style={{ margin: 0 }}>
                        Belum ada peminjaman aktif
                      </p>
                    </div>
                  ) : (
                    activeLoans.map((loan) => (
                      <div className="card officer-mobile-card" key={loan.id}>
                        <div className="officer-card-row">
                          <div>
                            <div className="officer-card-title">{loan.studentName}</div>
                            <div className="officer-card-meta mono">{loan.nim}</div>
                          </div>
                          <span className="badge badge-positive">
                            <span className="dot" />
                            Dipinjam
                          </span>
                        </div>
                        <div className="officer-card-meta-grid">
                          <div>
                            <span>Unit Sepeda</span>
                            <strong className="mono">{loan.bikeId}</strong>
                          </div>
                          <div>
                            <span>Pos Asal</span>
                            <strong>{getStation(state, loan.fromStation).shortName}</strong>
                          </div>
                          <div>
                            <span>Mulai</span>
                            <strong className="mono">{loan.startedAt}</strong>
                          </div>
                          <div>
                            <span>Token</span>
                            <strong>
                              <span className="token-pill officer-token-pill">
                                {loan.tokenUsed}
                              </span>
                            </strong>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </>
              ) : null}

              {activeTab === 'history' ? (
                <>
                  <div className="card officer-mobile-card">
                    <div className="card-header" style={{ marginBottom: 0 }}>
                      <div>
                        <h3 className="card-title">Riwayat transaksi pos</h3>
                        <p className="card-desc">Ketuk transaksi untuk melihat rincian</p>
                      </div>
                      <span className="badge badge-neutral tabular">
                        {state.history.length} tercatat
                      </span>
                    </div>
                  </div>

                  {state.history.length === 0 ? (
                    <div className="card officer-mobile-card officer-empty-card">
                      <Receipt className="icon" aria-hidden="true" />
                      <p className="muted" style={{ margin: 0 }}>
                        Belum ada riwayat transaksi
                      </p>
                    </div>
                  ) : (
                    state.history.map((entry) => {
                      const isOpen = !!expandedHistoryIds[entry.id];
                      return (
                        <div className="history-detail-card" key={entry.id}>
                          <button
                            type="button"
                            className="history-toggle-btn"
                            aria-expanded={isOpen}
                            onClick={() =>
                              setExpandedHistoryIds((prev) => ({
                                ...prev,
                                [entry.id]: !prev[entry.id],
                              }))
                            }
                          >
                            <div style={{ minWidth: 0 }}>
                              <div className="history-route">{entry.route}</div>
                              <div className="history-summary-meta">
                                <span className="mono">{entry.bikeId}</span> · {entry.studentName} ·{' '}
                                {entry.duration}
                              </div>
                            </div>
                            <div className="history-toggle-right">
                              <span
                                className={`badge ${
                                  entry.result === 'Selesai' ? 'badge-positive' : 'badge-negative'
                                }`}
                              >
                                {entry.result}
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

                          {isOpen ? (
                            <div className="officer-history-meta" style={{ marginTop: 10 }}>
                              <div>
                                <span>Peminjam:</span> {entry.studentName} (
                                <span className="mono">{entry.nim}</span>)
                              </div>
                              <div>
                                <span>Waktu:</span> {entry.startedAt || '-'} →{' '}
                                {entry.returnedAt || '-'}
                              </div>
                              <div>
                                <span>Durasi:</span> {entry.duration}
                              </div>
                              <div>
                                <span>Metode:</span> {entry.borrowMethod || 'QR Dinamis Pos'} /{' '}
                                {entry.returnMethod}
                              </div>
                              <div>
                                <span>Token:</span>{' '}
                                <span className="mono">{entry.tokenUsed || '-'}</span>
                              </div>
                              <div>
                                <span>Verifikasi:</span> {entry.verifiedBy || '-'}
                              </div>
                              {entry.note ? (
                                <div>
                                  <span>Catatan:</span> {entry.note}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </>
              ) : null}
            </div>
          </div>

          <nav className="phone-bottom-nav officer-nav" aria-label="Navigasi petugas pos">
            <button
              type="button"
              className={`bottom-nav-item${activeTab === 'qr' ? ' active' : ''}`}
              aria-current={activeTab === 'qr' ? 'page' : undefined}
              onClick={() => onTabChange('qr')}
            >
              <span className="bottom-nav-icon">
                <QrCode size={18} aria-hidden="true" />
              </span>
              <span>QR Pos</span>
            </button>

            <button
              type="button"
              className={`bottom-nav-item${activeTab === 'verify' ? ' active' : ''}`}
              aria-current={activeTab === 'verify' ? 'page' : undefined}
              onClick={() => onTabChange('verify')}
            >
              <span className="bottom-nav-icon-wrap">
                <span className="bottom-nav-icon">
                  <ClipboardCheck size={18} aria-hidden="true" />
                </span>
                {pendingLoans.length > 0 ? (
                  <span className="bottom-nav-badge alert">{pendingLoans.length}</span>
                ) : null}
              </span>
              <span>Verifikasi</span>
            </button>

            <button
              type="button"
              className={`bottom-nav-item${activeTab === 'active' ? ' active' : ''}`}
              aria-current={activeTab === 'active' ? 'page' : undefined}
              onClick={() => onTabChange('active')}
            >
              <span className="bottom-nav-icon-wrap">
                <span className="bottom-nav-icon">
                  <Bike size={18} aria-hidden="true" />
                </span>
                {activeLoans.length > 0 ? (
                  <span className="bottom-nav-badge">{activeLoans.length}</span>
                ) : null}
              </span>
              <span>Dipinjam</span>
            </button>

            <button
              type="button"
              className={`bottom-nav-item${activeTab === 'history' ? ' active' : ''}`}
              aria-current={activeTab === 'history' ? 'page' : undefined}
              onClick={() => onTabChange('history')}
            >
              <span className="bottom-nav-icon">
                <Receipt size={18} aria-hidden="true" />
              </span>
              <span>Riwayat</span>
            </button>
          </nav>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Konsol Petugas Pos</h2>
            <p className="card-desc">{station.officers} · Sinkron dengan server kampus</p>
          </div>
          <div className="flex-gap">
            {lockedStationId ? (
              <span className="badge badge-accent mono">{station.name}</span>
            ) : (
              <select
                className="select select-compact"
                aria-label="Pilih pos petugas"
                value={station.id}
                onChange={(event) => onSelectStation(event.target.value)}
              >
                {visibleStations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            <span className="badge badge-positive">
              <span className="dot" />
              Online
            </span>
          </div>
        </div>

        {!isStationActive ? (
          <div
            className="alert-banner alert-warning flex-gap"
            role="alert"
            style={{ marginBottom: 12, padding: '8px 12px', fontSize: 12 }}
          >
            <Lock size={14} aria-hidden="true" />
            <span>{stationDeactivatedMessage}</span>
          </div>
        ) : null}

        <div
          className={`alert-banner ${
            grantedDeviceForStation ? 'alert-accent' : 'alert-warning'
          } flex-gap`}
          style={{ marginBottom: 12, padding: '8px 12px', fontSize: 12 }}
        >
          {grantedDeviceForStation ? (
            <>
              <ShieldCheck size={14} aria-hidden="true" />
              <span>
                Perangkat Pos Resmi: <strong>{grantedDeviceForStation.name}</strong> (
                <span className="mono">{grantedDeviceForStation.deviceId}</span> ·{' '}
                {grantedDeviceForStation.deviceName})
              </span>
            </>
          ) : (
            <>
              <Smartphone size={14} aria-hidden="true" />
              <span>
                Belum ada perangkat HP aktif untuk pos {station.code}. Admin dapat memberikan
                akses lewat tab <strong>Akses Pos</strong>.
              </span>
            </>
          )}
        </div>

        <div className="card-divider" style={{ marginTop: 0, paddingTop: 12 }}>
          <nav className="subnav-tabs" aria-label="Navigasi petugas pos">
            {OFFICER_TABS.map((tab) => {
              const count = badgeCount(tab.id);
              const isVerifyAlert = tab.id === 'verify' && pendingLoans.length > 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`subnav-tab${activeTab === tab.id ? ' active' : ''}`}
                  aria-current={activeTab === tab.id ? 'page' : undefined}
                  onClick={() => onTabChange(tab.id)}
                >
                  <span>{tab.label}</span>
                  {tab.id !== 'qr' ? (
                    <span className={`subnav-count${isVerifyAlert ? ' alert' : ''}`}>
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {activeTab === 'qr' ? (isStationActive ? qrActiveCard : qrLockedCard) : null}

      {activeTab === 'verify' ? (
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Antrean verifikasi fisik</h3>
              <p className="card-desc">
                Periksa keberadaan sepeda di rak sebelum menutup pengembalian mode tanpa petugas
              </p>
            </div>
            <span
              className={`badge tabular ${pendingLoans.length ? 'badge-warning' : 'badge-neutral'}`}
            >
              {pendingLoans.length} menunggu
            </span>
          </div>

          {pendingLoans.length === 0 ? (
            <div
              className="flex-gap"
              style={{ flexDirection: 'column', alignItems: 'center', padding: '18px 8px' }}
            >
              <ClipboardCheck className="icon" aria-hidden="true" />
              <p className="muted" style={{ margin: 0 }}>
                Tidak ada pengembalian yang menunggu verifikasi fisik
              </p>
            </div>
          ) : (
            pendingLoans.map((loan) => (
              <div className="pending-item" key={loan.id}>
                <div className="pending-top">
                  <div>
                    <strong>{loan.studentName}</strong>{' '}
                    <span className="mono muted">({loan.nim})</span> · Unit{' '}
                    <strong className="mono">{loan.bikeId}</strong>
                  </div>
                  <span className="badge badge-warning">Pending fisik</span>
                </div>

                {loan.photoDataUrl ? (
                  <img
                    className="photo-preview-img"
                    src={loan.photoDataUrl}
                    alt={`Foto pengembalian ${loan.studentName} unit ${loan.bikeId}`}
                    style={{ maxWidth: 280, marginBottom: 12 }}
                  />
                ) : null}

                <div className="proof-thumb">
                  {loan.watermark ?? 'Watermark tidak tersedia'}
                </div>

                <div className="flex-gap">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onVerifyReturn(loan.id, true)}
                  >
                    <Check className="icon" aria-hidden="true" />
                    <span>Konfirmasi Fisik Valid</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost-danger btn-sm"
                    onClick={() => onVerifyReturn(loan.id, false)}
                  >
                    <TriangleAlert className="icon" aria-hidden="true" />
                    <span>Tolak &amp; Tangguhkan Akun</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}

      {activeTab === 'active' ? (
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Peminjaman aktif</h3>
              <p className="card-desc">Unit yang sedang digunakan di lapangan</p>
            </div>
            <span className="badge badge-neutral tabular">{activeLoans.length} aktif</span>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Peminjam</th>
                  <th>Unit</th>
                  <th>Pos Asal</th>
                  <th>Mulai</th>
                  <th>Token</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {activeLoans.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="muted">
                      Belum ada peminjaman aktif
                    </td>
                  </tr>
                ) : (
                  activeLoans.map((loan) => (
                    <tr key={loan.id}>
                      <td className="mono">{loan.id}</td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{loan.studentName}</div>
                        <div className="mono muted" style={{ fontSize: 12 }}>
                          {loan.nim}
                        </div>
                      </td>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {loan.bikeId}
                      </td>
                      <td>{getStation(state, loan.fromStation).shortName}</td>
                      <td className="mono">{loan.startedAt}</td>
                      <td className="mono">{loan.tokenUsed}</td>
                      <td>
                        <span className="badge badge-positive">
                          <span className="dot" />
                          Dipinjam
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {activeTab === 'history' ? (
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Riwayat transaksi pos</h3>
              <p className="card-desc">
                Catatan peminjaman selesai dan pengembalian yang telah diverifikasi
              </p>
            </div>
            <span className="badge badge-neutral tabular">
              {state.history.length} tercatat
            </span>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Peminjam</th>
                  <th>Unit</th>
                  <th>Rute</th>
                  <th>Waktu &amp; Durasi</th>
                  <th>Metode &amp; Token</th>
                  <th>Verifikasi &amp; Catatan</th>
                  <th>Hasil</th>
                </tr>
              </thead>
              <tbody>
                {state.history.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="muted">
                      Belum ada riwayat transaksi
                    </td>
                  </tr>
                ) : (
                  state.history.map((entry) => (
                    <tr key={entry.id}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {entry.id}
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{entry.studentName}</div>
                        <div className="mono muted" style={{ fontSize: 12 }}>
                          {entry.nim}
                        </div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {entry.email || ''}
                        </div>
                      </td>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {entry.bikeId}
                      </td>
                      <td>{entry.route}</td>
                      <td>
                        <div className="mono" style={{ fontSize: 12 }}>
                          {entry.startedAt || '-'} → {entry.returnedAt || '-'}
                        </div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          Durasi: {entry.duration}
                        </div>
                      </td>
                      <td>
                        <div>
                          {entry.borrowMethod || 'QR Dinamis Pos'} / {entry.returnMethod}
                        </div>
                        <div className="mono muted" style={{ fontSize: 12 }}>
                          {entry.tokenUsed || '-'}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{entry.verifiedBy || '-'}</div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {entry.note || '-'}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            entry.result === 'Selesai' ? 'badge-positive' : 'badge-negative'
                          }`}
                        >
                          {entry.result}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
}
