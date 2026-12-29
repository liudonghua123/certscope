/**
 * 名录查询逻辑：逐行移植自 backend/app/analytics.py 的 query_universities / _sort_rows，
 * 以及 backend/app/main.py 的 EXPORT_COLUMNS，确保线上（Worker）与本地（FastAPI）返回一致。
 */

export type Filters = {
  search: string;
  province: string;
  city: string;
  tier: string;
  category: string;
  cert_type: string;
  provider: string;
  validation: string;
  status: string;
  flag: string;
  sort: string;
  order: string;
  page: string;
  page_size: string;
};

/** 与 analytics.query_universities 的 slim_keys 完全一致 */
const SLIM_KEYS = [
  'id', 'name', 'short_name', 'province', 'city', 'tier', 'category', 'domain', 'homepage',
  'status', 'error', 'scanned_host', 'tls_version', 'tls13', 'key_type', 'key_bits',
  'provider', 'cert_type', 'validation', 'valid_from', 'valid_to', 'validity_days',
  'validity_bucket', 'days_left', 'expiry_bucket', 'trusted', 'trust_status', 'verify_error', 'hostname_match',
  'wildcard', 'san_count', 'sans', 'shared_san', 'external_san_count', 'external_bases', 'chain_len', 'flags',
  'issuer_o', 'issuer_cn', 'subject_cn', 'subject_o', 'sig_alg', 'ip',
] as const;

/** 与 main.py 的 EXPORT_COLUMNS 完全一致（顺序即 CSV 列顺序） */
export const EXPORT_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['name', '高校名称'], ['province', '省份/地区'], ['city', '城市'], ['tier', '层次'],
  ['category', '类型'], ['domain', '主域名'], ['scanned_host', '实际探测主机'], ['status', '采集状态'],
  ['error', '失败原因'], ['provider', '证书提供商'], ['cert_type', '证书类型'],
  ['validation', '验证级别'], ['issuer_o', '签发者 O'], ['issuer_cn', '签发者 CN'],
  ['subject_cn', '证书主体 CN'], ['subject_o', '证书主体 O'], ['valid_from', '生效时间'],
  ['valid_to', '到期时间'], ['days_left', '剩余天数'], ['validity_days', '有效期天数'],
  ['wildcard', '通配符'], ['san_count', 'SAN 数量'], ['shared_san', '跨主域 SAN'],
  ['external_san_count', '外域 SAN 数'], ['external_bases', '涉及的其他主域'],
  ['trusted', '信任校验通过'], ['hostname_match', '主机名匹配'], ['tls_version', 'TLS 版本'],
  ['tls13', '支持 TLS 1.3'], ['key_type', '公钥算法'], ['key_bits', '公钥位数'],
  ['sig_alg', '签名算法'], ['chain_len', '证书链长度'], ['ip', '解析 IP'],
];

const SEARCH_FIELDS = [
  'name', 'short_name', 'domain', 'scanned_host', 'provider', 'issuer_cn', 'issuer_o',
  'subject_cn', 'subject_o', 'province', 'city', 'ip', 'error',
] as const;

const SORTABLE = new Set([
  'id', 'name', 'days_left', 'valid_to', 'san_count', 'external_san_count',
  'provider', 'province', 'tier', 'validity_days',
]);
const ASC_BY_DEFAULT = new Set(['id', 'name', 'days_left', 'valid_to', 'provider']);
const STRING_SORT_KEYS = new Set(['valid_to', 'valid_from', 'name', 'provider', 'province', 'tier', 'validity_days', 'id']);

function splitMulti(raw: string): Set<string> | null {
  const vals = new Set(raw.split(',').map((s) => s.trim()).filter(Boolean));
  return vals.size ? vals : null;
}

/** 对应 Python 的 _neg_str：把字符串映射为"取反"后的可比较键（用码位差翻转顺序） */
function negStr(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i += 1) out += String.fromCharCode(0x10ffff - s.charCodeAt(i));
  return out;
}

type SortKey = [number, number | string];

function sortKey(r: any, sort: string, desc: boolean): SortKey {
  const v = r[sort];
  if (sort === 'days_left') return [v === null || v === undefined ? 1 : 0, v == null ? 0 : desc ? -v : v];
  if (sort === 'san_count' || sort === 'external_san_count') {
    return [r.status !== 'ok' ? 1 : 0, v == null ? 0 : desc ? -v : v];
  }
  if (STRING_SORT_KEYS.has(sort)) {
    if (v === null || v === undefined) return [1, ''];
    if (typeof v === 'number') return [0, desc ? -v : v];
    const text = String(v);
    if (sort === 'name') return [0, text]; // 与 Python 一致：name 忽略 desc
    return [0, desc ? negStr(text) : text];
  }
  return [0, 0];
}

function compareKeys(a: SortKey, b: SortKey): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  const x = a[1];
  const y = b[1];
  if (typeof x === 'number' && typeof y === 'number') return x - y;
  const xs = String(x);
  const ys = String(y);
  return xs < ys ? -1 : xs > ys ? 1 : 0;
}

/** 过滤 + 排序（不含分页），对应 query_universities 的前半段 */
export function filterAndSort(rows: any[], f: Filters): any[] {
  let items = rows;

  const search = (f.search || '').trim().toLowerCase();
  if (search) {
    const tokens = search.split(/\s+/).filter(Boolean);
    items = items.filter((r) => {
      const hay = SEARCH_FIELDS.map((k) => String(r[k] ?? '')).join(' ').toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }

  const province = splitMulti((f.province || '').trim());
  if (province) items = items.filter((r) => province.has(r.province));

  const category = (f.category || '').trim();
  if (category) items = items.filter((r) => r.category === category);

  const city = (f.city || '').trim();
  if (city) items = items.filter((r) => r.city === city);

  const tier = splitMulti((f.tier || '').trim());
  if (tier) items = items.filter((r) => tier.has(r.tier));

  const certType = splitMulti((f.cert_type || '').trim());
  if (certType) items = items.filter((r) => certType.has(r.cert_type));

  const provider = splitMulti((f.provider || '').trim());
  if (provider) items = items.filter((r) => provider.has(r.provider));

  const validation = splitMulti((f.validation || '').trim());
  if (validation) items = items.filter((r) => validation.has(r.validation));

  const status = (f.status || 'ok').trim();
  if (status === 'ok') items = items.filter((r) => r.status === 'ok');
  else if (status === 'failed') items = items.filter((r) => r.status !== 'ok');

  const flags = (f.flag || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (flags.length) items = items.filter((r) => flags.every((flag) => Boolean(r.flags && r.flags[flag])));

  const rawSort = (f.sort || 'id').trim();
  const order = (f.order || (ASC_BY_DEFAULT.has(rawSort) ? 'asc' : 'desc')).trim().toLowerCase();
  const sort = SORTABLE.has(rawSort) ? rawSort : 'id';
  const desc = order === 'desc';

  return [...items].sort((a, b) => compareKeys(sortKey(a, sort, desc), sortKey(b, sort, desc)));
}

export function parsePaging(f: Filters): { page: number; pageSize: number } {
  const rawPage = Number.parseInt(String(f.page ?? '').trim(), 10);
  const rawSize = Number.parseInt(String(f.page_size ?? '').trim(), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const size = Number.isFinite(rawSize) ? Math.min(100, Math.max(1, rawSize)) : 15;
  return { page, pageSize: size };
}

export function projectSlim(r: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of SLIM_KEYS) out[k] = r[k] === undefined ? null : r[k];
  return out;
}

export function paginate<T>(items: T[], f: Filters, project: (item: T) => any): { total: number; page: number; page_size: number; pages: number; items: any[] } {
  const { page, pageSize } = parsePaging(f);
  const total = items.length;
  const start = (page - 1) * pageSize;
  return {
    total,
    page,
    page_size: pageSize,
    pages: total ? Math.max(1, Math.ceil(total / pageSize)) : 1,
    items: items.slice(start, start + pageSize).map(project),
  };
}

/* ---------- CSV 导出（与 main.py 的 export_csv 输出同格式：UTF-8 BOM + CRLF + 中文表头） ---------- */
function csvCell(val: any): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'boolean') return val ? '是' : '否';
  if (Array.isArray(val)) return val.join('; ');
  const s = String(val);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function renderCsv(items: any[]): string {
  const lines = [EXPORT_COLUMNS.map(([, label]) => csvCell(label)).join(',')];
  for (const row of items) lines.push(EXPORT_COLUMNS.map(([key]) => csvCell(row[key])).join(','));
  return lines.join('\r\n') + '\r\n';
}
