import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Eye, EyeOff, Lock, LogOut, ShieldCheck, User } from 'lucide-react';
import type {
  ActionResult,
  AdminTab,
  AppView,
  DirectOfficerGrantInput,
  ImplementationPhase,
  LoginEmailInput,
  OfficerRequestInput,
  OfficerTab,
  StudentTab,
  TapRideState,
} from './types/tapride';
import { createInitialState } from './core/seed';
import {
  borrowBike,
  clearScanState,
  grantOfficerAccess,
  grantOfficerByEmail,
  loginPresetStudent,
  loginWithUmyEmail,
  logoutStudent,
  markDemoProgress,
  reportDamageFromHistory,
  requestOfficerAccess,
  resolveDamageTicket,
  restoreSuspendedStudent,
  revokeOfficerAccess,
  rotateStationQr,
  selectOfficerStation,
  setPhase,
  submitUnattendedPhotoReturn,
  tickQrCountdown,
  toggleStationActive,
  updateOfficerStation,
  validateAndConsumeScan,
  verifyPhysicalReturn,
} from './core/engine';
import {
  createSyncBridge,
  loadPersistedState,
  type SyncBridge,
} from './core/sync';
import { AdminDashboard } from './components/AdminDashboard';
import { UnifiedMobileApp } from './components/UnifiedMobileApp';

function getConfiguredAdminPath(): string | null {
  const raw = (import.meta.env.VITE_ADMIN_PATH || '').trim();
  if (!raw) return null;
  const normalized = raw.startsWith('/') ? raw : `/${raw}`;
  return normalized.replace(/\/+$/, '').toLowerCase();
}

const STUDENT_TAB_KEY = 'tapride_student_tab_v1';
const OFFICER_TAB_KEY = 'tapride_officer_tab_v1';
const ADMIN_TAB_KEY = 'tapride_admin_tab_v1';
const ADMIN_SESSION_KEY = 'tapride_admin_session_v1';

const STUDENT_TABS: readonly StudentTab[] = ['borrow', 'stock', 'history'];
const OFFICER_TABS: readonly OfficerTab[] = ['qr', 'verify', 'active', 'history'];
const ADMIN_TABS: readonly AdminTab[] = ['overview', 'access', 'logs', 'tickets', 'iot'];

function loadStoredTab<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw && (allowed as readonly string[]).includes(raw)) {
      return raw as T;
    }
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

function saveStoredValue(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors
  }
}

function loadStoredAdminSession(): { name: string; email: string } | null {
  try {
    const raw = window.localStorage.getItem(ADMIN_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { name?: unknown; email?: unknown };
    if (
      parsed &&
      typeof parsed.name === 'string' &&
      typeof parsed.email === 'string' &&
      parsed.email.trim().length > 0
    ) {
      return { name: parsed.name, email: parsed.email };
    }
  } catch {
    // Ignore malformed storage
  }
  return null;
}

function saveStoredAdminSession(account: { name: string; email: string } | null): void {
  try {
    if (account) {
      window.localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(account));
    } else {
      window.localStorage.removeItem(ADMIN_SESSION_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function readInitialRoute(): {
  isAdminRoute: boolean;
  phase: ImplementationPhase | null;
  qrToken: string | null;
} {
  const sp = new URLSearchParams(window.location.search);
  const p = sp.get('phase');
  const qr = sp.get('qr')?.trim() || null;
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const adminPath = getConfiguredAdminPath();
  const isAdminRoute = Boolean(adminPath && path === adminPath);
  const phase: ImplementationPhase | null = p === 'pilot' || p === 'iot' ? p : null;
  return { isAdminRoute, phase, qrToken: qr };
}

type StoredMobileSession =
  | { kind: 'none' }
  | { kind: 'student'; studentId: string }
  | { kind: 'officer'; email: string };

function readStoredMobileSession(): StoredMobileSession {
  try {
    const raw = window.localStorage.getItem('tapride_mobile_session_v1');
    if (!raw) return { kind: 'none' };
    const parsed = JSON.parse(raw) as Partial<StoredMobileSession>;
    if (parsed.kind === 'student' && typeof parsed.studentId === 'string' && parsed.studentId) {
      return { kind: 'student', studentId: parsed.studentId };
    }
    if (parsed.kind === 'officer' && typeof parsed.email === 'string' && parsed.email) {
      return { kind: 'officer', email: parsed.email };
    }
  } catch {
    // Ignore malformed session storage
  }
  return { kind: 'none' };
}

export function App() {
  const initialRoute = readInitialRoute();

  const [state, setState] = useState<TapRideState>(() => {
    const seed = createInitialState();
    const persisted = loadPersistedState();
    const base = persisted
      ? {
          ...persisted,
          stations: persisted.stations.map((station) => ({
            ...station,
            active: station.active !== false,
          })),
          officerAccess:
            Array.isArray(persisted.officerAccess) && persisted.officerAccess.length > 0
              ? persisted.officerAccess
              : seed.officerAccess,
        }
      : seed;
    const targetPhase: ImplementationPhase = initialRoute.phase ?? 'iot';
    const phased =
      base.phase !== targetPhase
        ? { ...setPhase(base, targetPhase), updatedAt: persisted ? persisted.updatedAt : 0 }
        : { ...base, updatedAt: persisted ? persisted.updatedAt : 0 };
    const storedSession = readStoredMobileSession();
    if (
      storedSession.kind === 'student' &&
      phased.students.some((s) => s.id === storedSession.studentId)
    ) {
      return {
        ...phased,
        activeStudentId: storedSession.studentId,
        loggedOut: false,
      };
    }
    return phased;
  });
  const [view] = useState<AppView>(initialRoute.isAdminRoute ? 'admin' : 'mobile');
  const [studentTab, setStudentTab] = useState<StudentTab>(() =>
    loadStoredTab(STUDENT_TAB_KEY, STUDENT_TABS, 'borrow'),
  );
  const [officerTab, setOfficerTab] = useState<OfficerTab>(() =>
    loadStoredTab(OFFICER_TAB_KEY, OFFICER_TABS, 'qr'),
  );
  const [adminTab, setAdminTab] = useState<AdminTab>(() =>
    loadStoredTab(ADMIN_TAB_KEY, ADMIN_TABS, 'overview'),
  );
  const [toast, setToast] = useState<string | null>(null);
  const [adminAccount, setAdminAccount] = useState<{ name: string; email: string } | null>(() =>
    loadStoredAdminSession(),
  );
  const [adminEmailInput, setAdminEmailInput] = useState('');
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [adminShowPassword, setAdminShowPassword] = useState(false);
  const [adminDropdownOpen, setAdminDropdownOpen] = useState(false);
  const [adminQuickAccounts, setAdminQuickAccounts] = useState<
    Array<{ name: string; email: string; password: string }>
  >([]);
  const [adminSubmitting, setAdminSubmitting] = useState(false);
  const [adminLoginError, setAdminLoginError] = useState('');
  const [adminLogoutConfirmOpen, setAdminLogoutConfirmOpen] = useState(false);
  const [pendingQrToken, setPendingQrToken] = useState<string | null>(() =>
    initialRoute.isAdminRoute ? null : initialRoute.qrToken,
  );
  const [syncReady, setSyncReady] = useState(false);
  const [sessionRevision, setSessionRevision] = useState(0);

  const isStandaloneMobile = view !== 'admin';

  const syncRef = useRef<SyncBridge | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hasRemoteHydratedRef = useRef(false);
  const hasLocalMutationRef = useRef(false);
  const latestKnownTimestampRef = useRef<number>(state.updatedAt);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    if (view !== 'admin' || adminAccount) return;
    fetch('/api/admin-auth', { method: 'GET', cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          accounts?: Array<{ name: string; email: string; password: string }>;
        };
        if (data.ok && Array.isArray(data.accounts)) {
          setAdminQuickAccounts(data.accounts);
        }
      })
      .catch(() => {
        // Ignore when running offline
      });
  }, [view, adminAccount]);

  useEffect(() => {
    const bridge = createSyncBridge(
      (remoteState) => {
        latestKnownTimestampRef.current = Math.max(
          latestKnownTimestampRef.current,
          remoteState.updatedAt,
        );
        const isFirstHydration = !hasRemoteHydratedRef.current;
        hasRemoteHydratedRef.current = true;
        setState((prev) => {
          const isUnchangedOrOlder = remoteState.updatedAt <= prev.updatedAt;
          if (!(isFirstHydration && !hasLocalMutationRef.current) && isUnchangedOrOlder) {
            return prev;
          }
          const qrTokensChanged = Object.keys(remoteState.qrTokens || {}).some(
            (id) => remoteState.qrTokens[id]?.token !== prev.qrTokens[id]?.token,
          );
          const normalizedStations = remoteState.stations.map((s) => ({
            ...s,
            active: s.active !== false,
          }));
          const scannedStation = prev.scannedStationId
            ? normalizedStations.find((s) => s.id === prev.scannedStationId)
            : null;
          const keepScan = Boolean(scannedStation && scannedStation.active !== false);
          const mergedConsumed = Array.from(
            new Set([
              ...(prev.consumedQrTokens ?? []),
              ...(remoteState.consumedQrTokens ?? []),
            ]),
          ).slice(-60);
          return {
            ...remoteState,
            qrSecondsLeft:
              (isFirstHydration && !hasLocalMutationRef.current) || qrTokensChanged
                ? remoteState.qrSecondsLeft
                : prev.qrSecondsLeft,
            stations: normalizedStations,
            consumedQrTokens: mergedConsumed,
            activeStudentId: prev.activeStudentId,
            loggedOut: prev.loggedOut,
            scannedStationId: keepScan ? prev.scannedStationId : null,
            scannedToken: keepScan ? prev.scannedToken : null,
          };
        });
      },
      () => {},
      () => {
        hasRemoteHydratedRef.current = true;
        setSyncReady(true);
      },
    );
    syncRef.current = bridge;
    const fallbackTimer = window.setTimeout(() => {
      hasRemoteHydratedRef.current = true;
      setSyncReady(true);
    }, 4500);
    return () => {
      window.clearTimeout(fallbackTimer);
      bridge.close();
      syncRef.current = null;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // 1-second dynamic QR rotation countdown (only driven by Officer/Admin devices and synced on rotation)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (view !== 'admin' && readStoredMobileSession().kind !== 'officer') return;
      setState((prev) => {
        const next = tickQrCountdown(prev);
        if (next.qrTokens !== prev.qrTokens) {
          const monotonicTs = Math.max(next.updatedAt, latestKnownTimestampRef.current + 1);
          const stamped = monotonicTs === next.updatedAt ? next : { ...next, updatedAt: monotonicTs };
          latestKnownTimestampRef.current = stamped.updatedAt;
          if (hasRemoteHydratedRef.current) {
            queueMicrotask(() => {
              syncRef.current?.publish(stamped);
            });
          }
          return stamped;
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [view]);

  useEffect(() => {
    if (view === 'admin') return;
    const launchQueue = (
      window as unknown as {
        launchQueue?: { setConsumer: (cb: (params: { targetURL?: string }) => void) => void };
      }
    ).launchQueue;
    if (!launchQueue?.setConsumer) return;
    launchQueue.setConsumer((params) => {
      if (!params?.targetURL) return;
      try {
        const parsed = new URL(params.targetURL);
        const qr = parsed.searchParams.get('qr')?.trim();
        if (!qr) return;
        setSyncReady(false);
        setPendingQrToken(qr);
        const bridge = syncRef.current;
        if (bridge) {
          void bridge.refreshNow().finally(() => setSyncReady(true));
        } else {
          setSyncReady(true);
        }
      } catch {
        // Ignore malformed targetURL
      }
    });
  }, [view]);

  useEffect(() => {
    saveStoredValue(STUDENT_TAB_KEY, studentTab);
  }, [studentTab]);

  useEffect(() => {
    saveStoredValue(OFFICER_TAB_KEY, officerTab);
  }, [officerTab]);

  useEffect(() => {
    if (!initialRoute.qrToken) return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('qr')) {
        url.searchParams.delete('qr');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore history errors
    }
  }, [initialRoute.qrToken]);

  useEffect(() => {
    saveStoredValue(ADMIN_TAB_KEY, adminTab);
  }, [adminTab]);

  const commitState = useCallback((next: TapRideState, options?: { force?: boolean }) => {
    const monotonicTs = Math.max(next.updatedAt, latestKnownTimestampRef.current + 1);
    const stamped = monotonicTs === next.updatedAt ? next : { ...next, updatedAt: monotonicTs };
    latestKnownTimestampRef.current = stamped.updatedAt;
    hasLocalMutationRef.current = true;
    setState(stamped);
    syncRef.current?.publish(stamped, options);
  }, []);

  const handleAction = useCallback(
    (res: ActionResult): ActionResult => {
      if (res.state !== state) {
        commitState(res.state);
      }
      if (res.message) {
        showToast(res.message);
      }
      return res;
    },
    [commitState, showToast, state],
  );

  const handleStudentTabChange = useCallback(
    (tab: StudentTab) => {
      setStudentTab(tab);
      if (tab === 'stock' && !state.demoProgress.checkedStock) {
        commitState(markDemoProgress(state, 'checkedStock'));
      }
    },
    [commitState, state],
  );

  const handleLoginEmail = useCallback(
    (input: LoginEmailInput) => handleAction(loginWithUmyEmail(state, input)),
    [handleAction, state],
  );

  const handleLoginPreset = useCallback(
    (studentId: string) => handleAction(loginPresetStudent(state, studentId)),
    [handleAction, state],
  );

  const handleLogout = useCallback(() => {
    commitState(logoutStudent(state));
    showToast('Berhasil keluar dari akun');
  }, [commitState, showToast, state]);

  const handleSwitchStudent = useCallback(
    (studentId: string) => {
      const res = loginPresetStudent(state, studentId);
      commitState(res.state);
      if (res.message) showToast(res.message);
    },
    [commitState, showToast, state],
  );

  const handleScanToken = useCallback(
    (rawToken: string, method: 'qr' | 'rfid' = 'qr', targetStationId?: string) => {
      const res = validateAndConsumeScan(state, rawToken, method, targetStationId);
      if (res.state !== state) {
        commitState(res.state, { force: res.ok && method === 'qr' });
      }
      if (res.message) {
        showToast(res.message);
      }
      return res;
    },
    [commitState, showToast, state],
  );

  useEffect(() => {
    if (!pendingQrToken || !syncReady || view === 'admin') return;
    const stored = readStoredMobileSession();
    if (stored.kind === 'none') return;
    if (stored.kind === 'officer') {
      setPendingQrToken(null);
      showToast('Anda login sebagai Petugas Pos. Masuk akun Mahasiswa untuk scan QR.');
      return;
    }
    if (state.activeStudentId !== stored.studentId || state.loggedOut) return;
    const tokenToConsume = pendingQrToken;
    setPendingQrToken(null);
    handleScanToken(tokenToConsume, 'qr');
    setStudentTab('borrow');
  }, [
    pendingQrToken,
    syncReady,
    view,
    sessionRevision,
    state.activeStudentId,
    state.loggedOut,
    handleScanToken,
    showToast,
  ]);

  const handleCancelScanState = useCallback(() => {
    commitState(clearScanState(state));
  }, [commitState, state]);

  const handleBorrowBike = useCallback(
    (bikeId: string, safetyChecked: boolean) =>
      handleAction(borrowBike(state, { bikeId, safetyChecked })),
    [handleAction, state],
  );

  const handleSubmitPhotoReturn = useCallback(
    (stationId: string, photoDataUrl: string | null) =>
      handleAction(submitUnattendedPhotoReturn(state, { stationId, photoDataUrl })),
    [handleAction, state],
  );

  const handleReportDamage = useCallback(
    (historyId: string, issue?: string) =>
      handleAction(reportDamageFromHistory(state, historyId, issue)),
    [handleAction, state],
  );

  const handleSelectStation = useCallback(
    (stationId: string) => {
      commitState(selectOfficerStation(state, stationId));
    },
    [commitState, state],
  );

  const handleVerifyReturn = useCallback(
    (loanId: string, isValid: boolean) => handleAction(verifyPhysicalReturn(state, loanId, isValid)),
    [handleAction, state],
  );

  const handleRotateQrManual = useCallback(
    (stationId: string) => {
      commitState(rotateStationQr(state, stationId, false));
      showToast('Kode QR pos berhasil diperbarui');
    },
    [commitState, showToast, state],
  );

  const handleResolveTicket = useCallback(
    (ticketId: string) => handleAction(resolveDamageTicket(state, ticketId)),
    [handleAction, state],
  );

  const handleRestoreStudent = useCallback(
    (studentId: string) => handleAction(restoreSuspendedStudent(state, studentId)),
    [handleAction, state],
  );

  const handleRequestOfficerAccess = useCallback(
    (input: OfficerRequestInput) => handleAction(requestOfficerAccess(state, input)),
    [handleAction, state],
  );

  const handleGrantOfficerAccess = useCallback(
    (entryId: string, stationId: string) =>
      handleAction(grantOfficerAccess(state, entryId, stationId)),
    [handleAction, state],
  );

  const handleGrantOfficerByEmail = useCallback(
    (input: DirectOfficerGrantInput) => handleAction(grantOfficerByEmail(state, input)),
    [handleAction, state],
  );

  const handleRevokeOfficerAccess = useCallback(
    (entryId: string, note?: string) => handleAction(revokeOfficerAccess(state, entryId, note)),
    [handleAction, state],
  );

  const handleUpdateOfficerStation = useCallback(
    (entryId: string, stationId: string) =>
      handleAction(updateOfficerStation(state, entryId, stationId)),
    [handleAction, state],
  );

  const handleToggleStationActive = useCallback(
    (stationId: string, active: boolean) =>
      handleAction(toggleStationActive(state, stationId, active)),
    [handleAction, state],
  );

  const handleAdminLoginSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const email = adminEmailInput.trim().toLowerCase();
    const password = adminPasswordInput;
    if (!email || !password) {
      setAdminLoginError('Email dan password Admin wajib diisi.');
      return;
    }
    setAdminSubmitting(true);
    setAdminLoginError('');
    try {
      const resp = await fetch('/api/admin-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        admin?: { name: string; email: string };
      };
      if (!resp.ok || !data.ok || !data.admin) {
        setAdminLoginError(data.error || 'Autentikasi Admin gagal.');
        return;
      }
      setAdminAccount(data.admin);
      saveStoredAdminSession(data.admin);
      setAdminPasswordInput('');
      showToast(`Masuk ke Panel Admin sebagai ${data.admin.name}`);
    } catch {
      setAdminLoginError('Gagal menghubungi server autentikasi Admin.');
    } finally {
      setAdminSubmitting(false);
    }
  };

  const adminNode = adminAccount ? (
    <div>
      {adminLogoutConfirmOpen ? (
        <div className="confirm-modal-backdrop" role="dialog" aria-modal="true">
          <div className="confirm-modal-card">
            <h3 className="card-title" style={{ marginBottom: 6 }}>
              Keluar dari Panel Admin?
            </h3>
            <p className="muted" style={{ margin: '0 0 16px', fontSize: 13 }}>
              Sesi Admin akan diakhiri dan Anda perlu login kembali.
            </p>
            <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setAdminLogoutConfirmOpen(false)}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => {
                  setAdminLogoutConfirmOpen(false);
                  setAdminAccount(null);
                  saveStoredAdminSession(null);
                  showToast('Keluar dari akun Admin Web');
                }}
              >
                Ya, Keluar
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <AdminDashboard
        state={state}
        activeTab={adminTab}
        onTabChange={setAdminTab}
        onResolveTicket={handleResolveTicket}
        onRestoreStudent={handleRestoreStudent}
        onGrantOfficerAccess={handleGrantOfficerAccess}
        onGrantOfficerByEmail={handleGrantOfficerByEmail}
        onRevokeOfficerAccess={handleRevokeOfficerAccess}
        onUpdateOfficerStation={handleUpdateOfficerStation}
        onToggleStationActive={handleToggleStationActive}
      />
    </div>
  ) : (
    <div className="card" style={{ maxWidth: 460, margin: '24px auto' }}>
      <div className="card-header">
        <div>
          <h3 className="card-title">Masuk Panel Admin Web</h3>
          <p className="card-desc">
            Role Admin memerlukan akun admin untuk mem-promote penjaga pos, memulihkan akun, dan
            mengelola tiket mekanik
          </p>
        </div>
        <ShieldCheck className="icon" aria-hidden="true" style={{ color: 'var(--accent)' }} />
      </div>
      <form onSubmit={handleAdminLoginSubmit} noValidate>
        <div className="field-group">
          <label className="field-label" htmlFor="adminWebEmail">
            Email Akun Admin
          </label>
          <input
            id="adminWebEmail"
            className="input mono"
            type="email"
            placeholder="Email Admin"
            value={adminEmailInput}
            onChange={(ev) => setAdminEmailInput(ev.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="adminWebPassword">
            Password Admin
          </label>
          <input
            id="adminWebPassword"
            className="input"
            type="password"
            placeholder="Password Admin"
            value={adminPasswordInput}
            onChange={(ev) => setAdminPasswordInput(ev.target.value)}
          />
        </div>
        {adminLoginError ? (
          <div className="alert-banner alert-negative" style={{ marginBottom: 12 }}>
            {adminLoginError}
          </div>
        ) : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={adminSubmitting}>
          {adminSubmitting ? 'Memverifikasi...' : 'Masuk dengan Akun Admin'}
        </button>
      </form>
      <p className="muted" style={{ margin: '12px 0 0', fontSize: 12 }}>
        Masuk menggunakan email akun admin kampus yang terdaftar.
      </p>
    </div>
  );

  const unifiedMobileNode = (
    <UnifiedMobileApp
      state={state}
      studentTab={studentTab}
      officerTab={officerTab}
      onStudentTabChange={handleStudentTabChange}
      onOfficerTabChange={setOfficerTab}
      onLoginEmail={handleLoginEmail}
      onLoginPreset={handleLoginPreset}
      onLogout={handleLogout}
      onSwitchStudent={handleSwitchStudent}
      onScanToken={handleScanToken}
      onCancelScanState={handleCancelScanState}
      onBorrowBike={handleBorrowBike}
      onSubmitPhotoReturn={handleSubmitPhotoReturn}
      onReportDamage={handleReportDamage}
      onSelectStation={handleSelectStation}
      onVerifyReturn={handleVerifyReturn}
      onRotateQrManual={handleRotateQrManual}
      onRequestOfficerAccess={handleRequestOfficerAccess}
      onOpenWebAdmin={() => showToast('Akses Admin hanya melalui portal Admin khusus.')}
      onNotify={showToast}
      pendingQrToken={pendingQrToken}
      onSessionChange={() => setSessionRevision((n) => n + 1)}
      fullScreen={true}
    />
  );

  if (isStandaloneMobile) {
    return (
      <>
        <main className="standalone-mobile-root">{unifiedMobileNode}</main>
        {toast && (
          <div className="toast" role="status" aria-live="polite">
            {toast}
          </div>
        )}
      </>
    );
  }

  if (!adminAccount) {
    return (
      <>
        <main className="login-umy-stage">
          <div className="login-umy-arch-bg" aria-hidden="true" />
          <div className="login-umy-card">
            <div className="login-umy-top">
              <div className="login-umy-brand">
                <img src="./assets/icon.svg" alt="Logo TapRide" className="login-umy-logo" />
                <div>
                  <div className="login-umy-title">TapRide</div>
                  <div className="login-umy-subtitle">Sistem Sepeda Kampus</div>
                </div>
              </div>
              <ShieldCheck size={20} color="#0f5c3a" aria-hidden="true" />
            </div>

            <form onSubmit={handleAdminLoginSubmit} noValidate className="login-umy-form">
              <div
                className="login-umy-picker-wrap"
                onMouseEnter={() => setAdminDropdownOpen(true)}
                onMouseLeave={() => setAdminDropdownOpen(false)}
              >
                <div className="login-umy-pill">
                  <span className="login-umy-pill-icon">
                    <User size={18} aria-hidden="true" />
                  </span>
                  <span className="login-umy-pill-divider" aria-hidden="true" />
                  <input
                    id="adminWebEmail"
                    className="login-umy-input"
                    type="email"
                    placeholder="Email"
                    value={adminEmailInput}
                    onFocus={() => setAdminDropdownOpen(true)}
                    onChange={(ev) => setAdminEmailInput(ev.target.value)}
                  />
                  <button
                    type="button"
                    className="login-umy-eye"
                    aria-label="Tampilkan daftar akun"
                    onClick={() => setAdminDropdownOpen((prev) => !prev)}
                  >
                    <ChevronDown size={17} />
                  </button>
                </div>

                {adminDropdownOpen ? (
                  <div className="login-umy-dropdown" role="listbox" aria-label="Daftar akun">
                    {adminQuickAccounts.length === 0 ? (
                      <div className="muted" style={{ padding: '8px 10px', fontSize: 12 }}>
                        Set <code>ADMIN_EMAIL</code> &amp; <code>ADMIN_PASSWORD</code> di Vercel
                        Environment Variables untuk autofill akun.
                      </div>
                    ) : (
                      adminQuickAccounts.map((acc) => (
                        <button
                          key={acc.email}
                          type="button"
                          className="login-umy-dropdown-item"
                          onClick={() => {
                            setAdminEmailInput(acc.email);
                            setAdminPasswordInput(acc.password);
                            setAdminLoginError('');
                            setAdminDropdownOpen(false);
                          }}
                        >
                          <div className="login-umy-dropdown-info">
                            <span className="login-umy-dropdown-name">{acc.name}</span>
                            <span className="login-umy-dropdown-email">{acc.email}</span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                ) : null}
              </div>

              <div className="login-umy-pill">
                <span className="login-umy-pill-icon">
                  <Lock size={18} aria-hidden="true" />
                </span>
                <span className="login-umy-pill-divider" aria-hidden="true" />
                <input
                  id="adminWebPassword"
                  className="login-umy-input"
                  type={adminShowPassword ? 'text' : 'password'}
                  placeholder="Password"
                  value={adminPasswordInput}
                  onChange={(ev) => setAdminPasswordInput(ev.target.value)}
                />
                <button
                  type="button"
                  className="login-umy-eye"
                  aria-label={adminShowPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                  onClick={() => setAdminShowPassword((prev) => !prev)}
                >
                  {adminShowPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>

              {adminLoginError ? <div className="login-umy-error">{adminLoginError}</div> : null}

              <button type="submit" className="login-umy-submit" disabled={adminSubmitting}>
                {adminSubmitting ? 'Memverifikasi...' : 'Login'}
              </button>
            </form>

            <p className="login-umy-copyright" style={{ marginTop: 18 }}>
              Copyright © 2026 TapRide. All rights reserved
            </p>
          </div>
        </main>
        {toast && (
          <div className="toast" role="status" aria-live="polite">
            {toast}
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <img src="./assets/icon.svg" alt="Logo TapRide UMY" className="brand-logo" />
            <div>
              <h1 className="brand-title">TapRide · Portal Admin</h1>
              <p className="brand-sub">Kontrol Akses Pos, Armada &amp; Pemeliharaan</p>
            </div>
          </div>

          <div className="phone-header-actions">
            <div
              className="header-account-btn"
              role="status"
              aria-label={`Admin ${adminAccount.name}`}
              title={adminAccount.email}
            >
              <span className="account-status-dot active" aria-hidden="true" />
              <span>{adminAccount.name.split(' ')[0]}</span>
              <ShieldCheck size={14} aria-hidden="true" />
            </div>
            <button
              type="button"
              className="header-logout-btn"
              title="Keluar Admin"
              aria-label="Keluar Admin"
              onClick={() => setAdminLogoutConfirmOpen(true)}
            >
              <LogOut size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main className="workspace">
        <section>{adminNode}</section>
      </main>

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </>
  );
}
