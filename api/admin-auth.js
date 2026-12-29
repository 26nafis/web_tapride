function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

export default async function handler(req, res) {
  setCors(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const configuredEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const configuredPassword = process.env.ADMIN_PASSWORD || '';
  const configuredName = process.env.ADMIN_NAME || 'Administrator TapRide';

  if (req.method === 'GET') {
    if (!configuredEmail || !configuredPassword) {
      res.status(200).json({ ok: true, configured: false, accounts: [] });
      return;
    }
    res.status(200).json({
      ok: true,
      configured: true,
      accounts: [
        {
          name: configuredName,
          email: configuredEmail,
          password: configuredPassword,
        },
      ],
    });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  if (!configuredEmail || !configuredPassword) {
    res.status(503).json({
      ok: false,
      error:
        'Kredensial belum dikonfigurasi di Vercel Environment Variables (ADMIN_EMAIL / ADMIN_PASSWORD).',
    });
    return;
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      body = JSON.parse(body || '{}');
    }
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');

    if (email === configuredEmail && password === configuredPassword) {
      res.status(200).json({
        ok: true,
        admin: {
          name: configuredName,
          email: configuredEmail,
        },
      });
      return;
    }

    res.status(401).json({ ok: false, error: 'Email atau password salah.' });
  } catch {
    res.status(400).json({ ok: false, error: 'Payload JSON tidak valid.' });
  }
}
