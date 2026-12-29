/**
 * CertScope · Cloudflare Worker
 *
 * 同一个 Worker 提供两件事：
 *   1. 静态前端 —— 通过 Assets 绑定直接托管 frontend/dist（SPA 回退到 index.html）
 *   2. 只读 API —— 复刻 FastAPI 后端的 /api/* 路由，数据来自 D1（由 backend/app/publish.py 导出的每日快照）
 *
 * 「时间机器」：D1 里 docs / universities / details / snapshots 均按 GMT+8 自然日分区，
 * 任意数据接口带 ?date=YYYY-MM-DD 即回放当日观测快照；不带 date 取最新日期。
 *
 * 与本地 FastAPI 版本的差异：线上不执行 TLS 扫描。POST /api/scan 返回 501 并说明如何在本地重新采集；
 * /api/scan/status 返回 readonly: true，前端据此把"重新扫描"引导为只读快照说明。
 *
 * 设计约束：
 *   - 零运行时依赖，不引入 Hono 等框架，打包体积最小
 *   - 聚合结果（overview / insights / sans / providers / history / meta）在导出时由 Python 端算好，
 *     保证线上与本地口径一致；Worker 只做"按条件筛选 + 排序 + 分页 + CSV 导出"
 */
import { filterAndSort, paginate, projectSlim, renderCsv, type Filters } from './query';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

const API_VERSION = '1.0.0';
const SNAPSHOT_HEADER = 'x-certscope-mode';
const DOC_KEYS = new Set(['meta', 'overview', 'insights', 'sans', 'providers', 'history', 'scan_status', 'health', 'snapshot']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ---------- 极简内存缓存：同一 isolate 复用，避免每个请求都读 D1 ---------- */
type CacheEntry<T> = { at: number; value: T };
const docCache = new Map<string, CacheEntry<any>>();
const rowsCache = new Map<string, CacheEntry<any[]>>();
const DOC_TTL = 5 * 60 * 1000;
let snapshotsCache: CacheEntry<any[]> | null = null;
const SNAPSHOTS_TTL = 30 * 1000;

/* ---------- 响应工具 ---------- */
function baseHeaders(cache: string, extra?: Record<string, string>): Record<string, string> {
  return {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': cache,
    'x-content-type-options': 'nosniff',
    'access-control-allow-origin': '*',
    [SNAPSHOT_HEADER]: 'snapshot',
    ...(extra || {}),
  };
}

function json(data: unknown, status = 200, cache = 'public, max-age=60'): Response {
  return new Response(JSON.stringify(data), { status, headers: baseHeaders(cache) });
}

function notFound(detail = 'Not Found'): Response {
  return json({ detail }, 404, 'no-store');
}

/* ---------- 观测日期（时间机器） ---------- */
function gmt8Today(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

async function getSnapshots(env: Env): Promise<any[]> {
  if (snapshotsCache && Date.now() - snapshotsCache.at < SNAPSHOTS_TTL) return snapshotsCache.value;
  const { results } = await env.DB.prepare('SELECT * FROM snapshots ORDER BY date DESC').all<any>();
  const rows = results || [];
  snapshotsCache = { at: Date.now(), value: rows };
  return rows;
}

function snapshotsPayload(rows: any[]): any {
  const dates = rows.map((r) => r.date);
  return {
    latest: dates[0] || null,
    today: gmt8Today(),
    dates: rows,
    count: rows.length,
    updated_today: dates.includes(gmt8Today()),
  };
}

/** 解析 ?date=；非法或不存在的日期返回错误响应，否则返回可用的日期字符串。 */
async function resolveDate(env: Env, url: URL): Promise<{ date: string } | Response> {
  const snaps = await getSnapshots(env);
  const latest = snaps[0]?.date ?? null;
  const requested = url.searchParams.get('date')?.trim() || '';
  if (requested && !DATE_RE.test(requested)) return notFound(`没有 ${requested} 的观测快照`);
  const date = requested || latest;
  if (!date) return notFound('快照中还没有可用的观测日期，请先发布');
  if (!snaps.some((s) => s.date === date)) return notFound(`没有 ${date} 的观测快照`);
  return { date };
}

/* ---------- 文档读取（支持大 JSON 分块 + 按日分区） ---------- */
async function getDoc(env: Env, key: string, date: string): Promise<any | null> {
  const cacheKey = `${date}:${key}`;
  const hit = docCache.get(cacheKey);
  if (hit && Date.now() - hit.at < DOC_TTL) return hit.value;
  const { results } = await env.DB.prepare('SELECT key, body FROM docs WHERE date = ? AND (key = ? OR key LIKE ?) ORDER BY key')
    .bind(date, key, `${key}#%`)
    .all<{ key: string; body: string }>();
  if (!results || results.length === 0) return null;
  let parsed: any;
  if (results.length === 1 && results[0].key === key) {
    parsed = JSON.parse(results[0].body);
  } else {
    const chunks = [...results].sort((a, b) => {
      const ai = a.key === key ? -1 : Number(a.key.slice(key.length + 1));
      const bi = b.key === key ? -1 : Number(b.key.slice(key.length + 1));
      return ai - bi;
    });
    parsed = JSON.parse(chunks.map((c) => c.body).join(''));
  }
  docCache.set(cacheKey, { at: Date.now(), value: parsed });
  return parsed;
}

async function getRows(env: Env, date: string): Promise<any[]> {
  const hit = rowsCache.get(date);
  if (hit && Date.now() - hit.at < DOC_TTL) return hit.value;
  const { results } = await env.DB.prepare('SELECT body FROM universities WHERE date = ? ORDER BY id')
    .bind(date)
    .all<{ body: string }>();
  const rows = (results || []).map((r) => JSON.parse(r.body));
  rowsCache.set(date, { at: Date.now(), value: rows });
  return rows;
}

function readFilters(url: URL): Filters {
  const sp = url.searchParams;
  const get = (k: string, d = '') => sp.get(k) ?? d;
  return {
    search: get('search'),
    province: get('province'),
    city: get('city'),
    tier: get('tier'),
    category: get('category'),
    cert_type: get('cert_type'),
    provider: get('provider'),
    validation: get('validation'),
    status: get('status', 'ok'),
    flag: get('flag'),
    sort: get('sort', 'id'),
    order: get('order'),
    page: get('page', '1'),
    page_size: get('page_size', '15'),
  };
}

/* ---------- 路由 ---------- */
async function route(request: Request, env: Env, url: URL): Promise<Response> {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,HEAD,POST,OPTIONS',
        'access-control-allow-headers': 'content-type,accept',
        'access-control-max-age': '86400',
      },
    });
  }

  if (path === '/api') return json({ name: 'CertScope API (Cloudflare Workers + D1)', version: API_VERSION, mode: 'snapshot', time_machine: true, docs: ['/api/snapshots', '/api/health', '/api/meta', '/api/overview', '/api/insights', '/api/sans', '/api/providers', '/api/history', '/api/universities', '/api/universities/{id}', '/api/export.csv', '/api/scan/status'], hint: '任意接口加 ?date=YYYY-MM-DD 回放当日快照' });

  if (path === '/api/scan') {
    if (method !== 'POST') return json({ detail: 'Method Not Allowed' }, 405, 'no-store');
    return json(
      {
        detail: '线上版本是发布时刻的只读快照，不支持从网页发起扫描。请在本地运行 `python -m app.scanner --daily` 重新采集，再执行 `npm run publish` 发布新快照。',
        code: 'readonly_snapshot',
      },
      501,
      'no-store',
    );
  }

  if (method !== 'GET' && method !== 'HEAD') return json({ detail: 'Method Not Allowed' }, 405, 'no-store');

  if (path === '/api/snapshots') {
    return json(snapshotsPayload(await getSnapshots(env)), 200, 'public, max-age=30');
  }

  const resolved = await resolveDate(env, url);
  if (resolved instanceof Response) return resolved;
  const date = resolved.date;

  if (path === '/api/health') {
    const doc = await getDoc(env, 'health', date);
    return json(doc || { ok: true, version: API_VERSION, has_data: false, universities: 0, mode: 'snapshot', date }, 200, 'no-store');
  }

  if (path === '/api/scan/status') {
    const doc = await getDoc(env, 'scan_status', date);
    const payload = doc || { running: false, status: 'idle', done: 0, total: 0, percent: 0, readonly: true, date };
    return json({ ...payload, date, snapshots: snapshotsPayload(await getSnapshots(env)) }, 200, 'no-store');
  }

  if (path.startsWith('/api/') && DOC_KEYS.has(path.slice(5))) {
    const doc = await getDoc(env, path.slice(5), date);
    if (doc === null) return notFound('快照中缺少该数据集，请重新发布');
    return json(doc, 200, 'public, max-age=120');
  }

  if (path === '/api/universities') {
    const rows = await getRows(env, date);
    const f = readFilters(url);
    const result = paginate(filterAndSort(rows, f), f, projectSlim);
    return json(result, 200, 'public, max-age=30');
  }

  if (path.startsWith('/api/universities/')) {
    const tail = path.slice('/api/universities/'.length);
    if (!/^\d+$/.test(tail)) return notFound('未找到该高校或尚未完成扫描');
    const { results } = await env.DB.prepare('SELECT body FROM details WHERE date = ? AND id = ?')
      .bind(date, Number(tail))
      .all<{ body: string }>();
    if (!results || results.length === 0) return notFound('未找到该高校或尚未完成扫描');
    return json(JSON.parse(results[0].body), 200, 'public, max-age=120');
  }

  if (path === '/api/export.csv') {
    const rows = await getRows(env, date);
    const f = readFilters(url);
    const items = filterAndSort(rows, f);
    const csv = '\ufeff' + renderCsv(items);
    return new Response(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="certscope_universities.csv"',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'access-control-allow-origin': '*',
        [SNAPSHOT_HEADER]: 'snapshot',
      },
    });
  }

  return notFound();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }
    try {
      return await route(request, env, url);
    } catch (err: any) {
      return json({ detail: '服务器内部错误', error: String(err?.message || err) }, 500, 'no-store');
    }
  },
} satisfies ExportedHandler<Env>;
