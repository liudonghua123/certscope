import { useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowUpRight, CalendarClock, ExternalLink, Layers, Lock, ShieldAlert, ShieldCheck, X,
} from 'lucide-react';
import { api } from './api';
import {
  CERT_TYPE_LABEL, COLOR, TRUST_LABEL, daysText, daysTone, fmtDate, fmtDateTime, fmtInt, providerColor,
} from './format';

type Props = { detailId: number | null; onClose: () => void };

function Field({ label, value, mono, full, breakAll }: { label: string; value: any; mono?: boolean; full?: boolean; breakAll?: boolean }) {
  return (
    <div className={`kv ${full ? 'kv-full' : ''}`}>
      <span className="kv-label">{label}</span>
      <span className={`kv-value ${mono ? 'mono' : ''} ${breakAll ? 'break' : ''}`}>{value === null || value === undefined || value === '' ? '—' : value}</span>
    </div>
  );
}

export default function DetailDrawer({ detailId, onClose }: Props) {
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showAllSans, setShowAllSans] = useState(false);

  useEffect(() => {
    if (detailId === null) return;
    setLoading(true);
    setError('');
    setDetail(null);
    setShowAllSans(false);
    let alive = true;
    api
      .university(detailId)
      .then((d) => { if (alive) { setDetail(d); setLoading(false); } })
      .catch((e: any) => { if (alive) { setError(e?.message || '加载失败'); setLoading(false); } });
    return () => { alive = false; };
  }, [detailId]);

  useEffect(() => {
    if (detailId === null) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [detailId, onClose]);

  if (detailId === null) return null;

  const ok = detail?.status === 'ok';
  const tone = detail ? daysTone(detail.days_left) : 'none';
  const total = detail?.validity_days || 1;
  const consumed = detail?.days_left !== null && detail?.days_left !== undefined
    ? Math.max(0, Math.min(100, (1 - detail.days_left / total) * 100))
    : 0;

  const sans: string[] = detail?.sans || [];
  const externalSans: string[] = detail?.external_sans || [];
  const extSet = new Set(externalSans);
  const visibleSans = showAllSans ? sans : sans.slice(0, 16);
  const chain: any[] = detail?.chain || [];

  const CN_HINTS = ['国产', '信查查', 'cnTrus', 'sslTrus', 'KeepTrust', 'TrustAsia', 'WoTrus', 'vTrus', 'CFCA', 'SHECA', 'GDCA', 'DNSPod', 'XinNet', 'Keymatic', 'CATrust', 'CerSign', 'WoSign', 'BJCA', 'CNNIC'];
  const provName: string = detail?.provider || '';
  const providerBorder = providerColor({
    is_free: detail?.cert_type === 'free',
    is_chinese: ['chinese', 'domestic'].includes(detail?.provider_origin || '') || CN_HINTS.some((k) => provName.includes(k)),
  });

  return (
    <div className="drawer-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="高校证书档案">
        <div className="drawer-head">
          <div className="drawer-head-top">
            <span className="drawer-kicker">CERTIFICATE DOSSIER · 证书档案</span>
            <button className="drawer-close" onClick={onClose} aria-label="关闭详情">
              <X size={20} />
            </button>
          </div>

          {detail ? (
            <>
              <div className="drawer-title-row">
                <div>
                  <h2 className="drawer-title">{detail.name}</h2>
                  <div className="drawer-tags">
                    <span className="tag tag-on-dark">{detail.tier}</span>
                    <span className="tag tag-on-dark">{detail.category}</span>
                    <span className="tag tag-on-dark">{detail.province} · {detail.city}</span>
                  </div>
                </div>
                {ok && (
                  <div className="drawer-provider" style={{ borderColor: providerBorder }}>
                    <span>{detail.provider}</span>
                    <em>{CERT_TYPE_LABEL[detail.cert_type]} · {detail.validation}</em>
                  </div>
                )}
              </div>
              <div className="drawer-links">
                <span className="mono">{detail.scanned_host || detail.domain}</span>
                {detail.subject_o && <span>· {detail.subject_o}</span>}
              </div>
            </>
          ) : (
            <div className="drawer-head-skeleton" />
          )}
        </div>

        <div className="drawer-body">
          {loading && (
            <div className="drawer-loading">
              <div className="skeleton lg" />
              <div className="skeleton" />
              <div className="skeleton" />
              <div className="skeleton short" />
            </div>
          )}
          {error && !loading && (
            <div className="state-box">
              <AlertTriangle size={22} />
              <p>{error}</p>
              <button className="btn btn-outline btn-sm" onClick={onClose}>关闭</button>
            </div>
          )}

          {detail && ok && (
            <>
              {/* 有效期 */}
              <section className="dsec">
                <div className={`life-card tone-${tone}`}>
                  <div className="life-main">
                    <div className="life-label">距离到期</div>
                    <div className="life-num">
                      {detail.days_left !== null && detail.days_left >= 0 ? (
                        <><b>{fmtInt(detail.days_left)}</b><span>天</span></>
                      ) : (
                        <b className="expired-text">{daysText(detail.days_left)}</b>
                      )}
                    </div>
                    <div className="life-sub">{daysText(detail.days_left)} · 到期日 {fmtDate(detail.valid_to)}</div>
                  </div>
                  <div className="life-side">
                    <div><span>生效</span><b>{fmtDate(detail.valid_from)}</b></div>
                    <div><span>到期</span><b>{fmtDate(detail.valid_to)}</b></div>
                    <div><span>总有效期</span><b>{detail.validity_days} 天</b></div>
                  </div>
                  <div className="life-track" aria-hidden="true">
                    <i style={{ width: `${consumed}%` }} />
                  </div>
                  <div className="life-foot">
                    <span>签发时 {fmtDate(detail.valid_from)}</span>
                    <span>有效期已消耗 {Math.round(consumed)}%</span>
                    <span>到期 {fmtDate(detail.valid_to)}</span>
                  </div>
                </div>
              </section>

              {/* 体检徽章 */}
              <section className="dsec">
                <div className="badge-grid">
                  <div className={`badge-item ${detail.trusted ? 'ok' : 'bad'}`} title={detail.verify_error || ''}>
                    {detail.trusted ? <ShieldCheck size={18} /> : <ShieldAlert size={18} />}
                    <div>
                      <b>{detail.trusted ? '信任链通过' : '信任校验未通过'}</b>
                      <span>{detail.trusted ? 'certifi 根库完整校验' : (TRUST_LABEL[detail.trust_status] || '未通过')}</span>
                    </div>
                  </div>
                  <div className={`badge-item ${detail.hostname_match ? 'ok' : 'bad'}`}>
                    <Lock size={18} />
                    <div>
                      <b>{detail.hostname_match ? '主机名匹配' : '主机名不匹配'}</b>
                      <span>{detail.scanned_host || detail.domain}</span>
                    </div>
                  </div>
                  <div className={`badge-item ${detail.tls13 ? 'ok' : 'warn'}`}>
                    <Layers size={18} />
                    <div>
                      <b>{detail.tls_version} 协商成功</b>
                      <span>{detail.tls13 ? '支持 TLS 1.3' : '暂不支持 TLS 1.3'}</span>
                    </div>
                  </div>
                  <div className="badge-item neutral">
                    <CalendarClock size={18} />
                    <div>
                      <b>{detail.wildcard ? '通配符证书' : '非通配符证书'}</b>
                      <span>{detail.san_count} 个 SAN · {detail.external_bases?.length ? `跨 ${detail.external_bases.length} 个主域` : '仅本校主域'}</span>
                    </div>
                  </div>
                </div>
                {!detail.trusted && detail.verify_error && (
                  <div className="verify-error">
                    <AlertTriangle size={15} />
                    <span>校验详情：{detail.verify_error}</span>
                  </div>
                )}
              </section>

              {/* SAN */}
              <section className="dsec">
                <div className="dsec-head">
                  <h3>SAN · 主题备用名称</h3>
                  <span>{detail.san_count} 个 DNS 名称 · {detail.san_bases?.length || 0} 个主域</span>
                </div>
                <div className="san-legend">
                  <span><i className="san-dot own" />本校主域</span>
                  <span><i className="san-dot wild" />通配符条目</span>
                  <span><i className="san-dot ext" />外域 SAN（{detail.external_san_count}）</span>
                </div>
                {sans.length === 0 ? (
                  <p className="dsec-empty">该证书未包含 SAN 扩展，主机名匹配回退到主体 CN（{detail.subject_cn}）。</p>
                ) : (
                  <div className="san-chips">
                    {visibleSans.map((s) => {
                      const cls = extSet.has(s) ? 'ext' : s.startsWith('*.') ? 'wild' : 'own';
                      return (
                        <span key={s} className={`san-chip ${cls}`} title={cls === 'ext' ? '该 SAN 属于其他主域' : ''}>
                          {s}
                        </span>
                      );
                    })}
                    {sans.length > 16 && (
                      <button className="san-more" onClick={() => setShowAllSans((v) => !v)}>
                        {showAllSans ? '收起' : `展开全部 ${sans.length} 个`}
                      </button>
                    )}
                  </div>
                )}
                {detail.external_bases?.length > 0 && (
                  <div className="ext-bases">
                    <span>涉及的其他主域</span>
                    <div>
                      {detail.external_bases.map((b: string) => <i key={b}>{b}</i>)}
                    </div>
                  </div>
                )}
                <p className="dsec-note">
                  主域按 <code>{detail.base_domain}</code> 计算；{detail.shared_san
                    ? `证书共覆盖 ${detail.san_bases.length} 个主域，其中 ${detail.external_san_count} 个 SAN 不属于本校主域。`
                    : '该证书的全部 SAN 均落在本校主域内。'}
                </p>
              </section>

              {/* 证书字段 */}
              <section className="dsec">
                <div className="dsec-head">
                  <h3>证书字段</h3>
                  <span>来自叶证书原始解析</span>
                </div>
                <div className="kv-grid">
                  <Field label="签发机构（规范）" value={detail.provider} />
                  <Field label="验证级别" value={detail.validation} />
                  <Field label="证书性质" value={CERT_TYPE_LABEL[detail.cert_type]} />
                  <Field label="主体 CN" value={detail.subject_cn} mono />
                  <Field label="主体 O" value={detail.subject_o} />
                  <Field label="签发者 C" value={detail.issuer_c} />
                  <Field label="签发者 O" value={detail.issuer_o} />
                  <Field label="签发者 CN" value={detail.issuer_cn} mono />
                  <Field label="签名算法" value={detail.sig_alg} />
                  <Field label="公钥" value={`${detail.key_type} ${detail.key_bits ?? ''}`} mono />
                  <Field label="TLS 协议 / 套件" value={`${detail.tls_version || '—'} · ${detail.cipher || '—'}`} mono full />
                  <Field label="ALPN" value={detail.alpn || '未协商'} mono />
                  <Field label="解析 IP" value={detail.ip} mono />
                  <Field label="证书链长度" value={`${detail.chain_len} 张（含叶证书）`} />
                  <Field label="序列号" value={detail.serial} mono full breakAll />
                </div>
              </section>

              {/* 证书链 */}
              {chain.length > 0 && (
                <section className="dsec">
                  <div className="dsec-head">
                    <h3>服务器下发的证书链</h3>
                    <span>{chain.length} 张 · 叶证书 → 根</span>
                  </div>
                  <div className="chain-list">
                    {chain.map((c: any) => (
                      <div className="chain-item" key={c.index}>
                        <div className="chain-rail">
                          <span className={`chain-dot ${c.is_leaf ? 'leaf' : c.self_signed ? 'root' : 'mid'}`}>{c.index}</span>
                          {c.index < chain.length - 1 && <i className="chain-line" />}
                        </div>
                        <div className="chain-body">
                          <div className="chain-top">
                            <b>{c.is_leaf ? '叶证书' : c.self_signed ? '根证书' : '中间证书'}</b>
                            <span className="mono">{c.not_before ? fmtDate(c.not_before) : ''} — {c.not_after ? fmtDate(c.not_after) : ''}</span>
                          </div>
                          <div className="chain-subject mono">{c.subject_cn || c.subject}</div>
                          <div className="chain-issuer">签发者：{c.issuer_cn || c.issuer}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="dsec-note">
                    仅展示服务器实际下发的链；根证书通常由客户端本地信任库持有，因此链长度 2–3 张均属正常。
                  </p>
                </section>
              )}

              {/* 观测历史 */}
              <section className="dsec">
                <div className="dsec-head">
                  <h3>观测记录</h3>
                  <span>{detail.history?.length || 0} 次扫描</span>
                </div>
                <div className="history-list">
                  {(detail.history || []).map((h: any) => (
                    <div className="history-row" key={h.scan_id}>
                      <span className="history-scan">#{h.scan_id}</span>
                      <span>{fmtDateTime(h.finished_at)}</span>
                      <span>{h.provider || '—'} · {h.cert_type ? CERT_TYPE_LABEL[h.cert_type] : '—'} · {h.validation || '—'}</span>
                      <span className={`days-pill tone-${daysTone(h.days_left)}`}>{daysText(h.days_left)}</span>
                    </div>
                  ))}
                </div>
                {(detail.history?.length || 0) <= 1 && (
                  <p className="dsec-note">这是该高校的首次观测记录；再次执行扫描后，这里会累积有效期、签发机构与信任状态的历史变化。</p>
                )}
              </section>
            </>
          )}

          {detail && !ok && (
            <div className="failed-detail">
              <div className="failed-icon"><AlertTriangle size={26} /></div>
              <h3>未能获取该高校的证书</h3>
              <p className="failed-reason">{detail.error || 'TLS 握手失败'}</p>
              <p className="dsec-note">
                扫描器优先尝试 <code>www.{detail.domain}</code>，不可达时回退裸域，并自动重试一次。
                若为 DNS 解析失败或连接超时，可能是站点仅限特定网络访问、临时不可达或域名已变更。
              </p>
              <div className="kv-grid">
                <Field label="计划探测域名" value={detail.domain} mono />
                <Field label="所属地区 / 层次" value={`${detail.province} · ${detail.tier}`} />
                <Field label="最近扫描时间" value={fmtDateTime(detail.scanned_at)} />
              </div>
            </div>
          )}
        </div>

        {detail && (
          <div className="drawer-foot">
            <a className="btn btn-dark btn-sm" href={detail.homepage} target="_blank" rel="noreferrer">
              访问官网 <ExternalLink size={14} />
            </a>
            <a className="btn btn-ghost btn-sm" href={`https://${detail.scanned_host || detail.domain}`} target="_blank" rel="noreferrer">
              实际探测地址 <ArrowUpRight size={14} />
            </a>
            <span className="drawer-foot-note">数据采集于 {fmtDateTime(detail.scanned_at)}</span>
          </div>
        )}
      </aside>
    </div>
  );
}
