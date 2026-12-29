import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowUp, CalendarClock, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import { api, setSnapshotDate, UniversityFilters } from './api';
import DetailDrawer from './DetailDrawer';
import Directory from './Directory';
import Findings from './Findings';
import Masthead from './Masthead';
import ScanOverlay from './ScanOverlay';
import {
  EcosystemSection, ExpirySection, ProviderSection, ProvinceSection, SanSection, TrustSection,
} from './Sections';
import { fmtDateTime, fmtInt } from './format';

type Phase = 'confirm' | 'running' | 'done' | 'error' | 'skipped';

const NAV = [
  { id: 'findings', label: '核心发现' },
  { id: 'ecosystem', label: '证书生态' },
  { id: 'providers', label: '签发机构' },
  { id: 'expiry', label: '到期雷达' },
  { id: 'san', label: 'SAN 图谱' },
  { id: 'trust', label: '信任协议' },
  { id: 'provinces', label: '地域观察' },
  { id: 'directory', label: '高校名录' },
];

export default function App() {
  const [meta, setMeta] = useState<any>(null);
  const [overview, setOverview] = useState<any>(null);
  const [insights, setInsights] = useState<any>(null);
  const [sans, setSans] = useState<any>(null);
  const [snapshots, setSnapshots] = useState<any>(null);
  /** 时间机器当前回放的日期；空串 = 最新一天 */
  const [dateKey, setDateKey] = useState('');
  const [dateLoading, setDateLoading] = useState(false);
  const [skippedInfo, setSkippedInfo] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState('');

  const [preset, setPreset] = useState<{ filters: Partial<UniversityFilters>; nonce: number }>({ filters: {}, nonce: 0 });
  const [detailId, setDetailId] = useState<number | null>(null);
  const [active, setActive] = useState('findings');

  const [status, setStatus] = useState<any>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('confirm');
  const [progress, setProgress] = useState<any>(null);
  const [scanError, setScanError] = useState('');
  const prevScanId = useRef<number | null>(null);
  const seenRunning = useRef(false);

  const loadAll = useCallback(async () => {
    const [m, o, i, s, sn] = await Promise.all([api.meta(), api.overview(), api.insights(), api.sans(), api.snapshots()]);
    if (o?.empty) throw new Error('数据库中尚无扫描结果，请先在后端执行一次扫描。');
    setMeta(m);
    setOverview(o);
    setInsights(i);
    setSans(s);
    setSnapshots(sn);
    setFatal('');
  }, []);

  const bootstrap = useCallback(async () => {
    setLoading(true);
    try {
      await loadAll();
    } catch (e: any) {
      setFatal(e?.message || '无法连接后端 API');
    } finally {
      setLoading(false);
    }
  }, [loadAll]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await loadAll();
      } catch (e: any) {
        if (alive) setFatal(e?.message || '无法连接后端 API');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    api
      .scanStatus()
      .then((s) => {
        if (!alive) return;
        setStatus(s);
        if (s.running) {
          seenRunning.current = true;
          setProgress(s);
          setPhase('running');
          setScanOpen(true);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [loadAll]);

  // 滚动高亮当前章节
  useEffect(() => {
    if (loading || fatal) return;
    const sections = NAV.map((n) => document.getElementById(n.id)).filter(Boolean) as HTMLElement[];
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setActive(entry.target.id);
        });
      },
      { rootMargin: '-28% 0px -62% 0px', threshold: 0 },
    );
    sections.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [loading, fatal]);

  const handleExplore = useCallback((filters: Record<string, any>) => {
    setPreset((p) => ({ filters, nonce: p.nonce + 1 }));
    window.requestAnimationFrame(() => {
      document.getElementById('directory')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const openDetail = useCallback((id: number) => setDetailId(id), []);
  const closeDetail = useCallback(() => setDetailId(null), []);

  /** 时间机器：切换观测日期，重新加载全部聚合数据并让名录按新日期重挂载。 */
  const changeDate = useCallback(async (date: string) => {
    if (dateLoading || date === dateKey) return;
    setDateLoading(true);
    setSnapshotDate(date);
    setDateKey(date);
    setDetailId(null);
    try {
      await loadAll();
    } catch (e: any) {
      setFatal(e?.message || '切换观测日期失败');
    } finally {
      setDateLoading(false);
    }
  }, [dateLoading, dateKey, loadAll]);

  const openRescan = () => {
    if (status?.running) {
      seenRunning.current = true;
      setProgress(status);
      setPhase('running');
      setScanOpen(true);
    } else {
      setScanError('');
      setPhase('confirm');
      setScanOpen(true);
    }
  };

  const beginScan = async (force = false) => {
    setScanError('');
    setSkippedInfo(null);
    prevScanId.current = status?.id ?? meta?.scan?.id ?? null;
    seenRunning.current = false;
    setProgress({
      id: prevScanId.current, done: 0, total: overview?.kpis?.total ?? meta?.total_universities ?? 0,
      succeeded: 0, failed: 0,
    });
    try {
      const res = await api.startScan(force);
      if (!res.started && res.skipped) {
        // 当天已有观测数据：默认不重复采集，用户可选择强制刷新
        setSkippedInfo(res);
        setPhase('skipped');
        return;
      }
      setPhase('running');
    } catch (e: any) {
      setScanError(e?.message || '启动扫描失败');
      setPhase('error');
    }
  };

  // 扫描进行中：轮询进度，完成后刷新全部数据
  useEffect(() => {
    if (!scanOpen || phase !== 'running') return;
    let cancelled = false;

    const tick = async () => {
      try {
        const s = await api.scanStatus();
        if (cancelled) return;
        setStatus(s);
        setProgress(s);
        if (s.running) {
          seenRunning.current = true;
          return;
        }
        const advanced = prevScanId.current !== null && s.id && s.id > prevScanId.current;
        if (seenRunning.current || advanced) {
          if (s.status === 'completed') {
            await loadAll();
            if (!cancelled) setPhase('done');
          } else if (s.status === 'failed' || s.status === 'interrupted') {
            setScanError(s.message || '扫描未能完成');
            setPhase('error');
          }
        }
      } catch {
        /* 网络抖动时继续轮询 */
      }
    };

    tick();
    const timer = window.setInterval(tick, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [scanOpen, phase, loadAll]);

  const closeScan = () => {
    if (phase === 'running') return;
    setScanOpen(false);
  };

  // ESC 关闭扫描弹窗（扫描进行中不可关闭）
  useEffect(() => {
    if (!scanOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && phase !== 'running') setScanOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scanOpen, phase]);

  const scanning = Boolean(status?.running) || phase === 'running';
  const readonly = status?.readonly === true;

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#top" aria-label="回到顶部">
            <span className="brand-mark">证</span>
            <span className="brand-text">
              <b>CertScope</b>
              <em>高校证书观测台</em>
            </span>
          </a>
          <nav className="topnav" aria-label="章节导航">
            {NAV.map((n) => (
              <a key={n.id} href={`#${n.id}`} className={active === n.id ? 'active' : ''}>
                {n.label}
              </a>
            ))}
          </nav>
          <div className="topbar-right">
            {snapshots && snapshots.count > 0 && (
              <div className={`time-machine${dateKey ? ' is-past' : ''}`} title="时间机器：按天回放历史观测快照（GMT+8 自然日）">
                <CalendarClock size={14} />
                <select
                  aria-label="观测日期"
                  value={dateKey || snapshots.latest}
                  onChange={(e) => changeDate(e.target.value === snapshots.latest ? '' : e.target.value)}
                  disabled={dateLoading}
                >
                  {snapshots.dates.map((s: any) => (
                    <option key={s.date} value={s.date}>
                      {s.date}{s.date === snapshots.today ? ' · 今天' : ''}
                    </option>
                  ))}
                </select>
                {dateKey && (
                  <button className="tm-latest" onClick={() => changeDate('')} disabled={dateLoading}>
                    回到最新
                  </button>
                )}
              </div>
            )}
            {overview && (
              <span className="live-tag" title="最近一次扫描完成时间">
                <i className={scanning ? 'pulse' : ''} />
                {dateKey
                  ? `历史快照 · ${dateKey}`
                  : scanning ? `扫描中 ${progress?.done ?? 0}/${progress?.total ?? ''}` : `数据截至 ${fmtDateTime(overview.scan.finished_at).slice(5)}`}
              </span>
            )}
            <button className="btn btn-sm btn-ink" onClick={openRescan} disabled={scanning}>
              {readonly ? <ShieldCheck size={14} /> : <RefreshCw size={14} className={scanning ? 'spin' : ''} />}
              {readonly ? '只读快照' : scanning ? '扫描中' : '重新扫描'}
            </button>
          </div>
        </div>
      </header>

      {loading && (
        <div className="splash">
          <div className="splash-mark">证</div>
          <div className="splash-title">CertScope</div>
          <div className="splash-sub">正在读取 {fmtInt(481)} 所高校的证书观测数据…</div>
          <div className="splash-bar"><i /></div>
        </div>
      )}

      {!loading && fatal && (
        <div className="fatal">
          <div className="fatal-card">
            <AlertTriangle size={28} />
            <h1>暂时读不到观测数据</h1>
            <p>{fatal}</p>
            <div className="fatal-tip">
              请确认后端服务已在 <code>http://127.0.0.1:8000</code> 启动。可在 <code>backend</code> 目录执行：
              <code className="block">python -m uvicorn app.main:app --host 127.0.0.1 --port 8000</code>
            </div>
            <button className="btn btn-dark" onClick={bootstrap}>
              <RotateCcw size={15} /> 重新加载
            </button>
          </div>
        </div>
      )}

      {!loading && !fatal && meta && overview && insights && sans && (
        <main className="page">
          <Masthead meta={meta} overview={overview} insights={insights} onRescan={openRescan} scanRunning={scanning} readonly={readonly} snapshotDate={dateKey} snapshotCount={snapshots?.count ?? 0} />
          <Findings insights={insights} onExplore={handleExplore} />
          <EcosystemSection overview={overview} insights={insights} onExplore={handleExplore} />
          <ProviderSection overview={overview} insights={insights} onExplore={handleExplore} />
          <ExpirySection overview={overview} insights={insights} onExplore={handleExplore} onOpenDetail={openDetail} />
          <SanSection overview={overview} sans={sans} insights={insights} onExplore={handleExplore} onOpenDetail={openDetail} />
          <TrustSection overview={overview} onExplore={handleExplore} />
          <ProvinceSection overview={overview} insights={insights} onExplore={handleExplore} />
          <Directory key={dateKey || 'latest'} meta={meta} preset={preset} onOpenDetail={openDetail} />

          <footer id="methodology" className="methodology">
            <div className="method-head">
              <div>
                <div className="band-kicker">METHODOLOGY & NOTES</div>
                <h2>口径与方法</h2>
              </div>
              <p>
                本页所有数字均来自对高校官网首页的真实 TLS 握手，不依赖第三方证书数据库。
                {readonly
                  ? '当前访问的是部署在 Cloudflare 上的只读快照：聚合结果在发布时刻由本地采集器一次算好，线上不执行扫描；重新采集请在本地运行 CLI 后重新发布。'
                  : '点击右上角“重新扫描”即可在数十秒后得到一份全新的观测切片。'}
                {dateKey && ` 当前正回放 ${dateKey} 的历史快照，所有指标均以那次扫描完成时刻为基准。`}
              </p>
            </div>
            <div className="method-grid">
              <div>
                <span>01</span>
                <h4>样本与探测目标</h4>
                <p>
                  名单覆盖 34 个省级行政区共 {fmtInt(overview.kpis.total)} 所高校，以本科院校为主，包含全部 985、211 与“双一流”高校及港澳台代表高校。
                  每所优先探测 <code>www.&lt;domain&gt;</code>，DNS 失败或不可达时回退裸域，端口 443，超时 8 秒并重试一次。
                </p>
              </div>
              <div>
                <span>02</span>
                <h4>证书性质分类</h4>
                <p>
                  Let's Encrypt、Google Trust Services、ZeroSSL、Buypass 归为免费 CA；其余有明确商业品牌的公共 CA 归为商业证书；
                  主体与签发者一致归为自签名；无法识别的机构 CA 归为其他。归类基于签发者 O / CN 的规则匹配，不代表购买金额。
                </p>
              </div>
              <div>
                <span>03</span>
                <h4>OV / EV / DV 判定</h4>
                <p>
                  若证书策略包含 EV 策略 OID（2.23.140.1.1）则记为 EV；否则主体含经核验的组织名称记为 OV；其余记为 DV。
                  免费 CA 均为 DV。这是依据证书内容的推断口径，与 CA 后台订单类型可能存在细微差异。
                </p>
              </div>
              <div>
                <span>04</span>
                <h4>SAN 与主域</h4>
                <p>
                  SAN 取自 X.509 Subject Alternative Name 扩展中的 DNSName。主域按 edu.cn、edu.hk、edu.mo、edu.tw 等公共后缀截取；
                  只要 SAN 中出现其他主域，即标记为“跨主域 SAN”，用于识别多校共用证书、CDN 共享证书与跨域资产。
                </p>
              </div>
              <div>
                <span>05</span>
                <h4>有效期与到期</h4>
                <p>
                  剩余天数 = floor((notAfter − 扫描完成时刻) / 86400)，按 UTC 计算；有效期天数 = notAfter − notBefore。
                  “30 天内到期”含第 0–30 天，“已过期”为剩余天数小于 0。平均剩余有效期只统计成功样本。
                </p>
              </div>
              <div>
                <span>06</span>
                <h4>信任链校验</h4>
                <p>
                  使用 certifi 根证书库与实际访问主机名发起第二次完整校验握手。校验失败的原因包括：服务器未下发中间证书、协议或套件过旧导致校验握手失败、证书过期、主机名不匹配。
                  单次扫描的失败样本会保留在名录中，不计入比例统计。
                </p>
              </div>
              <div>
                <span>07</span>
                <h4>时间机器与每日更新</h4>
                <p>
                  每次完成的扫描按 GMT+8 自然日归档成一份观测快照，一天取最后一次。顶部「时间机器」可回放任意历史日期，
                  相对指标（剩余天数、到期分桶）一律以该次扫描完成时刻计算。每日定时任务调用 <code>--daily</code>：
                  当天已有快照就跳过，不重复采集；也可在弹窗中显式选择强制刷新。线上 D1 按日期分区保存全部快照。
                </p>
              </div>
            </div>
            <div className="footer-bar">
              <span className="footer-brand">CertScope · 中国高校官网证书观测台</span>
              <span>
                有效样本 {fmtInt(overview.kpis.ok)} 所 · {overview.kpis.provider_count} 家签发机构 · 数据截至 {fmtDateTime(overview.scan.finished_at)}
              </span>
              <span>{readonly ? 'Cloudflare Workers · D1 · React · ECharts' : 'FastAPI · SQLite · React · ECharts'}</span>
            </div>
          </footer>

          <a className="to-top" href="#top" aria-label="回到顶部" title="回到顶部">
            <ArrowUp size={17} />
          </a>
        </main>
      )}

      <DetailDrawer detailId={detailId} onClose={closeDetail} />
      <ScanOverlay
        open={scanOpen}
        phase={phase}
        progress={progress}
        errorMsg={scanError}
        totalUniversities={overview?.kpis?.total ?? meta?.total_universities ?? 0}
        lastScan={overview?.scan}
        onConfirm={beginScan}
        onClose={closeScan}
        readonly={readonly}
        snapshotNote={status?.note}
        skippedInfo={skippedInfo}
      />
    </div>
  );
}
