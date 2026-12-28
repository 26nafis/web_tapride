import type { TapRideState } from '../types/tapride';

const STORAGE_KEY = 'tapride_umy_demo_state_v1';
const CHANNEL_NAME = 'tapride-umy-sync';

export type SyncMode = 'local' | 'lan' | 'cloud';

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
  close: () => void;
}

export function createSyncBridge(
  onRemoteState: (state: TapRideState) => void,
  onModeChange: (mode: SyncMode) => void,
): SyncBridge {
  let closed = false;
  let remoteAvailable = false;
  let channel: BroadcastChannel | null = null;
  let es: EventSource | null = null;
  let pollTimer: number | null = null;

  const baseUrl = resolveSyncBaseUrl();
  const stateEndpoint = baseUrl !== null ? `${baseUrl}/api/state` : null;
  const eventsEndpoint = baseUrl !== null ? `${baseUrl}/api/events` : null;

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

  const startPolling = () => {
    if (closed || pollTimer !== null || !stateEndpoint) return;
    pollTimer = window.setInterval(() => {
      if (closed || document.visibilityState === 'hidden') return;
      fetch(stateEndpoint, { method: 'GET', cache: 'no-store' })
        .then(async (res) => {
          if (closed || !res.ok) return;
          const contentType = res.headers.get('content-type') || '';
          if (!contentType.includes('application/json')) return;
          const payload = (await res.json()) as { state?: TapRideState | null };
          if (payload.state && typeof payload.state.updatedAt === 'number') {
            applyRemote(payload.state);
          }
        })
        .catch(() => {
          // Transient poll error; keep retrying softly
        });
    }, 2500);
  };

  if (stateEndpoint) {
    fetch(stateEndpoint, { method: 'GET', cache: 'no-store' })
      .then(async (res) => {
        if (closed || !res.ok) return;
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) return;
        const payload = (await res.json()) as { state?: TapRideState | null; storage?: string };
        if (closed) return;

        remoteAvailable = true;
        const isCloud = Boolean(payload.storage || window.location.hostname.endsWith('.vercel.app'));
        onModeChange(isCloud ? 'cloud' : 'lan');

        if (payload.state && typeof payload.state.updatedAt === 'number') {
          applyRemote(payload.state);
        }

        // Vercel serverless uses polling; local LAN Node server uses SSE.
        if (isCloud) {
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
      })
      .catch(() => {
        // Offline / static host; remain silently in local BroadcastChannel mode
      });
  }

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
          remoteAvailable = false;
          onModeChange('local');
        });
      }
    },
    close() {
      closed = true;
      channel?.close();
      channel = null;
      es?.close();
      es = null;
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    },
  };
}
