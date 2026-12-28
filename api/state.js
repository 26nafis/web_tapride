import fs from 'node:fs';

const TMP_STATE_FILE = '/tmp/tapride-umy-state.json';
const KV_KEY = 'tapride_umy_state_v2';
const SUPABASE_TABLE = 'tapride_app_state';

/** @type {unknown | null} */
let memoryState = null;

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  return url && key ? { url, key } : null;
}

function getKvConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function readState() {
  const sb = getSupabaseConfig();
  if (sb) {
    try {
      const resp = await fetch(`${sb.url}/rest/v1/${SUPABASE_TABLE}?id=eq.main&select=state,updated_at`, {
        headers: {
          apikey: sb.key,
          Authorization: `Bearer ${sb.key}`,
          Accept: 'application/json',
        },
      });
      if (resp.ok) {
        const rows = await resp.json();
        const remoteState = Array.isArray(rows) && rows[0] ? rows[0].state : null;
        if (remoteState && typeof remoteState === 'object' && typeof remoteState.updatedAt === 'number') {
          memoryState = remoteState;
          return { state: remoteState, storage: 'supabase' };
        }
      }
    } catch {
      // Fall back to KV / warm memory / tmp file
    }
  }

  const kv = getKvConfig();
  if (kv) {
    try {
      const resp = await fetch(`${kv.url}/get/${encodeURIComponent(KV_KEY)}`, {
        headers: { Authorization: `Bearer ${kv.token}` },
      });
      if (resp.ok) {
        const data = await resp.json();
        if (typeof data.result === 'string' && data.result.length > 0) {
          const parsed = JSON.parse(data.result);
          memoryState = parsed;
          return { state: parsed, storage: 'kv' };
        }
      }
    } catch {
      // Fall back to warm memory / tmp file
    }
  }

  if (memoryState) {
    return { state: memoryState, storage: 'memory' };
  }

  try {
    if (fs.existsSync(TMP_STATE_FILE)) {
      const raw = fs.readFileSync(TMP_STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.updatedAt === 'number') {
        memoryState = parsed;
        return { state: parsed, storage: 'tmp' };
      }
    }
  } catch {
    // Ignore unreadable tmp cache
  }

  return { state: null, storage: sb ? 'supabase' : kv ? 'kv' : 'memory' };
}

async function writeState(state) {
  memoryState = state;
  try {
    fs.writeFileSync(TMP_STATE_FILE, JSON.stringify(state), 'utf8');
  } catch {
    // Ignore ephemeral FS write error
  }

  const sb = getSupabaseConfig();
  if (sb) {
    try {
      const resp = await fetch(`${sb.url}/rest/v1/${SUPABASE_TABLE}?on_conflict=id`, {
        method: 'POST',
        headers: {
          apikey: sb.key,
          Authorization: `Bearer ${sb.key}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=representation',
        },
        body: JSON.stringify({
          id: 'main',
          state,
          updated_at: state.updatedAt,
          synced_at: new Date().toISOString(),
        }),
      });
      if (resp.ok) {
        return 'supabase';
      }
    } catch {
      // Fall back to KV / memory
    }
  }

  const kv = getKvConfig();
  if (kv) {
    try {
      await fetch(`${kv.url}/set/${encodeURIComponent(KV_KEY)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${kv.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(JSON.stringify(state)),
      });
      return 'kv';
    } catch {
      return 'memory';
    }
  }

  return 'memory';
}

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

  if (req.method === 'GET') {
    const { state, storage } = await readState();
    res.status(200).json({ ok: true, state, storage });
    return;
  }

  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        body = JSON.parse(body || '{}');
      }
      const incoming = body && body.state;
      const force = Boolean(body && body.force);
      if (!incoming || typeof incoming !== 'object' || typeof incoming.updatedAt !== 'number') {
        res.status(400).json({ ok: false, error: 'Invalid state payload' });
        return;
      }

      const { state: current } = await readState();
      if (force || !current || incoming.updatedAt >= current.updatedAt) {
        const storage = await writeState(incoming);
        res.status(200).json({ ok: true, state: incoming, storage });
        return;
      }

      res.status(200).json({ ok: true, state: current, storage: 'stale-ignored' });
      return;
    } catch {
      res.status(400).json({ ok: false, error: 'Malformed JSON body' });
      return;
    }
  }

  res.status(405).json({ ok: false, error: 'Method not allowed' });
}
