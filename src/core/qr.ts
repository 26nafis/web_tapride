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

export function buildQrPayload(stationId: string, token: string): string {
  const stationKey = stationId.trim();
  const formattedToken = formatQrTokenInput(token);

  // Payload QR sengaja seragam antar pos; stationKey dipakai untuk validasi dasar.
  if (stationKey.length === 0) {
    return `TAPRIDE:${formattedToken}`;
  }

  return `TAPRIDE:${formattedToken}`;
}

export function extractTokenFromScan(rawScan: string): string {
  const normalized = String(rawScan ?? '').trim();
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
