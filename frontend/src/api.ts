const API_BASE = (import.meta as any).env?.VITE_API_BASE ?? '';

/** 时间机器：当前回放的观测日期（GMT+8）；空串表示最新一天。所有请求自动携带。 */
let snapshotDate = '';
export function setSnapshotDate(date: string): void {
  snapshotDate = date;
}
export function getSnapshotDate(): string {
  return snapshotDate;
}

function withDate(path: string): string {
  if (!snapshotDate) return path;
  return `${path}${path.includes('?') ? '&' : '?'}date=${encodeURIComponent(snapshotDate)}`;
}

export type UniversityFilters = {
  search?: string;
  province?: string;
  tier?: string;
  category?: string;
  cert_type?: string;
  provider?: string;
  validation?: string;
  flag?: string;
  status?: string;
  sort?: string;
  order?: string;
  page?: number;
  page_size?: number;
};

function qs(params: Record<string, any> | undefined): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '' && !(k === 'page' && v === 1)) sp.set(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

async function getJSON<T = any>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${withDate(path)}`, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    let detail = `请求失败（HTTP ${res.status}）`;
    try {
      const body = await res.json();
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : detail;
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  snapshots: () => getJSON('/api/snapshots'),
  meta: () => getJSON('/api/meta'),
  overview: () => getJSON('/api/overview'),
  insights: () => getJSON('/api/insights'),
  sans: () => getJSON('/api/sans'),
  history: () => getJSON('/api/history'),
  scanStatus: () => getJSON('/api/scan/status'),
  startScan: async (force = false): Promise<{ started: boolean; skipped?: boolean; reason?: string; date?: string; message?: string }> => {
    const res = await fetch(`${API_BASE}/api/scan${force ? '?force=true' : ''}`, { method: 'POST' });
    if (res.status === 409) throw new Error('已有扫描任务在运行');
    let body: any = {};
    try {
      body = await res.json();
    } catch {
      /* 非 JSON 响应 */
    }
    // 当天已有快照时后端返回 200 + skipped，前端据此展示说明而不是进入扫描进度
    if (!res.ok || (body && body.started === false && !body.skipped)) {
      throw new Error(String(body?.detail || `启动扫描失败（HTTP ${res.status}）`));
    }
    return body;
  },
  universities: (filters: UniversityFilters) => getJSON(`/api/universities${qs(filters as Record<string, any>)}`),
  university: (id: number) => getJSON(`/api/universities/${id}`),
  exportUrl: (filters: UniversityFilters) =>
    withDate(`${API_BASE}/api/export.csv${qs({ ...(filters as Record<string, any>), page: undefined, page_size: undefined })}`),
};
