import { describe, expect, it } from 'vitest';
import type { ActionResult, IotStatusFilter, TapRideState } from '../types/tapride';
import { createInitialState } from './seed';
import {
  buildQrPayload,
  extractTokenFromScan,
  formatQrTokenInput,
  generateRandomToken,
} from './qr';
import {
  borrowBike,
  clearScanState,
  filterIotBikes,
  findOfficerAccessByEmail,
  getCurrentStudent,
  getOfficerAccessList,
  getReadyBikesAtStation,
  getStation,
  getStationReadyDisplayCount,
  getStudentActiveLoan,
  getVisibleStations,
  grantOfficerAccess,
  grantOfficerByEmail,
  isStationActive,
  isValidStaffUmyEmail,
  isValidUmyEmail,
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
} from './engine';

function resolvedState(result: TapRideState | ActionResult): TapRideState {
  return 'state' in result ? result.state : result;
}

function loginStudentWithoutLoan(base: TapRideState): TapRideState {
  const student = base.students.find(
    (candidate) => !base.activeLoans.some((loan) => loan.studentId === candidate.id),
  );
  if (!student) {
    throw new Error('Seed must contain a student without an active loan');
  }
  const next = resolvedState(loginPresetStudent(base, student.id));
  expect(next.loggedOut).toBe(false);
  expect(next.activeStudentId).toBe(student.id);
  return next;
}

function scanPilotStationForBorrow(base: TapRideState): ActionResult {
  const scan = validateAndConsumeScan(base, 'P1-84K9');
  if (!scan.ok) {
    throw new Error(`Expected P1 scan to succeed, got ${scan.code ?? 'unknown code'}`);
  }
  return scan;
}

function setupBorrowedF01(): {
  state: TapRideState;
  loanId: string;
  studentId: string;
} {
  const loggedIn = loginStudentWithoutLoan(createInitialState());
  const studentId = loggedIn.activeStudentId;
  const scan = scanPilotStationForBorrow(loggedIn);
  const borrowed = borrowBike(scan.state, 'F-01', true);
  if (!borrowed.ok) {
    throw new Error(`Expected F-01 borrow to succeed, got ${borrowed.code ?? 'unknown code'}`);
  }
  const loan = getStudentActiveLoan(borrowed.state);
  if (!loan) {
    throw new Error('Expected an active loan after borrowing F-01');
  }
  return { state: borrowed.state, loanId: loan.id, studentId };
}

function iotFilterIds(
  state: TapRideState,
  filter: IotStatusFilter,
  stationId?: string,
): string[] {
  return filterIotBikes(state, filter, stationId).map((bike) => bike.id);
}

function stationIotEnabled(state: TapRideState, stationId: string): boolean {
  return state.stations.find((station) => station.id === stationId)?.iotEnabled === true;
}

describe('seed invariants', () => {
  it('creates 9 stations with 210 total fleet and exactly two pilot stations', () => {
    const state = createInitialState();

    expect(state.stations).toHaveLength(9);
    expect(state.stations.reduce((sum, station) => sum + station.totalFleet, 0)).toBe(210);
    expect(state.stations.filter((station) => station.pilot).map((station) => station.id).sort()).toEqual([
      'pos-f',
      'pos-p',
    ]);
    expect(getVisibleStations(state).map((station) => station.id).sort()).toEqual([
      'pos-f',
      'pos-p',
    ]);
    expect(getStation(state, 'pos-f')?.pilot).toBe(true);
    expect(getStation(state, 'pos-p')?.pilot).toBe(true);
  });

  it('seeds the TRX-101 pending physical verification loan for m3 and F-06', () => {
    const state = createInitialState();
    const loan = state.activeLoans.find((entry) => entry.id === 'TRX-101');

    expect(loan).toBeDefined();
    expect(loan?.studentId).toBe('m3');
    expect(loan?.bikeId).toBe('F-06');
    expect(loan?.status).toBe('Menunggu Verifikasi Fisik');

    const m3State: TapRideState = {
      ...state,
      activeStudentId: 'm3',
      loggedOut: false,
    };
    const m3Loan = getStudentActiveLoan(m3State);
    expect(m3Loan?.id).toBe('TRX-101');
    expect(m3Loan?.bikeId).toBe('F-06');
    expect(m3Loan?.status).toBe('Menunggu Verifikasi Fisik');
  });

  it('excludes unsafe or borrowed bikes from ready lists and display counts', () => {
    const state = createInitialState();

    const f04 = state.bikes.find((bike) => bike.id === 'F-04');
    const f06 = state.bikes.find((bike) => bike.id === 'F-06');
    const p03 = state.bikes.find((bike) => bike.id === 'P-03');
    expect(f04?.status).toBe('Perlu Cek Rem');
    expect(f06?.status).toBe('Dipinjam');
    expect(p03?.status).toBe('Perlu Cek Rem');

    const readyF = getReadyBikesAtStation(state, 'pos-f');
    const readyFIds = readyF.map((bike) => bike.id);
    expect(readyFIds).toContain('F-01');
    expect(readyFIds).not.toContain('F-04');
    expect(readyFIds).not.toContain('F-06');
    expect(readyF.every((bike) => bike.stationId === 'pos-f' && bike.status === 'Siap Pakai')).toBe(
      true,
    );
    expect(getStationReadyDisplayCount(state, 'pos-f')).toBe(readyF.length + 14);

    const readyP = getReadyBikesAtStation(state, 'pos-p');
    const readyPIds = readyP.map((bike) => bike.id);
    expect(readyPIds).not.toContain('P-03');
    expect(readyP.every((bike) => bike.stationId === 'pos-p' && bike.status === 'Siap Pakai')).toBe(
      true,
    );
    expect(getStationReadyDisplayCount(state, 'pos-p')).toBe(readyP.length + 14);
  });
});

describe('QR utilities and formatting', () => {
  it('formats tokens into canonical P1/P2 style', () => {
    expect(formatQrTokenInput('p184k9')).toBe('P1-84K9');
    expect(formatQrTokenInput('  p2-52v4  ')).toBe('P2-52V4');
    expect(formatQrTokenInput('p1@!84#k999')).toBe('P1-84K9');
    expect(formatQrTokenInput('p1')).toBe('P1');
  });

  it('extracts tokens from URL qr payloads, prefixed scan payloads, and raw tokens', () => {
    expect(extractTokenFromScan('https://tapride-umy.vercel.app/?qr=P1-84K9')).toBe('P1-84K9');
    expect(extractTokenFromScan('TAPRIDE:p184k9')).toBe('P1-84K9');
    expect(extractTokenFromScan('P2-52V4')).toBe('P2-52V4');
  });

  it('builds QR payloads as a scannable web URL containing the canonical token', () => {
    const payload = buildQrPayload('pos-f', 'P1-84K9', 'https://tapride-umy.vercel.app');
    expect(payload).toBe('https://tapride-umy.vercel.app/?qr=P1-84K9');
    expect(extractTokenFromScan(payload)).toBe('P1-84K9');
  });

  it('generates random tokens in the unambiguous alphabet', () => {
    const token = generateRandomToken('P1');
    expect(token).toMatch(/^P1-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
  });
});

describe('UMY email login and auth edge cases', () => {
  it('validates @mail.umy.ac.id emails case-insensitively and with surrounding whitespace', () => {
    expect(isValidUmyEmail('bagas@mail.umy.ac.id')).toBe(true);
    expect(isValidUmyEmail('  Bagas.Santoso@Mail.UMY.AC.ID  ')).toBe(true);

    expect(isValidUmyEmail('bagas@gmail.com')).toBe(false);
    expect(isValidUmyEmail('bagas@umy.ac.id')).toBe(false);
    expect(isValidUmyEmail('@mail.umy.ac.id')).toBe(false);
    expect(isValidUmyEmail('')).toBe(false);
  });

  it('rejects invalid emails and empty names or NIMs', () => {
    const state = createInitialState();
    const initialStudentCount = state.students.length;

    const badEmail = loginWithUmyEmail(state, {
      name: 'Bagas',
      nim: '20260001',
      email: 'bagas@gmail.com',
    });
    expect(badEmail.ok).toBe(false);
    expect(badEmail.state.students).toHaveLength(initialStudentCount);

    const emptyName = loginWithUmyEmail(state, {
      name: '',
      nim: '20260001',
      email: 'baru@mail.umy.ac.id',
    });
    expect(emptyName.ok).toBe(false);
    expect(emptyName.state.students).toHaveLength(initialStudentCount);

    const emptyNim = loginWithUmyEmail(state, {
      name: 'Mahasiswa Baru',
      nim: '',
      email: 'baru@mail.umy.ac.id',
    });
    expect(emptyNim.ok).toBe(false);
    expect(emptyNim.state.students).toHaveLength(initialStudentCount);
  });

  it('logs in a new valid student, then reuses the existing account without duplicating it', () => {
    const state = createInitialState();
    const initialStudentCount = state.students.length;
    const input = {
      name: 'Mahasiswa Baru',
      nim: '20269999',
      email: 'mahasiswa.baru@mail.umy.ac.id',
    };

    const created = loginWithUmyEmail(state, input);
    expect(created.ok).toBe(true);
    expect(created.state.loggedOut).toBe(false);
    expect(created.state.students).toHaveLength(initialStudentCount + 1);
    const added = created.state.students.find((student) => student.email === input.email);
    expect(added).toBeDefined();
    expect(added?.name).toBe(input.name);
    expect(added?.nim).toBe(input.nim);
    expect(created.state.activeStudentId).toBe(added?.id);
    expect(getCurrentStudent(created.state)?.email).toBe(input.email);

    const existing = loginWithUmyEmail(created.state, {
      name: 'Nama Berbeda',
      nim: '20260000',
      email: input.email,
    });
    expect(existing.ok).toBe(true);
    expect(existing.state.loggedOut).toBe(false);
    expect(existing.state.students).toHaveLength(initialStudentCount + 1);
    expect(existing.state.activeStudentId).toBe(added?.id);
  });

  it('logs out and logs back into a preset student cleanly', () => {
    const state = createInitialState();
    const presetId = state.students[0]?.id;
    expect(presetId).toBeDefined();

    const loggedOut = resolvedState(logoutStudent(state));
    expect(loggedOut.loggedOut).toBe(true);

    const loggedIn = resolvedState(loginPresetStudent(loggedOut, presetId ?? ''));
    expect(loggedIn.loggedOut).toBe(false);
    expect(loggedIn.activeStudentId).toBe(presetId);
    expect(getCurrentStudent(loggedIn)?.id).toBe(presetId);
  });
});

describe('QR dynamic countdown and rotation', () => {
  it('rotates a station token manually, increments usedCount, and resets the countdown', () => {
    const state = createInitialState();
    const before = state.qrTokens['pos-f'];
    expect(before).toBeDefined();

    const rotated = resolvedState(rotateStationQr(state, 'pos-f', true));
    const after = rotated.qrTokens['pos-f'];
    expect(after).toBeDefined();
    expect(after?.token).not.toBe(before?.token);
    expect(after?.usedCount).toBe((before?.usedCount ?? 0) + 1);
    expect(rotated.qrSecondsLeft).toBe(30);
  });

  it('auto-rotates every station token when a countdown reaches its last second', () => {
    const state = createInitialState();
    const nearExpiry: TapRideState = {
      ...state,
      qrSecondsLeft: 1,
      qrTokens: structuredClone(state.qrTokens),
    };

    const ticked = resolvedState(tickQrCountdown(nearExpiry));
    expect(ticked.qrSecondsLeft).toBe(30);

    for (const station of state.stations) {
      const oldToken = state.qrTokens[station.id]?.token;
      const newToken = ticked.qrTokens[station.id]?.token;
      expect(oldToken).toBeDefined();
      expect(newToken).toBeDefined();
      expect(newToken).not.toBe(oldToken);
    }
  });
});

describe('borrow flow, anti-replay, safety, and one-bike cap', () => {
  it('is immutable and consumes a scanned QR token so replay is rejected', () => {
    const state = loginStudentWithoutLoan(createInitialState());
    const snapshot = structuredClone(state);

    const scanned = validateAndConsumeScan(state, 'P1-84K9');
    expect(scanned.ok).toBe(true);
    expect(scanned.code).toBe('SCANNED_FOR_BORROW');
    expect(state).toEqual(snapshot);
    expect(scanned.state.scannedStationId).toBe('pos-f');
    expect(scanned.state.scannedToken).toBe('P1-84K9');
    expect(scanned.state.qrTokens['pos-f']?.token).not.toBe('P1-84K9');

    const replay = validateAndConsumeScan(scanned.state, 'P1-84K9');
    expect(replay.ok).toBe(false);
    expect(replay.code).toBe('INVALID_TOKEN');
  });

  it('rejects a non-pilot station token while in the pilot phase', () => {
    const state = loginStudentWithoutLoan(createInitialState());
    const result = validateAndConsumeScan(state, 'P3-91D6');
    expect(result.ok).toBe(false);
    expect(result.code).toBe('INVALID_TOKEN');
  });

  it('requires brake safety confirmation and rejects damaged bikes', () => {
    const loggedIn = loginStudentWithoutLoan(createInitialState());

    const noSafetyScan = scanPilotStationForBorrow(loggedIn);
    const noSafety = borrowBike(noSafetyScan.state, 'F-01', false);
    expect(noSafety.ok).toBe(false);
    expect(noSafety.code).toBe('BRAKE_CHECK_REQUIRED');

    const damagedScan = scanPilotStationForBorrow(loggedIn);
    const damaged = borrowBike(damagedScan.state, 'F-04', true);
    expect(damaged.ok).toBe(false);
    expect(damaged.code).toBe('BIKE_UNAVAILABLE');
  });

  it('borrows F-01 immutably, updates counts/progress, and blocks a second bike', () => {
    const loggedIn = loginStudentWithoutLoan(createInitialState());
    const scanned = scanPilotStationForBorrow(loggedIn);
    const beforeBorrow = scanned.state;
    const snapshot = structuredClone(beforeBorrow);
    const readyBefore = getStationReadyDisplayCount(beforeBorrow, 'pos-f');
    const tripsBefore = getStation(beforeBorrow, 'pos-f')?.trips ?? 0;

    const borrowed = borrowBike(beforeBorrow, 'F-01', true);
    expect(borrowed.ok).toBe(true);
    expect(borrowed.code).toBe('BORROWED');
    expect(beforeBorrow).toEqual(snapshot);
    expect(getStationReadyDisplayCount(borrowed.state, 'pos-f')).toBe(readyBefore - 1);
    expect(getStation(borrowed.state, 'pos-f')?.trips).toBe(tripsBefore + 1);
    expect(borrowed.state.demoProgress.borrowedBike).toBe(true);
    expect(borrowed.state.bikes.find((bike) => bike.id === 'F-01')?.status).toBe('Dipinjam');

    const loan = getStudentActiveLoan(borrowed.state);
    expect(loan).toBeDefined();
    expect(loan?.bikeId).toBe('F-01');
    expect(loan?.fromStation).toBe('pos-f');
    expect(loan?.status).toBe('Sedang Dipinjam');

    const nextReady = getReadyBikesAtStation(borrowed.state, 'pos-f').find(
      (bike) => bike.id !== 'F-01',
    );
    expect(nextReady).toBeDefined();
    const secondBorrow = borrowBike(borrowed.state, nextReady?.id ?? '', true);
    expect(secondBorrow.ok).toBe(false);
    expect(secondBorrow.code).toBe('MAX_ONE_BIKE');
  });

  it('clears scanned station and token state', () => {
    const loggedIn = loginStudentWithoutLoan(createInitialState());
    const scanned = scanPilotStationForBorrow(loggedIn);
    expect(scanned.state.scannedStationId).toBe('pos-f');
    expect(scanned.state.scannedToken).not.toBeNull();

    const cleared = resolvedState(clearScanState(scanned.state));
    expect(cleared.scannedStationId).toBeNull();
    expect(cleared.scannedToken).toBeNull();
  });
});

describe('return flow A: officer QR return', () => {
  it('returns F-01 at P2, rotates the P2 QR, removes the loan, and prepends history', () => {
    const { state, loanId, studentId } = setupBorrowedF01();
    const p2TokenBefore = state.qrTokens['pos-p']?.token;
    expect(p2TokenBefore).toBeDefined();
    const historyCountBefore = state.history.length;

    const returned = validateAndConsumeScan(state, p2TokenBefore ?? '');
    expect(returned.ok).toBe(true);
    expect(returned.code).toBe('RETURNED');

    const next = returned.state;
    const bike = next.bikes.find((entry) => entry.id === 'F-01');
    expect(bike?.stationId).toBe('pos-p');
    expect(bike?.status).toBe('Siap Pakai');
    expect(next.activeLoans.some((loan) => loan.id === loanId)).toBe(false);
    expect(next.history).toHaveLength(historyCountBefore + 1);
    expect(next.history[0]?.result).toBe('Selesai');
    expect(next.history[0]?.bikeId).toBe('F-01');
    expect(next.history[0]?.studentId).toBe(studentId);
    expect(next.qrTokens['pos-p']?.token).not.toBe(p2TokenBefore);
    expect(next.demoProgress.returnedBike).toBe(true);
  });
});

describe('return flow B: unattended photo, verification, suspension, and restore', () => {
  it('stores a pending physical-verification loan with watermark and photo evidence', () => {
    const { state, loanId, studentId } = setupBorrowedF01();
    const student = state.students.find((entry) => entry.id === studentId);
    expect(student).toBeDefined();
    const photoDataUrl = 'data:image/png;base64,ZmFrZS1waG90bw==';

    const submitted = submitUnattendedPhotoReturn(state, 'pos-p', photoDataUrl);
    expect(submitted.ok).toBe(true);

    const loan = submitted.state.activeLoans.find((entry) => entry.id === loanId);
    expect(loan).toBeDefined();
    expect(loan?.status).toBe('Menunggu Verifikasi Fisik');
    expect(loan?.photoDataUrl).toBe(photoDataUrl);
    expect(loan?.watermark?.trim().length).toBeGreaterThan(0);
    expect(loan?.watermark).toContain('P2');
    expect(loan?.watermark).toContain('F-01');
    expect(loan?.watermark).toContain(student?.nim ?? '');
  });

  it('blocks scanning while a return is pending physical verification', () => {
    const { state, loanId } = setupBorrowedF01();
    const submitted = submitUnattendedPhotoReturn(
      state,
      'pos-p',
      'data:image/png;base64,ZmFrZS1waG90bw==',
    );
    expect(submitted.ok).toBe(true);
    const loan = submitted.state.activeLoans.find((entry) => entry.id === loanId);
    expect(loan?.status).toBe('Menunggu Verifikasi Fisik');

    const p2Token = submitted.state.qrTokens['pos-p']?.token;
    expect(p2Token).toBeDefined();
    const blocked = validateAndConsumeScan(submitted.state, p2Token ?? '');
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe('PENDING_VERIFICATION');
  });

  it('valid physical verification restores F-01 to P2 and logs a completed trip', () => {
    const { state, loanId } = setupBorrowedF01();
    const submitted = submitUnattendedPhotoReturn(
      state,
      'pos-p',
      'data:image/png;base64,ZmFrZS1waG90bw==',
    );
    expect(submitted.ok).toBe(true);

    const verified = verifyPhysicalReturn(submitted.state, loanId, true);
    expect(verified.ok).toBe(true);

    const next = verified.state;
    const bike = next.bikes.find((entry) => entry.id === 'F-01');
    expect(bike?.stationId).toBe('pos-p');
    expect(bike?.status).toBe('Siap Pakai');
    expect(next.activeLoans.some((loan) => loan.id === loanId)).toBe(false);
    expect(next.history[0]?.result).toBe('Selesai');
    expect(next.history[0]?.bikeId).toBe('F-01');
  });

  it('rejection suspends the student, logs a suspended trip, blocks scans, and restores access', () => {
    const { state, loanId, studentId } = setupBorrowedF01();
    const submitted = submitUnattendedPhotoReturn(
      state,
      'pos-p',
      'data:image/png;base64,ZmFrZS1waG90bw==',
    );
    expect(submitted.ok).toBe(true);

    const rejected = verifyPhysicalReturn(submitted.state, loanId, false);
    expect(rejected.ok).toBe(true);

    const suspendedState = rejected.state;
    expect(suspendedState.students.find((entry) => entry.id === studentId)?.status).toBe(
      'Auto-Suspended',
    );
    expect(suspendedState.activeLoans.some((loan) => loan.id === loanId)).toBe(false);
    expect(suspendedState.history[0]?.result).toBe('Ditangguhkan');
    expect(suspendedState.history[0]?.bikeId).toBe('F-01');

    const p2Token = suspendedState.qrTokens['pos-p']?.token;
    expect(p2Token).toBeDefined();
    const blockedScan = validateAndConsumeScan(suspendedState, p2Token ?? '');
    expect(blockedScan.ok).toBe(false);
    expect(blockedScan.code).toBe('ACCOUNT_SUSPENDED');

    const restored = restoreSuspendedStudent(suspendedState, studentId);
    expect(restored.ok).toBe(true);
    expect(restored.state.students.find((entry) => entry.id === studentId)?.status).toBe('Aktif');
  });
});

describe('damage report, ticket, and repair flow', () => {
  it('reports TRX-098 damage once, locks F-02, creates a ticket, then resolves it', () => {
    const state = createInitialState();
    const sourceHistory = state.history.find((entry) => entry.id === 'TRX-098');
    expect(sourceHistory).toBeDefined();
    expect(sourceHistory?.bikeId).toBe('F-02');
    const ticketIdsBefore = new Set(state.damageTickets.map((ticket) => ticket.id));

    const reported = reportDamageFromHistory(state, 'TRX-098');
    expect(reported.ok).toBe(true);

    const reportedState = reported.state;
    expect(reportedState.history.find((entry) => entry.id === 'TRX-098')?.damageReported).toBe(
      true,
    );
    const damagedBike = reportedState.bikes.find((bike) => bike.id === 'F-02');
    expect(damagedBike?.status).toBe('Perlu Cek Rem');
    expect(damagedBike?.lockState).toBe('Dikunci Mekanik');
    expect(reportedState.demoProgress.reportedDamage).toBe(true);
    expect(reportedState.damageTickets).toHaveLength(state.damageTickets.length + 1);

    const ticket = reportedState.damageTickets.find(
      (entry) => !ticketIdsBefore.has(entry.id),
    );
    expect(ticket).toBeDefined();
    expect(ticket?.id).toMatch(/^TK-/);
    expect(ticket?.bikeId).toBe('F-02');
    expect(ticket?.status).toBe('Menunggu Mekanik');

    const duplicate = reportDamageFromHistory(reportedState, 'TRX-098');
    expect(duplicate.ok).toBe(false);
    expect(duplicate.code).toBe('ALREADY_REPORTED');

    const resolved = resolveDamageTicket(reportedState, ticket?.id ?? '');
    expect(resolved.ok).toBe(true);
    expect(
      resolved.state.damageTickets.find((entry) => entry.id === ticket?.id)?.status,
    ).toBe('Selesai');
    const repairedBike = resolved.state.bikes.find((bike) => bike.id === 'F-02');
    expect(repairedBike?.status).toBe('Siap Pakai');
    expect(repairedBike?.brake).toBe('Layak');
    expect(repairedBike?.lockState).toBe('Terkunci');
  });
});

describe('phase 2 IoT mode and filtering', () => {
  it('setPhase(iot) reveals all 9 stations and marks IoT inspection progress', () => {
    const pilot = createInitialState();
    expect(pilot.phase).toBe('pilot');
    expect(getVisibleStations(pilot)).toHaveLength(2);

    const iot = resolvedState(setPhase(pilot, 'iot'));
    expect(iot.phase).toBe('iot');
    expect(iot.demoProgress.inspectedIot).toBe(true);
    expect(getVisibleStations(iot)).toHaveLength(9);
    expect(new Set(getVisibleStations(iot).map((station) => station.id))).toEqual(
      new Set(pilot.stations.map((station) => station.id)),
    );
  });

  it('rejects RFID in pilot phase, then allows RFID borrow/return in iot phase without rotating QR', () => {
    const pilot = loginStudentWithoutLoan(createInitialState());
    const pilotToken = pilot.qrTokens['pos-f']?.token;
    expect(pilotToken).toBeDefined();
    const rfidBlocked = validateAndConsumeScan(pilot, pilotToken ?? '', 'rfid', 'pos-f');
    expect(rfidBlocked.ok).toBe(false);
    expect(rfidBlocked.code).toBe('RFID_UNAVAILABLE');

    const iot = resolvedState(setPhase(pilot, 'iot'));
    const posFTokenBefore = iot.qrTokens['pos-f']?.token;
    const posFUsedBefore = iot.qrTokens['pos-f']?.usedCount ?? 0;
    expect(posFTokenBefore).toBeDefined();

    const rfidScan = validateAndConsumeScan(
      iot,
      posFTokenBefore ?? '',
      'rfid',
      'pos-f',
    );
    expect(rfidScan.ok).toBe(true);
    expect(rfidScan.state.scannedStationId).toBe('pos-f');
    expect(rfidScan.state.qrTokens['pos-f']?.token).toBe(posFTokenBefore);
    expect(rfidScan.state.qrTokens['pos-f']?.usedCount).toBe(posFUsedBefore);

    const borrowed = borrowBike(rfidScan.state, 'F-01', true);
    expect(borrowed.ok).toBe(true);
    expect(borrowed.code).toBe('BORROWED');

    const posPTokenBefore = borrowed.state.qrTokens['pos-p']?.token;
    expect(posPTokenBefore).toBeDefined();
    const rfidReturn = validateAndConsumeScan(
      borrowed.state,
      posPTokenBefore ?? '',
      'rfid',
      'pos-p',
    );
    expect(rfidReturn.ok).toBe(true);

    const returnedState = rfidReturn.state;
    const bike = returnedState.bikes.find((entry) => entry.id === 'F-01');
    expect(bike?.stationId).toBe('pos-p');
    expect(bike?.status).toBe('Siap Pakai');
    expect(
      returnedState.activeLoans.some(
        (loan) => loan.bikeId === 'F-01' && loan.status === 'Sedang Dipinjam',
      ),
    ).toBe(false);
    expect(returnedState.qrTokens['pos-f']?.token).toBe(posFTokenBefore);
    expect(returnedState.qrTokens['pos-p']?.token).toBe(posPTokenBefore);
  });

  it('filters IoT bikes by ready, borrowed, maintenance, inactive, and station ID', () => {
    const iot = resolvedState(setPhase(createInitialState(), 'iot'));
    const synthetic: TapRideState = {
      ...iot,
      stations: iot.stations.map((station) => {
        if (station.id === 'pos-f') return { ...station, iotEnabled: true };
        if (station.id === 'pos-p') return { ...station, iotEnabled: false };
        return station;
      }),
    };

    const readyIds = iotFilterIds(synthetic, 'ready');
    expect(readyIds).toContain('F-01');
    expect(
      filterIotBikes(synthetic, 'ready').every(
        (bike) =>
          bike.status === 'Siap Pakai' && stationIotEnabled(synthetic, bike.stationId),
      ),
    ).toBe(true);

    const borrowedIds = iotFilterIds(synthetic, 'borrowed');
    expect(borrowedIds).toContain('F-06');
    expect(
      filterIotBikes(synthetic, 'borrowed').every(
        (bike) =>
          bike.status === 'Dipinjam' && stationIotEnabled(synthetic, bike.stationId),
      ),
    ).toBe(true);

    const maintenanceIds = iotFilterIds(synthetic, 'maintenance');
    expect(maintenanceIds).toContain('F-04');
    expect(maintenanceIds).not.toContain('P-03');
    expect(
      filterIotBikes(synthetic, 'maintenance').every(
        (bike) =>
          bike.status === 'Perlu Cek Rem' && stationIotEnabled(synthetic, bike.stationId),
      ),
    ).toBe(true);

    const inactiveIds = iotFilterIds(synthetic, 'inactive');
    expect(inactiveIds).toContain('P-03');
    expect(
      filterIotBikes(synthetic, 'inactive').every(
        (bike) => !stationIotEnabled(synthetic, bike.stationId),
      ),
    ).toBe(true);

    const readyAtF = iotFilterIds(synthetic, 'ready', 'pos-f');
    expect(readyAtF).toContain('F-01');
    expect(readyAtF.every((bikeId) => synthetic.bikes.find((bike) => bike.id === bikeId)?.stationId === 'pos-f')).toBe(
      true,
    );

    const inactiveAtP = iotFilterIds(synthetic, 'inactive', 'pos-p');
    expect(inactiveAtP).toContain('P-03');
    expect(
      inactiveAtP.every(
        (bikeId) => synthetic.bikes.find((bike) => bike.id === bikeId)?.stationId === 'pos-p',
      ),
    ).toBe(true);
  });

  it('updates selected officer station and demo progress cleanly', () => {
    const state = createInitialState();

    const selected = resolvedState(selectOfficerStation(state, 'pos-p'));
    expect(selected.activeStationId).toBe('pos-p');

    const marked = resolvedState(markDemoProgress(state, 'checkedStock'));
    expect(marked.demoProgress.checkedStock).toBe(true);
  });
});

describe('officer device access grant flow (admin web control)', () => {
  it('seeds active P1/P2 officer devices and pending Budi device request', () => {
    const state = createInitialState();
    const list = getOfficerAccessList(state);
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(findOfficerAccessByEmail(state, 'agus.pos@umy.ac.id')?.status).toBe('active');
    expect(findOfficerAccessByEmail(state, 'suryo.pos@umy.ac.id')?.status).toBe('active');
    expect(findOfficerAccessByEmail(state, 'budi.jaga@umy.ac.id')?.status).toBe('pending');
    expect(isValidStaffUmyEmail('petugas@umy.ac.id')).toBe(true);
    expect(isValidStaffUmyEmail('mhs@mail.umy.ac.id')).toBe(true);
    expect(isValidStaffUmyEmail('luar@gmail.com')).toBe(false);
  });

  it('requests, grants, reassigns station, and revokes officer device access', () => {
    const initial = createInitialState();
    const req = requestOfficerAccess(initial, {
      name: 'Bpk. Rudi',
      email: 'rudi.jaga@umy.ac.id',
      stationId: 'pos-p',
      deviceId: 'AND-77X2',
      deviceName: 'Redmi Note 13',
    });
    expect(req.ok).toBe(true);
    const created = findOfficerAccessByEmail(req.state, 'rudi.jaga@umy.ac.id');
    expect(created?.status).toBe('pending');
    expect(created?.stationId).toBe('pos-p');

    const granted = grantOfficerAccess(req.state, created!.id, 'pos-f');
    expect(granted.ok).toBe(true);
    expect(findOfficerAccessByEmail(granted.state, 'rudi.jaga@umy.ac.id')?.status).toBe('active');
    expect(findOfficerAccessByEmail(granted.state, 'rudi.jaga@umy.ac.id')?.stationId).toBe('pos-f');

    const moved = updateOfficerStation(granted.state, created!.id, 'pos-m');
    expect(moved.ok).toBe(true);
    expect(findOfficerAccessByEmail(moved.state, 'rudi.jaga@umy.ac.id')?.stationId).toBe('pos-m');

    const revoked = revokeOfficerAccess(moved.state, created!.id, 'Shift selesai');
    expect(revoked.ok).toBe(true);
    expect(findOfficerAccessByEmail(revoked.state, 'rudi.jaga@umy.ac.id')?.status).toBe('revoked');
  });

  it('grants officer access directly by email and rejects non-UMY email', () => {
    const state = createInitialState();
    const bad = grantOfficerByEmail(state, {
      name: 'Akun Luar',
      email: 'test@yahoo.com',
      stationId: 'pos-f',
      deviceName: 'HP Demo',
    });
    expect(bad.ok).toBe(false);
    expect(bad.code).toBe('INVALID_EMAIL');

    const good = grantOfficerByEmail(state, {
      name: 'Bpk. Hendra',
      email: 'hendra.pos@umy.ac.id',
      stationId: 'pos-f',
      deviceName: 'Samsung A25 · P1',
    });
    expect(good.ok).toBe(true);
    const entry = findOfficerAccessByEmail(good.state, 'hendra.pos@umy.ac.id');
    expect(entry?.status).toBe('active');
    expect(entry?.stationId).toBe('pos-f');
  });
});

describe('station active/inactive toggle & cross-role enforcement', () => {
  it('deactivates a station, hides it from visible list, clears matching scan, and shifts activeStationId', () => {
    const initial = setPhase(createInitialState(), 'iot');
    const p1Token = initial.qrTokens['pos-f'].token;
    const scanned = validateAndConsumeScan(initial, p1Token, 'qr', 'pos-f', new Date('2026-05-10T09:00:00Z'));
    expect(scanned.ok).toBe(true);
    expect(scanned.state.scannedStationId).toBe('pos-f');

    const toggled = toggleStationActive(
      { ...scanned.state, activeStationId: 'pos-f' },
      'pos-f',
      false,
      new Date('2026-05-10T09:05:00Z'),
    );
    expect(toggled.ok).toBe(true);
    expect(toggled.code).toBe('STATION_DEACTIVATED');
    expect(isStationActive(getStation(toggled.state, 'pos-f'))).toBe(false);
    expect(getVisibleStations(toggled.state).some((s) => s.id === 'pos-f')).toBe(false);
    expect(toggled.state.scannedStationId).toBeNull();
    expect(toggled.state.scannedToken).toBeNull();
    expect(toggled.state.activeStationId).not.toBe('pos-f');
    expect(toggled.state.updatedAt).toBe(new Date('2026-05-10T09:05:00Z').getTime());
  });

  it('rejects QR scan and RFID tap on an inactive station with STATION_INACTIVE', () => {
    const initial = setPhase(createInitialState(), 'iot');
    const deactivated = toggleStationActive(initial, 'pos-f', false);
    const p1Token = deactivated.state.qrTokens['pos-f'].token;

    const qrRes = validateAndConsumeScan(deactivated.state, p1Token, 'qr');
    expect(qrRes.ok).toBe(false);
    expect(qrRes.code).toBe('STATION_INACTIVE');

    const rfidRes = validateAndConsumeScan(deactivated.state, '', 'rfid', 'pos-f');
    expect(rfidRes.ok).toBe(false);
    expect(rfidRes.code).toBe('STATION_INACTIVE');
  });

  it('rejects unattended photo return at an inactive station with STATION_INACTIVE', () => {
    const initial = setPhase(createInitialState(), 'iot');
    const p1Token = initial.qrTokens['pos-f'].token;
    const scanned = validateAndConsumeScan(initial, p1Token, 'qr');
    const readyBike = getReadyBikesAtStation(scanned.state, 'pos-f')[0];
    const borrowed = borrowBike(scanned.state, readyBike.id, true);
    expect(borrowed.ok).toBe(true);

    const deactivated = toggleStationActive(borrowed.state, 'pos-f', false);
    const ret = submitUnattendedPhotoReturn(deactivated.state, 'pos-f', null);
    expect(ret.ok).toBe(false);
    expect(ret.code).toBe('STATION_INACTIVE');
  });

  it('does not rotate QR token for an inactive station', () => {
    const initial = createInitialState();
    const deactivated = toggleStationActive(initial, 'pos-f', false);
    const beforeToken = deactivated.state.qrTokens['pos-f'].token;
    const afterRotate = rotateStationQr(deactivated.state, 'pos-f');
    expect(afterRotate.qrTokens['pos-f'].token).toBe(beforeToken);
    expect(afterRotate).toBe(deactivated.state);
  });

  it('re-activates a station, restores visibility, and allows QR scanning again', () => {
    const initial = setPhase(createInitialState(), 'iot');
    const deactivated = toggleStationActive(initial, 'pos-f', false);
    const reactivated = toggleStationActive(deactivated.state, 'pos-f', true);
    expect(reactivated.ok).toBe(true);
    expect(reactivated.code).toBe('STATION_ACTIVATED');
    expect(isStationActive(getStation(reactivated.state, 'pos-f'))).toBe(true);
    expect(getVisibleStations(reactivated.state).some((s) => s.id === 'pos-f')).toBe(true);

    const scanAgain = validateAndConsumeScan(
      reactivated.state,
      reactivated.state.qrTokens['pos-f'].token,
      'qr',
    );
    expect(scanAgain.ok).toBe(true);
  });

  it('returns STATION_NOT_FOUND when toggling an unknown station ID', () => {
    const initial = createInitialState();
    const res = toggleStationActive(initial, 'pos-nonexistent', false);
    expect(res.ok).toBe(false);
    expect(res.code).toBe('STATION_NOT_FOUND');
  });

  it('enforces single-use QR across users, records consumed token, and does not advance updatedAt on idle countdown ticks', () => {
    const initial = setPhase(createInitialState(), 'iot');
    const oldToken = initial.qrTokens['pos-f'].token;
    const beforeUpdatedAt = initial.updatedAt;

    const ticked = tickQrCountdown(initial);
    expect(ticked.qrSecondsLeft).toBe(initial.qrSecondsLeft - 1);
    expect(ticked.updatedAt).toBe(beforeUpdatedAt);

    const firstScan = validateAndConsumeScan(ticked, oldToken, 'qr');
    expect(firstScan.ok).toBe(true);
    const newToken = firstScan.state.qrTokens['pos-f'].token;
    expect(newToken).not.toBe(oldToken);
    expect(firstScan.state.consumedQrTokens).toContain(oldToken);

    // Second user attempting to reuse the same oldToken is rejected
    const secondUserState = loginPresetStudent(firstScan.state, 'm2').state;
    const secondScan = validateAndConsumeScan(secondUserState, oldToken, 'qr');
    expect(secondScan.ok).toBe(false);
    expect(secondScan.code).toBe('INVALID_TOKEN');
    expect(secondScan.message).toContain('sudah terpakai');
  });

  it('supports native camera URL deep-link (?qr=) for both borrow and return with single-use rotation', () => {
    const initial = loginStudentWithoutLoan(setPhase(createInitialState(), 'iot'));
    const borrowToken = initial.qrTokens['pos-f'].token;
    const borrowPayload = buildQrPayload('pos-f', borrowToken, 'https://tapride-umy.vercel.app');

    const borrowScan = validateAndConsumeScan(initial, borrowPayload, 'qr');
    expect(borrowScan.ok).toBe(true);
    expect(borrowScan.code).toBe('SCANNED_FOR_BORROW');
    expect(borrowScan.state.qrTokens['pos-f'].token).not.toBe(borrowToken);
    expect(borrowScan.state.consumedQrTokens).toContain(borrowToken);

    const readyBike = getReadyBikesAtStation(borrowScan.state, 'pos-f')[0];
    expect(readyBike).toBeDefined();
    const borrowed = borrowBike(borrowScan.state, readyBike.id, true);
    expect(borrowed.ok).toBe(true);

    const returnToken = borrowed.state.qrTokens['pos-p'].token;
    const returnPayload = buildQrPayload('pos-p', returnToken, 'https://tapride-umy.vercel.app');
    const returnScan = validateAndConsumeScan(borrowed.state, returnPayload, 'qr');
    expect(returnScan.ok).toBe(true);
    expect(returnScan.code).toBe('RETURNED');
    expect(returnScan.state.qrTokens['pos-p'].token).not.toBe(returnToken);
    expect(returnScan.state.consumedQrTokens).toContain(returnToken);
  });

  it('allows unconsumed 30-second countdown rollover grace for 12s while blocking replay and expiry', () => {
    const t0 = new Date('2026-12-29T09:00:00.000Z');
    const initial = loginStudentWithoutLoan(setPhase(createInitialState(t0), 'iot', t0));
    const oldToken = initial.qrTokens['pos-f'].token;
    const nearExpiry: TapRideState = {
      ...initial,
      qrSecondsLeft: 1,
      qrTokens: structuredClone(initial.qrTokens),
    };

    const rolled = tickQrCountdown(nearExpiry, t0);
    expect(rolled.qrTokens['pos-f'].token).not.toBe(oldToken);
    expect(rolled.qrTokens['pos-f'].previousToken).toBe(oldToken);

    // Accepted once within the 12s grace window
    const withinGrace = new Date(t0.getTime() + 8_000);
    const firstScan = validateAndConsumeScan(rolled, oldToken, 'qr', undefined, withinGrace);
    expect(firstScan.ok).toBe(true);
    expect(firstScan.state.consumedQrTokens).toContain(oldToken);

    // Immediately rejected for a second user (strict single-use anti-replay)
    const secondUser = loginPresetStudent(firstScan.state, 'm2', withinGrace).state;
    const replayScan = validateAndConsumeScan(secondUser, oldToken, 'qr', undefined, withinGrace);
    expect(replayScan.ok).toBe(false);
    expect(replayScan.code).toBe('INVALID_TOKEN');
    expect(replayScan.message).toContain('sudah terpakai');

    // Rejected once the 12s grace window has elapsed (even if unconsumed)
    const afterGrace = new Date(t0.getTime() + 13_000);
    const expiredScan = validateAndConsumeScan(rolled, oldToken, 'qr', undefined, afterGrace);
    expect(expiredScan.ok).toBe(false);
    expect(expiredScan.code).toBe('INVALID_TOKEN');
  });
});
