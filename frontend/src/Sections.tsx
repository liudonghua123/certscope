import { memo, useMemo } from 'react';
import {
  ArrowRight, ArrowUpRight, BadgeCheck, CircleAlert, Clock3, Globe2, Layers3, Network, ShieldAlert, ShieldCheck,
} from 'lucide-react';
import EChart from './EChart';
import {
  expiryBarsOption, keyDonutOption, providerBarsOption, provinceBarsOption, sanDistOption,
  tierBarsOption, tlsDonutOption, validationDonutOption,
} from './charts';
import {
  CERT_TYPE_LABEL, COLOR, TRUST_LABEL, VALIDATION_COLOR, daysText, daysTone, fmtDate, fmtInt, fmtPct,
} from './format';

type Explore = (filters: Record<string, any>) => void;

function SectionHead({ num, zh, en, desc }: { num: string; zh: string; en: string; desc: string }) {
  return (
    <div className="section-head">
      <div className="section-num">{num}</div>
      <div className="section-titles">
        <div className="section-en">{en}</div>
        <h2>{zh}</h2>
      </div>
      <p className="section-desc">{desc}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ 01 */

export const EcosystemSection = memo(function EcosystemSection({
  overview, insights, onExplore,
}: { overview: any; insights: any; onExplore: Explore }) {
  const k = overview.kpis;
  const validation = overview.validation;
  const tiers = overview.tiers;
  const valOpt = useMemo(() => validationDonutOption(validation, k), [validation, k]);
  const tierOpt = useMemo(() => tierBarsOption(tiers), [tiers]);
  const tierList = useMemo(() => tiers.filter((t: any) => t.total > 0), [tiers]);
  const tierInsight = insights.cards.find((c: any) => c.id === 'tier');
  const freeProviders = overview.providers.filter((p: any) => p.is_free && p.cert_type === 'free');
  const valRows = validation.filter((v: any) => v.count > 0 && v.key !== '自签名');
  const valText: Record<string, string> = { DV: 'DV 域名验证', OV: 'OV 组织验证', EV: 'EV 扩展验证' };

  return (
    <section id="ecosystem" className="section">
      <SectionHead
        num="01" zh="证书生态" en="CERTIFICATE LANDSCAPE"
        desc="商业还是免费、DV 还是 OV/EV —— 以及不同层次高校在证书选择上的分化。"
      />
      <div className="grid-12 gap-lg">
        <div className="col-5 stack">
          <div className="panel">
            <div className="panel-head">
              <h3>验证级别构成</h3>
              <span className="panel-hint">叶证书主体与策略 OID 推断</span>
            </div>
            <EChart option={valOpt} height={272} ariaLabel="验证级别环形图" />
            <div className="legend-list">
              {valRows.map((v: any) => (
                <div className="legend-row" key={v.key}>
                  <i className="swatch" style={{ background: VALIDATION_COLOR[v.key] }} />
                  <span className="legend-name">{valText[v.key] || v.label}</span>
                  <b>{v.count}</b>
                  <em>{fmtPct(v.share)}</em>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>商业与免费</h3>
              <span className="panel-hint">按签发机构性质归类</span>
            </div>
            <div className="split-bar large">
              <div className="seg commercial" style={{ width: `${Math.max(k.commercial_rate, 7)}%` }}>
                <span>{fmtPct(k.commercial_rate)}</span>
              </div>
              <div className="seg free" style={{ width: `${Math.max(k.free_rate, 7)}%` }}>
                <span>{fmtPct(k.free_rate)}</span>
              </div>
            </div>
            <div className="split-rows">
              <div><i className="swatch" style={{ background: COLOR.verm }} />商业证书<b>{fmtInt(k.commercial)}</b></div>
              <div><i className="swatch" style={{ background: COLOR.green }} />免费证书<b>{fmtInt(k.free)}</b></div>
              <div><i className="swatch" style={{ background: COLOR.amber }} />其他 / 自签名<b>{fmtInt(k.other + k.self_signed)}</b></div>
            </div>
            <p className="panel-note">
              {k.free} 张免费证书来自 {freeProviders.map((p: any) => `${p.provider} ${p.count} 张`).join('、')}。
              其余 {k.commercial} 张均由商业 CA 签发；本次未发现自签名或无法归类的证书。
            </p>
          </div>
        </div>

        <div className="col-7">
          <div className="panel panel-tall">
            <div className="panel-head">
              <h3>不同层次高校的证书选择</h3>
              <div className="mini-legend">
                <span><i style={{ background: COLOR.verm }} />商业证书</span>
                <span><i style={{ background: COLOR.green }} />免费证书</span>
              </div>
            </div>
            <EChart
              option={tierOpt} height={356} ariaLabel="各层次高校商业与免费证书构成"
              onClick={(p: any) => {
                const t = tierList[p.dataIndex];
                if (t) onExplore({ tier: t.key });
              }}
            />
            <div className="tier-strip">
              {tierList.slice(0, 4).map((t: any) => (
                <div className="tier-cell" key={t.key} onClick={() => onExplore({ tier: t.key })} role="button" tabIndex={0}>
                  <span className="tier-cell-label">{t.key === '其他本科' ? '其他本科' : `${t.key} 高校`}</span>
                  <b>{fmtPct(t.commercial_rate)}</b>
                  <em>商业证书占比 · {t.ok} 所</em>
                </div>
              ))}
            </div>
            {tierInsight && (
              <div className="callout">
                <BadgeCheck size={18} />
                <p>{tierInsight.body}</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
});

/* ------------------------------------------------------------------ 02 */

export const ProviderSection = memo(function ProviderSection({
  overview, insights, onExplore,
}: { overview: any; insights: any; onExplore: Explore }) {
  const providers = overview.providers;
  const chartOpt = useMemo(() => providerBarsOption(overview.provider_top), [overview.provider_top]);
  const top = providers.slice(0, 5);
  const topCount = top[0]?.count || 1;
  const provInsight = insights.cards.find((c: any) => c.id === 'provider');
  const chinese = providers.filter((p: any) => p.is_chinese).reduce((s: number, p: any) => s + p.count, 0);
  const freeCount = providers.filter((p: any) => p.cert_type === 'free').reduce((s: number, p: any) => s + p.count, 0);
  const totalCount = providers.reduce((s: number, p: any) => s + p.count, 0);
  const foreign = totalCount - chinese - freeCount;

  return (
    <section id="providers" className="section">
      <SectionHead
        num="02" zh="签发机构图谱" en="WHO ISSUES THE CERTIFICATES"
        desc="谁在为中国高校签发证书？按证书品牌统计 TOP 12，并区分国产、外资与免费 CA。"
      />
      <div className="grid-12 gap-lg">
        <div className="col-7">
          <div className="panel panel-tall">
            <div className="panel-head">
              <h3>高校数量 TOP 12 签发机构</h3>
              <div className="mini-legend">
                <span><i style={{ background: COLOR.verm }} />国产商业 CA</span>
                <span><i style={{ background: COLOR.pine }} />外资商业 CA</span>
                <span><i style={{ background: COLOR.green }} />免费 CA</span>
              </div>
            </div>
            <EChart
              option={chartOpt} height={392} ariaLabel="签发机构排名"
              onClick={(p: any) => {
                const name = p?.data?.raw?.provider;
                if (name) onExplore({ provider: name });
              }}
            />
            <p className="panel-note">
              共识别 {providers.length} 个签发品牌；点击任意柱条可跳转到该机构服务的高校名录。
              其中国产商业 CA 合计 {chinese} 所、外资商业 CA 合计 {foreign} 所、免费 CA 合计 {freeCount} 所。
            </p>
          </div>
        </div>

        <div className="col-5">
          <div className="panel panel-tall leaderboard-panel">
            <div className="panel-head">
              <h3>机构榜 · TOP 5</h3>
              <span className="panel-hint">按有效样本数</span>
            </div>
            <div className="leader-list">
              {top.map((p: any, i: number) => (
                <button className="leader-row" key={p.provider} onClick={() => onExplore({ provider: p.provider })}>
                  <span className="leader-rank">{String(i + 1).padStart(2, '0')}</span>
                  <span className="leader-body">
                    <span className="leader-name">
                      {p.provider}
                      <i className={`tag ${p.is_free ? 'tag-free' : p.is_chinese ? 'tag-cn' : 'tag-foreign'}`}>
                        {p.is_free ? '免费 CA' : p.is_chinese ? '国产' : '外资'}
                      </i>
                    </span>
                    <span className="leader-bar">
                      <i style={{ width: `${(p.count / topCount) * 100}%`, background: p.is_free ? COLOR.green : p.is_chinese ? COLOR.verm : COLOR.pine }} />
                    </span>
                    <span className="leader-meta">
                      OV/EV {p.ov_ev} · DV {p.dv} · 平均剩余 {p.avg_days_left ?? '—'} 天
                    </span>
                  </span>
                  <span className="leader-num">
                    <b>{p.count}</b>
                    <em>{fmtPct(p.share)}</em>
                  </span>
                </button>
              ))}
            </div>
            {provInsight && (
              <div className="callout callout-verm">
                <Layers3 size={18} />
                <p>{provInsight.body}</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
});

/* ------------------------------------------------------------------ 03 */

export const ExpirySection = memo(function ExpirySection({
  overview, insights, onExplore, onOpenDetail,
}: { overview: any; insights: any; onExplore: Explore; onOpenDetail: (id: number) => void }) {
  const k = overview.kpis;
  const chartOpt = useMemo(() => expiryBarsOption(overview.expiry), [overview.expiry]);
  const watch = insights.watchlist.slice(0, 7);

  return (
    <section id="expiry" className="section">
      <SectionHead
        num="03" zh="到期雷达" en="EXPIRY RADAR"
        desc="公开 TLS 证书有效期不断缩短，到期管理已成为官网运维的日常。谁正在进入续期窗口？"
      />
      <div className="grid-12 gap-lg">
        <div className="col-7">
          <div className="panel panel-tall">
            <div className="panel-head">
              <h3>证书剩余有效期分布</h3>
              <div className="mini-legend">
                <span><i style={{ background: COLOR.vermDeep }} />已过期</span>
                <span><i style={{ background: COLOR.verm }} />30 天内</span>
                <span><i style={{ background: COLOR.amber }} />31–90 天</span>
                <span><i style={{ background: COLOR.pine }} />90 天以上</span>
              </div>
            </div>
            <EChart
              option={chartOpt} height={300} ariaLabel="证书到期时间分布"
              onClick={(p: any) => {
                const key = p?.data?.key;
                if (key === '已过期') onExplore({ flag: 'expired', sort: 'days_left', order: 'asc' });
                else if (key === '30天内') onExplore({ flag: 'expiring30', sort: 'days_left', order: 'asc' });
                else onExplore({ sort: 'days_left', order: 'asc' });
              }}
            />
            <div className="stat-strip">
              <div><span>已过期</span><b className="danger">{k.expired}</b></div>
              <div><span>30 天内到期</span><b className="danger">{k.expiring30}</b></div>
              <div><span>31–90 天到期</span><b>{overview.expiry.find((e: any) => e.key === '31–90天')?.count ?? 0}</b></div>
              <div><span>90 天内合计</span><b>{k.expiring90 + k.expired}</b></div>
              <div><span>平均剩余</span><b>{fmtInt(k.avg_days_left)} <small>天</small></b></div>
            </div>
            <p className="panel-note">
              剩余天数按扫描完成时刻计算：<code>floor((notAfter − scanTime) / 86400)</code>。
              当前公开信任证书的最长有效期已被压缩至 200 天左右；本次样本中剩余超过 365 天的证书数为
              {' '}{overview.expiry.find((e: any) => e.key === '365天以上')?.count ?? 0}。
            </p>
          </div>
        </div>

        <div className="col-5">
          <div className="panel panel-tall watch-panel">
            <div className="panel-head">
              <h3>最需要关注的证书</h3>
              <span className="panel-hint">按剩余天数升序</span>
            </div>
            <div className="watch-list">
              {watch.map((w: any, i: number) => (
                <button className="watch-row" key={w.id} onClick={() => onOpenDetail(w.id)}>
                  <span className="watch-rank">{String(i + 1).padStart(2, '0')}</span>
                  <span className="watch-body">
                    <span className="watch-name">{w.name}</span>
                    <span className="watch-meta">
                      {w.provider} · {CERT_TYPE_LABEL[w.cert_type]} · {w.validation}
                    </span>
                    <span className="watch-date">到期 {fmtDate(w.valid_to)} · {w.scanned_host || w.domain}</span>
                  </span>
                  <span className={`days-pill tone-${daysTone(w.days_left)}`}>{daysText(w.days_left)}</span>
                </button>
              ))}
            </div>
            <div className="panel-foot">
              <button className="text-link" onClick={() => onExplore({ flag: 'expiring30', sort: 'days_left', order: 'asc' })}>
                查看全部 30 天内到期的证书 <ArrowRight size={15} />
              </button>
              <span className="foot-note">点击任意一行查看证书详情</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
});

/* ------------------------------------------------------------------ 04 */

export const SanSection = memo(function SanSection({
  overview, sans, insights, onExplore, onOpenDetail,
}: { overview: any; sans: any; insights: any; onExplore: Explore; onOpenDetail: (id: number) => void }) {
  const k = overview.kpis;
  const sanOpt = useMemo(() => sanDistOption(overview.san_dist), [overview.san_dist]);
  const cases = sans.shared_cases.slice(0, 4);
  const largest = sans.largest.slice(0, 5);
  const scopes = sans.wildcard_scopes;
  const scopeColors = [COLOR.pine, COLOR.pineSoft, COLOR.verm];
  const totalScope = scopes.reduce((s: number, x: any) => s + x.count, 0) || 1;

  return (
    <section id="san" className="section">
      <SectionHead
        num="04" zh="SAN 图谱" en="SUBJECT ALTERNATIVE NAMES"
        desc="一张证书能替多少域名背书？通配符几乎成了高校官网的标配，而少数证书的 SAN 已经跨出了本校主域。"
      />
      <div className="san-stats">
        <div><span>平均 SAN 数</span><b>{sans.kpi.avg_san}</b><em>中位数 {sans.kpi.median_san}</em></div>
        <div><span>通配符证书</span><b>{sans.kpi.wildcard}</b><em>使用率 {fmtPct(sans.kpi.wildcard_rate)}</em></div>
        <div><span>SAN 跨主域</span><b>{sans.kpi.shared}</b><em>占比 {fmtPct(sans.kpi.shared_rate)}</em></div>
        <div><span>单证最多 SAN</span><b>{sans.kpi.max_san}</b><em>≥4 个 SAN 的证书 {k.multi_san} 张</em></div>
      </div>

      <div className="grid-12 gap-lg">
        <div className="col-5 stack">
          <div className="panel">
            <div className="panel-head">
              <h3>单证 SAN 数量分布</h3>
              <span className="panel-hint">按高校数 · 单位：个</span>
            </div>
            <EChart option={sanOpt} height={262} ariaLabel="SAN 数量分布" />
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>通配符的三种半径</h3>
              <span className="panel-hint">按通配符条目计</span>
            </div>
            <div className="scope-bar">
              {scopes.map((s: any, i: number) => (
                <i key={s.key} style={{ width: `${Math.max(3, (s.count / totalScope) * 100)}%`, background: scopeColors[i % 3] }} />
              ))}
            </div>
            <div className="scope-rows">
              {scopes.map((s: any, i: number) => (
                <div key={s.key}>
                  <i className="swatch" style={{ background: scopeColors[i % 3] }} />
                  <span>{s.key}</span>
                  <b>{s.count}</b>
                  <em>{fmtPct(s.share)}</em>
                </div>
              ))}
            </div>
            <p className="panel-note">
              绝大多数通配符只覆盖本校主域（如 <code>*.pku.edu.cn</code>）；也有 {scopes[1]?.count ?? 0} 条用于
              指定二级子域，{scopes[2]?.count ?? 0} 条甚至指向了其他主域。
            </p>
          </div>
        </div>

        <div className="col-7">
          <div className="panel panel-tall">
            <div className="panel-head">
              <h3>跨主域 SAN 案例</h3>
              <span className="panel-hint">证书中的域名超出了本校主域</span>
            </div>
            <div className="san-cases">
              {cases.map((c: any, i: number) => (
                <button className="san-case" key={c.id} onClick={() => onOpenDetail(c.id)}>
                  <span className="san-case-rank">{String(i + 1).padStart(2, '0')}</span>
                  <span className="san-case-body">
                    <span className="san-case-top">
                      <b>{c.name}</b>
                      <span className="san-case-provider">{c.provider} · {CERT_TYPE_LABEL[c.cert_type]} · {c.validation}</span>
                      <span className="san-case-count">共 {c.san_count} 个 SAN</span>
                    </span>
                    <span className="san-case-bases">
                      {c.external_bases.slice(0, 6).map((b: string) => (
                        <i className="ext-chip" key={b}>{b}</i>
                      ))}
                      {c.external_bases.length > 6 && <i className="ext-chip more">+{c.external_bases.length - 6}</i>}
                    </span>
                  </span>
                  <ArrowUpRight size={17} className="san-case-arrow" />
                </button>
              ))}
            </div>

            <div className="panel-subhead">
              <h4>单证 SAN 最多的证书</h4>
              <span>点击查看完整 SAN 列表</span>
            </div>
            <div className="largest-list">
              {largest.map((l: any) => (
                <button className="largest-row" key={l.id} onClick={() => onOpenDetail(l.id)}>
                  <span className="largest-name">{l.name}</span>
                  <span className="largest-provider">{l.provider}</span>
                  <span className="largest-san">{l.san_count} <small>SAN</small></span>
                </button>
              ))}
            </div>

            <div className="panel-foot">
              <button className="text-link" onClick={() => onExplore({ flag: 'shared_san' })}>
                筛选全部跨主域证书（{k.shared_san} 所） <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
});

/* ------------------------------------------------------------------ 05 */

export const TrustSection = memo(function TrustSection({
  overview, onExplore,
}: { overview: any; onExplore: Explore }) {
  const k = overview.kpis;
  const tlsOpt = useMemo(() => tlsDonutOption(k), [k]);
  const keyOpt = useMemo(() => keyDonutOption(k), [k]);
  const passed = k.ok - k.untrusted;
  const rows = [
    { label: '信任链校验通过', value: passed, tone: 'ok', flag: '', hint: 'certifi 根库完整校验成功' },
    { label: '证书链不完整', value: k.trust_incomplete_chain, tone: 'warn', flag: 'untrusted', hint: '服务器未下发中间证书' },
    { label: '校验握手失败', value: k.trust_handshake_failed, tone: 'warn', flag: 'untrusted', hint: '协议或加密套件过旧' },
    { label: '主机名不匹配', value: k.trust_mismatch, tone: 'bad', flag: 'hostname_mismatch', hint: '证书未覆盖实际访问域名' },
    { label: '弱密钥 / SHA-1 签名', value: k.weak, tone: 'warn', flag: 'weak', hint: 'RSA < 2048 或 SHA-1' },
  ];

  return (
    <section id="trust" className="section">
      <SectionHead
        num="05" zh="信任与协议" en="TRUST & PROTOCOL HEALTH"
        desc="除了“有没有证书”，还要看证书能否被完整验证、是否匹配主机名，以及握手协议是否跟上了 TLS 1.3。"
      />
      <div className="trust-grid">
        <div className="panel">
          <div className="panel-head">
            <h3>TLS 协议支持</h3>
            <span className="panel-hint">{k.tls13} / {k.ok} 支持 TLS 1.3</span>
          </div>
          <EChart option={tlsOpt} height={250} ariaLabel="TLS 1.3 支持率" />
          <div className="legend-list">
            <div className="legend-row"><i className="swatch" style={{ background: COLOR.pine }} /><span className="legend-name">支持 TLS 1.3</span><b>{k.tls13}</b><em>{fmtPct(k.tls13_rate)}</em></div>
            <div className="legend-row"><i className="swatch" style={{ background: COLOR.amber }} /><span className="legend-name">仅 TLS 1.2 及以下</span><b>{k.ok - k.tls13}</b><em>{fmtPct(100 - k.tls13_rate)}</em></div>
          </div>
          <p className="panel-note">通过单独发起 TLS 1.3-only 握手确认；协商成功即视为支持，与证书品牌无关。</p>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h3>公钥算法</h3>
            <span className="panel-hint">RSA 仍是绝对主力</span>
          </div>
          <EChart option={keyOpt} height={250} ariaLabel="公钥算法构成" />
          <div className="legend-list">
            <div className="legend-row"><i className="swatch" style={{ background: COLOR.sky }} /><span className="legend-name">RSA 公钥</span><b>{k.ok - k.ecdsa}</b><em>{fmtPct(100 - k.ecdsa_rate)}</em></div>
            <div className="legend-row"><i className="swatch" style={{ background: COLOR.verm }} /><span className="legend-name">ECC / EdDSA 公钥</span><b>{k.ecdsa}</b><em>{fmtPct(k.ecdsa_rate)}</em></div>
          </div>
          <p className="panel-note">ECDSA / Ed25519 证书更轻量、握手更快，但在高校官网中仍是少数派；未发现 RSA 低于 2048 位的弱密钥。</p>
        </div>

        <div className="panel">
          <div className="panel-head">
            <h3>信任链体检</h3>
            <span className="panel-hint">certifi 根库 · 完整链校验</span>
          </div>
          <div className="trust-list">
            {rows.map((r) => (
              <button
                key={r.label}
                className={`trust-row tone-${r.tone}`}
                disabled={!r.flag}
                onClick={() => r.flag && onExplore({ flag: r.flag })}
                title={r.hint}
              >
                <span className="trust-icon">
                  {r.tone === 'ok' ? <ShieldCheck size={17} /> : r.tone === 'bad' ? <ShieldAlert size={17} /> : <CircleAlert size={17} />}
                </span>
                <span className="trust-body">
                  <span className="trust-top"><span>{r.label}</span><b>{r.value}</b></span>
                  <span className="trust-bar"><i style={{ width: `${Math.max(1.5, (r.value / k.ok) * 100)}%` }} /></span>
                  <span className="trust-hint">{r.hint}</span>
                </span>
              </button>
            ))}
          </div>
          <p className="panel-note">
            {k.untrusted} 所高校未通过完整链校验（{fmtPct((k.untrusted / k.ok) * 100)}），其中 {k.trust_incomplete_chain} 所仅因服务器未下发中间证书。
            这类问题在浏览器里可能被缓存或 AIA 补链掩盖，但对移动端与命令行客户端并不友好。
          </p>
        </div>
      </div>
    </section>
  );
});

/* ------------------------------------------------------------------ 06 */

export const ProvinceSection = memo(function ProvinceSection({
  overview, insights, onExplore,
}: { overview: any; insights: any; onExplore: Explore }) {
  const provOpt = useMemo(() => provinceBarsOption(overview.provinces), [overview.provinces]);
  const sorted = [...overview.provinces].sort((a, b) => b.ok - a.ok);
  const chartList = sorted.slice(0, 14);
  const reg = overview.regions;
  const notes: string[] = insights.notes || [];

  const regionRows = [
    { key: 'mainland', label: '内地高校', data: reg.mainland },
    { key: 'hmt', label: '港澳台高校', data: reg.hmt },
  ];

  return (
    <section id="provinces" className="section">
      <SectionHead
        num="06" zh="地域观察" en="REGIONAL VIEW"
        desc="不画地图，用排序与构成看地域差异：样本大省谁更偏爱商业证书，港澳台高校又呈现出怎样的不同？"
      />
      <div className="grid-12 gap-lg">
        <div className="col-7">
          <div className="panel panel-tall">
            <div className="panel-head">
              <h3>有效样本最多的 14 个地区</h3>
              <div className="mini-legend">
                <span><i style={{ background: COLOR.verm }} />商业证书</span>
                <span><i style={{ background: COLOR.green }} />免费证书</span>
              </div>
            </div>
            <EChart
              option={provOpt} height={408} ariaLabel="各地区高校证书构成"
              onClick={(p: any) => {
                const name = p?.data?.province || p?.name;
                if (name) onExplore({ province: name });
              }}
            />
            <p className="panel-note">按有效样本数排序；点击柱条可筛选该地区高校。完整 34 个省级行政区数据可在名录中逐级筛选。</p>
          </div>
        </div>

        <div className="col-5 stack">
          <div className="panel">
            <div className="panel-head">
              <h3>内地 vs 港澳台</h3>
              <span className="panel-hint">商业 / 免费构成</span>
            </div>
            <div className="region-rows">
              {regionRows.map((r) => {
                const d = r.data;
                return (
                  <div className="region-row" key={r.key}>
                    <div className="region-top">
                      <span className="region-name">{r.label}</span>
                      <span className="region-meta">{d.ok} 所有效样本 · 商业 {fmtPct(d.commercial_rate)} · 免费 {fmtPct(d.free_rate)}</span>
                    </div>
                    <div className="split-bar">
                      <div className="seg commercial" style={{ width: `${Math.max(d.commercial_rate, 5)}%` }} />
                      <div className="seg free" style={{ width: `${Math.max(d.free_rate, 5)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="panel-note">
              港澳台高校的免费证书占比与内地高校差异明显；内地高校则高度集中于商业证书。
            </p>
            <button className="text-link" onClick={() => onExplore({ tier: '港澳台' })}>
              查看港澳台高校 <ArrowRight size={15} />
            </button>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>地域速记</h3>
              <span className="panel-hint">{overview.provinces.length} 个省级行政区</span>
            </div>
            <ul className="memo-list">
              {notes.map((n, i) => (
                <li key={i}><span>{String(i + 1).padStart(2, '0')}</span><p>{n}</p></li>
              ))}
              <li><span>04</span><p>样本最多的地区：{chartList.slice(0, 3).map((p: any) => `${p.key} ${p.ok} 所`).join('、')}</p></li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
});
