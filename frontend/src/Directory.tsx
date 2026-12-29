import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, ChevronLeft, ChevronRight, CircleAlert, Download, RotateCcw, Search, ShieldAlert, ShieldCheck, X,
} from 'lucide-react';
import { api, UniversityFilters } from './api';
import {
  CERT_TYPE_LABEL, COLOR, FLAG_LABEL, TRUST_LABEL, daysText, daysTone, fmtDate, fmtPct,
} from './format';

type Preset = { filters: Partial<UniversityFilters>; nonce: number };

type Props = {
  meta: any;
  preset: Preset;
  onOpenDetail: (id: number) => void;
};

const DEFAULTS: UniversityFilters = {
  search: '', province: '', tier: '', category: '', cert_type: '', provider: '',
  validation: '', flag: '', status: 'ok', sort: 'id', order: 'asc', page: 1, page_size: 12,
};

const SORT_OPTIONS: { value: string; label: string; order: string }[] = [
  { value: 'id', label: '默认顺序', order: 'asc' },
  { value: 'days_left', label: '剩余天数', order: 'asc' },
  { value: 'valid_to', label: '到期日期', order: 'asc' },
  { value: 'san_count', label: 'SAN 数量', order: 'desc' },
  { value: 'external_san_count', label: '外域 SAN 数', order: 'desc' },
  { value: 'validity_days', label: '有效期天数', order: 'desc' },
  { value: 'provider', label: '签发机构', order: 'asc' },
  { value: 'name', label: '高校名称', order: 'asc' },
];

const SHORT_TRUST: Record<string, string> = {
  incomplete_chain: '证书链不完整',
  handshake_failed: '校验握手失败',
  expired: '证书已过期',
  mismatch: '主机名不匹配',
  untrusted: '未通过校验',
};

function tierClass(tier: string): string {
  if (tier === '985') return 'tier-985';
  if (tier === '211') return 'tier-211';
  if (tier === '双一流') return 'tier-syl';
  if (tier === '港澳台') return 'tier-hmt';
  return 'tier-other';
}

function buildPages(page: number, pages: number): (number | string)[] {
  const set = new Set<number>([1, pages, page - 1, page, page + 1]);
  const list = [...set].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  const out: (number | string)[] = [];
  list.forEach((p, i) => {
    if (i > 0 && p - list[i - 1] > 1) out.push('…');
    out.push(p);
  });
  return out;
}

export default function Directory({ meta, preset, onOpenDetail }: Props) {
  const [filters, setFilters] = useState<UniversityFilters>(DEFAULTS);
  const [searchInput, setSearchInput] = useState('');
  const [data, setData] = useState<any>({ items: [], total: 0, page: 1, pages: 1, page_size: 12 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const seqRef = useRef(0);

  // 图表联动：应用外部传入的筛选预设
  useEffect(() => {
    if (preset.nonce === 0) return;
    const next: UniversityFilters = { ...DEFAULTS, ...preset.filters, page: 1, page_size: 12 };
    if (preset.filters.sort) {
      const metaSort = SORT_OPTIONS.find((s) => s.value === preset.filters.sort);
      if (!preset.filters.order && metaSort) next.order = metaSort.order;
    }
    setFilters(next);
    setSearchInput(String(preset.filters.search ?? ''));
  }, [preset.nonce]);

  // 搜索防抖
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((f) => (f.search === searchInput ? f : { ...f, search: searchInput, page: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError('');
    api
      .universities(filters)
      .then((d) => {
        if (seq !== seqRef.current) return;
        setData(d);
        setLoading(false);
      })
      .catch((e: any) => {
        if (seq !== seqRef.current) return;
        setError(e?.message || '加载失败');
        setLoading(false);
      });
  }, [filters]);

  const update = (patch: Partial<UniversityFilters>) => {
    setFilters((f) => ({ ...f, ...(patch.page ? {} : { page: 1 }), ...patch }));
  };

  const changeSort = (sort: string) => {
    const opt = SORT_OPTIONS.find((s) => s.value === sort);
    update({ sort, order: opt?.order || 'asc' });
  };

  const resetAll = () => {
    setFilters(DEFAULTS);
    setSearchInput('');
  };

  const removeChip = (key: keyof UniversityFilters) => {
    if (key === 'search') {
      setSearchInput('');
      update({ search: '' });
    } else if (key === 'status') {
      update({ status: 'ok' });
    } else {
      update({ [key]: '' } as Partial<UniversityFilters>);
    }
  };

  const chips = useMemo(() => {
    const list: { key: keyof UniversityFilters; label: string }[] = [];
    if (filters.search) list.push({ key: 'search', label: `搜索：${filters.search}` });
    if (filters.province) list.push({ key: 'province', label: `地区：${filters.province}` });
    if (filters.tier) list.push({ key: 'tier', label: `层次：${filters.tier}` });
    if (filters.category) list.push({ key: 'category', label: `类型：${filters.category}` });
    if (filters.cert_type) list.push({ key: 'cert_type', label: `性质：${CERT_TYPE_LABEL[filters.cert_type] || filters.cert_type}` });
    if (filters.provider) list.push({ key: 'provider', label: `机构：${filters.provider}` });
    if (filters.validation) list.push({ key: 'validation', label: `验证级别：${filters.validation}` });
    if (filters.flag) list.push({ key: 'flag', label: `标记：${FLAG_LABEL[filters.flag] || filters.flag}` });
    if (filters.status && filters.status !== 'ok') {
      list.push({ key: 'status', label: filters.status === 'failed' ? '仅采集失败' : '含采集失败' });
    }
    return list;
  }, [filters]);

  const items = data.items || [];
  const pages: (number | string)[] = buildPages(data.page || 1, data.pages || 1);
  const hasFilter = chips.length > 0;

  return (
    <section id="directory" className="section directory-section">
      <div className="section-head">
        <div className="section-num">07</div>
        <div className="section-titles">
          <div className="section-en">UNIVERSITY DIRECTORY</div>
          <h2>高校名录</h2>
        </div>
        <p className="section-desc">
          逐所查阅 {data.total || meta.total_universities} 所高校的证书切片：支持搜索、组合筛选、排序，点击任意一行打开完整证书档案。
        </p>
      </div>

      <div className="directory-shell">
        <div className="filter-panel">
          <div className="filter-grid">
            <label className="field field-search">
              <span>搜索</span>
              <div className="input-wrap">
                <Search size={16} />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="高校名称、域名、签发机构、IP…"
                  aria-label="搜索高校"
                />
                {searchInput && (
                  <button type="button" className="input-clear" onClick={() => setSearchInput('')} aria-label="清空搜索">
                    <X size={14} />
                  </button>
                )}
              </div>
            </label>

            <label className="field">
              <span>地区</span>
              <select value={filters.province} onChange={(e) => update({ province: e.target.value })}>
                <option value="">全部地区</option>
                {meta.filters.provinces.map((p: string) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>

            <label className="field">
              <span>层次</span>
              <select value={filters.tier} onChange={(e) => update({ tier: e.target.value })}>
                <option value="">全部层次</option>
                {meta.filters.tiers.map((t: string) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>

            <label className="field">
              <span>院校类型</span>
              <select value={filters.category} onChange={(e) => update({ category: e.target.value })}>
                <option value="">全部类型</option>
                {meta.filters.categories.map((c: string) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>

            <label className="field">
              <span>证书性质</span>
              <select value={filters.cert_type} onChange={(e) => update({ cert_type: e.target.value })}>
                <option value="">全部性质</option>
                {meta.filters.cert_types.map((c: any) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </label>

            <label className="field">
              <span>验证级别</span>
              <select value={filters.validation} onChange={(e) => update({ validation: e.target.value })}>
                <option value="">全部级别</option>
                {meta.filters.validations.map((v: string) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>

            <label className="field field-wide">
              <span>签发机构</span>
              <select value={filters.provider} onChange={(e) => update({ provider: e.target.value })}>
                <option value="">全部机构</option>
                {meta.filters.providers.map((p: string) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>

            <label className="field">
              <span>特别标记</span>
              <select value={filters.flag} onChange={(e) => update({ flag: e.target.value })}>
                <option value="">不限标记</option>
                {meta.filters.flags.map((f: any) => <option key={f.key} value={f.key}>{f.label}</option>)}
              </select>
            </label>

            <label className="field">
              <span>采集状态</span>
              <select value={filters.status} onChange={(e) => update({ status: e.target.value })}>
                <option value="ok">仅采集成功</option>
                <option value="failed">仅采集失败</option>
                <option value="all">全部（含失败）</option>
              </select>
            </label>

            <div className="field field-actions">
              <span>&nbsp;</span>
              <div className="field-action-row">
                <label className="sort-select">
                  <span className="sr-only">排序方式</span>
                  <select value={filters.sort} onChange={(e) => changeSort(e.target.value)}>
                    {SORT_OPTIONS.map((s) => <option key={s.value} value={s.value}>按{s.label}排序</option>)}
                  </select>
                </label>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => update({ order: filters.order === 'asc' ? 'desc' : 'asc' })}
                  title={filters.order === 'asc' ? '当前升序，点击切换为降序' : '当前降序，点击切换为升序'}
                  aria-label="切换排序方向"
                >
                  {filters.order === 'asc' ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
                </button>
              </div>
            </div>
          </div>

          <div className="filter-foot">
            <div className="chips">
              {chips.length === 0 && <span className="chips-empty">未设置额外筛选 · 默认展示全部采集成功的高校</span>}
              {chips.map((c) => (
                <button className="chip" key={c.key} onClick={() => removeChip(c.key)}>
                  {c.label} <X size={12} />
                </button>
              ))}
            </div>
            <div className="filter-actions">
              <button className="btn btn-ghost btn-sm" onClick={resetAll} disabled={!hasFilter && filters.sort === 'id'}>
                <RotateCcw size={14} /> 重置筛选
              </button>
              <a className="btn btn-outline btn-sm" href={api.exportUrl(filters)} download>
                <Download size={14} /> 导出当前结果 CSV
              </a>
            </div>
          </div>
        </div>

        <div className="result-bar">
          <div>
            <b>{data.total}</b> 所高校
            {filters.search && <> · 关键词「{filters.search}」</>}
            <span className="result-sub">第 {data.page} / {data.pages} 页 · 每页 {data.page_size} 条</span>
          </div>
          <div className="result-hint">
            <span><i className="dot commercial" />商业</span>
            <span><i className="dot free" />免费</span>
            <span className="result-click">点击任意行查看证书档案</span>
          </div>
        </div>

        {error ? (
          <div className="state-box">
            <CircleAlert size={22} />
            <p>{error}</p>
            <button className="btn btn-outline btn-sm" onClick={() => setFilters((f) => ({ ...f }))}>重试</button>
          </div>
        ) : (
          <div className={`table-wrap ${loading ? 'is-loading' : ''}`}>
            <table className="uni-table">
              <thead>
                <tr>
                  <th className="th-university">高校 / 官网</th>
                  <th>签发机构与类型</th>
                  <th>到期时间</th>
                  <th>SAN 信息</th>
                  <th>信任状态</th>
                  <th className="th-arrow" />
                </tr>
              </thead>
              <tbody>
                {loading && items.length === 0 &&
                  Array.from({ length: 8 }).map((_, i) => (
                    <tr className="skeleton-row" key={`sk-${i}`}>
                      <td colSpan={6}><div className="skeleton" /></td>
                    </tr>
                  ))}
                {!loading && items.length === 0 && (
                  <tr>
                    <td colSpan={6}>
                      <div className="empty-box">
                        <p>没有符合当前条件的高校。</p>
                        <button className="btn btn-outline btn-sm" onClick={resetAll}>清空筛选条件</button>
                      </div>
                    </td>
                  </tr>
                )}
                {items.map((r: any) => {
                  const ok = r.status === 'ok';
                  const tone = daysTone(r.days_left);
                  const remainPct = ok && r.days_left !== null && r.validity_days
                    ? Math.max(0, Math.min(100, (r.days_left / r.validity_days) * 100))
                    : 0;
                  return (
                    <tr
                      key={r.id}
                      className={`uni-row ${loading ? 'dim' : ''} ${ok ? '' : 'row-failed'}`}
                      onClick={() => onOpenDetail(r.id)}
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenDetail(r.id); } }}
                    >
                      <td>
                        <div className="uni-name-line">
                          <span className="uni-name">{r.name}</span>
                          <span className={`tag tier-tag ${tierClass(r.tier)}`}>{r.tier}</span>
                          <span className="uni-cat">{r.category}</span>
                        </div>
                        <div className="uni-domain">
                          {r.domain}
                          <span>· {r.province}</span>
                          {r.scanned_host && r.scanned_host !== r.domain && <span>· 探测 {r.scanned_host}</span>}
                        </div>
                      </td>

                      {ok ? (
                        <>
                          <td>
                            <div className="provider-name">{r.provider}</div>
                            <div className="cell-tags">
                              <span className={`pill val-${r.validation}`}>{r.validation}</span>
                              <span className={`type-note ${r.cert_type}`}>
                                <i className={`dot ${r.cert_type === 'free' ? 'free' : r.cert_type === 'commercial' ? 'commercial' : 'other'}`} />
                                {CERT_TYPE_LABEL[r.cert_type] || r.cert_type}
                              </span>
                            </div>
                          </td>
                          <td>
                            <div className="expiry-line">
                              <span className="expiry-date">{fmtDate(r.valid_to)}</span>
                              <span className={`days-pill tone-${tone}`}>{daysText(r.days_left)}</span>
                            </div>
                            <div className="expiry-track" title={`有效期剩余 ${Math.round(remainPct)}%`}>
                              <i className={`tone-${tone}`} style={{ width: `${Math.max(2, remainPct)}%` }} />
                            </div>
                            <div className="cell-sub">有效期 {r.validity_days} 天</div>
                          </td>
                          <td>
                            <div className="san-line">
                              <span className="san-num">{r.san_count}</span> 个
                              {r.wildcard && <span className="mini-tag wild">通配符</span>}
                              {r.shared_san && <span className="mini-tag ext">跨 {r.external_bases?.length ?? 0} 主域</span>}
                            </div>
                            <div className="cell-sub san-preview">
                              {r.sans && r.sans.length > 0 ? r.sans.slice(0, 2).join('  ') : '—'}
                              {r.san_count > 2 ? `  +${r.san_count - 2}` : ''}
                            </div>
                          </td>
                          <td>
                            {r.trusted ? (
                              <span className="trust-badge ok" title="通过 certifi 完整链校验">
                                <ShieldCheck size={15} /> 已信任
                              </span>
                            ) : (
                              <span className="trust-badge bad" title={r.verify_error || TRUST_LABEL[r.trust_status] || '未通过信任校验'}>
                                <ShieldAlert size={15} /> {SHORT_TRUST[r.trust_status] || '未通过校验'}
                              </span>
                            )}
                            {r.trusted && r.flags?.expired && <div className="cell-sub danger-text">证书已过期</div>}
                            {r.trusted && r.flags?.expiring30 && <div className="cell-sub warn-text">30 天内到期</div>}
                          </td>
                        </>
                      ) : (
                        <>
                          <td colSpan={4}>
                            <div className="failed-cell">
                              <span className="pill val-failed">采集失败</span>
                              <span>{r.error || '无法完成 TLS 握手'}</span>
                            </div>
                          </td>
                        </>
                      )}
                      <td className="td-arrow"><ChevronRight size={17} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="pager">
          <span className="pager-info">
            {data.total > 0 ? `显示第 ${(data.page - 1) * data.page_size + 1}–${Math.min(data.page * data.page_size, data.total)} 条，共 ${data.total} 条` : '暂无记录'}
          </span>
          <div className="pager-btns">
            <button className="page-btn" disabled={(data.page || 1) <= 1} onClick={() => update({ page: (data.page || 1) - 1 })} aria-label="上一页">
              <ChevronLeft size={16} />
            </button>
            {pages.map((p, i) =>
              typeof p === 'number' ? (
                <button
                  key={p}
                  className={`page-btn ${p === data.page ? 'active' : ''}`}
                  onClick={() => update({ page: p })}
                >
                  {p}
                </button>
              ) : (
                <span className="page-ellipsis" key={`e-${i}`}>…</span>
              ),
            )}
            <button className="page-btn" disabled={(data.page || 1) >= (data.pages || 1)} onClick={() => update({ page: (data.page || 1) + 1 })} aria-label="下一页">
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
