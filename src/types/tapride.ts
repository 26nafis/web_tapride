export type AppView = 'mobile' | 'split' | 'student' | 'officer' | 'admin';
export type ImplementationPhase = 'pilot' | 'iot';
export type StudentTab = 'stock' | 'borrow' | 'history';
export type OfficerTab = 'qr' | 'verify' | 'active' | 'history';
export type AdminTab = 'overview' | 'access' | 'logs' | 'tickets' | 'iot';
export type StudentStatus = 'Aktif' | 'Auto-Suspended';
export type BikeStatus = 'Siap Pakai' | 'Dipinjam' | 'Perlu Cek Rem';
export type LoanStatus = 'Sedang Dipinjam' | 'Menunggu Verifikasi Fisik';
export type IotStatusFilter = 'all' | 'ready' | 'borrowed' | 'maintenance' | 'inactive';
export type OfficerGrantStatus = 'none' | 'pending' | 'active' | 'revoked';

export interface OfficerAccessEntry {
  id: string;
  name: string;
  email: string;
  status: OfficerGrantStatus;
  stationId: string | null;
  deviceId: string;
  deviceName: string;
  requestedAt: string | null;
  grantedBy: string | null;
  grantedAt: string | null;
  revokedAt: string | null;
  note: string | null;
}

export interface OfficerRequestInput {
  name: string;
  email: string;
  stationId: string;
  deviceId: string;
  deviceName: string;
}

export interface DirectOfficerGrantInput {
  name: string;
  email: string;
  stationId: string;
  deviceName: string;
}

export interface Student {
  id: string;
  name: string;
  nim: string;
  email: string;
  status: StudentStatus;
}

export interface Station {
  id: string;
  code: string;
  name: string;
  shortName: string;
  pilot: boolean;
  active?: boolean;
  officers: string;
  totalFleet: number;
  iotEnabled: boolean;
  trips: number;
}

export interface Bike {
  id: string;
  stationId: string;
  status: BikeStatus;
  brake: string;
  lockState: string;
}

export interface QrTokenEntry {
  token: string;
  usedCount: number;
  previousToken?: string | null;
  previousValidUntil?: number | null;
}

export interface ActiveLoan {
  id: string;
  studentId: string;
  studentName: string;
  nim: string;
  email: string;
  bikeId: string;
  fromStation: string;
  toStation: string | null;
  startedAt: string;
  status: LoanStatus;
  borrowMethod: string;
  returnMode: string | null;
  watermark: string | null;
  photoDataUrl?: string | null;
  tokenUsed: string;
}

export interface DamageTicket {
  id: string;
  bikeId: string;
  stationName: string;
  issue: string;
  reporter: string;
  time: string;
  status: 'Menunggu Mekanik' | 'Selesai';
}

export interface TripHistory {
  id: string;
  studentId: string;
  studentName: string;
  nim: string;
  email: string;
  bikeId: string;
  fromStation: string;
  toStation: string;
  route: string;
  startedAt: string;
  returnedAt: string;
  duration: string;
  borrowMethod: string;
  returnMethod: string;
  tokenUsed: string;
  verifiedBy: string;
  note: string;
  result: 'Selesai' | 'Ditangguhkan';
  damageReported?: boolean;
}

export interface DemoProgress {
  checkedStock: boolean;
  borrowedBike: boolean;
  returnedBike: boolean;
  reportedDamage: boolean;
  inspectedIot: boolean;
}

export interface TapRideState {
  phase: ImplementationPhase;
  activeStudentId: string;
  loggedOut: boolean;
  activeStationId: string;
  scannedStationId: string | null;
  scannedToken: string | null;
  qrSecondsLeft: number;
  qrTokens: Record<string, QrTokenEntry>;
  consumedQrTokens?: string[];
  students: Student[];
  officerAccess?: OfficerAccessEntry[];
  stations: Station[];
  bikes: Bike[];
  activeLoans: ActiveLoan[];
  damageTickets: DamageTicket[];
  history: TripHistory[];
  demoProgress: DemoProgress;
  updatedAt: number;
}

export interface ActionResult {
  state: TapRideState;
  ok: boolean;
  message: string;
  code?: string;
}

export interface LoginEmailInput {
  name: string;
  nim: string;
  email: string;
}

export interface StudentAppProps {
  state: TapRideState;
  activeTab: StudentTab;
  onTabChange: (tab: StudentTab) => void;
  onLoginEmail: (input: LoginEmailInput) => ActionResult;
  onLoginPreset: (studentId: string) => ActionResult;
  onLogout: () => void;
  onSwitchStudent: (studentId: string) => void;
  onScanToken: (rawToken: string, method?: 'qr' | 'rfid', targetStationId?: string) => ActionResult;
  onCancelScanState: () => void;
  onBorrowBike: (bikeId: string, safetyChecked: boolean) => ActionResult;
  onSubmitPhotoReturn: (stationId: string, photoDataUrl: string | null) => ActionResult;
  onReportDamage: (historyId: string, issue?: string) => ActionResult;
  onNotify: (msg: string) => void;
}

export interface OfficerConsoleProps {
  state: TapRideState;
  activeTab: OfficerTab;
  onTabChange: (tab: OfficerTab) => void;
  onSelectStation: (stationId: string) => void;
  onVerifyReturn: (loanId: string, isValid: boolean) => ActionResult;
  onRotateQrManual: (stationId: string) => void;
  lockedStationId?: string | null;
  officerDevice?: OfficerAccessEntry | null;
  mobileMode?: boolean;
  onLogoutRequest?: () => void;
}

export interface AdminDashboardProps {
  state: TapRideState;
  activeTab: AdminTab;
  onTabChange: (tab: AdminTab) => void;
  onResolveTicket: (ticketId: string) => ActionResult;
  onRestoreStudent: (studentId: string) => ActionResult;
  onGrantOfficerAccess: (entryId: string, stationId: string) => ActionResult;
  onGrantOfficerByEmail: (input: DirectOfficerGrantInput) => ActionResult;
  onRevokeOfficerAccess: (entryId: string, note?: string) => ActionResult;
  onUpdateOfficerStation: (entryId: string, stationId: string) => ActionResult;
  onToggleStationActive: (stationId: string, active: boolean) => ActionResult;
}
