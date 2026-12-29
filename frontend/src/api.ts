const API_BASE = (import.meta as any).env?.VITE_API_BASE ?? '';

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
  const res = await fetch(`${API_BASE}${path}`, { headers: { Accept: 'application/json' } });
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
  meta: () => getJSON('/api/meta'),
  overview: () => getJSON('/api/overview'),
  insights: () => getJSON('/api/insights'),
  sans: () => getJSON('/api/sans'),
  history: () => getJSON('/api/history'),
  scanStatus: () => getJSON('/api/scan/status'),
  startScan: async (): Promise<{ started: boolean }> => {
    const res = await fetch(`${API_BASE}/api/scan`, { method: 'POST' });
    if (res.status === 409) throw new Error('已有扫描任务在运行');
    if (!res.ok) {
      // 线上只读快照（Cloudflare 部署）返回 501 + detail 说明，优先展示后端给的原因
      let detail = `启动扫描失败（HTTP ${res.status}）`;
      try {
        const body = await res.json();
        if (body?.detail) detail = String(body.detail);
      } catch {
        /* 非 JSON 响应时沿用默认文案 */
      }
      throw new Error(detail);
    }
    return res.json();
  },
  universities: (filters: UniversityFilters) => getJSON(`/api/universities${qs(filters as Record<string, any>)}`),
  university: (id: number) => getJSON(`/api/universities/${id}`),
  exportUrl: (filters: UniversityFilters) =>
    `${API_BASE}/api/export.csv${qs({ ...(filters as Record<string, any>), page: undefined, page_size: undefined })}`,
};
