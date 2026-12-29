import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Power,
  RotateCcw,
  Search,
  ShieldCheck,
  ShieldOff,
  UserPlus,
} from 'lucide-react';
import type {
  AdminDashboardProps,
  AdminTab,
  IotStatusFilter,
  TapRideState,
} from '../types/tapride';
import {
  filterIotBikes,
  getOfficerAccessList,
  getStation,
  getStationReadyDisplayCount,
  isStationActive,
} from '../core/engine';

const ADMIN_TABS: ReadonlyArray<{ id: AdminTab; label: string }> = [
  { id: 'overview', label: 'Ringkasan' },
  { id: 'access', label: 'Akses Pos' },
  { id: 'logs', label: 'Log Peminjaman' },
  { id: 'tickets', label: 'Tiket & Akun' },
  { id: 'iot', label: 'Perangkat IoT' },
];

const IOT_STATUS_OPTIONS: ReadonlyArray<{ value: IotStatusFilter; label: string }> = [
  { value: 'all', label: 'Semua Status' },
  { value: 'ready', label: 'Normal (Terkunci)' },
  { value: 'borrowed', label: 'Terbuka (Dipinjam)' },
  { value: 'maintenance', label: 'Perlu Cek' },
  { value: 'inactive', label: 'Sedang Tidak Aktif' },
];

function shortStation(state: TapRideState, stationId: string): string {
  return getStation(state, stationId).shortName;
}

export function AdminDashboard({
  state,
  activeTab,
  onTabChange,
  onResolveTicket,
  onRestoreStudent,
  onGrantOfficerAccess,
  onGrantOfficerByEmail,
  onRevokeOfficerAccess,
  onUpdateOfficerStation,
  onToggleStationActive,
}: AdminDashboardProps) {
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<IotStatusFilter>('all');
  const [pendingStationMap, setPendingStationMap] = useState<Record<string, string>>({});
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [promoteSearch, setPromoteSearch] = useState('');
  const [grantName, setGrantName] = useState('');
  const [grantEmail, setGrantEmail] = useState('');
  const [grantError, setGrantError] = useState('');

  const totalTrips = state.stations.reduce((acc, station) => acc + station.trips, 0);
  const openTickets = state.damageTickets.filter((ticket) => ticket.status !== 'Selesai');
  const suspendedStudents = state.students.filter(
    (student) => student.status === 'Auto-Suspended',
  );
  const officerList = getOfficerAccessList(state);
  const pendingOfficers = officerList.filter((entry) => entry.status === 'pending');
  const activeOfficers = officerList.filter((entry) => entry.status === 'active');
  const revokedOfficers = officerList.filter((entry) => entry.status === 'revoked');
  const activeOfficerEmails = new Set(activeOfficers.map((o) => o.email.toLowerCase()));
  const promotableUsers = state.students.filter(
    (student) => !activeOfficerEmails.has(student.email.toLowerCase()),
  );
  const promoteQuery = promoteSearch.trim().toLowerCase();
  const filteredPromotableUsers = promoteQuery
    ? promotableUsers.filter(
        (user) =>
          user.name.toLowerCase().includes(promoteQuery) ||
          user.email.toLowerCase().includes(promoteQuery) ||
          user.nim.toLowerCase().includes(promoteQuery),
      )
    : promotableUsers;
  const defaultOfficerStationId =
    state.stations.find((station) => isStationActive(station))?.id ??
    state.stations[0]?.id ??
    'pos-f';
  const maxTrips = Math.max(1, ...state.stations.map((station) => station.trips));
  const activeStationsCount = state.stations.filter((station) => isStationActive(station)).length;
  const issueCount = openTickets.length + suspendedStudents.length;
  const logCount = state.activeLoans.length + state.history.length;

  const filteredBikes = filterIotBikes(state, locationFilter, statusFilter);
  const hasIotFilter = locationFilter !== 'all' || statusFilter !== 'all';

  const badgeCount = (tab: AdminTab): number | null => {
    switch (tab) {
      case 'access':
        return pendingOfficers.length > 0 ? pendingOfficers.length : activeOfficers.length;
      case 'logs':
        return logCount;
      case 'tickets':
        return issueCount;
      default:
        return null;
    }
  };

  const handleDirectGrant = (ev: React.FormEvent) => {
    ev.preventDefault();
    const res = onGrantOfficerByEmail({
      name: grantName,
      email: grantEmail,
      stationId: defaultOfficerStationId,
      deviceName: 'Perangkat Petugas',
    });
    if (!res.ok) {
      setGrantError(res.message);
      return;
    }
    setGrantError('');
    setGrantName('');
    setGrantEmail('');
  };

  return (
    <>
      <div className="subnav-bar">
        <nav className="subnav-tabs" aria-label="Navigasi panel admin">
          {ADMIN_TABS.map((tab) => {
            const count = badgeCount(tab.id);
            const isAlert =
              (tab.id === 'tickets' && issueCount > 0) ||
              (tab.id === 'access' && pendingOfficers.length > 0);
            return (
              <button
                key={tab.id}
                type="button"
                className={`subnav-tab${activeTab === tab.id ? ' active' : ''}`}
                aria-current={activeTab === tab.id ? 'page' : undefined}
                onClick={() => onTabChange(tab.id)}
              >
                <span>{tab.label}</span>
                {count !== null ? (
                  <span className={`subnav-count${isAlert ? ' alert' : ''}`}>{count}</span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      {activeTab === 'access' ? (
        <div className="access-panel">
          <div className="access-summary-row">
            <div className="access-summary-card">
              <div className="access-summary-label">Menunggu Persetujuan</div>
              <div className="access-summary-value tabular">{pendingOfficers.length}</div>
            </div>
            <div className="access-summary-card">
              <div className="access-summary-label">Petugas Pos Aktif</div>
              <div className="access-summary-value tabular">{activeOfficers.length}</div>
            </div>
            <div className="access-summary-card">
              <div className="access-summary-label">Akun Siap Diangkat</div>
              <div className="access-summary-value tabular">{promotableUsers.length}</div>
            </div>
          </div>

          <div className="admin-grid">
            <div>
              <div className="card">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">Pengajuan Pos Menunggu Persetujuan</h3>
                    <p className="card-desc">
                      Petugas belum dapat menampilkan QR pos sebelum disetujui Admin
                    </p>
                  </div>
                  <span
                    className={`badge tabular ${
                      pendingOfficers.length > 0 ? 'badge-warning' : 'badge-neutral'
                    }`}
                  >
                    {pendingOfficers.length} menunggu
                  </span>
                </div>

                {pendingOfficers.length === 0 ? (
                  <p className="muted" style={{ margin: 0 }}>
                    Tidak ada pengajuan akses pos baru yang menunggu persetujuan
                  </p>
                ) : (
                  <div className="list-stack">
                    {pendingOfficers.map((entry) => {
                      const selectedStation =
                        pendingStationMap[entry.id] ?? entry.stationId ?? 'pos-f';
                      return (
                        <div
                          className="pending-item"
                          key={entry.id}
                          style={{ marginBottom: 0, padding: 14 }}
                        >
                          <div className="pending-top">
                            <div>
                              <strong>{entry.name}</strong>{' '}
                              <span className="mono muted" style={{ fontSize: 12 }}>
                                ({entry.email})
                              </span>
                            </div>
                            <span className="badge badge-warning">Pending Grant</span>
                          </div>
                          <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
                            Diminta {entry.requestedAt ?? '-'}
                          </div>
                          <div className="access-action-row">
                            <select
                              className="select select-compact"
                              aria-label={`Pilih pos untuk ${entry.name}`}
                              value={selectedStation}
                              onChange={(ev) =>
                                setPendingStationMap((prev) => ({
                                  ...prev,
                                  [entry.id]: ev.target.value,
                                }))
                              }
                            >
                              {state.stations.map((station) => (
                                <option key={station.id} value={station.id}>
                                  {station.name}
                                  {isStationActive(station) ? '' : ' (Nonaktif)'}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => onGrantOfficerAccess(entry.id, selectedStation)}
                            >
                              <ShieldCheck className="icon" aria-hidden="true" />
                              <span>Grant Akses Pos</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost-danger btn-sm"
                              onClick={() =>
                                onRevokeOfficerAccess(entry.id, 'Pengajuan ditolak oleh Admin Web')
                              }
                            >
                              <ShieldOff className="icon" aria-hidden="true" />
                              <span>Tolak</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="card">
                <div className="card-header">
                  <div>
                    <h3 className="card-title">Petugas Pos Aktif</h3>
                    <p className="card-desc">
                      Akun petugas aktif di bawah ini dapat menampilkan QR Pos sesuai penugasan
                    </p>
                  </div>
                  <span className="badge badge-positive tabular">{activeOfficers.length} aktif</span>
                </div>

                {activeOfficers.length === 0 ? (
                  <p className="muted" style={{ margin: 0 }}>
                    Belum ada petugas yang diberi akses pos aktif
                  </p>
                ) : (
                  <div className="list-stack">
                    {activeOfficers.map((entry) => {
                      const station = entry.stationId ? getStation(state, entry.stationId) : null;
                      return (
                        <div
                          className="list-row"
                          key={entry.id}
                          style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'flex-start',
                              gap: 10,
                              flexWrap: 'wrap',
                            }}
                          >
                            <div>
                              <div className="list-row-title">{entry.name}</div>
                              <div className="list-row-sub mono">{entry.email}</div>
                              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                                Diberi akses oleh {entry.grantedBy ?? 'Admin'} ·{' '}
                                {entry.grantedAt ?? '-'}
                              </div>
                            </div>
                            <span
                              className={`badge ${
                                station && !isStationActive(station)
                                  ? 'badge-warning'
                                  : 'badge-positive'
                              }`}
                            >
                              <span className="dot" />
                              {station
                                ? isStationActive(station)
                                  ? `${station.code} Aktif`
                                  : `${station.code} Nonaktif`
                                : 'Aktif'}
                            </span>
                          </div>
                          <div className="access-action-row">
                            <select
                              className="select select-compact"
                              aria-label={`Ubah pos ${entry.name}`}
                              value={entry.stationId ?? 'pos-f'}
                              onChange={(ev) => onUpdateOfficerStation(entry.id, ev.target.value)}
                            >
                              {state.stations.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                  {isStationActive(s) ? '' : ' (Nonaktif)'}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn btn-ghost-danger btn-sm"
                              onClick={() =>
                                onRevokeOfficerAccess(entry.id, 'Akses petugas dicabut Admin Web')
                              }
                            >
                              <ShieldOff className="icon" aria-hidden="true" />
                              <span>Cabut Akses</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {revokedOfficers.length > 0 ? (
                <div className="card">
                  <div className="card-header">
                    <div>
                      <h3 className="card-title">Akses Dicabut / Ditolak</h3>
                      <p className="card-desc">Dapat diaktifkan kembali sewaktu-waktu oleh Admin</p>
                    </div>
                  </div>
                  <div className="list-stack">
                    {revokedOfficers.map((entry) => (
                      <div className="list-row" key={entry.id}>
                        <div>
                          <div className="list-row-title">{entry.name}</div>
                          <div className="list-row-sub mono">{entry.email}</div>
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            {entry.note ?? `Dicabut ${entry.revokedAt ?? '-'}`}
                          </div>
                        </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          onGrantOfficerAccess(entry.id, entry.stationId ?? 'pos-f')
                        }
                      >
                        <RotateCcw className="icon" aria-hidden="true" />
                        <span>Aktifkan Kembali</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Grant Akses Langsung via Email</h3>
                <p className="card-desc">
                  Tambahkan HP petugas baru tanpa menunggu pengajuan dari lapangan
                </p>
              </div>
              <UserPlus className="icon" aria-hidden="true" style={{ color: 'var(--accent)' }} />
            </div>

            <form onSubmit={handleDirectGrant} noValidate>
              <div className="field-group">
                <label className="field-label" htmlFor="grantOfficerName">
                  Nama Petugas
                </label>
                <input
                  id="grantOfficerName"
                  className="input"
                  type="text"
                  placeholder="Contoh: Bpk. Wahyu Pratama"
                  value={grantName}
                  onChange={(ev) => setGrantName(ev.target.value)}
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="grantOfficerEmail">
                  Email Resmi UMY
                </label>
                <input
                  id="grantOfficerEmail"
                  className="input mono"
                  type="email"
                  placeholder="petugas@umy.ac.id"
                  value={grantEmail}
                  onChange={(ev) => setGrantEmail(ev.target.value)}
                />
              </div>

              {grantError ? (
                <div className="alert-banner alert-negative" style={{ marginBottom: 12 }}>
                  {grantError}
                </div>
              ) : null}

              <button type="submit" className="btn btn-primary btn-block">
                <ShieldCheck className="icon" aria-hidden="true" />
                <span>Berikan Akses Pos</span>
              </button>
            </form>

            <div className="card-divider">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <div>
                  <h4 style={{ margin: '0 0 2px', fontSize: 13.5, fontWeight: 700 }}>
                    Promote / Angkat Akun User Jadi Penjaga Pos
                  </h4>
                  <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                    {promotableUsers.length} akun tersedia · penugasan pos diatur setelah diangkat
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  aria-expanded={promoteOpen}
                  onClick={() => setPromoteOpen((prev) => !prev)}
                >
                  <span>{promoteOpen ? 'Tutup' : 'Buka'}</span>
                  <ChevronDown
                    size={15}
                    style={{
                      transform: promoteOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 160ms var(--ease)',
                    }}
                    aria-hidden="true"
                  />
                </button>
              </div>

              {promoteOpen ? (
                <div style={{ marginTop: 12 }}>
                  {promotableUsers.length === 0 ? (
                    <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                      Semua akun terdaftar sudah menjadi petugas pos aktif.
                    </p>
                  ) : (
                    <>
                      <div className="field-group" style={{ marginBottom: 10 }}>
                        <div style={{ position: 'relative' }}>
                          <Search
                            size={15}
                            aria-hidden="true"
                            style={{
                              position: 'absolute',
                              left: 11,
                              top: '50%',
                              transform: 'translateY(-50%)',
                              color: 'var(--ink-muted)',
                              pointerEvents: 'none',
                            }}
                          />
                          <input
                            id="promoteUserSearch"
                            className="input"
                            type="search"
                            aria-label="Cari nama atau email akun"
                            placeholder="Cari nama, email, atau NIM..."
                            value={promoteSearch}
                            onChange={(ev) => setPromoteSearch(ev.target.value)}
                            style={{ paddingLeft: 34 }}
                          />
                        </div>
                      </div>

                      {filteredPromotableUsers.length === 0 ? (
                        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                          Tidak ada akun yang cocok dengan &ldquo;{promoteSearch.trim()}&rdquo;.
                        </p>
                      ) : (
                        <div className="list-stack" style={{ gap: 8 }}>
                          {filteredPromotableUsers.map((user) => (
                            <div
                              key={user.id}
                              className="list-row"
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                                flexWrap: 'wrap',
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div className="list-row-title">{user.name}</div>
                                <div className="list-row-sub mono">
                                  {user.email} · NIM {user.nim}
                                </div>
                              </div>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() =>
                                  onGrantOfficerByEmail({
                                    name: user.name,
                                    email: user.email,
                                    stationId: defaultOfficerStationId,
                                    deviceName: 'Perangkat Petugas',
                                  })
                                }
                              >
                                <ShieldCheck className="icon" aria-hidden="true" />
                                <span>Angkat Jadi Penjaga Pos</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : null}
            </div>

            <div className="card-divider">
              <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                Semua mahasiswa dan petugas memakai <strong>1 aplikasi Android yang sama</strong>.
                Begitu Admin memberikan akses di sini, akun petugas langsung membuka layar QR Pos
                dinamis sesuai pos yang ditetapkan.
              </p>
            </div>
          </div>
          </div>
        </div>
      ) : null}

      {activeTab === 'overview' ? (
        <>
          <div className="kpi-row">
            <div className="kpi-card">
              <div className="kpi-label">Total transaksi</div>
              <div className="kpi-value">{totalTrips}</div>
              <div className="kpi-meta">Target bulan 1: 100+ transaksi</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Rata-rata proses</div>
              <div className="kpi-value">3,8 dtk</div>
              <div className="kpi-meta">Target waktu: di bawah 5 dtk</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Tiket mekanik</div>
              <div className="kpi-value">{openTickets.length}</div>
              <div className="kpi-meta">Perlu pengecekan unit</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Akun ditangguhkan</div>
              <div className="kpi-value">{suspendedStudents.length}</div>
              <div className="kpi-meta">Eskalasi ke Kemahasiswaan</div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Kontrol Status &amp; Utilisasi 9 Pos Kampus</h3>
                <p className="card-desc">
                  Aktifkan atau nonaktifkan pos secara real-time. Perubahan langsung tersinkron ke
                  panel Petugas Pos &amp; Mahasiswa.
                </p>
              </div>
              <span className="badge badge-positive tabular">
                {activeStationsCount}/{state.stations.length} pos aktif
              </span>
            </div>

            <div className="station-toggle-list">
              {state.stations.map((station) => {
                const stationActive = isStationActive(station);
                const readyCount = getStationReadyDisplayCount(state, station);
                const widthPct = Math.min(
                  100,
                  Math.max(0, Math.round((station.trips / maxTrips) * 100)),
                );
                return (
                  <div
                    className={`station-toggle-row${stationActive ? '' : ' inactive'}`}
                    key={station.id}
                  >
                    <div className="station-toggle-info">
                      <div className="flex-gap" style={{ flexWrap: 'wrap', gap: 6 }}>
                        <strong style={{ fontSize: 13.5 }}>
                          {station.code} — {station.shortName}
                        </strong>
                        <span
                          className={`badge ${stationActive ? 'badge-positive' : 'badge-warning'}`}
                          style={{ padding: '2px 7px', fontSize: 11 }}
                        >
                          {stationActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                        {station.pilot ? (
                          <span
                            className="badge badge-accent"
                            style={{ padding: '2px 6px', fontSize: 11 }}
                          >
                            Uji Coba
                          </span>
                        ) : null}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {readyCount} unit siap · {station.trips} perjalanan · {station.officers}
                      </div>
                      <div className="station-toggle-bar">
                        <span
                          className="station-toggle-bar-fill"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                    <div className="station-toggle-actions">
                      <button
                        type="button"
                        className={`btn btn-sm ${
                          stationActive ? 'btn-ghost-danger' : 'btn-primary'
                        }`}
                        onClick={() => onToggleStationActive(station.id, !stationActive)}
                      >
                        <Power className="icon" aria-hidden="true" />
                        <span>{stationActive ? 'Nonaktifkan' : 'Aktifkan Pos'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : null}

      {activeTab === 'logs' ? (
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Log peminjaman &amp; transaksi</h3>
              <p className="card-desc">
                Pantauan seluruh peminjaman aktif dan riwayat pengembalian lintas 9 pos
              </p>
            </div>
            <span className="badge badge-neutral tabular">{logCount} entri</span>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Peminjam</th>
                  <th>Unit</th>
                  <th>Pos / Rute</th>
                  <th>Waktu &amp; Durasi</th>
                  <th>Metode &amp; Token</th>
                  <th>Verifikasi &amp; Keterangan</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {logCount === 0 ? (
                  <tr>
                    <td colSpan={8} className="muted">
                      Belum ada log peminjaman
                    </td>
                  </tr>
                ) : null}

                {state.activeLoans.map((loan) => (
                  <tr key={loan.id}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {loan.id}
                    </td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{loan.studentName}</div>
                      <div className="mono muted" style={{ fontSize: 12 }}>
                        {loan.nim}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {loan.email || ''}
                      </div>
                    </td>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {loan.bikeId}
                    </td>
                    <td>
                      {shortStation(state, loan.fromStation)}
                      {loan.toStation ? ` → ${shortStation(state, loan.toStation)}` : ''}
                    </td>
                    <td>
                      <div className="mono" style={{ fontSize: 12 }}>
                        Mulai {loan.startedAt}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        Sedang berjalan
                      </div>
                    </td>
                    <td>
                      <div>
                        {loan.borrowMethod || 'QR Dinamis Pos'}
                        {loan.returnMode ? ` / ${loan.returnMode}` : ''}
                      </div>
                      <div className="mono muted" style={{ fontSize: 12 }}>
                        {loan.tokenUsed}
                      </div>
                    </td>
                    <td>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {loan.status === 'Sedang Dipinjam'
                          ? 'Menunggu pengembalian unit'
                          : loan.watermark || 'Menunggu verifikasi fisik'}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          loan.status === 'Sedang Dipinjam'
                            ? 'badge-positive'
                            : 'badge-warning'
                        }`}
                      >
                        <span className="dot" />
                        {loan.status === 'Sedang Dipinjam' ? 'Dipinjam' : 'Pending fisik'}
                      </span>
                    </td>
                  </tr>
                ))}

                {state.history.map((entry) => (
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
                          entry.result === 'Selesai' ? 'badge-neutral' : 'badge-negative'
                        }`}
                      >
                        {entry.result}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {activeTab === 'tickets' ? (
        <div className="admin-grid">
          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Tiket mekanik</h3>
                <p className="card-desc">
                  Laporan kendala rem dan ban dari pengguna atau petugas
                </p>
              </div>
              <span
                className={`badge tabular ${
                  openTickets.length ? 'badge-warning' : 'badge-neutral'
                }`}
              >
                {openTickets.length} terbuka
              </span>
            </div>

            {state.damageTickets.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                Belum ada laporan tiket mekanik
              </p>
            ) : (
              <div className="list-stack">
                {state.damageTickets.map((ticket) => (
                  <div
                    className="list-row"
                    key={ticket.id}
                    style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 8 }}
                  >
                    <div
                      style={{
                        width: '100%',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <strong className="mono">{ticket.bikeId}</strong>
                      <span
                        className={`badge ${
                          ticket.status === 'Selesai' ? 'badge-positive' : 'badge-negative'
                        }`}
                      >
                        {ticket.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--ink-primary)' }}>
                      {ticket.issue}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {ticket.stationName} · {ticket.reporter} ({ticket.time})
                    </div>
                    {ticket.status !== 'Selesai' ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onResolveTicket(ticket.id)}
                      >
                        <Check className="icon" aria-hidden="true" />
                        <span>Tandai Selesai Diperbaiki</span>
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Akun ditangguhkan</h3>
                <p className="card-desc">
                  Pemulihan akses setelah klarifikasi di Kemahasiswaan
                </p>
              </div>
            </div>

            {suspendedStudents.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                Tidak ada akun yang sedang ditangguhkan
              </p>
            ) : (
              <div className="list-stack">
                {suspendedStudents.map((student) => (
                  <div className="list-row" key={student.id}>
                    <div>
                      <div className="list-row-title">{student.name}</div>
                      <div className="list-row-sub mono">NIM {student.nim}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onRestoreStudent(student.id)}
                    >
                      <RotateCcw className="icon" aria-hidden="true" />
                      <span>Pulihkan</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {activeTab === 'iot' ? (
        <>
          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Perangkat Smart-Lock IoT</h3>
                <p className="card-desc">
                  Pemeriksaan modul ESP32, pembaca RFID KTM, dan solenoid 12V
                </p>
              </div>
              <span className="badge badge-accent tabular">{filteredBikes.length} unit</span>
            </div>

            <div className="filter-bar">
              <select
                className="select filter-select"
                aria-label="Filter pos IoT"
                value={locationFilter}
                onChange={(event) => setLocationFilter(event.target.value)}
              >
                <option value="all">Semua Pos</option>
                {state.stations.map((station) => (
                  <option key={station.id} value={station.id}>
                    {station.name}
                  </option>
                ))}
              </select>

              <select
                className="select filter-select"
                aria-label="Filter status perangkat IoT"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as IotStatusFilter)}
              >
                {IOT_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>

              {hasIotFilter ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ height: 36 }}
                  onClick={() => {
                    setLocationFilter('all');
                    setStatusFilter('all');
                  }}
                >
                  <RotateCcw className="icon" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              ) : null}
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Unit</th>
                    <th>Pos</th>
                    <th>Modul RFID</th>
                    <th>Solenoid</th>
                    <th>Status Kunci</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBikes.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="muted">
                        Tidak ada unit yang sesuai dengan filter
                      </td>
                    </tr>
                  ) : (
                    filteredBikes.map((bike) => {
                      const station = getStation(state, bike.stationId);
                      const solenoidText = !station.iotEnabled
                        ? 'Tidak Aktif'
                        : bike.status === 'Perlu Cek Rem'
                          ? 'Dikunci Mekanik'
                          : bike.status === 'Dipinjam'
                            ? 'Terbuka (Aktif)'
                            : 'Normal';

                      return (
                        <tr key={bike.id}>
                          <td className="mono" style={{ fontWeight: 600 }}>
                            {bike.id}
                          </td>
                          <td>
                            {station.code} · {station.shortName}
                          </td>
                          <td>
                            {!station.iotEnabled ? (
                              <span className="badge badge-neutral">
                                <span className="dot" />
                                Sedang Tidak Aktif
                              </span>
                            ) : bike.status === 'Perlu Cek Rem' ? (
                              <span className="badge badge-negative">
                                <span className="dot" />
                                Perlu Cek
                              </span>
                            ) : (
                              <span className="badge badge-positive">
                                <span className="dot" />
                                {bike.status === 'Dipinjam' ? '12,0V' : '12,1V'}
                              </span>
                            )}
                          </td>
                          <td>{solenoidText}</td>
                          <td>{bike.lockState}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
