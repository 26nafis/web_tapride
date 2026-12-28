import type {
  ActiveLoan,
  Bike,
  DamageTicket,
  DemoProgress,
  OfficerAccessEntry,
  QrTokenEntry,
  Station,
  Student,
  TapRideState,
  TripHistory,
} from '../types/tapride';

const STATIONS: Station[] = [
  {
    id: 'pos-f',
    code: 'P1',
    name: 'P1 — Gedung F (Teknik)',
    shortName: 'Gedung F',
    pilot: true,
    active: true,
    iotEnabled: true,
    totalFleet: 25,
    officers: 'Bpk. Agus & Bpk. Hendra',
    trips: 68,
  },
  {
    id: 'pos-p',
    code: 'P2',
    name: 'P2 — Perpustakaan & Admisi',
    shortName: 'Perpustakaan & Admisi',
    pilot: true,
    active: true,
    iotEnabled: true,
    totalFleet: 25,
    officers: 'Bpk. Suryo & Bpk. Dimas',
    trips: 54,
  },
  {
    id: 'pos-u',
    code: 'P3',
    name: 'P3 — Gedung E / Unires',
    shortName: 'Gedung E / Unires',
    pilot: false,
    active: true,
    iotEnabled: false,
    totalFleet: 28,
    officers: '2 Petugas Unires',
    trips: 31,
  },
  {
    id: 'pos-s',
    code: 'P4',
    name: 'P4 — Sportorium UMY',
    shortName: 'Sportorium UMY',
    pilot: false,
    active: true,
    iotEnabled: false,
    totalFleet: 22,
    officers: '2 Petugas Pos',
    trips: 19,
  },
  {
    id: 'pos-m',
    code: 'P5',
    name: 'P5 — Masjid KH Ahmad Dahlan',
    shortName: 'Masjid KH Ahmad Dahlan',
    pilot: false,
    active: true,
    iotEnabled: false,
    totalFleet: 24,
    officers: '2 Petugas Pos',
    trips: 22,
  },
  {
    id: 'pos-b',
    code: 'P6',
    name: 'P6 — Kantin Boga',
    shortName: 'Kantin Boga',
    pilot: false,
    active: true,
    iotEnabled: false,
    totalFleet: 20,
    officers: '1 Petugas Pos',
    trips: 25,
  },
  {
    id: 'pos-k',
    code: 'P7',
    name: 'P7 — Fakultas Kedokteran',
    shortName: 'Fakultas Kedokteran',
    pilot: false,
    active: true,
    iotEnabled: false,
    totalFleet: 22,
    officers: '2 Petugas Pos',
    trips: 16,
  },
  {
    id: 'pos-a',
    code: 'P8',
    name: 'P8 — Gedung AR Fachruddin A',
    shortName: 'Gedung AR Fachruddin A',
    pilot: false,
    active: true,
    iotEnabled: false,
    totalFleet: 24,
    officers: '2 Petugas Pos',
    trips: 18,
  },
  {
    id: 'pos-g',
    code: 'P9',
    name: 'P9 — Gerbang Selatan',
    shortName: 'Gerbang Selatan',
    pilot: false,
    active: true,
    iotEnabled: false,
    totalFleet: 20,
    officers: '2 Petugas Pos',
    trips: 14,
  },
];

const QR_TOKENS: Record<string, QrTokenEntry> = {
  'pos-f': { token: 'P1-84K9', usedCount: 0 },
  'pos-p': { token: 'P2-52V4', usedCount: 0 },
  'pos-u': { token: 'P3-91D6', usedCount: 0 },
  'pos-s': { token: 'P4-63H2', usedCount: 0 },
  'pos-m': { token: 'P5-19R7', usedCount: 0 },
  'pos-b': { token: 'P6-48N3', usedCount: 0 },
  'pos-k': { token: 'P7-75Q5', usedCount: 0 },
  'pos-a': { token: 'P8-36V8', usedCount: 0 },
  'pos-g': { token: 'P9-82L1', usedCount: 0 },
};

const STUDENTS: Student[] = [
  {
    id: 'm1',
    name: 'Bagas Setiawan',
    nim: '20250140044',
    email: 'bagas.setiawan.ft20@mail.umy.ac.id',
    status: 'Aktif',
  },
  {
    id: 'm2',
    name: 'Nadia Kusuma',
    nim: '20240140112',
    email: 'nadia.kusuma.fk24@mail.umy.ac.id',
    status: 'Aktif',
  },
  {
    id: 'm3',
    name: 'Farhan Hakim',
    nim: '20240140099',
    email: 'farhan.hakim.ft24@mail.umy.ac.id',
    status: 'Aktif',
  },
];

const OFFICER_ACCESS: OfficerAccessEntry[] = [
  {
    id: 'off-agus',
    name: 'Bpk. Agus Santoso',
    email: 'agus.pos@umy.ac.id',
    status: 'active',
    stationId: 'pos-f',
    deviceId: 'AND-P1-01',
    deviceName: 'Samsung Galaxy A15 · Pos P1',
    requestedAt: '06:45 WIB',
    grantedBy: 'Admin Sarpras UMY',
    grantedAt: '06:50 WIB',
    revokedAt: null,
    note: 'Petugas pos utama Gedung F',
  },
  {
    id: 'off-suryo',
    name: 'Bpk. Suryo Wibowo',
    email: 'suryo.pos@umy.ac.id',
    status: 'active',
    stationId: 'pos-p',
    deviceId: 'AND-P2-01',
    deviceName: 'Xiaomi Redmi 13 · Pos P2',
    requestedAt: '06:52 WIB',
    grantedBy: 'Admin Sarpras UMY',
    grantedAt: '06:55 WIB',
    revokedAt: null,
    note: 'Petugas pos Perpustakaan & Admisi',
  },
  {
    id: 'off-budi',
    name: 'Bpk. Budi Hartono',
    email: 'budi.jaga@umy.ac.id',
    status: 'pending',
    stationId: 'pos-f',
    deviceId: 'AND-NEW-03',
    deviceName: 'Vivo Y28 · Calon Petugas',
    requestedAt: '08:10 WIB',
    grantedBy: null,
    grantedAt: null,
    revokedAt: null,
    note: 'Mengajukan akses perangkat HP penjaga shift siang',
  },
];

function createInitialBikes(): Bike[] {
  const bikes: Bike[] = [
    { id: 'F-01', stationId: 'pos-f', status: 'Siap Pakai', brake: 'Layak', lockState: 'Terkunci 12V' },
    { id: 'F-02', stationId: 'pos-f', status: 'Siap Pakai', brake: 'Layak', lockState: 'Terkunci 12V' },
    { id: 'F-03', stationId: 'pos-f', status: 'Siap Pakai', brake: 'Layak', lockState: 'Terkunci 12V' },
    {
      id: 'F-04',
      stationId: 'pos-f',
      status: 'Perlu Cek Rem',
      brake: 'Rem Depan Longgar',
      lockState: 'Dikunci Mekanik',
    },
    { id: 'F-05', stationId: 'pos-f', status: 'Siap Pakai', brake: 'Layak', lockState: 'Terkunci 12V' },
    { id: 'F-06', stationId: 'pos-f', status: 'Dipinjam', brake: 'Layak', lockState: 'Terbuka' },
    { id: 'F-07', stationId: 'pos-f', status: 'Siap Pakai', brake: 'Layak', lockState: 'Terkunci 12V' },
    { id: 'F-08', stationId: 'pos-f', status: 'Siap Pakai', brake: 'Layak', lockState: 'Terkunci 12V' },
    { id: 'P-01', stationId: 'pos-p', status: 'Siap Pakai', brake: 'Layak', lockState: 'Terkunci 12V' },
    { id: 'P-02', stationId: 'pos-p', status: 'Siap Pakai', brake: 'Layak', lockState: 'Terkunci 12V' },
    {
      id: 'P-03',
      stationId: 'pos-p',
      status: 'Perlu Cek Rem',
      brake: 'Ban Belakang Kempes',
      lockState: 'Dikunci Mekanik',
    },
    { id: 'P-04', stationId: 'pos-p', status: 'Siap Pakai', brake: 'Layak', lockState: 'Terkunci 12V' },
  ];

  const nonPilotPrefixes = ['U', 'S', 'M', 'B', 'K', 'A', 'G'];
  const stationByPrefix: Record<string, string> = {
    U: 'pos-u',
    S: 'pos-s',
    M: 'pos-m',
    B: 'pos-b',
    K: 'pos-k',
    A: 'pos-a',
    G: 'pos-g',
  };

  nonPilotPrefixes.forEach((prefix) => {
    const stationId = stationByPrefix[prefix];
    for (let index = 1; index <= 4; index += 1) {
      bikes.push({
        id: `${prefix}-0${index}`,
        stationId,
        status: 'Siap Pakai',
        brake: 'Layak',
        lockState: 'Terkunci',
      });
    }
  });

  return bikes;
}

function createInitialActiveLoans(): ActiveLoan[] {
  return [
    {
      id: 'TRX-101',
      studentId: 'm3',
      studentName: 'Farhan Hakim',
      nim: '20240140099',
      email: 'farhan.hakim.ft24@mail.umy.ac.id',
      bikeId: 'F-06',
      fromStation: 'pos-f',
      toStation: 'pos-f',
      startedAt: '08:14:22 WIB',
      status: 'Menunggu Verifikasi Fisik',
      borrowMethod: 'QR Dinamis Pos',
      returnMode: 'Kamera Langsung',
      watermark: '2026-12-18 08:32:10 WIB | P1 | UNIT F-06 | NIM 20240140099',
      photoDataUrl: null,
      tokenUsed: 'P1-41X8',
    },
  ];
}

function createInitialTickets(): DamageTicket[] {
  return [
    {
      id: 'TK-01',
      bikeId: 'F-04',
      stationName: 'P1 — Gedung F',
      issue: 'Rem Depan Longgar',
      reporter: '20240140088',
      time: '07:40 WIB',
      status: 'Menunggu Mekanik',
    },
    {
      id: 'TK-02',
      bikeId: 'P-03',
      stationName: 'P2 — Perpustakaan',
      issue: 'Ban Belakang Kempes',
      reporter: 'Petugas P2',
      time: '08:05 WIB',
      status: 'Menunggu Mekanik',
    },
  ];
}

function createInitialHistory(): TripHistory[] {
  return [
    {
      id: 'TRX-098',
      studentId: 'm1',
      studentName: 'Bagas Setiawan',
      nim: '20250140044',
      email: 'bagas.setiawan.ft20@mail.umy.ac.id',
      bikeId: 'F-02',
      fromStation: 'pos-f',
      toStation: 'pos-p',
      route: 'Gedung F → Perpustakaan',
      startedAt: '07:50:12 WIB',
      returnedAt: '08:02:14 WIB',
      duration: '12 mnt',
      borrowMethod: 'QR Dinamis Pos',
      returnMethod: 'QR Dinamis Pos',
      tokenUsed: 'P1-32M7',
      verifiedBy: 'Petugas P2',
      note: 'Unit dikembalikan langsung dan dikunci di rak',
      result: 'Selesai',
    },
    {
      id: 'TRX-095',
      studentId: 'm2',
      studentName: 'Nadia Kusuma',
      nim: '20240140112',
      email: 'nadia.kusuma.fk24@mail.umy.ac.id',
      bikeId: 'P-01',
      fromStation: 'pos-p',
      toStation: 'pos-f',
      route: 'Perpustakaan → Gedung F',
      startedAt: '07:17:20 WIB',
      returnedAt: '07:35:40 WIB',
      duration: '18 mnt',
      borrowMethod: 'QR Dinamis Pos',
      returnMethod: 'Verifikasi Foto',
      tokenUsed: 'P2-77B4',
      verifiedBy: 'Petugas P1',
      note: 'Foto parkir dan fisik unit terverifikasi di rak',
      result: 'Selesai',
    },
  ];
}

export function createInitialState(now?: Date): TapRideState {
  const demoProgress: DemoProgress = {
    checkedStock: false,
    borrowedBike: false,
    returnedBike: false,
    reportedDamage: false,
    inspectedIot: false,
  };

  return {
    phase: 'pilot',
    activeStudentId: 'm1',
    loggedOut: false,
    activeStationId: 'pos-f',
    scannedStationId: null,
    scannedToken: null,
    qrSecondsLeft: 30,
    qrTokens: Object.fromEntries(
      Object.entries(QR_TOKENS).map(([stationId, entry]) => [stationId, { ...entry }]),
    ),
    students: STUDENTS.map((student) => ({ ...student })),
    officerAccess: OFFICER_ACCESS.map((entry) => ({ ...entry })),
    stations: STATIONS.map((station) => ({ ...station })),
    bikes: createInitialBikes(),
    activeLoans: createInitialActiveLoans(),
    damageTickets: createInitialTickets(),
    history: createInitialHistory(),
    demoProgress,
    updatedAt: (now ?? new Date()).getTime(),
  };
}
