"""把 SQLite 中的每日观测快照导出为 Cloudflare D1 的种子数据（只读）。

时间机器：每个 GMT+8 自然日取最后一次完成的扫描，算成一份完整快照（docs + 名录 + 详情）。
D1 里按 ``date`` 列分区保存，Worker 通过 ``?date=YYYY-MM-DD`` 回放任意一天。

用法::

    python -m app.publish                 # 增量：只导出最新一天 -> seed/seed.sql
    python -m app.publish --all          # 全量：导出所有历史日期 -> seed/full.sql（含 DROP TABLE）
    python -m app.publish --out some/dir # 自定义输出目录

``seed/seed.sql`` 用 CREATE TABLE IF NOT EXISTS + INSERT OR REPLACE，可反复灌入而不影响已有历史；
``seed/full.sql`` 用于首次部署或 schema 迁移，会重建四张表。
"""
from __future__ import annotations

import argparse
import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import analytics
from .classifier import parse_dt
from .config import API_VERSION
from .db import get_conn, list_snapshots, snapshot_payload, today

DEFAULT_OUT = Path(__file__).resolve().parents[2] / "cloudflare" / "seed"

DDL = """
CREATE TABLE IF NOT EXISTS docs (
    date TEXT NOT NULL,
    key  TEXT NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (date, key)
);

CREATE TABLE IF NOT EXISTS universities (
    date TEXT NOT NULL,
    id   INTEGER NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (date, id)
);

CREATE TABLE IF NOT EXISTS details (
    date TEXT NOT NULL,
    id   INTEGER NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (date, id)
);

CREATE TABLE IF NOT EXISTS snapshots (
    date        TEXT PRIMARY KEY,
    scan_id     INTEGER,
    started_at  TEXT,
    finished_at TEXT,
    succeeded   INTEGER,
    failed      INTEGER,
    total       INTEGER,
    duration_ms INTEGER,
    trigger     TEXT
);
""".strip()

DROP = """
DROP TABLE IF EXISTS docs;
DROP TABLE IF EXISTS universities;
DROP TABLE IF EXISTS details;
DROP TABLE IF EXISTS snapshots;
""".strip()


def _sql_str(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def _dump(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def _build_details(conn, scan: dict, rows: list[dict], as_of: datetime) -> list[dict]:
    """与 analytics.get_university_detail 同口径，但只用一条连接批量取。

    历史记录只回放该快照之前（含当次）的扫描；days_left 以该次扫描完成时刻为基准。
    """
    scan_id = scan["id"]
    chains = {
        r["university_id"]: r["chain_json"]
        for r in conn.execute(
            "SELECT university_id, chain_json FROM results WHERE scan_id=?", (scan_id,)
        ).fetchall()
    }
    hist_rows = conn.execute(
        """
        SELECT r.university_id AS uid, s.id AS scan_id, s.finished_at, r.provider, r.cert_type,
               r.validation, r.valid_to, r.status, r.trusted
        FROM results r JOIN scans s ON s.id = r.scan_id
        WHERE s.status = 'completed' AND s.id <= ?
        ORDER BY s.id DESC
        """,
        (scan_id,),
    ).fetchall()
    history: dict[int, list[dict]] = {}
    for h in hist_rows:
        bucket = history.setdefault(h["uid"], [])
        if len(bucket) >= 12:
            continue
        vt = parse_dt(h["valid_to"]) if h["valid_to"] else None
        bucket.append({
            "scan_id": h["scan_id"], "finished_at": h["finished_at"], "provider": h["provider"],
            "cert_type": h["cert_type"], "validation": h["validation"], "status": h["status"],
            "trusted": bool(h["trusted"]) if h["trusted"] is not None else None,
            "valid_to": h["valid_to"],
            "days_left": math.floor((vt - as_of).total_seconds() / 86400) if vt else None,
        })
    out = []
    for row in rows:
        uid = row["id"]
        detail = dict(row)
        detail["chain"] = analytics._loads(chains.get(uid), [])
        detail["history"] = history.get(uid, [])
        out.append(detail)
    return out


def build_day_snapshot(conn, snap: dict) -> dict:
    """把某一天的日快照算成可写入 D1 的 bundle。"""
    date = snap["date"]
    scan, rows, as_of = analytics.dataset_context(date)
    if scan is None:
        raise RuntimeError(f"{date} 没有可用的扫描结果")
    meta = analytics.build_meta(scan, rows)
    overview = analytics.build_overview(scan, rows)
    insights = analytics.build_insights(rows, scan)
    sans = analytics.build_san_analytics(rows)
    providers = {
        "scan": {"id": scan["id"], "finished_at": scan["finished_at"]},
        "providers": analytics.build_provider_stats(rows),
    }
    history = analytics.build_history(conn, date)
    details = _build_details(conn, scan, rows, as_of)

    total = scan.get("total") or len(rows)
    succeeded = scan.get("succeeded") or 0
    failed = scan.get("failed") or 0
    published_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    scan_status = {
        "running": False,
        "id": scan["id"],
        "status": "completed",
        "done": total,
        "total": total,
        "percent": 100.0,
        "succeeded": succeeded,
        "failed": failed,
        "started_at": scan.get("started_at"),
        "finished_at": scan.get("finished_at"),
        "duration_ms": scan.get("duration_ms"),
        "message": None,
        "trigger": scan.get("trigger"),
        "readonly": True,
        "snapshot_at": published_at,
        "date": date,
        "note": "线上版本是发布时刻的只读快照，可用「时间机器」回放历史日期。重新采集请在本地运行每日任务后发布新快照。",
    }
    health = {
        "ok": True, "version": API_VERSION, "has_data": True,
        "universities": len(rows), "mode": "snapshot", "snapshot_at": published_at, "date": date,
    }
    snapshot = {
        "generated_at": published_at,
        "date": date,
        "scan_id": scan["id"],
        "scan_started_at": scan.get("started_at"),
        "scan_finished_at": scan.get("finished_at"),
        "total": total, "succeeded": succeeded, "failed": failed,
        "duration_ms": scan.get("duration_ms"),
        "rows": len(rows),
        "details": len(details),
        "source": "sqlite:" + str(scan["id"]),
    }
    docs = {
        "meta": meta, "overview": overview, "insights": insights, "sans": sans,
        "providers": providers, "history": history, "scan_status": scan_status,
        "health": health, "snapshot": snapshot,
    }
    return {"date": date, "meta": snap, "docs": docs, "rows": rows, "details": details, "snapshot": snapshot}


def _chunked(table: str, cols: list[str], pieces: list[str], soft_limit: int = 36000) -> list[str]:
    stmts: list[str] = []
    buf: list[str] = []
    size = 0
    for piece in pieces:
        if buf and size + len(piece) > soft_limit:
            stmts.append(f"INSERT OR REPLACE INTO {table} ({','.join(cols)}) VALUES " + ",".join(buf) + ";")
            buf, size = [], 0
        buf.append(piece)
        size += len(piece)
    if buf:
        stmts.append(f"INSERT OR REPLACE INTO {table} ({','.join(cols)}) VALUES " + ",".join(buf) + ";")
    return stmts


def render_sql(bundles: list[dict], full: bool = False) -> str:
    """生成可执行 SQL；大 JSON 按 28KB 切块，避免单条语句过大。"""
    parts: list[str] = [DROP if full else "", DDL, ""]
    for bundle in bundles:
        date = _sql_str(bundle["date"])
        # 同一天重复发布时先清掉旧数据（含可能变化的分块 doc）
        parts.append(f"DELETE FROM docs WHERE date = {date};")
        parts.append(f"DELETE FROM universities WHERE date = {date};")
        parts.append(f"DELETE FROM details WHERE date = {date};")

        doc_items: list[tuple[str, str]] = []
        for key, value in bundle["docs"].items():
            body = _dump(value)
            if len(body) > 32000:
                for i in range(0, len(body), 28000):
                    doc_items.append((f"{key}#{i // 28000}", body[i:i + 28000]))
            else:
                doc_items.append((key, body))
        parts.extend(_chunked("docs", ["date", "key", "body"],
                              [f"({date},{_sql_str(k)},{_sql_str(v)})" for k, v in doc_items]))
        parts.extend(_chunked("universities", ["date", "id", "body"],
                              [f"({date},{r['id']},{_sql_str(_dump(r))})" for r in bundle["rows"]]))
        parts.extend(_chunked("details", ["date", "id", "body"],
                              [f"({date},{d['id']},{_sql_str(_dump(d))})" for d in bundle["details"]]))
        m = bundle["meta"]
        parts.append(
            "INSERT OR REPLACE INTO snapshots (date, scan_id, started_at, finished_at, succeeded, failed, total, duration_ms, trigger) VALUES "
            f"({date},{m['scan_id']},{_sql_str(m['started_at'] or '')},{_sql_str(m['finished_at'] or '')},"
            f"{m['succeeded']},{m['failed']},{m['total']},{m['duration_ms'] or 0},{_sql_str(m['trigger'] or '')});"
        )
        parts.append("")
    return "\n".join(parts)


def main() -> None:
    parser = argparse.ArgumentParser(description="导出 Cloudflare D1 种子数据（每日观测快照）")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="输出目录（默认 cloudflare/seed）")
    parser.add_argument("--all", action="store_true", help="导出全部历史日期到 full.sql（含 DROP TABLE）")
    parser.add_argument("--days", type=int, default=0, help="只导出最近 N 天（0=全部，配合 --all）")
    args = parser.parse_args()
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    conn = get_conn()
    try:
        snaps = list_snapshots(conn)
        payload = snapshot_payload(conn)
        if not snaps:
            raise SystemExit("数据库里还没有已完成的扫描，请先运行 python -m app.scanner --daily")
        selected = snaps[: args.days] if args.days else (snaps if args.all else snaps[:1])
        bundles = [build_day_snapshot(conn, s) for s in selected]
    finally:
        conn.close()

    sql = render_sql(bundles, full=args.all)
    name = "full.sql" if args.all else "seed.sql"
    (out_dir / name).write_text(sql, encoding="utf-8", newline="\n")
    (out_dir / "snapshot.json").write_text(
        json.dumps(bundles[0]["snapshot"], ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (out_dir / "manifest.json").write_text(
        json.dumps({
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "mode": "full" if args.all else "incremental",
            "latest": payload["latest"], "today": payload["today"],
            "available_dates": [s["date"] for s in snaps],
            "exported_dates": [b["date"] for b in bundles],
        }, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    doc_sizes = {k: len(_dump(v)) for k, v in bundles[0]["docs"].items()}
    print(f"mode      {name} · {len(bundles)} 天：{', '.join(b['date'] for b in bundles)}")
    print(f"snapshot  scan #{bundles[0]['snapshot']['scan_id']} · rows={bundles[0]['snapshot']['rows']} · details={bundles[0]['snapshot']['details']}")
    print("docs      " + ", ".join(f"{k}={v // 1024}KB" for k, v in sorted(doc_sizes.items(), key=lambda kv: -kv[1])))
    print(f"{name}  {(out_dir / name).stat().st_size / 1024:.1f} KB -> {out_dir / name}")


if __name__ == "__main__":
    main()
