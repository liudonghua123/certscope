import { ArrowUpRight } from 'lucide-react';

type Props = {
  insights: any;
  onExplore: (filters: Record<string, any>) => void;
};

export default function Findings({ insights, onExplore }: Props) {
  const cards = insights.cards || [];
  const primary = cards.slice(0, 4);
  const secondary = cards.slice(4);
  const notes: string[] = insights.notes || [];

  return (
    <section className="findings" id="findings">
      <div className="band-head">
        <div>
          <div className="band-kicker">KEY FINDINGS</div>
          <h2 className="band-title">先看结论</h2>
        </div>
        <p className="band-desc">所有结论均由本次实时握手的有效样本直接计算，随每次重新扫描自动更新。</p>
      </div>

      <div className="findings-layout">
        <div className="findings-primary">
          {primary.map((card: any, idx: number) => (
            <article className={`finding-card tone-${card.tone}`} key={card.id}>
              <div className="finding-index">{String(idx + 1).padStart(2, '0')}</div>
              <div className="finding-head">
                <div className="finding-metric">{card.metric}</div>
                <div className="finding-metric-label">{card.metric_label}</div>
              </div>
              <h3 className="finding-title">{card.title}</h3>
              <p className="finding-body">{card.body}</p>
              {card.points?.length > 0 && (
                <div className="finding-points">
                  {card.points.map((pt: any, i: number) => (
                    <div className="finding-point" key={i}>
                      <div className="finding-point-top">
                        <span>{pt.label}</span>
                        <b>{pt.share !== null && pt.share !== undefined ? `${pt.value} · ${pt.share}%` : pt.value}</b>
                      </div>
                      {pt.share !== null && pt.share !== undefined && (
                        <div className="finding-point-bar">
                          <i style={{ width: `${Math.max(2, Math.min(100, pt.share))}%` }} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>

        <aside className="findings-side">
          <div className="side-title">更多观察</div>
          <ol className="side-notes">
            {secondary.map((card: any, idx: number) => (
              <li key={card.id}>
                <span className="side-num">{String(idx + 5).padStart(2, '0')}</span>
                <div>
                  <div className="side-metric">
                    {card.metric} <span>{card.metric_label}</span>
                  </div>
                  <h4>{card.title}</h4>
                  <p>{card.body}</p>
                </div>
              </li>
            ))}
          </ol>

          {notes.length > 0 && (
            <div className="side-memos">
              <div className="side-title">地域速记</div>
              <ul>
                {notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          )}

          <button className="text-link" onClick={() => onExplore({ sort: 'days_left', order: 'asc' })}>
            从最紧迫的证书开始看 <ArrowUpRight size={15} />
          </button>
        </aside>
      </div>
    </section>
  );
}
