import { ArrowDown, RefreshCw, ShieldCheck } from 'lucide-react';
import { durationText, fmtDateTime, fmtInt, fmtPct } from './format';

type Props = {
  meta: any;
  overview: any;
  insights: any;
  onRescan: () => void;
  scanRunning: boolean;
  /** 线上只读快照（Cloudflare 部署） */
  readonly?: boolean;
  /** 时间机器：正在回放的历史日期，空串表示最新 */
  snapshotDate?: string;
  snapshotCount?: number;
};

export default function Masthead({ meta, overview, insights, onRescan, scanRunning, readonly = false, snapshotDate = '', snapshotCount = 0 }: Props) {
  const k = overview.kpis;
  const scan = overview.scan;
  const freeTop = overview.providers.find((p: any) => p.is_free);
  const issue = String(scan.id).padStart(3, '0');

  const kpis = [
    {
      label: '有效样本',
      value: fmtInt(k.ok),
      unit: '所',
      note: `计划样本 ${fmtInt(k.total)} 所 · 成功率 ${fmtPct(100 - k.fail_rate)}`,
      tone: 'ink',
    },
    {
      label: '商业证书占比',
      value: fmtPct(k.commercial_rate),
      unit: '',
      note: `${fmtInt(k.commercial)} 张 · OV/EV ${fmtInt(k.ov_ev)} 张`,
      tone: 'verm',
    },
    {
      label: '免费证书占比',
      value: fmtPct(k.free_rate),
      unit: '',
      note: `${fmtInt(k.free)} 张${freeTop ? ` · ${freeTop.provider} ${freeTop.count} 张` : ''}`,
      tone: 'green',
    },
    {
      label: '通配符使用率',
      value: fmtPct(k.wildcard_rate),
      unit: '',
      note: `${fmtInt(k.wildcard)} 张 · 平均每证 ${k.avg_san} 个 SAN`,
      tone: 'ink',
    },
    {
      label: '平均剩余有效期',
      value: fmtInt(k.avg_days_left),
      unit: '天',
      note: `中位数 ${fmtInt(k.median_days_left)} 天 · 有效期均值 ${fmtInt(k.avg_validity_days)} 天`,
      tone: 'sky',
    },
    {
      label: '续期警戒',
      value: fmtInt(k.expiring30 + k.expired),
      unit: '所',
      note: `已过期 ${k.expired} 所 · 30 天内到期 ${k.expiring30} 所`,
      tone: 'alert',
    },
  ];

  const commW = k.commercial_rate;
  const freeW = k.free_rate;

  return (
    <header className="masthead" id="top">
      <div className="masthead-grid">
        <div className="masthead-main">
          <div className="eyebrow">
            <span className="eyebrow-dot" />
            CERTIFICATE OBSERVATORY <span className="sep">/</span> 中国高校官网 TLS 证书观测
          </div>
          <h1 className="masthead-title" aria-label="中国高校官网证书观测台">
            <span className="title-kicker">中国高校官网</span>
            <span className="title-main">证书观测台</span>
          </h1>
          <p className="masthead-lead">
            我们对 {fmtInt(k.total)} 所高校的官网首页逐一发起真实的 TLS 握手，读取每一张证书——
            它由谁签发、何时到期、验证了什么身份、又替哪些域名兜底。以下是一份关于中国高校
            HTTPS 信任基础设施的{readonly ? '观测切片（线上为发布时刻的只读快照）。' : '实时切片。'}
            {snapshotDate && <> 当前正通过「时间机器」回放 <b>{snapshotDate}</b> 的快照（共 {snapshotCount} 天可回溯）。</>}
          </p>
          <div className="masthead-actions">
            <a className="btn btn-dark" href="#directory">
              浏览高校名录 <ArrowDown size={15} strokeWidth={2.2} />
            </a>
            <button className="btn btn-ghost" onClick={onRescan} disabled={scanRunning}>
              {readonly ? <ShieldCheck size={15} /> : <RefreshCw size={15} className={scanRunning ? 'spin' : ''} />}
              {readonly ? '线上只读快照' : scanRunning ? '正在扫描…' : '重新实时扫描'}
            </button>
            <a className="btn btn-text" href="#methodology">
              口径说明
            </a>
          </div>
        </div>

        <aside className="masthead-aside" aria-label="本期信息">
          <div className="seal" aria-hidden="true">
            <span className="seal-inner">
              <span>证</span>
              <span>测</span>
            </span>
            <span className="seal-caption">CERT · SCOPE</span>
          </div>
          <dl className="issue-meta">
            <div>
              <dt>期号</dt>
              <dd>VOL. {issue}</dd>
            </div>
            <div>
              <dt>数据截止</dt>
              <dd>{fmtDateTime(scan.finished_at)}</dd>
            </div>
            <div>
              <dt>观测方式</dt>
              <dd>实时 TLS 握手</dd>
            </div>
            <div>
              <dt>扫描耗时</dt>
              <dd>{durationText(scan.duration_ms)}</dd>
            </div>
            <div>
              <dt>覆盖范围</dt>
              <dd>{meta.filters.provinces.length} 个省级行政区</dd>
            </div>
          </dl>
        </aside>
      </div>

      <div className="hero-mix" aria-label="商业与免费证书构成">
        <div className="hero-mix-head">
          <span className="hero-mix-title">证书性质构成</span>
          <span className="hero-mix-note">
            <ShieldCheck size={14} /> 基于 {fmtInt(k.ok)} 张有效叶证书
          </span>
        </div>
        <div className="hero-mix-bar" role="img" aria-label={`商业证书 ${commW}%，免费证书 ${freeW}%`}>
          <div className="hero-mix-seg commercial" style={{ width: `${commW}%` }}>
            <span>商业证书 · {fmtInt(k.commercial)} 张 · {fmtPct(k.commercial_rate)}</span>
          </div>
          <div className="hero-mix-seg free" style={{ width: `${freeW}%` }} />
        </div>
        <div className="hero-mix-legend">
          <span><i className="dot commercial" />商业证书 {fmtInt(k.commercial)} 张（{fmtPct(k.commercial_rate)}）</span>
          <span><i className="dot free" />免费证书 {fmtInt(k.free)} 张（{fmtPct(k.free_rate)}）</span>
          <span className="hero-mix-extra">其他 / 自签名 {fmtInt(k.other + k.self_signed)} 张</span>
        </div>
      </div>

      <div className="kpi-grid">
        {kpis.map((item) => (
          <div className={`kpi tone-${item.tone}`} key={item.label}>
            <div className="kpi-label">{item.label}</div>
            <div className="kpi-value">
              <span className="kpi-num">{item.value}</span>
              {item.unit && <span className="kpi-unit">{item.unit}</span>}
            </div>
            <div className="kpi-note">{item.note}</div>
          </div>
        ))}
      </div>
    </header>
  );
}
