-- ============================================================================
-- TapRide UMY — MySQL 8 InnoDB Relational Schema (Laragon MySQL)
-- Universitas Muhammadiyah Yogyakarta (UMY)
-- Kepatuhan UU PDP No. 27/2022: Minimalisasi data pribadi (tanpa NIK/alamat)
-- ============================================================================

-- 0. Pengaturan Sistem (Tahap 1 vs Tahap 2)
CREATE TABLE IF NOT EXISTS system_settings (
  setting_key VARCHAR(64) PRIMARY KEY,
  setting_value VARCHAR(255) NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 1. Tabel Users (RBAC: MAHASISWA, PETUGAS, ADMIN_MEKANIK)
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nim_or_nip VARCHAR(32) NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('MAHASISWA', 'PETUGAS', 'ADMIN_MEKANIK') NOT NULL,
  rfid_uid VARCHAR(64) NULL,
  account_status ENUM('ACTIVE', 'SUSPENDED') NOT NULL DEFAULT 'ACTIVE',
  suspended_reason TEXT NULL,
  suspended_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_nim_or_nip (nim_or_nip),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_rfid_uid (rfid_uid),
  CONSTRAINT chk_users_email_campus CHECK (
    (role = 'MAHASISWA' AND LOWER(email) LIKE '%@mail.umy.ac.id')
    OR (role IN ('PETUGAS', 'ADMIN_MEKANIK') AND (LOWER(email) LIKE '%@umy.ac.id' OR LOWER(email) LIKE '%@mail.umy.ac.id'))
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Tabel Stations (9 Pos Kampus UMY: P1 s/d P9)
CREATE TABLE IF NOT EXISTS stations (
  code VARCHAR(4) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  is_trial_active TINYINT(1) NOT NULL DEFAULT 0,
  is_iot_enabled TINYINT(1) NOT NULL DEFAULT 0,
  tablet_status ENUM('ONLINE', 'OFFLINE') NOT NULL DEFAULT 'ONLINE',
  CONSTRAINT chk_stations_code CHECK (REGEXP_LIKE(code, '^P[1-9]$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Tabel Bikes (Armada Sepeda ber-Plat UMY . 001 + Telemetri Smart-Lock IoT Tahap 2)
CREATE TABLE IF NOT EXISTS bikes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  unit_code VARCHAR(16) NOT NULL,
  current_station_code VARCHAR(4) NOT NULL,
  status ENUM('AVAILABLE', 'BORROWED', 'PENDING_VERIFICATION', 'MAINTENANCE_LOCKED', 'INACTIVE') NOT NULL DEFAULT 'AVAILABLE',
  has_iot_kit TINYINT(1) NOT NULL DEFAULT 0,
  iot_rfid_status ENUM('NORMAL', 'NEEDS_CHECK', 'OFFLINE') NOT NULL DEFAULT 'NORMAL',
  iot_voltage DECIMAL(4, 1) NOT NULL DEFAULT 12.1,
  solenoid_state ENUM('LOCKED_12V', 'UNLOCKED_ACTIVE', 'MECHANIC_LOCKED', 'INACTIVE') NOT NULL DEFAULT 'LOCKED_12V',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_bikes_unit_code (unit_code),
  INDEX idx_bikes_station_status (current_station_code, status),
  CONSTRAINT fk_bikes_station FOREIGN KEY (current_station_code) REFERENCES stations(code) ON UPDATE CASCADE,
  CONSTRAINT chk_bikes_voltage CHECK (iot_voltage >= 0 AND iot_voltage <= 24.0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Tabel Station QR Tokens (1 QR Dinamis Pos Terpadu: 5 Menit + Single-Use Nonce)
CREATE TABLE IF NOT EXISTS station_qr_tokens (
  id INT AUTO_INCREMENT PRIMARY KEY,
  station_code VARCHAR(4) NOT NULL,
  token_code VARCHAR(10) NOT NULL,
  expires_at DATETIME NOT NULL,
  is_used TINYINT(1) NOT NULL DEFAULT 0,
  used_by_user_id INT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_qr_token_code (token_code),
  INDEX idx_qr_station_active (station_code, is_used, expires_at),
  CONSTRAINT fk_qr_station FOREIGN KEY (station_code) REFERENCES stations(code) ON DELETE CASCADE,
  CONSTRAINT fk_qr_used_by FOREIGN KEY (used_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_qr_token_format CHECK (REGEXP_LIKE(token_code, '^P[1-9]-[A-Z0-9]{4}$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Tabel Loans (Transaksi Peminjaman & Pengembalian TRX-...)
-- Menggunakan Generated Stored Column + UNIQUE KEY (setara Partial Unique Index di MySQL 8)
-- agar mustahil terjadi pinjaman ganda per user maupun rebutan 1 sepeda di level database.
CREATE TABLE IF NOT EXISTS loans (
  id INT AUTO_INCREMENT PRIMARY KEY,
  trx_code VARCHAR(32) NOT NULL,
  user_id INT NOT NULL,
  bike_id INT NOT NULL,
  start_station_code VARCHAR(4) NOT NULL,
  end_station_code VARCHAR(4) NULL,
  borrow_method ENUM('DYNAMIC_QR', 'MANUAL_TOKEN', 'RFID_KTM') NOT NULL,
  return_method ENUM('DYNAMIC_QR', 'MANUAL_TOKEN', 'LIVE_PHOTO', 'RFID_KTM', 'MANUAL_PETUGAS') NULL,
  brake_confirmed TINYINT(1) NOT NULL,
  status ENUM('ACTIVE', 'PENDING_VERIFICATION', 'COMPLETED', 'REJECTED_FRAUD', 'OVERDUE') NOT NULL DEFAULT 'ACTIVE',
  borrow_lat DECIMAL(10, 7) NULL,
  borrow_lng DECIMAL(10, 7) NULL,
  location_soft_flag TINYINT(1) NOT NULL DEFAULT 0,
  location_flag_note TEXT NULL,
  return_photo_url TEXT NULL,
  return_photo_hash VARCHAR(64) NULL,
  return_submitted_at DATETIME NULL,
  verification_deadline_at DATETIME NULL,
  verified_by_petugas_id INT NULL,
  verified_at DATETIME NULL,
  rejection_reason TEXT NULL,
  borrowed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  returned_at DATETIME NULL,
  is_overdue TINYINT(1) NOT NULL DEFAULT 0,
  process_ms INT NOT NULL DEFAULT 1800,
  active_user_lock INT GENERATED ALWAYS AS (
    IF(status IN ('ACTIVE', 'PENDING_VERIFICATION', 'OVERDUE'), user_id, NULL)
  ) STORED,
  active_bike_lock INT GENERATED ALWAYS AS (
    IF(status IN ('ACTIVE', 'PENDING_VERIFICATION', 'OVERDUE'), bike_id, NULL)
  ) STORED,
  UNIQUE KEY uq_loans_trx_code (trx_code),
  UNIQUE KEY uq_loans_photo_hash (return_photo_hash),
  UNIQUE KEY uq_loans_one_active_per_user (active_user_lock),
  UNIQUE KEY uq_loans_one_active_per_bike (active_bike_lock),
  INDEX idx_loans_status_borrowed (status, borrowed_at),
  INDEX idx_loans_user_borrowed (user_id, borrowed_at),
  CONSTRAINT fk_loans_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_loans_bike FOREIGN KEY (bike_id) REFERENCES bikes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_loans_start_station FOREIGN KEY (start_station_code) REFERENCES stations(code) ON UPDATE CASCADE,
  CONSTRAINT fk_loans_end_station FOREIGN KEY (end_station_code) REFERENCES stations(code) ON UPDATE CASCADE,
  CONSTRAINT fk_loans_verified_by FOREIGN KEY (verified_by_petugas_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_loans_brake_confirmed CHECK (brake_confirmed = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Tabel Maintenance Tickets (Tiket Mekanik TK-...)
CREATE TABLE IF NOT EXISTS maintenance_tickets (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ticket_code VARCHAR(24) NOT NULL,
  loan_id INT NULL,
  bike_id INT NOT NULL,
  reported_by_user_id INT NOT NULL,
  issue_type ENUM('REM_BLONG', 'REM_KURANG_PAKEM', 'BAN_KEMPES', 'RANTAI_BERMASALAH', 'IOT_LOCK_ERROR', 'LAINNYA') NOT NULL,
  description TEXT NOT NULL,
  status ENUM('OPEN', 'IN_PROGRESS', 'RESOLVED') NOT NULL DEFAULT 'OPEN',
  resolved_by_id INT NULL,
  resolution_note TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME NULL,
  open_ticket_lock VARCHAR(64) GENERATED ALWAYS AS (
    IF(loan_id IS NOT NULL AND status IN ('OPEN', 'IN_PROGRESS'), CONCAT(loan_id, ':', issue_type), NULL)
  ) STORED,
  UNIQUE KEY uq_tickets_code (ticket_code),
  UNIQUE KEY uq_tickets_no_duplicate_open (open_ticket_lock),
  INDEX idx_tickets_status_created (status, created_at),
  CONSTRAINT fk_tickets_loan FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE RESTRICT,
  CONSTRAINT fk_tickets_bike FOREIGN KEY (bike_id) REFERENCES bikes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_tickets_reporter FOREIGN KEY (reported_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_tickets_resolver FOREIGN KEY (resolved_by_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_tickets_desc_len CHECK (CHAR_LENGTH(TRIM(description)) >= 10)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Tabel Audit Escalations (Eskalasi Auto-Suspend ke Kemahasiswaan/Admisi)
CREATE TABLE IF NOT EXISTS audit_escalations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  loan_id INT NOT NULL,
  reason TEXT NOT NULL,
  escalation_status ENUM('SENT_TO_KEMAHASISWAAN', 'UNDER_REVIEW', 'CLEARED') NOT NULL DEFAULT 'SENT_TO_KEMAHASISWAAN',
  resolution_note TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cleared_at DATETIME NULL,
  INDEX idx_escalations_user_status (user_id, escalation_status),
  CONSTRAINT fk_escalations_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_escalations_loan FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
