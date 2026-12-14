export const CURRENT_APP_VERSION = '1.0.0';
export const CURRENT_APP_VERSION_CODE = 1;

export interface VersionManifest {
  appName: string;
  packageName: string;
  version: string;
  versionCode: number;
  releaseDate: string;
  apkUrl: string;
  changelog: string[];
}

export function compareSemver(a: string, b: string): number {
  const pa = String(a || '0.0.0')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(
  remote: Partial<VersionManifest> | null | undefined,
  currentVersion: string = CURRENT_APP_VERSION,
  currentCode: number = CURRENT_APP_VERSION_CODE
): boolean {
  if (!remote) return false;
  if (typeof remote.versionCode === 'number' && Number.isFinite(remote.versionCode)) {
    if (remote.versionCode > currentCode) return true;
  }
  if (typeof remote.version === 'string' && remote.version.trim().length > 0) {
    return compareSemver(remote.version.trim(), currentVersion) > 0;
  }
  return false;
}

export function safeApkUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchVersionManifest(signal?: AbortSignal): Promise<VersionManifest> {
  const res = await fetch('/version.json', { cache: 'no-store', signal });
  if (!res.ok) {
    throw new Error(`Could not load version.json (${res.status})`);
  }
  const data = (await res.json()) as Partial<VersionManifest>;
  return {
    appName: typeof data.appName === 'string' && data.appName ? data.appName : 'INBOXY',
    packageName: typeof data.packageName === 'string' ? data.packageName : 'app.inboxy.twa',
    version: typeof data.version === 'string' && data.version ? data.version : CURRENT_APP_VERSION,
    versionCode:
      typeof data.versionCode === 'number' && Number.isFinite(data.versionCode)
        ? data.versionCode
        : CURRENT_APP_VERSION_CODE,
    releaseDate: typeof data.releaseDate === 'string' ? data.releaseDate : '',
    apkUrl: typeof data.apkUrl === 'string' ? data.apkUrl : '/downloads/inboxy.apk',
    changelog: Array.isArray(data.changelog)
      ? data.changelog.filter((c): c is string => typeof c === 'string')
      : [],
  };
}
