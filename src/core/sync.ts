import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type { TapRideState } from '../types/tapride';

const STORAGE_KEY = 'tapride_umy_demo_state_v1';
const CHANNEL_NAME = 'tapride-umy-sync';
const REALTIME_CHANNEL = 'tapride-app-state-sync';
const POLL_INTERVAL_MS = 2000;

export type SyncMode = 'local' | 'lan' | 'cloud' | 'supabase';

type RemoteStatePayload = {
  state?: TapRideState | null;
  storage?: string;
};

function resolveSyncBaseUrl(): string | null {
  try {
    const sp = new URLSearchParams(window.location.search);
    const param = sp.get('sync');
    if (param && /^https?:\/\//i.test(param)) {
      return param.replace(/\/$/, '');
    }
  } catch {
    // Ignore malformed URL
  }

  if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') {
    return null;
  }

  // Skip probing /api/state on Vite dev port 5173 so dev consoles stay clean when demo:lan isn't running.
  if (window.location.port === '5173') {
    return null;
  }

  // Skip probing on GitHub Pages static hosting (no /api/state endpoint).
  if (window.location.hostname.endsWith('.github.io')) {
    return null;
  }

  return '';
}

export function loadPersistedState(): TapRideState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TapRideState>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.stations) || !parsed.qrTokens) {
      return null;
    }
    return parsed as TapRideState;
  } catch {
    return null;
  }
}

export function savePersistedState(state: TapRideState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode failures
  }
}

export function clearPersistedState(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export interface SyncBridge {
  publish: (state: TapRideState, options?: { force?: boolean }) => void;
  refreshNow: () => Promise<void>;
  close: () => void;
}

export function createSyncBridge(
  onRemoteState: (state: TapRideState) => void,
  onModeChange: (mode: SyncMode) => void,
  onBootstrapDone?: () => void,
): SyncBridge {
  let closed = false;
  let remoteAvailable = false;
  let channel: BroadcastChannel | null = null;
  let es: EventSource | null = null;
  let pollTimer: number | null = null;
  let supabase: SupabaseClient | null = null;
  let realtimeChannel: RealtimeChannel | null = null;

  const baseUrl = resolveSyncBaseUrl();
  const stateEndpoint = baseUrl !== null ? `${baseUrl}/api/state` : null;
  const eventsEndpoint = baseUrl !== null ? `${baseUrl}/api/events` : null;
  const isVercelHost = window.location.hostname.endsWith('.vercel.app');

  const applyRemote = (incoming: TapRideState) => {
    savePersistedState(incoming);
    onRemoteState(incoming);
  };

  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (ev: MessageEvent<TapRideState>) => {
      if (closed || !ev.data || typeof ev.data.updatedAt !== 'number') return;
      applyRemote(ev.data);
    };
  }

  const fetchRemoteState = async (): Promise<RemoteStatePayload | null> => {
    if (closed || !stateEndpoint) return null;
    try {
      const res = await fetch(stateEndpoint, { method: 'GET', cache: 'no-store' });
      if (closed || !res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return null;
      const payload = (await res.json()) as RemoteStatePayload;
      if (closed) return null;

      if (payload.state && typeof payload.state.updatedAt === 'number') {
        applyRemote(payload.state);
      }
      const isCloud = Boolean(payload.storage || isVercelHost);
      const mode: SyncMode = payload.storage === 'supabase' ? 'supabase' : isCloud ? 'cloud' : 'lan';
      onModeChange(mode);
      return payload;
    } catch {
      // Transient poll error; keep retrying softly
      return null;
    }
  };

  const startPolling = () => {
    if (closed || pollTimer !== null || !stateEndpoint) return;
    pollTimer = window.setInterval(() => {
      if (closed || document.visibilityState === 'hidden') return;
      void fetchRemoteState();
    }, POLL_INTERVAL_MS);
  };

  const handleVisibilityChange = () => {
    if (closed || document.visibilityState !== 'visible' || !remoteAvailable || !stateEndpoint) return;
    void fetchRemoteState();
  };
  document.addEventListener('visibilitychange', handleVisibilityChange);

  const bootstrapRemote = async () => {
    try {
      const payload = await fetchRemoteState();
      if (closed || !payload) return;

      remoteAvailable = true;

      // Vercel serverless uses polling; local LAN Node server uses SSE.
      if (Boolean(payload.storage || isVercelHost)) {
        startPolling();
      } else if (typeof EventSource !== 'undefined' && eventsEndpoint) {
        es = new EventSource(eventsEndpoint);
        es.onmessage = (ev) => {
          if (closed) return;
          try {
            const incoming = JSON.parse(ev.data) as TapRideState;
            if (incoming && typeof incoming.updatedAt === 'number') {
              applyRemote(incoming);
            }
          } catch {
            // Ignore malformed event
          }
        };
        es.onerror = () => {
          if (closed) return;
          es?.close();
          es = null;
          startPolling();
        };
      } else {
        startPolling();
      }
    } finally {
      if (!closed) {
        onBootstrapDone?.();
      }
    }
  };

  if (stateEndpoint) {
    void bootstrapRemote();
  } else {
    queueMicrotask(() => {
      if (!closed) onBootstrapDone?.();
    });
  }

  const setupRealtime = () => {
    const supabaseUrl = (
      import.meta.env.VITE_SUPABASE_URL ||
      import.meta.env.NEXT_PUBLIC_SUPABASE_URL ||
      ''
    ).trim();
    const supabaseAnonKey = (
      import.meta.env.VITE_SUPABASE_ANON_KEY ||
      import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      ''
    ).trim();
    if (!supabaseUrl || !supabaseAnonKey) return;

    try {
      const client = createClient(supabaseUrl, supabaseAnonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      supabase = client;
      realtimeChannel = client
        .channel(REALTIME_CHANNEL)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'tapride_app_state', filter: 'id=eq.main' },
          (payload) => {
            if (closed) return;
            const next = (payload.new as { state?: TapRideState } | null)?.state;
            if (
              next &&
              typeof next === 'object' &&
              typeof next.updatedAt === 'number' &&
              Array.isArray(next.stations)
            ) {
              applyRemote(next);
            }
          },
        )
        .subscribe((status) => {
          if (!closed && status === 'SUBSCRIBED') {
            onModeChange('supabase');
          }
        });
    } catch {
      // Invalid Supabase env vars or offline runtime: fall back to REST/local sync.
      realtimeChannel = null;
      supabase = null;
    }
  };

  setupRealtime();

  return {
    publish(state: TapRideState, options?: { force?: boolean }) {
      savePersistedState(state);
      channel?.postMessage(state);
      if (remoteAvailable && stateEndpoint) {
        fetch(stateEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state, force: Boolean(options?.force) }),
        }).catch(() => {
          // Transient network error; keep remoteAvailable so later publishes and polls recover.
        });
      }
    },
    async refreshNow() {
      if (!closed && stateEndpoint) {
        await fetchRemoteState();
      }
    },
    close() {
      closed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      channel?.close();
      channel = null;
      es?.close();
      es = null;
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      if (supabase && realtimeChannel) {
        void supabase.removeChannel(realtimeChannel);
      }
      realtimeChannel = null;
      supabase = null;
    },
  };
}
