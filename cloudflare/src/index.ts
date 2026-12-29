/**
 * CertScope · Cloudflare Worker
 *
 * 同一个 Worker 提供两件事：
 *   1. 静态前端 —— 通过 Assets 绑定直接托管 frontend/dist（SPA 回退到 index.html）
 *   2. 只读 API —— 复刻 FastAPI 后端的 /api/* 路由，数据来自 D1（由 backend/app/publish.py 导出的快照）
 *
 * 与本地 FastAPI 版本的差异：线上不执行 TLS 扫描。POST /api/scan 返回 501 并说明如何在本地重新采集；
 * /api/scan/status 返回 readonly: true，前端据此把"重新扫描"引导为只读快照说明。
 *
 * 设计约束：
 *   - 零运行时依赖，不引入 Hono 等框架，打包体积最小
 *   - 聚合结果（overview / insights / sans / providers / history / meta）在导出时由 Python 端算好，
 *     保证线上与本地口径逐字节一致；Worker 只做"按条件筛选 + 排序 + 分页 + CSV 导出"
 */
import { filterAndSort, paginate, projectSlim, renderCsv, type Filters } from './query';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

const API_VERSION = '1.0.0';
const SNAPSHOT_HEADER = 'x-certscope-mode';
const DOC_KEYS = new Set(['meta', 'overview', 'insights', 'sans', 'providers', 'history', 'scan_status', 'health', 'snapshot']);

/* ---------- 极简内存缓存：同一 isolate 复用，避免每个请求都读 D1 ---------- */
type CacheEntry = { at: number; value: unknown };
const docCache = new Map<string, CacheEntry>();
const DOC_TTL = 5 * 60 * 1000;
let rowsCache: { at: number; value: any[] } | null = null;
const ROWS_TTL = 5 * 60 * 1000;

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

/* ---------- 文档读取（支持大 JSON 分块） ---------- */
async function getDoc(env: Env, key: string): Promise<any | null> {
  const hit = docCache.get(key);
  if (hit && Date.now() - hit.at < DOC_TTL) return hit.value;
  const { results } = await env.DB.prepare('SELECT key, body FROM docs WHERE key = ? OR key LIKE ? ORDER BY key')
    .bind(key, `${key}#%`)
    .all<{ key: string; body: string }>();
  if (!results || results.length === 0) return null;
  let parsed: any;
  if (results.length === 1 && results[0].key === key) {
    parsed = JSON.parse(results[0].body);
  } else {
    const chunks = results
      .filter((r) => r.key === key || r.key.startsWith(`${key}#`))
      .sort((a, b) => {
        const ai = a.key === key ? -1 : Number(a.key.slice(key.length + 1));
        const bi = b.key === key ? -1 : Number(b.key.slice(key.length + 1));
        return ai - bi;
      });
    parsed = JSON.parse(chunks.map((c) => c.body).join(''));
  }
  docCache.set(key, { at: Date.now(), value: parsed });
  return parsed;
}

async function getRows(env: Env): Promise<any[]> {
  if (rowsCache && Date.now() - rowsCache.at < ROWS_TTL) return rowsCache.value;
  const { results } = await env.DB.prepare('SELECT body FROM universities ORDER BY id').all<{ body: string }>();
  const rows = (results || []).map((r) => JSON.parse(r.body));
  rowsCache = { at: Date.now(), value: rows };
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

  if (path === '/api') return json({ name: 'CertScope API (Cloudflare Workers + D1)', version: API_VERSION, mode: 'snapshot', docs: ['/api/health', '/api/meta', '/api/overview', '/api/insights', '/api/sans', '/api/providers', '/api/history', '/api/universities', '/api/universities/{id}', '/api/export.csv', '/api/scan/status'] });

  if (path === '/api/scan') {
    if (method !== 'POST') return json({ detail: 'Method Not Allowed' }, 405, 'no-store');
    return json(
      {
        detail: '线上版本是发布时刻的只读快照，不支持从网页发起扫描。请在本地运行 `python -m app.scanner` 重新采集，再执行 `npm run publish` 发布新快照。',
        code: 'readonly_snapshot',
      },
      501,
      'no-store',
    );
  }

  if (method !== 'GET' && method !== 'HEAD') return json({ detail: 'Method Not Allowed' }, 405, 'no-store');

  if (path === '/api/health') {
    const doc = await getDoc(env, 'health');
    return json(doc || { ok: true, version: API_VERSION, has_data: false, universities: 0, mode: 'snapshot' }, 200, 'no-store');
  }

  if (path === '/api/scan/status') {
    const doc = await getDoc(env, 'scan_status');
    return json(doc || { running: false, status: 'idle', done: 0, total: 0, percent: 0, readonly: true }, 200, 'no-store');
  }

  if (path.startsWith('/api/') && DOC_KEYS.has(path.slice(5))) {
    const doc = await getDoc(env, path.slice(5));
    if (doc === null) return notFound('快照中缺少该数据集，请重新发布');
    const cache = path === '/api/scan/status' ? 'no-store' : 'public, max-age=120';
    return json(doc, 200, cache);
  }

  if (path === '/api/universities') {
    const rows = await getRows(env);
    const f = readFilters(url);
    const result = paginate(filterAndSort(rows, f), f, projectSlim);
    return json(result, 200, 'public, max-age=30');
  }

  if (path.startsWith('/api/universities/')) {
    const tail = path.slice('/api/universities/'.length);
    if (!/^\d+$/.test(tail)) return notFound('未找到该高校或尚未完成扫描');
    const { results } = await env.DB.prepare('SELECT body FROM details WHERE id = ?').bind(Number(tail)).all<{ body: string }>();
    if (!results || results.length === 0) return notFound('未找到该高校或尚未完成扫描');
    return json(JSON.parse(results[0].body), 200, 'public, max-age=120');
  }

  if (path === '/api/export.csv') {
    const rows = await getRows(env);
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
