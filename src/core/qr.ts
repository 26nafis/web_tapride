import QRCode from 'qrcode';

const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function formatQrTokenInput(raw: string): string {
  const clean = String(raw ?? '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 6);

  if (clean.length <= 2) {
    return clean;
  }

  return `${clean.slice(0, 2)}-${clean.slice(2)}`;
}

export function generateRandomToken(stationCode: string): string {
  const prefix = stationCode.trim().toUpperCase() || 'P1';
  let code = '';

  for (let index = 0; index < 4; index += 1) {
    code += TOKEN_ALPHABET[Math.floor(Math.random() * TOKEN_ALPHABET.length)];
  }

  return `${prefix}-${code}`;
}

const DEFAULT_PUBLIC_ORIGIN = 'https://tapride-umy.vercel.app';

export function buildQrPayload(stationId: string, token: string, baseUrl?: string): string {
  const formattedToken = formatQrTokenInput(token);
  const resolvedOrigin = (() => {
    if (baseUrl && /^https?:\/\//i.test(baseUrl.trim())) {
      return baseUrl.trim().replace(/\/+$/, '');
    }
    if (typeof window !== 'undefined' && /^https?:/i.test(window.location.origin)) {
      return window.location.origin.replace(/\/+$/, '');
    }
    return DEFAULT_PUBLIC_ORIGIN;
  })();

  void stationId;
  return `${resolvedOrigin}/?qr=${encodeURIComponent(formattedToken)}`;
}

export function extractTokenFromScan(rawScan: string): string {
  const normalized = String(rawScan ?? '').trim();
  if (!normalized) return '';

  if (/^https?:\/\//i.test(normalized) || normalized.includes('qr=')) {
    try {
      const parsed = /^https?:\/\//i.test(normalized)
        ? new URL(normalized)
        : new URL(normalized, DEFAULT_PUBLIC_ORIGIN);
      const qrParam = parsed.searchParams.get('qr');
      if (qrParam) {
        return formatQrTokenInput(qrParam);
      }
    } catch {
      // Fall back to prefix/raw token parsing
    }
  }

  const withoutPrefix = normalized.replace(/^TAPRIDE\s*:\s*/i, '');
  return formatQrTokenInput(withoutPrefix);
}

export async function renderQrDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, {
    margin: 1,
    width: 240,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#014028',
      light: '#FFFFFF',
    },
  });
}
