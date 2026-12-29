import { AlertTriangle, CheckCircle2, Clock3, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { durationText, fmtDateTime, fmtInt } from './format';

type Phase = 'confirm' | 'running' | 'done' | 'error' | 'skipped';

type Props = {
  open: boolean;
  phase: Phase;
  progress: any;
  errorMsg?: string;
  totalUniversities: number;
  lastScan?: any;
  onConfirm: (force?: boolean) => void;
  onClose: () => void;
  /** 线上只读快照（Cloudflare 部署）：不提供网页重扫 */
  readonly?: boolean;
  snapshotNote?: string;
  /** 当天已有快照被跳过时，后端返回的说明 */
  skippedInfo?: any;
};

export default function ScanOverlay({ open, phase, progress, errorMsg, totalUniversities, lastScan, onConfirm, onClose, readonly = false, snapshotNote, skippedInfo }: Props) {
  if (!open) return null;
  const cannotClose = phase === 'running';
  const total = progress?.total || totalUniversities || 0;
  const done = progress?.done || 0;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 1000) / 10) : 0;

  return (
    <div className="modal-overlay" onClick={(e) => { if (!cannotClose && e.target === e.currentTarget) onClose(); }}>
      <div className={`scan-modal phase-${phase}`} role="dialog" aria-modal="true" aria-label="重新扫描">
        {phase !== 'running' && (
          <button className="modal-close" onClick={onClose} aria-label="关闭">
            <X size={19} />
          </button>
        )}

        {phase === 'confirm' && readonly && (
          <>
            <div className="modal-kicker">READ-ONLY SNAPSHOT</div>
            <h2 className="modal-title">线上版本是只读快照</h2>
            <p className="modal-lead">
              {snapshotNote || '当前页面托管在 Cloudflare，数据为发布时刻的快照，线上不执行 TLS 扫描。'}
            </p>
            <ul className="modal-points">
              <li><ShieldCheck size={17} /><span><b>当前数据</b>　扫描 #{lastScan?.id ?? '—'} · {fmtInt(lastScan?.succeeded ?? 0)} 所成功 / {fmtInt(lastScan?.failed ?? 0)} 所失败 · 完成于 {lastScan?.finished_at ? fmtDateTime(lastScan.finished_at) : '—'}</span></li>
              <li><Clock3 size={17} /><span><b>如何更新</b>　每日定时任务在本地运行 <code>python -m app.scanner --daily</code> 采集，再执行 <code>cd cloudflare &amp;&amp; npm run publish</code> 发布当日快照；已有历史日期可在顶部「时间机器」回放。</span></li>
              <li><RefreshCw size={17} /><span><b>本机可用</b>　在本地启动 FastAPI 后端（<code>start.bat</code>）即可使用“重新扫描”实时采集 {fmtInt(totalUniversities)} 所高校。</span></li>
            </ul>
            {lastScan && (
              <div className="modal-last">
                本快照：扫描 #{lastScan.id} · 用时 {durationText(lastScan.duration_ms)}
              </div>
            )}
            <div className="modal-actions">
              <button className="btn btn-dark" onClick={onClose}>知道了</button>
            </div>
          </>
        )}

        {phase === 'confirm' && !readonly && (
          <>
            <div className="modal-kicker">LIVE RESCAN</div>
            <h2 className="modal-title">发起新一轮实时扫描</h2>
            <p className="modal-lead">
              扫描器会重新对 {fmtInt(totalUniversities)} 所高校的官网首页逐一发起 TLS 握手，读取此刻正在使用的证书，
              并用新结果替换看板上的全部统计。
            </p>
            <ul className="modal-points">
              <li><ShieldCheck size={17} /><span><b>观测方式</b>　优先握手 <code>www.&lt;domain&gt;</code>，不可达时回退裸域；读取叶证书、证书链、TLS 版本与 SAN。</span></li>
              <li><Clock3 size={17} /><span><b>预计耗时</b>　约 40–90 秒，取决于各校官网的响应速度；并发 24 路。</span></li>
              <li><RefreshCw size={17} /><span><b>数据影响</b>　旧数据在扫描期间仍可浏览；完成后页面自动刷新，并累计一条新的观测记录。</span></li>
            </ul>
            {lastScan && (
              <div className="modal-last">
                上一轮：扫描 #{lastScan.id} · {fmtInt(lastScan.succeeded)} 所成功 / {fmtInt(lastScan.failed)} 所失败 · 用时 {durationText(lastScan.duration_ms)}
              </div>
            )}
            <div className="modal-actions">
              <button className="btn btn-ghost" onClick={onClose}>取消</button>
              <button className="btn btn-dark" onClick={() => onConfirm()}>
                <RefreshCw size={15} /> 开始扫描
              </button>
            </div>
          </>
        )}

        {phase === 'skipped' && (
          <>
            <div className="modal-icon ok"><CheckCircle2 size={30} /></div>
            <div className="modal-kicker">ALREADY UP TO DATE</div>
            <h2 className="modal-title">今天已经更新过了</h2>
            <p className="modal-lead">
              {skippedInfo?.message || '当天已有观测快照，默认不重复采集。'}
            </p>
            <ul className="modal-points">
              <li><ShieldCheck size={17} /><span><b>观测日期</b>　{skippedInfo?.date || '今天'}（GMT+8 自然日）· 扫描 #{skippedInfo?.scan_id ?? '—'}</span></li>
              <li><Clock3 size={17} /><span><b>历史回放</b>　顶部「时间机器」可切换任意已有日期，无需重复扫描。</span></li>
              <li><RefreshCw size={17} /><span><b>强制刷新</b>　如需用此刻的证书状态覆盖今天的快照，可显式选择强制重扫。</span></li>
            </ul>
            <div className="modal-actions">
              <button className="btn btn-ghost" onClick={onClose}>知道了</button>
              <button className="btn btn-dark" onClick={() => onConfirm(true)}>
                <RefreshCw size={15} /> 仍然强制重扫
              </button>
            </div>
          </>
        )}

        {phase === 'running' && (
          <>
            <div className="modal-kicker">SCANNING IN PROGRESS</div>
            <h2 className="modal-title">正在逐一握手…</h2>
            <p className="modal-lead">
              扫描在后台线程中执行，请保持本页面打开。完成后看板、图表与高校名录会自动刷新。
            </p>
            <div className="scan-progress-wrap">
              <div className="scan-progress-head">
                <span className="scan-pct">{pct.toFixed(1)}<small>%</small></span>
                <span className="scan-count">{fmtInt(done)} <small>/ {fmtInt(total)} 所</small></span>
              </div>
              <div className="scan-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                <i style={{ width: `${Math.max(2, pct)}%` }} />
              </div>
              <div className="scan-live-stats">
                <div><span>成功</span><b className="ok">{fmtInt(progress?.succeeded ?? 0)}</b></div>
                <div><span>失败</span><b className={progress?.failed ? 'bad' : ''}>{fmtInt(progress?.failed ?? 0)}</b></div>
                <div><span>扫描编号</span><b>#{progress?.id ?? '—'}</b></div>
                <div><span>并发 / 超时</span><b>24 / 8s</b></div>
              </div>
            </div>
            <div className="scan-pulse-row">
              <span className="pulse-dot" />
              <span>正在等待部分响应较慢的站点（每所最多重试一次）</span>
            </div>
          </>
        )}

        {phase === 'done' && (
          <>
            <div className="modal-icon ok"><CheckCircle2 size={30} /></div>
            <div className="modal-kicker">SCAN COMPLETE</div>
            <h2 className="modal-title">扫描完成</h2>
            <p className="modal-lead">
              扫描 #{progress?.id} 已完成，用时 {durationText(progress?.duration_ms)}。看板与高校名录已切换为最新数据。
            </p>
            <div className="scan-result-grid">
              <div><span>有效样本</span><b className="ok">{fmtInt(progress?.succeeded ?? 0)}</b></div>
              <div><span>采集失败</span><b className={progress?.failed ? 'bad' : ''}>{fmtInt(progress?.failed ?? 0)}</b></div>
              <div><span>计划样本</span><b>{fmtInt(progress?.total ?? 0)}</b></div>
            </div>
            {progress?.failed > 0 && (
              <p className="modal-note">
                失败样本已保留在名录中，可在「采集状态」中切换为“仅采集失败”查看具体原因。
              </p>
            )}
            <div className="modal-actions">
              <button className="btn btn-dark" onClick={onClose}>查看更新后的数据</button>
            </div>
          </>
        )}

        {phase === 'error' && (
          <>
            <div className="modal-icon bad"><AlertTriangle size={30} /></div>
            <div className="modal-kicker">SCAN FAILED</div>
            <h2 className="modal-title">扫描未能完成</h2>
            <p className="modal-lead">{errorMsg || progress?.message || '扫描过程中出现异常，请稍后重试。'}</p>
            <div className="modal-actions">
              <button className="btn btn-dark" onClick={onClose}>关闭</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
