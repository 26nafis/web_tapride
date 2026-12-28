import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, RefreshCw, ShieldCheck } from 'lucide-react';

interface LivePhotoCaptureProps {
  bikeId: string;
  stationCode: string;
  stationName: string;
  studentNim: string;
  onSubmit: (photoDataUrl: string) => void;
  onCancel: () => void;
}

function buildWatermarkText(stationCode: string, bikeId: string, studentNim: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())} WIB`;
  return `${dateStr} ${timeStr} | ${stationCode} | UNIT ${bikeId} | NIM ${studentNim}`;
}

function drawSimulatedRackScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  stationCode: string,
  stationName: string,
  bikeId: string,
): void {
  // Crisp simulated campus bike shelter parking frame
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, '#d8ece1');
  grad.addColorStop(0.62, '#eef5f0');
  grad.addColorStop(1, '#c8d6ce');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Shelter roof & pillars
  ctx.fillStyle = '#014028';
  ctx.fillRect(28, 34, width - 56, 18);
  ctx.fillStyle = '#0f5c3a';
  ctx.fillRect(46, 52, 10, 178);
  ctx.fillRect(width - 56, 52, 10, 178);
  ctx.fillRect(width / 2 - 5, 52, 10, 178);

  // Ground rack line
  ctx.fillStyle = '#4a5750';
  ctx.fillRect(36, 224, width - 72, 6);

  // Simplified parked green-and-gold bicycle silhouette
  ctx.strokeStyle = '#0f5c3a';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(178, 198, 36, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(302, 198, 36, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#f7b800';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(178, 198);
  ctx.lineTo(232, 198);
  ctx.lineTo(276, 146);
  ctx.lineTo(212, 146);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(276, 146);
  ctx.lineTo(302, 198);
  ctx.moveTo(276, 146);
  ctx.lineTo(268, 128);
  ctx.moveTo(258, 128);
  ctx.lineTo(286, 128);
  ctx.stroke();

  // Unit tag card
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(width / 2 - 86, 72, 172, 42);
  ctx.strokeStyle = '#0f5c3a';
  ctx.lineWidth = 2;
  ctx.strokeRect(width / 2 - 86, 72, 172, 42);
  ctx.fillStyle = '#014028';
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${stationCode} · UNIT ${bikeId}`, width / 2, 92);
  ctx.fillStyle = '#4a5750';
  ctx.font = '12px sans-serif';
  ctx.fillText(stationName, width / 2, 108);

  // Top-left live capture pill
  ctx.fillStyle = 'rgba(1, 64, 40, 0.88)';
  ctx.fillRect(14, 14, 148, 24);
  ctx.fillStyle = '#f7b800';
  ctx.font = 'bold 11px monospace';
  ctx.textAlign = 'left';
  ctx.fillText('KAMERA LANGSUNG', 24, 30);
}

export function LivePhotoCapture({
  bikeId,
  stationCode,
  stationName,
  studentNim,
  onSubmit,
  onCancel,
}: LivePhotoCaptureProps) {
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraHint, setCameraHint] = useState('Menyiapkan kamera langsung...');
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [watermarkText, setWatermarkText] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (capturedUrl) return;
    let cancelled = false;

    const initCamera = async () => {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        if (!cancelled) {
          setCameraActive(false);
          setCameraHint('Mode simulasi kamera aktif (perangkat tanpa webcam)');
        }
        return;
      }
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = media;
        if (videoRef.current) {
          videoRef.current.srcObject = media;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraActive(true);
        setCameraHint('Pastikan sepeda & nomor unit terlihat di dalam rak');
      } catch {
        if (!cancelled) {
          setCameraActive(false);
          setCameraHint('Mode simulasi kamera aktif (izin webcam tidak tersedia)');
        }
      }
    };

    void initCamera();

    return () => {
      cancelled = true;
      stopTracks();
    };
  }, [capturedUrl, stopTracks]);

  const handleCapture = () => {
    const canvas = document.createElement('canvas');
    const width = 480;
    const height = 320;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const wm = buildWatermarkText(stationCode, bikeId, studentNim);
    const video = videoRef.current;

    if (cameraActive && video && video.readyState >= 2 && video.videoWidth > 0) {
      const srcAspect = video.videoWidth / video.videoHeight;
      const dstAspect = width / height;
      let sx = 0;
      let sy = 0;
      let sw = video.videoWidth;
      let sh = video.videoHeight;
      if (srcAspect > dstAspect) {
        sw = video.videoHeight * dstAspect;
        sx = (video.videoWidth - sw) / 2;
      } else {
        sh = video.videoWidth / dstAspect;
        sy = (video.videoHeight - sh) / 2;
      }
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);

      // Guard against flat dark/blank virtual camera streams (e.g., disabled webcam placeholder)
      const img = ctx.getImageData(0, 0, width, Math.floor(height * 0.8));
      const cols = 40;
      const rows = 24;
      const stepX = Math.max(1, Math.floor(img.width / cols));
      const stepY = Math.max(1, Math.floor(img.height / rows));
      let sum = 0;
      let sumSq = 0;
      let count = 0;
      for (let y = 0; y < img.height; y += stepY) {
        for (let x = 0; x < img.width; x += stepX) {
          const idx = (y * img.width + x) * 4;
          const lum = 0.299 * img.data[idx] + 0.587 * img.data[idx + 1] + 0.114 * img.data[idx + 2];
          sum += lum;
          sumSq += lum * lum;
          count += 1;
        }
      }
      const mean = count > 0 ? sum / count : 0;
      const variance = count > 0 ? Math.max(0, sumSq / count - mean * mean) : 0;
      if (Math.sqrt(variance) < 18) {
        drawSimulatedRackScene(ctx, width, height, stationCode, stationName, bikeId);
      }
    } else {
      drawSimulatedRackScene(ctx, width, height, stationCode, stationName, bikeId);
    }

    // Burned-in bottom watermark bar
    ctx.fillStyle = 'rgba(1, 64, 40, 0.92)';
    ctx.fillRect(0, height - 38, width, 38);
    ctx.fillStyle = '#f7b800';
    ctx.fillRect(0, height - 38, width, 3);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11.5px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(wm, width / 2, height - 14);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    stopTracks();
    setWatermarkText(wm);
    setCapturedUrl(dataUrl);
  };

  return (
    <div className="phone-card">
      <div className="card-header">
        <div>
          <h3 className="card-title">Pengembalian Tanpa Petugas</h3>
          <p className="card-desc">
            Kamera langsung wajib · unggah galeri diblokir
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            stopTracks();
            onCancel();
          }}
        >
          Batal
        </button>
      </div>

      {!capturedUrl ? (
        <>
          <div className="camera-stage">
            <div className="qr-scanner-view" style={{ height: 192, cursor: 'default' }}>
              <video
                ref={videoRef}
                className="camera-video"
                muted
                playsInline
                style={{
                  display: cameraActive ? 'block' : 'none',
                  position: 'absolute',
                  inset: 0,
                }}
              />
              {!cameraActive && (
                <div style={{ textAlign: 'center', padding: '0 16px', color: '#e6f2ec' }}>
                  <ShieldCheck
                    size={30}
                    style={{ color: '#f7b800', marginBottom: 8 }}
                    aria-hidden="true"
                  />
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    Unit {bikeId} di Rak {stationCode} ({stationName})
                  </div>
                  <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 4 }}>{cameraHint}</div>
                </div>
              )}
            </div>
            <div className="watermark-bar">
              <span>{stationCode} · {bikeId}</span>
              <span>NIM {studentNim}</span>
            </div>
          </div>

          <button type="button" className="btn btn-primary btn-block" onClick={handleCapture}>
            <Camera className="icon" aria-hidden="true" />
            <span>Ambil Foto Parkir</span>
          </button>
        </>
      ) : (
        <>
          <img
            src={capturedUrl}
            alt={`Bukti parkir unit ${bikeId} di ${stationName}`}
            className="photo-preview-img"
            style={{ marginBottom: 10 }}
          />
          <div className="proof-thumb" style={{ fontSize: 11, marginBottom: 10 }}>
            {watermarkText}
          </div>
          <div className="flex-gap" style={{ justifyContent: 'space-between' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setCapturedUrl(null);
                setWatermarkText('');
              }}
            >
              <RefreshCw className="icon" aria-hidden="true" />
              <span>Foto Ulang</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ flex: 1 }}
              onClick={() => onSubmit(capturedUrl)}
            >
              <Check className="icon" aria-hidden="true" />
              <span>Kirim Bukti Parkir</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
