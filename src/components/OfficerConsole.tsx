import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ClipboardCheck,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
} from 'lucide-react';
import type { OfficerConsoleProps, OfficerTab } from '../types/tapride';
import { buildQrPayload, renderQrDataUrl } from '../core/qr';
import { getOfficerAccessList, getStation, getVisibleStations } from '../core/engine';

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
}: OfficerConsoleProps) {
  const visibleStations = getVisibleStations(state);
  const resolvedStationId = lockedStationId
    ? lockedStationId
    : visibleStations.some((s) => s.id === state.activeStationId)
      ? state.activeStationId
      : (visibleStations[0]?.id ?? state.activeStationId);
  const station = getStation(state, resolvedStationId);
  const grantedDeviceForStation =
    officerDevice ??
    getOfficerAccessList(state).find(
      (entry) => entry.status === 'active' && entry.stationId === station.id,
    ) ??
    null;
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
  const prevTokenRef = useRef<string | null>(null);

  // Render a real scannable QR for the active station token.
  // The cancellation flag guarantees a slow, stale render can never overwrite
  // the image for a newer token/station.
  useEffect(() => {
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
  }, [station.id, tokenObj.token]);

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

      {activeTab === 'qr' ? (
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
      ) : null}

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
