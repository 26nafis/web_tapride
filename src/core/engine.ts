import type {
  ActionResult,
  ActiveLoan,
  Bike,
  DamageTicket,
  DemoProgress,
  DirectOfficerGrantInput,
  IotStatusFilter,
  LoginEmailInput,
  OfficerAccessEntry,
  OfficerRequestInput,
  QrTokenEntry,
  Station,
  Student,
  TapRideState,
  TripHistory,
} from '../types/tapride';
import { extractTokenFromScan, generateRandomToken } from './qr';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatClock(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())} WIB`;
}

function formatDateStamp(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${formatClock(date)}`;
}

function formatDuration(startedAt: string, now: Date): string {
  const match = /(\d{2}):(\d{2}):(\d{2})/.exec(startedAt);
  if (!match) {
    return '1 mnt';
  }

  const start = new Date(now.getTime());
  start.setHours(Number(match[1]), Number(match[2]), Number(match[3]), 0);

  const diffSeconds = Math.max(1, Math.round((now.getTime() - start.getTime()) / 1000));
  if (diffSeconds < 60) {
    return `${diffSeconds} dtk`;
  }

  const minutes = Math.max(1, Math.round(diffSeconds / 60));
  return `${minutes} mnt`;
}

function buildDistinctToken(stationCode: string, previousToken?: string | null): string {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const candidate = generateRandomToken(stationCode);
    if (candidate !== previousToken) {
      return candidate;
    }
  }

  const prefix = stationCode.trim().toUpperCase() || 'P1';
  const fallbacks = [`${prefix}-AAAA`, `${prefix}-AAAB`, `${prefix}-AABA`, `${prefix}-ABAA`];
  return fallbacks.find((token) => token !== previousToken) ?? `${prefix}-AAAA`;
}

function normalizeStationPrefix(stationId: string, state: TapRideState): string {
  const station = state.stations.find((item) => item.id === stationId);
  if (station) {
    return station.code;
  }

  const existingToken = state.qrTokens[stationId]?.token;
  if (existingToken && existingToken.includes('-')) {
    return existingToken.slice(0, existingToken.indexOf('-'));
  }

  return 'P1';
}

const QR_ROTATION_GRACE_MS = 12_000;

function rotateQrEntries(
  state: TapRideState,
  rotations: Array<{ stationId: string; consumed: boolean }>,
  options?: { keepPreviousUntil?: number },
): Record<string, QrTokenEntry> {
  const nextTokens: Record<string, QrTokenEntry> = { ...state.qrTokens };

  for (const rotation of rotations) {
    const previous = nextTokens[rotation.stationId];
    const prefix = normalizeStationPrefix(rotation.stationId, state);
    const token = buildDistinctToken(prefix, previous?.token);
    const keepGrace =
      !rotation.consumed &&
      typeof options?.keepPreviousUntil === 'number' &&
      Boolean(previous?.token);
    nextTokens[rotation.stationId] = {
      token,
      usedCount: (previous?.usedCount ?? 0) + (rotation.consumed ? 1 : 0),
      previousToken: keepGrace ? (previous?.token ?? null) : null,
      previousValidUntil: keepGrace ? (options?.keepPreviousUntil ?? null) : null,
    };
  }

  return nextTokens;
}

function matchesQrEntry(
  entry: QrTokenEntry | undefined,
  formattedToken: string,
  nowMs: number,
): boolean {
  if (!entry) return false;
  if (entry.token === formattedToken) return true;
  return (
    Boolean(entry.previousToken) &&
    entry.previousToken === formattedToken &&
    typeof entry.previousValidUntil === 'number' &&
    nowMs <= entry.previousValidUntil
  );
}

function getUsedNumericSuffix(ids: string[], prefix: string): number {
  let highest = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) {
      continue;
    }
    const parsed = Number.parseInt(id.slice(prefix.length), 10);
    if (Number.isFinite(parsed) && parsed > highest) {
      highest = parsed;
    }
  }
  return highest;
}

function createNextTripId(state: TapRideState): string {
  const usedIds = new Set<string>([
    ...state.activeLoans.map((loan) => loan.id),
    ...state.history.map((entry) => entry.id),
  ]);
  let nextNumber = getUsedNumericSuffix([...usedIds], 'TRX-') + 1;
  while (usedIds.has(`TRX-${nextNumber}`)) {
    nextNumber += 1;
  }
  return `TRX-${nextNumber}`;
}

function createNextTicketId(state: TapRideState): string {
  const usedIds = new Set(state.damageTickets.map((ticket) => ticket.id));
  let nextNumber = getUsedNumericSuffix([...usedIds], 'TK-') + 1;
  while (usedIds.has(`TK-${String(nextNumber).padStart(2, '0')}`)) {
    nextNumber += 1;
  }
  return `TK-${String(nextNumber).padStart(2, '0')}`;
}

function createNextStudentId(state: TapRideState): string {
  const usedIds = new Set(state.students.map((student) => student.id));
  let nextNumber = getUsedNumericSuffix([...usedIds], 'm') + 1;
  while (usedIds.has(`m${nextNumber}`)) {
    nextNumber += 1;
  }
  return `m${nextNumber}`;
}

function fail(state: TapRideState, message: string, code: string): ActionResult {
  return { state, ok: false, message, code };
}

function succeed(state: TapRideState, message: string, code: string): ActionResult {
  return { state, ok: true, message, code };
}

function buildHistoryEntry(
  state: TapRideState,
  loan: ActiveLoan,
  params: {
    toStation: Station;
    returnedAt: string;
    duration: string;
    returnMethod: string;
    tokenUsed: string;
    verifiedBy: string;
    note: string;
    result: TripHistory['result'];
    route?: string;
  },
): TripHistory {
  const fromStation = getStation(state, loan.fromStation);
  const student = state.students.find(
    (item) => item.id === loan.studentId || item.nim === loan.nim,
  );

  return {
    id: loan.id,
    studentId: loan.studentId,
    studentName: loan.studentName,
    nim: loan.nim,
    email: loan.email || student?.email || '',
    bikeId: loan.bikeId,
    fromStation: loan.fromStation,
    toStation: params.toStation.id,
    route:
      params.route ??
      `${fromStation.shortName} → ${params.toStation.shortName}`,
    startedAt: loan.startedAt,
    returnedAt: params.returnedAt,
    duration: params.duration,
    borrowMethod: loan.borrowMethod || 'QR Dinamis Pos',
    returnMethod: params.returnMethod,
    tokenUsed: params.tokenUsed,
    verifiedBy: params.verifiedBy,
    note: params.note,
    result: params.result,
  };
}

export function isValidUmyEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return /^[^\s@]+@mail\.umy\.ac\.id$/.test(normalized);
}

export function isValidStaffUmyEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return /^[^\s@]+@(mail\.)?umy\.ac\.id$/.test(normalized);
}

export function getOfficerAccessList(state: TapRideState): OfficerAccessEntry[] {
  return state.officerAccess ?? [];
}

export function findOfficerAccessByEmail(
  state: TapRideState,
  email: string,
): OfficerAccessEntry | undefined {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return undefined;
  return getOfficerAccessList(state).find(
    (entry) => entry.email.trim().toLowerCase() === normalized,
  );
}

export function requestOfficerAccess(
  state: TapRideState,
  input: OfficerRequestInput,
  now?: Date,
): ActionResult {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const deviceId = input.deviceId.trim() || 'WEB-DEV-01';
  const deviceName = input.deviceName.trim() || 'Perangkat Android / Browser';

  if (!name) {
    return fail(state, 'Nama petugas wajib diisi.', 'MISSING_FIELDS');
  }
  if (!isValidStaffUmyEmail(email)) {
    return fail(state, 'Gunakan email resmi @umy.ac.id atau @mail.umy.ac.id.', 'INVALID_EMAIL');
  }
  const station = state.stations.find((item) => item.id === input.stationId);
  if (!station) {
    return fail(state, 'Pos penjaga tidak ditemukan.', 'STATION_NOT_FOUND');
  }

  const nowDate = now ?? new Date();
  const requestedAt = `${formatClock(nowDate).slice(0, 5)} WIB`;
  const existingList = getOfficerAccessList(state);
  const existing = existingList.find((entry) => entry.email.trim().toLowerCase() === email);

  let nextList: OfficerAccessEntry[];
  if (existing) {
    if (existing.status === 'active') {
      return fail(
        state,
        `Akun ${existing.name} sudah memiliki akses aktif di ${getStation(state, existing.stationId ?? station.id).shortName}.`,
        'ALREADY_GRANTED',
      );
    }
    nextList = existingList.map((entry) =>
      entry.id === existing.id
        ? {
            ...entry,
            name,
            status: 'pending',
            stationId: station.id,
            deviceId,
            deviceName,
            requestedAt,
            revokedAt: null,
            note: `Mengajukan ulang perangkat untuk pos ${station.code}`,
          }
        : entry,
    );
  } else {
    const newId = `off-${existingList.length + 1}-${nowDate.getTime().toString(36).slice(-4)}`;
    nextList = [
      {
        id: newId,
        name,
        email,
        status: 'pending',
        stationId: station.id,
        deviceId,
        deviceName,
        requestedAt,
        grantedBy: null,
        grantedAt: null,
        revokedAt: null,
        note: `Mengajukan perangkat pos ${station.code}`,
      },
      ...existingList,
    ];
  }

  const nextState: TapRideState = {
    ...state,
    officerAccess: nextList,
    updatedAt: nowDate.getTime(),
  };
  return succeed(
    nextState,
    `Permintaan akses perangkat pos ${station.code} terkirim. Menunggu grant Admin Web.`,
    'OFFICER_REQUEST_SUBMITTED',
  );
}

export function grantOfficerAccess(
  state: TapRideState,
  entryId: string,
  stationId: string,
  grantedBy = 'Admin Sarpras UMY',
  now?: Date,
): ActionResult {
  const list = getOfficerAccessList(state);
  const target = list.find((item) => item.id === entryId);
  if (!target) {
    return fail(state, 'Data pengajuan petugas tidak ditemukan.', 'OFFICER_NOT_FOUND');
  }
  const station = state.stations.find((item) => item.id === stationId);
  if (!station) {
    return fail(state, 'Pos tujuan tidak ditemukan.', 'STATION_NOT_FOUND');
  }

  const nowDate = now ?? new Date();
  const grantedAt = `${formatClock(nowDate).slice(0, 5)} WIB`;
  const nextList = list.map((item) =>
    item.id === entryId
      ? {
          ...item,
          status: 'active' as const,
          stationId: station.id,
          grantedBy,
          grantedAt,
          revokedAt: null,
          note: `Akses perangkat pos ${station.code} aktif`,
        }
      : item,
  );

  const nextState: TapRideState = {
    ...state,
    officerAccess: nextList,
    updatedAt: nowDate.getTime(),
  };
  return succeed(
    nextState,
    `Akses pos ${station.code} diberikan ke ${target.name} (${target.deviceId})`,
    'OFFICER_GRANTED',
  );
}

export function grantOfficerByEmail(
  state: TapRideState,
  input: DirectOfficerGrantInput,
  grantedBy = 'Admin Sarpras UMY',
  now?: Date,
): ActionResult {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const deviceName = input.deviceName.trim() || 'HP Android Petugas';

  if (!name) {
    return fail(state, 'Nama petugas wajib diisi.', 'MISSING_FIELDS');
  }
  if (!isValidStaffUmyEmail(email)) {
    return fail(state, 'Gunakan email kampus @umy.ac.id atau @mail.umy.ac.id.', 'INVALID_EMAIL');
  }
  const station = state.stations.find((item) => item.id === input.stationId);
  if (!station) {
    return fail(state, 'Pos tujuan tidak ditemukan.', 'STATION_NOT_FOUND');
  }

  const nowDate = now ?? new Date();
  const grantedAt = `${formatClock(nowDate).slice(0, 5)} WIB`;
  const list = getOfficerAccessList(state);
  const existing = list.find((item) => item.email.trim().toLowerCase() === email);

  let nextList: OfficerAccessEntry[];
  if (existing) {
    nextList = list.map((item) =>
      item.id === existing.id
        ? {
            ...item,
            name,
            status: 'active' as const,
            stationId: station.id,
            deviceName,
            grantedBy,
            grantedAt,
            revokedAt: null,
            note: `Akses pos ${station.code} diberikan langsung oleh Admin`,
          }
        : item,
    );
  } else {
    const slug = (list.length + 1).toString().padStart(2, '0');
    const newEntry: OfficerAccessEntry = {
      id: `off-${nowDate.getTime().toString(36)}-${slug}`,
      name,
      email,
      status: 'active',
      stationId: station.id,
      deviceId: `AND-${station.code}-${slug}`,
      deviceName,
      requestedAt: grantedAt,
      grantedBy,
      grantedAt,
      revokedAt: null,
      note: `Akses pos ${station.code} diberikan langsung oleh Admin`,
    };
    nextList = [newEntry, ...list];
  }

  const nextState: TapRideState = {
    ...state,
    officerAccess: nextList,
    updatedAt: nowDate.getTime(),
  };
  return succeed(
    nextState,
    `Akses pos ${station.code} berhasil diberikan kepada ${name}`,
    'OFFICER_GRANTED',
  );
}

export function revokeOfficerAccess(
  state: TapRideState,
  entryId: string,
  note = 'Akses perangkat pos dicabut oleh Admin',
  now?: Date,
): ActionResult {
  const list = getOfficerAccessList(state);
  const target = list.find((item) => item.id === entryId);
  if (!target) {
    return fail(state, 'Data petugas tidak ditemukan.', 'OFFICER_NOT_FOUND');
  }

  const nowDate = now ?? new Date();
  const revokedAt = `${formatClock(nowDate).slice(0, 5)} WIB`;
  const nextList = list.map((item) =>
    item.id === entryId
      ? {
          ...item,
          status: 'revoked' as const,
          revokedAt,
          note,
        }
      : item,
  );

  const nextState: TapRideState = {
    ...state,
    officerAccess: nextList,
    updatedAt: nowDate.getTime(),
  };
  return succeed(nextState, `Akses perangkat pos ${target.name} telah dicabut`, 'OFFICER_REVOKED');
}

export function updateOfficerStation(
  state: TapRideState,
  entryId: string,
  stationId: string,
  now?: Date,
): ActionResult {
  const list = getOfficerAccessList(state);
  const target = list.find((item) => item.id === entryId);
  if (!target) {
    return fail(state, 'Data petugas tidak ditemukan.', 'OFFICER_NOT_FOUND');
  }
  const station = state.stations.find((item) => item.id === stationId);
  if (!station) {
    return fail(state, 'Pos tujuan tidak ditemukan.', 'STATION_NOT_FOUND');
  }

  const nowDate = now ?? new Date();
  const nextList = list.map((item) =>
    item.id === entryId
      ? {
          ...item,
          stationId: station.id,
          note: `Dipindahkan ke pos ${station.code} oleh Admin`,
        }
      : item,
  );

  const nextState: TapRideState = {
    ...state,
    officerAccess: nextList,
    updatedAt: nowDate.getTime(),
  };
  return succeed(
    nextState,
    `Penugasan ${target.name} diperbarui ke ${station.shortName}`,
    'OFFICER_UPDATED',
  );
}

export function isStationActive(station: Station): boolean {
  return station.active !== false;
}

export function getVisibleStations(state: TapRideState): Station[] {
  return state.stations.filter(
    (station) =>
      isStationActive(station) && (state.phase === 'pilot' ? station.pilot : true),
  );
}

export function toggleStationActive(
  state: TapRideState,
  stationId: string,
  active?: boolean,
  now?: Date,
): ActionResult {
  const station = state.stations.find((item) => item.id === stationId);
  if (!station) {
    return fail(state, 'Pos tidak ditemukan.', 'STATION_NOT_FOUND');
  }

  const nextActive = typeof active === 'boolean' ? active : !isStationActive(station);
  const nextStations = state.stations.map((item) =>
    item.id === stationId ? { ...item, active: nextActive } : item,
  );

  let { activeStationId, scannedStationId, scannedToken } = state;

  if (!nextActive) {
    if (scannedStationId === stationId) {
      scannedStationId = null;
      scannedToken = null;
    }
    if (activeStationId === stationId) {
      const nextVisibleStations = nextStations.filter(
        (item) =>
          isStationActive(item) && (state.phase === 'pilot' ? item.pilot : true),
      );
      activeStationId = nextVisibleStations[0]?.id ?? state.activeStationId;
    }
  }

  const nextState: TapRideState = {
    ...state,
    stations: nextStations,
    activeStationId,
    scannedStationId,
    scannedToken,
    updatedAt: (now ?? new Date()).getTime(),
  };

  return succeed(
    nextState,
    nextActive
      ? `Pos ${station.code} (${station.shortName}) diaktifkan.`
      : `Pos ${station.code} (${station.shortName}) dinonaktifkan.`,
    nextActive ? 'STATION_ACTIVATED' : 'STATION_DEACTIVATED',
  );
}

export function getStation(state: TapRideState, stationId: string): Station {
  return state.stations.find((station) => station.id === stationId) ?? state.stations[0];
}

export function getCurrentStudent(state: TapRideState): Student {
  return (
    state.students.find((student) => student.id === state.activeStudentId) ?? state.students[0]
  );
}

export function getStudentActiveLoan(
  state: TapRideState,
  studentId?: string,
): ActiveLoan | undefined {
  const lookupId = studentId ?? state.activeStudentId;
  const student = state.students.find(
    (item) =>
      item.id === lookupId ||
      item.nim === lookupId ||
      (studentId === undefined && item.id === state.activeStudentId),
  );

  return state.activeLoans.find(
    (loan) =>
      loan.studentId === lookupId ||
      loan.nim === lookupId ||
      (student !== undefined &&
        (loan.studentId === student.id || loan.nim === student.nim)),
  );
}

export function getReadyBikesAtStation(state: TapRideState, stationId: string): Bike[] {
  return state.bikes.filter(
    (bike) => bike.stationId === stationId && bike.status === 'Siap Pakai',
  );
}

export function getStationReadyDisplayCount(state: TapRideState, station: Station): number;
export function getStationReadyDisplayCount(state: TapRideState, stationId: string): number;
export function getStationReadyDisplayCount(
  state: TapRideState,
  stationOrId: Station | string,
): number {
  const station = typeof stationOrId === 'string'
    ? getStation(state, stationOrId)
    : stationOrId;
  const readyCount = getReadyBikesAtStation(state, station.id).length;
  const displayCount =
    station.id === 'pos-f' || station.id === 'pos-p'
      ? readyCount + 14
      : readyCount + (station.totalFleet - 7);

  return Math.min(station.totalFleet, Math.max(0, displayCount));
}

export function loginWithUmyEmail(
  state: TapRideState,
  input: LoginEmailInput,
  now?: Date,
): ActionResult {
  const name = input.name.trim();
  const nim = input.nim.trim();
  const email = input.email.trim().toLowerCase();

  if (name.length === 0 || nim.length === 0) {
    return fail(state, 'Nama lengkap dan NIM wajib diisi.', 'MISSING_FIELDS');
  }

  if (!isValidUmyEmail(email)) {
    return fail(state, 'Gunakan email kampus resmi berakhiran @mail.umy.ac.id.', 'INVALID_EMAIL');
  }

  const nowMs = (now ?? new Date()).getTime();
  const existingStudent = state.students.find(
    (student) => student.email.toLowerCase() === email,
  );

  if (existingStudent) {
    const nextState: TapRideState = {
      ...state,
      activeStudentId: existingStudent.id,
      loggedOut: false,
      scannedStationId: null,
      scannedToken: null,
      updatedAt: nowMs,
    };
    return succeed(nextState, `Masuk sebagai ${existingStudent.name}`, 'LOGGED_IN');
  }

  const newStudent: Student = {
    id: createNextStudentId(state),
    name,
    nim,
    email,
    status: 'Aktif',
  };
  const nextState: TapRideState = {
    ...state,
    students: [...state.students, newStudent],
    activeStudentId: newStudent.id,
    loggedOut: false,
    scannedStationId: null,
    scannedToken: null,
    updatedAt: nowMs,
  };

  return succeed(
    nextState,
    `Akun ${newStudent.name} berhasil dibuat dan masuk`,
    'LOGGED_IN',
  );
}

export function loginPresetStudent(
  state: TapRideState,
  studentId: string,
  now?: Date,
): ActionResult {
  const student = state.students.find((item) => item.id === studentId);
  if (!student) {
    return fail(state, 'Akun mahasiswa tidak ditemukan.', 'STUDENT_NOT_FOUND');
  }

  const nextState: TapRideState = {
    ...state,
    activeStudentId: student.id,
    loggedOut: false,
    scannedStationId: null,
    scannedToken: null,
    updatedAt: (now ?? new Date()).getTime(),
  };

  return succeed(nextState, `Masuk sebagai ${student.name}`, 'LOGGED_IN');
}

export function logoutStudent(state: TapRideState, now?: Date): TapRideState {
  return {
    ...state,
    loggedOut: true,
    scannedStationId: null,
    scannedToken: null,
    updatedAt: (now ?? new Date()).getTime(),
  };
}

function appendConsumedToken(
  existing: readonly string[] | undefined,
  token: string,
): string[] {
  const prev = Array.isArray(existing) ? existing : [];
  if (prev.includes(token)) {
    return [...prev.slice(-59)];
  }
  return [...prev.slice(-59), token];
}

export function tickQrCountdown(state: TapRideState, now?: Date): TapRideState {
  const nowMs = (now ?? new Date()).getTime();
  const remaining = state.qrSecondsLeft - 1;

  if (remaining > 0) {
    return {
      ...state,
      qrSecondsLeft: remaining,
    };
  }

  const stationIds = state.stations.map((station) => station.id);
  const extraTokenIds = Object.keys(state.qrTokens).filter(
    (stationId) => !stationIds.includes(stationId),
  );
  const qrTokens = rotateQrEntries(
    state,
    [...stationIds, ...extraTokenIds].map((stationId) => ({
      stationId,
      consumed: false,
    })),
    { keepPreviousUntil: nowMs + QR_ROTATION_GRACE_MS },
  );

  return {
    ...state,
    qrTokens,
    qrSecondsLeft: 30,
    updatedAt: nowMs,
  };
}

export function rotateStationQr(
  state: TapRideState,
  stationId: string,
  consumed = false,
  now?: Date,
): TapRideState {
  const targetStation = state.stations.find((station) => station.id === stationId);
  if (targetStation && !isStationActive(targetStation)) {
    return state;
  }

  const stationExists =
    state.stations.some((station) => station.id === stationId) ||
    Object.prototype.hasOwnProperty.call(state.qrTokens, stationId);

  if (!stationExists) {
    return state;
  }

  const previousToken = state.qrTokens[stationId]?.token;
  const qrTokens = rotateQrEntries(state, [{ stationId, consumed }]);
  const consumedQrTokens =
    consumed && previousToken
      ? appendConsumedToken(state.consumedQrTokens, previousToken)
      : state.consumedQrTokens;
  return {
    ...state,
    qrTokens,
    consumedQrTokens,
    qrSecondsLeft: consumed ? 30 : state.qrSecondsLeft,
    updatedAt: (now ?? new Date()).getTime(),
  };
}

export function validateAndConsumeScan(
  state: TapRideState,
  rawToken: string,
  method: 'qr' | 'rfid' = 'qr',
  targetStationId?: string,
  now?: Date,
): ActionResult {
  const student = getCurrentStudent(state);

  if (student.status === 'Auto-Suspended') {
    return fail(
      state,
      'Akun ditangguhkan. Tidak dapat memindai QR atau meminjam unit.',
      'ACCOUNT_SUSPENDED',
    );
  }

  const visibleStations = getVisibleStations(state);
  const nowDate = now ?? new Date();
  const nowMs = nowDate.getTime();
  let matchedStation: Station | undefined;
  let usedToken: string;

  if (method === 'rfid') {
    if (state.phase !== 'iot') {
      return fail(
        state,
        'Tap KTM (RFID) hanya tersedia pada Tahap 2 Smart-Lock IoT.',
        'RFID_UNAVAILABLE',
      );
    }

    const targetId = targetStationId ?? state.activeStationId;
    const inactiveStation = state.stations.find(
      (station) => station.id === targetId && !isStationActive(station),
    );
    if (inactiveStation) {
      return fail(
        state,
        `Pos ${inactiveStation.shortName} sedang dinonaktifkan oleh Admin.`,
        'STATION_INACTIVE',
      );
    }

    matchedStation = visibleStations.find(
      (station) => station.id === targetId && station.iotEnabled,
    );

    if (!matchedStation) {
      return fail(
        state,
        'Pos ini belum dilengkapi perangkat IoT aktif untuk Tap KTM.',
        'RFID_UNAVAILABLE',
      );
    }

    usedToken = `RFID-${student.nim.slice(-4)}`;
  } else {
    const formattedToken = extractTokenFromScan(rawToken);
    if (state.consumedQrTokens?.includes(formattedToken)) {
      return fail(
        state,
        'Kode QR sudah terpakai oleh pengguna lain. Silakan scan QR terbaru.',
        'INVALID_TOKEN',
      );
    }

    matchedStation = visibleStations.find(
      (station) => matchesQrEntry(state.qrTokens[station.id], formattedToken, nowMs),
    );

    if (!matchedStation) {
      const inactiveStation = state.stations.find(
        (station) =>
          !isStationActive(station) &&
          matchesQrEntry(state.qrTokens[station.id], formattedToken, nowMs),
      );
      if (inactiveStation) {
        return fail(
          state,
          `Pos ${inactiveStation.shortName} sedang dinonaktifkan oleh Admin.`,
          'STATION_INACTIVE',
        );
      }

      return fail(state, 'Token QR tidak cocok atau sudah kedaluwarsa.', 'INVALID_TOKEN');
    }

    usedToken = formattedToken;
  }

  const matched = matchedStation;
  const existingLoan = getStudentActiveLoan(state, student.id);

  if (existingLoan) {
    if (existingLoan.status === 'Menunggu Verifikasi Fisik') {
      return fail(
        state,
        'Pengembalian masih menunggu verifikasi fisik petugas.',
        'PENDING_VERIFICATION',
      );
    }

    const isRfidReturn = method === 'rfid';
    const nextBikes: Bike[] = state.bikes.map((bike) =>
      bike.id === existingLoan.bikeId
        ? {
            ...bike,
            stationId: matched.id,
            status: 'Siap Pakai',
            lockState: state.phase === 'iot' ? 'Terkunci 12V' : 'Terkunci',
          }
        : bike,
    );
    const historyEntry = buildHistoryEntry(state, existingLoan, {
      toStation: matched,
      returnedAt: formatClock(nowDate),
      duration: formatDuration(existingLoan.startedAt, nowDate),
      returnMethod: isRfidReturn ? 'Dok IoT (KTM)' : 'QR Dinamis Pos',
      tokenUsed: `${existingLoan.tokenUsed} / ${usedToken}`,
      verifiedBy: isRfidReturn ? 'Sensor Solenoid IoT' : `Petugas ${matched.code}`,
      note: isRfidReturn
        ? 'Terkunci otomatis di dok IoT'
        : 'Unit dikembalikan langsung dan dikunci di rak',
      result: 'Selesai',
    });

    const qrTokens = isRfidReturn
      ? state.qrTokens
      : rotateQrEntries(state, [{ stationId: matched.id, consumed: true }]);
    const consumedQrTokens = isRfidReturn
      ? state.consumedQrTokens
      : appendConsumedToken(state.consumedQrTokens, usedToken);

    const nextState: TapRideState = {
      ...state,
      bikes: nextBikes,
      history: [historyEntry, ...state.history],
      activeLoans: state.activeLoans.filter((loan) => loan.id !== existingLoan.id),
      qrTokens,
      consumedQrTokens,
      qrSecondsLeft: isRfidReturn ? state.qrSecondsLeft : 30,
      scannedStationId: null,
      scannedToken: null,
      demoProgress: { ...state.demoProgress, returnedBike: true },
      updatedAt: nowMs,
    };

    return succeed(
      nextState,
      `Unit ${existingLoan.bikeId} dikembalikan di ${matched.shortName}`,
      'RETURNED',
    );
  }

  const isRfidBorrow = method === 'rfid';
  const qrTokens = isRfidBorrow
    ? state.qrTokens
    : rotateQrEntries(state, [{ stationId: matched.id, consumed: true }]);
  const consumedQrTokens = isRfidBorrow
    ? state.consumedQrTokens
    : appendConsumedToken(state.consumedQrTokens, usedToken);

  const nextState: TapRideState = {
    ...state,
    qrTokens,
    consumedQrTokens,
    qrSecondsLeft: isRfidBorrow ? state.qrSecondsLeft : 30,
    activeStationId: matched.id,
    scannedStationId: matched.id,
    scannedToken: usedToken,
    updatedAt: nowMs,
  };

  return succeed(
    nextState,
    isRfidBorrow
      ? `KTM terbaca di ${matched.shortName}`
      : `Token valid · Terdeteksi di ${matched.shortName}`,
    'SCANNED_FOR_BORROW',
  );
}

export function clearScanState(state: TapRideState, now?: Date): TapRideState {
  return {
    ...state,
    scannedStationId: null,
    scannedToken: null,
    updatedAt: (now ?? new Date()).getTime(),
  };
}

export function borrowBike(
  state: TapRideState,
  input: { bikeId: string; safetyChecked: boolean },
  now?: Date,
): ActionResult;
export function borrowBike(
  state: TapRideState,
  bikeId: string,
  safetyChecked: boolean,
  now?: Date,
): ActionResult;
export function borrowBike(
  state: TapRideState,
  inputOrBikeId: { bikeId: string; safetyChecked: boolean } | string,
  safetyCheckedOrNow?: boolean | Date,
  now?: Date,
): ActionResult {
  const bikeId = typeof inputOrBikeId === 'string' ? inputOrBikeId : inputOrBikeId.bikeId;
  const safetyChecked = typeof inputOrBikeId === 'string'
    ? safetyCheckedOrNow === true
    : inputOrBikeId.safetyChecked;
  const actionNow = typeof inputOrBikeId === 'string'
    ? now
    : (safetyCheckedOrNow instanceof Date ? safetyCheckedOrNow : now);

  if (state.loggedOut) {
    return fail(state, 'Silakan masuk terlebih dahulu untuk meminjam unit.', 'LOGGED_OUT');
  }

  const student = getCurrentStudent(state);
  if (student.status === 'Auto-Suspended') {
    return fail(
      state,
      'Akun ditangguhkan. Hubungi Admisi/Kemahasiswaan UMY.',
      'ACCOUNT_SUSPENDED',
    );
  }

  if (getStudentActiveLoan(state, student.id)) {
    return fail(
      state,
      'Kembalikan unit aktif terlebih dahulu sebelum meminjam kembali.',
      'MAX_ONE_BIKE',
    );
  }

  const stationId = state.scannedStationId;
  if (!stationId) {
    return fail(
      state,
      'Pindai QR pos terlebih dahulu untuk mendeteksi lokasi.',
      'SCAN_REQUIRED',
    );
  }

  const bike = state.bikes.find(
    (item) =>
      item.id === bikeId &&
      item.stationId === stationId &&
      item.status === 'Siap Pakai',
  );
  if (!bike) {
    return fail(
      state,
      'Pilih nomor unit berstatus Siap Pakai di pos yang terdeteksi.',
      'BIKE_UNAVAILABLE',
    );
  }

  if (!safetyChecked) {
    return fail(
      state,
      'Centang konfirmasi pemeriksaan rem sebelum meminjam.',
      'BRAKE_CHECK_REQUIRED',
    );
  }

  const usedToken = state.scannedToken ?? state.qrTokens[stationId]?.token ?? '';
  const isRfidUsed = usedToken.startsWith('RFID-');
  const station = getStation(state, stationId);
  const nowDate = actionNow ?? new Date();
  const nowMs = nowDate.getTime();

  const newLoan: ActiveLoan = {
    id: createNextTripId(state),
    studentId: student.id,
    studentName: student.name,
    nim: student.nim,
    email: student.email,
    bikeId: bike.id,
    fromStation: stationId,
    toStation: null,
    startedAt: formatClock(nowDate),
    status: 'Sedang Dipinjam',
    borrowMethod: isRfidUsed ? 'Tap KTM (RFID)' : 'QR Dinamis Pos',
    returnMode: null,
    watermark: null,
    photoDataUrl: null,
    tokenUsed: usedToken,
  };

  const nextState: TapRideState = {
    ...state,
    bikes: state.bikes.map((item) =>
      item.id === bike.id
        ? { ...item, status: 'Dipinjam', lockState: 'Terbuka' }
        : item,
    ),
    stations: state.stations.map((item) =>
      item.id === stationId ? { ...item, trips: item.trips + 1 } : item,
    ),
    activeLoans: [newLoan, ...state.activeLoans],
    scannedStationId: null,
    scannedToken: null,
    demoProgress: { ...state.demoProgress, borrowedBike: true },
    updatedAt: nowMs,
  };

  return succeed(
    nextState,
    isRfidUsed
      ? `Kunci solenoid terbuka via Tap KTM. Unit ${bike.id} aktif`
      : `Unit ${bike.id} aktif dari ${station.shortName}`,
    'BORROWED',
  );
}

export function submitUnattendedPhotoReturn(
  state: TapRideState,
  input: { stationId: string; photoDataUrl: string | null },
  now?: Date,
): ActionResult;
export function submitUnattendedPhotoReturn(
  state: TapRideState,
  stationId: string,
  photoDataUrl: string | null,
  now?: Date,
): ActionResult;
export function submitUnattendedPhotoReturn(
  state: TapRideState,
  inputOrStationId: { stationId: string; photoDataUrl: string | null } | string,
  photoDataUrlOrNow?: string | null | Date,
  now?: Date,
): ActionResult {
  let stationId: string;
  let photoDataUrl: string | null;
  let actionNow: Date | undefined;

  if (typeof inputOrStationId === 'string') {
    stationId = inputOrStationId;
    if (photoDataUrlOrNow instanceof Date) {
      photoDataUrl = null;
      actionNow = photoDataUrlOrNow;
    } else {
      photoDataUrl = typeof photoDataUrlOrNow === 'string' ? photoDataUrlOrNow : null;
      actionNow = now;
    }
  } else {
    stationId = inputOrStationId.stationId;
    photoDataUrl = inputOrStationId.photoDataUrl;
    actionNow = photoDataUrlOrNow instanceof Date ? photoDataUrlOrNow : now;
  }

  const student = getCurrentStudent(state);
  const loan = getStudentActiveLoan(state, student.id);

  if (!loan || loan.status !== 'Sedang Dipinjam') {
    return fail(
      state,
      'Tidak ada peminjaman aktif yang dapat dikembalikan via foto.',
      'NO_ACTIVE_LOAN',
    );
  }

  const station = state.stations.find((item) => item.id === stationId);
  if (!station) {
    return fail(state, 'Pos pengembalian tidak ditemukan.', 'STATION_NOT_FOUND');
  }
  if (!isStationActive(station)) {
    return fail(
      state,
      `Pos ${station.shortName} sedang dinonaktifkan oleh Admin. Pilih pos aktif lain.`,
      'STATION_INACTIVE',
    );
  }

  const nowDate = actionNow ?? new Date();
  const watermark = `${formatDateStamp(nowDate)} | ${station.code} | UNIT ${loan.bikeId} | NIM ${loan.nim}`;

  const nextState: TapRideState = {
    ...state,
    activeLoans: state.activeLoans.map((item) =>
      item.id === loan.id
        ? {
            ...item,
            toStation: station.id,
            status: 'Menunggu Verifikasi Fisik',
            returnMode: 'Kamera Langsung',
            watermark,
            photoDataUrl,
          }
        : item,
    ),
    demoProgress: { ...state.demoProgress, returnedBike: true },
    updatedAt: nowDate.getTime(),
  };

  return succeed(
    nextState,
    'Bukti foto terkirim. Menunggu cek fisik petugas pos.',
    'PHOTO_SUBMITTED',
  );
}

export function verifyPhysicalReturn(
  state: TapRideState,
  loanId: string,
  isValid: boolean,
  now?: Date,
): ActionResult {
  const loan = state.activeLoans.find((item) => item.id === loanId);
  if (!loan) {
    return fail(state, 'Pengembalian aktif tidak ditemukan.', 'LOAN_NOT_FOUND');
  }

  const targetStation = getStation(state, loan.toStation ?? loan.fromStation);
  const nowDate = now ?? new Date();
  const nowMs = nowDate.getTime();
  const remainingLoans = state.activeLoans.filter((item) => item.id !== loan.id);

  if (isValid) {
    const historyEntry = buildHistoryEntry(state, loan, {
      toStation: targetStation,
      returnedAt: formatClock(nowDate),
      duration: formatDuration(loan.startedAt, nowDate),
      returnMethod: 'Verifikasi Foto',
      tokenUsed: loan.tokenUsed,
      verifiedBy: `Petugas ${targetStation.code}`,
      note: 'Foto parkir dan fisik unit terverifikasi di rak',
      result: 'Selesai',
    });

    const nextState: TapRideState = {
      ...state,
      bikes: state.bikes.map((bike) =>
        bike.id === loan.bikeId
          ? {
              ...bike,
              stationId: targetStation.id,
              status: 'Siap Pakai',
              lockState: state.phase === 'iot' ? 'Terkunci 12V' : 'Terkunci',
            }
          : bike,
      ),
      history: [historyEntry, ...state.history],
      activeLoans: remainingLoans,
      demoProgress: { ...state.demoProgress, returnedBike: true },
      updatedAt: nowMs,
    };

    return succeed(
      nextState,
      `Fisik unit ${loan.bikeId} terverifikasi valid`,
      'RETURN_VERIFIED',
    );
  }

  const historyEntry = buildHistoryEntry(state, loan, {
    toStation: targetStation,
    returnedAt: formatClock(nowDate),
    duration: 'Eskalasi',
    returnMethod: 'Ditolak Petugas',
    tokenUsed: loan.tokenUsed,
    verifiedBy: `Petugas ${targetStation.code}`,
    note: 'Sepeda tidak ditemukan di rak; akun ditangguhkan otomatis',
    result: 'Ditangguhkan',
    route: `${getStation(state, loan.fromStation).shortName} → Tidak Sesuai`,
  });

  const nextState: TapRideState = {
    ...state,
    students: state.students.map((item) =>
      item.id === loan.studentId || item.nim === loan.nim
        ? { ...item, status: 'Auto-Suspended' }
        : item,
    ),
    history: [historyEntry, ...state.history],
    activeLoans: remainingLoans,
    updatedAt: nowMs,
  };

  return succeed(
    nextState,
    `Akun NIM ${loan.nim} ditangguhkan otomatis`,
    'RETURN_REJECTED',
  );
}

export function reportDamageFromHistory(
  state: TapRideState,
  historyId: string,
  issue = 'Rem Kurang Pakem (Laporan Pengguna)',
  now?: Date,
): ActionResult {
  const historyEntry = state.history.find((item) => item.id === historyId);
  if (!historyEntry) {
    return fail(state, 'Riwayat peminjaman tidak ditemukan.', 'NOT_FOUND');
  }

  if (historyEntry.damageReported) {
    return fail(
      state,
      'Kerusakan unit pada transaksi ini sudah dilaporkan.',
      'ALREADY_REPORTED',
    );
  }

  const bike = state.bikes.find((item) => item.id === historyEntry.bikeId);
  if (!bike) {
    return fail(state, 'Unit sepeda tidak ditemukan.', 'BIKE_NOT_FOUND');
  }

  const station = getStation(state, bike.stationId);
  const currentStudent = getCurrentStudent(state);
  const nowDate = now ?? new Date();
  const nowMs = nowDate.getTime();
  const ticket: DamageTicket = {
    id: createNextTicketId(state),
    bikeId: bike.id,
    stationName: station.name.split('(')[0].trim(),
    issue,
    reporter: `${currentStudent.name} (${currentStudent.nim})`,
    time: `${formatClock(nowDate).slice(0, 5)} WIB`,
    status: 'Menunggu Mekanik',
  };

  const nextState: TapRideState = {
    ...state,
    history: state.history.map((item) =>
      item.id === historyId ? { ...item, damageReported: true } : item,
    ),
    bikes: state.bikes.map((item) =>
      item.id === bike.id
        ? {
            ...item,
            status: 'Perlu Cek Rem',
            brake: issue,
            lockState: 'Dikunci Mekanik',
          }
        : item,
    ),
    damageTickets: [ticket, ...state.damageTickets],
    demoProgress: { ...state.demoProgress, reportedDamage: true },
    updatedAt: nowMs,
  };

  return succeed(
    nextState,
    `Laporan unit ${bike.id} diteruskan ke mekanik`,
    'DAMAGE_REPORTED',
  );
}

export function resolveDamageTicket(
  state: TapRideState,
  ticketId: string,
  now?: Date,
): ActionResult {
  const ticket = state.damageTickets.find((item) => item.id === ticketId);
  if (!ticket) {
    return fail(state, 'Tiket kerusakan tidak ditemukan.', 'TICKET_NOT_FOUND');
  }

  const nextState: TapRideState = {
    ...state,
    damageTickets: state.damageTickets.map((item) =>
      item.id === ticketId ? { ...item, status: 'Selesai' } : item,
    ),
    bikes: state.bikes.map((bike) =>
      bike.id === ticket.bikeId
        ? {
            ...bike,
            status: 'Siap Pakai',
            brake: 'Layak',
            lockState: state.phase === 'iot' ? 'Terkunci 12V' : 'Terkunci',
          }
        : bike,
    ),
    updatedAt: (now ?? new Date()).getTime(),
  };

  return succeed(
    nextState,
    `Unit ${ticket.bikeId} selesai diperbaiki dan siap pakai`,
    'TICKET_RESOLVED',
  );
}

export function restoreSuspendedStudent(
  state: TapRideState,
  studentId: string,
  now?: Date,
): ActionResult {
  const student = state.students.find((item) => item.id === studentId);
  if (!student) {
    return fail(state, 'Akun mahasiswa tidak ditemukan.', 'STUDENT_NOT_FOUND');
  }

  const nextState: TapRideState = {
    ...state,
    students: state.students.map((item) =>
      item.id === studentId ? { ...item, status: 'Aktif' } : item,
    ),
    updatedAt: (now ?? new Date()).getTime(),
  };

  return succeed(nextState, `Akun ${student.name} dipulihkan`, 'STUDENT_RESTORED');
}

export function setPhase(
  state: TapRideState,
  phase: TapRideState['phase'],
  now?: Date,
): TapRideState {
  const visibleStations = state.stations.filter(
    (station) => isStationActive(station) && (phase === 'pilot' ? station.pilot : true),
  );
  const activeStationId = visibleStations.some(
    (station) => station.id === state.activeStationId,
  )
    ? state.activeStationId
    : (visibleStations[0]?.id ?? state.activeStationId);

  return {
    ...state,
    phase,
    activeStationId,
    scannedStationId: null,
    scannedToken: null,
    demoProgress: {
      ...state.demoProgress,
      inspectedIot: phase === 'iot' ? true : state.demoProgress.inspectedIot,
    },
    updatedAt: (now ?? new Date()).getTime(),
  };
}

export function selectOfficerStation(
  state: TapRideState,
  stationId: string,
  now?: Date,
): TapRideState {
  if (!state.stations.some((station) => station.id === stationId)) {
    return state;
  }

  return {
    ...state,
    activeStationId: stationId,
    updatedAt: (now ?? new Date()).getTime(),
  };
}

export function markDemoProgress(
  state: TapRideState,
  key: keyof DemoProgress,
  now?: Date,
): TapRideState {
  const demoProgress: DemoProgress = {
    ...state.demoProgress,
    [key]: true,
  };

  return {
    ...state,
    demoProgress,
    updatedAt: (now ?? new Date()).getTime(),
  };
}

const IOT_STATUS_FILTERS: IotStatusFilter[] = [
  'all',
  'ready',
  'borrowed',
  'maintenance',
  'inactive',
];

function isIotStatusFilter(value: string | undefined): value is IotStatusFilter {
  return value !== undefined && IOT_STATUS_FILTERS.includes(value as IotStatusFilter);
}

export function filterIotBikes(
  state: TapRideState,
  locationFilter: string,
  statusFilter: IotStatusFilter,
): Bike[];
export function filterIotBikes(
  state: TapRideState,
  statusFilter: IotStatusFilter,
  locationFilter?: string,
): Bike[];
export function filterIotBikes(
  state: TapRideState,
  firstFilter: string,
  secondFilter?: string,
): Bike[] {
  let locationFilter: string;
  let statusFilter: IotStatusFilter;

  if (secondFilter === undefined) {
    if (isIotStatusFilter(firstFilter)) {
      locationFilter = 'all';
      statusFilter = firstFilter;
    } else {
      locationFilter = firstFilter;
      statusFilter = 'all';
    }
  } else if (isIotStatusFilter(firstFilter) && !isIotStatusFilter(secondFilter)) {
    locationFilter = secondFilter;
    statusFilter = firstFilter;
  } else {
    locationFilter = firstFilter;
    statusFilter = isIotStatusFilter(secondFilter) ? secondFilter : 'all';
  }

  return state.bikes.filter((bike) => {
    const station = state.stations.find((item) => item.id === bike.stationId);
    if (!station) {
      return false;
    }

    if (locationFilter !== 'all' && bike.stationId !== locationFilter) {
      return false;
    }

    switch (statusFilter) {
      case 'ready':
        return station.iotEnabled && bike.status === 'Siap Pakai';
      case 'borrowed':
        return station.iotEnabled && bike.status === 'Dipinjam';
      case 'maintenance':
        return station.iotEnabled && bike.status === 'Perlu Cek Rem';
      case 'inactive':
        return !station.iotEnabled;
      case 'all':
      default:
        return true;
    }
  });
}
