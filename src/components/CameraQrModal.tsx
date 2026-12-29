import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Lock, Radio, ScanLine } from 'lucide-react';
import type { ImplementationPhase } from '../types/tapride';
import { formatQrTokenInput } from '../core/qr';

interface CameraQrModalProps {
  mode: 'borrow' | 'return';
  phase: ImplementationPhase;
  activeStationToken: string;
  activeStationName: string;
  bikeId?: string;
  qrSecondsLeft: number;
  onSubmitToken: (rawToken: string, method?: 'qr' | 'rfid') => void;
  onCancel: () => void;
}

export function CameraQrModal({
  mode,
  phase,
  activeStationToken,
  activeStationName,
  bikeId,
  qrSecondsLeft,
  onSubmitToken,
  onCancel,
}: CameraQrModalProps) {
  const [manualToken, setManualToken] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraNote, setCameraNote] = useState('Mencoba mengaktifkan kamera...');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const submittedRef = useRef(false);
  const onSubmitTokenRef = useRef(onSubmitToken);
  onSubmitTokenRef.current = onSubmitToken;

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timerId: number | null = null;
    let hintTimerId: number | null = window.setTimeout(() => {
      if (!cancelled) {
        setCameraNote(
          'Arahkan kamera ke QR pos, atau gunakan tombol pindai cepat / kode manual di bawah.',
        );
      }
    }, 2500);

    const clearHintTimer = () => {
      if (hintTimerId !== null) {
        window.clearTimeout(hintTimerId);
        hintTimerId = null;
      }
    };

    const stopStream = () => {
      clearHintTimer();
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
        stream = null;
      }
    };

    const startCamera = async () => {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        clearHintTimer();
        if (!cancelled) {
          setCameraActive(false);
          setCameraNote('Kamera perangkat tidak tersedia. Gunakan tombol pindai cepat atau ketik kode token.');
        }
        return;
      }

      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        clearHintTimer();
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const video = videoRef.current;
        if (video) {
          video.srcObject = media;
          await video.play().catch(() => undefined);
        }
        setCameraActive(true);
        setCameraNote('Arahkan kamera ke kode QR pada layar petugas pos');

        timerId = window.setInterval(() => {
          if (submittedRef.current || cancelled) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (!v || !c || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) return;
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const imageData = ctx.getImageData(0, 0, c.width, c.height);
          const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (decoded && decoded.data) {
            submittedRef.current = true;
            stopStream();
            onSubmitTokenRef.current(decoded.data, 'qr');
          }
        }, 200);
      } catch {
        clearHintTimer();
        if (!cancelled) {
          setCameraActive(false);
          setCameraNote('Izin kamera belum aktif. Ketuk area ini atau pakai tombol pindai cepat di bawah.');
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, []);

  const handleQuickScan = () => {
    submittedRef.current = true;
    onSubmitToken(activeStationToken, 'qr');
  };

  const handleManualSubmit = () => {
    if (manualToken.trim().length === 0) return;
    submittedRef.current = true;
    onSubmitToken(manualToken, 'qr');
  };

  return (
    <div className="phone-card">
      <div className="card-header">
        <div>
          <h3 className="card-title">
            {mode === 'return' ? 'Scan QR Pengembalian' : 'Kamera Scan QR'}
          </h3>
          <p className="card-desc">
            {mode === 'return' && bikeId
              ? `Kamera otomatis dalam mode pengembalian unit ${bikeId}`
              : 'Lokasi pos otomatis terdeteksi setelah QR terbaca'}
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>
          Batal
        </button>
      </div>

      <div className="qr-scanner-stage">
        <div
          className="qr-scanner-view"
          role="button"
          tabIndex={0}
          onClick={handleQuickScan}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleQuickScan();
            }
          }}
        >
          <video
            ref={videoRef}
            className="qr-scanner-video"
            muted
            playsInline
            style={{
              display: cameraActive ? 'block' : 'none',
              position: 'absolute',
              inset: 0,
            }}
          />
          <canvas ref={canvasRef} style={{ display: 'none' }} aria-hidden="true" />
          <div className="qr-reticle" aria-hidden="true" style={{ position: 'relative', zIndex: 2 }}>
            <svg viewBox="0 0 104 104" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M4 24V10a6 6 0 0 1 6-6h14" />
              <path d="M80 4h14a6 6 0 0 1 6 6v14" />
              <path d="M100 80v14a6 6 0 0 1-6 6H80" />
              <path d="M24 100H10a6 6 0 0 1-6-6V80" />
            </svg>
          </div>
          <div
            className="qr-scanner-hint"
            style={{ position: 'relative', zIndex: 2, textShadow: '0 1px 4px rgba(0,0,0,0.65)' }}
          >
            {cameraNote}
          </div>
        </div>
        <div className="watermark-bar">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Camera size={12} aria-hidden="true" />
            {cameraActive ? 'Kamera live' : `Demo ${activeStationName}`}
          </span>
          <span className="mono">{qrSecondsLeft} dtk</span>
        </div>
      </div>

      <button type="button" className="btn btn-primary btn-block" onClick={handleQuickScan}>
        <ScanLine className="icon" aria-hidden="true" />
        <span>Pindai QR Pos ({activeStationToken})</span>
      </button>

      <div className="card-divider">
        <label className="field-label" htmlFor="manualTokenInput">
          Kamera tidak bisa dipakai? Isi token QR
        </label>
        <div className="manual-token-row">
          <input
            id="manualTokenInput"
            className="token-input mono"
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={7}
            placeholder="P1-84K9"
            value={manualToken}
            onChange={(e) => setManualToken(formatQrTokenInput(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleManualSubmit();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ height: 38 }}
            onClick={handleManualSubmit}
          >
            Pakai
          </button>
        </div>
        <p className="card-desc" style={{ marginTop: 6 }}>
          Ketik huruf dan angka saja, huruf kapital dan tanda - terisi otomatis
        </p>
      </div>

      {phase === 'iot' && (
        <div className="card-divider">
          <button
            type="button"
            className="btn btn-secondary btn-block btn-sm"
            onClick={() => {
              submittedRef.current = true;
              onSubmitToken('', 'rfid');
            }}
          >
            {mode === 'return' ? (
              <Lock className="icon" aria-hidden="true" />
            ) : (
              <Radio className="icon" aria-hidden="true" />
            )}
            <span>
              {mode === 'return' ? 'Atau Kunci ke Dok IoT (Tap KTM)' : 'Atau Tap KTM Smart-Lock'}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
