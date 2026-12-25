export interface LocalVersionInfo {
  commit: string;
  shortCommit: string;
  builtAt: string;
  message?: string;
}

export interface LocalUpdaterStatus {
  supported: boolean;
  platform?: 'windows' | 'macos' | string;
  autoUpdate: boolean;
  local: LocalVersionInfo | null;
  remote: LocalVersionInfo | null;
  hasUpdate: boolean;
  offline?: boolean;
  error?: string;
}

export function isLocalOfflineHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === '127.0.0.1' || host === 'localhost';
}

export async function fetchUpdaterStatus(checkRemote = true): Promise<LocalUpdaterStatus | null> {
  if (!isLocalOfflineHost()) return null;
  try {
    const res = await fetch(`/__local_updater/status${checkRemote ? '?check=1' : ''}`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) return null;
    const data = (await res.json()) as Partial<LocalUpdaterStatus>;
    if (!data || data.supported !== true) return null;
    return {
      supported: true,
      platform: typeof data.platform === 'string' ? data.platform : undefined,
      autoUpdate: !!data.autoUpdate,
      local: data.local ?? null,
      remote: data.remote ?? null,
      hasUpdate: !!data.hasUpdate,
      offline: !!data.offline,
      error: typeof data.error === 'string' ? data.error : undefined,
    };
  } catch {
    return null;
  }
}

export async function setLocalAutoUpdate(autoUpdate: boolean): Promise<{ ok: boolean; autoUpdate?: boolean; error?: string }> {
  try {
    const res = await fetch('/__local_updater/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ autoUpdate }),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as { ok?: boolean; autoUpdate?: boolean; error?: string };
    return { ok: !!data.ok, autoUpdate: !!data.autoUpdate, error: data.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function clearClientCachesForReload(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // ignore
  }
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {
    // ignore
  }
}

export async function runLocalUpdate(): Promise<{ ok: boolean; local?: LocalVersionInfo | null; error?: string }> {
  try {
    const res = await fetch('/__local_updater/update', {
      method: 'POST',
      cache: 'no-store',
    });
    const data = (await res.json()) as { ok?: boolean; local?: LocalVersionInfo | null; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    }
    await clearClientCachesForReload();
    return { ok: true, local: data.local ?? null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
