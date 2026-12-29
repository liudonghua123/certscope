"""把 SQLite 中的最近一次扫描导出为 Cloudflare D1 的种子数据（只读快照）。

用法::

    python -m app.publish                 # 输出到 ../cloudflare/seed/seed.sql
    python -m app.publish --out some/dir  # 自定义输出目录

生成的 ``seed.sql`` 可直接由 ``wrangler d1 execute certscope --file=seed/seed.sql`` 灌入
本地或远端的 D1 数据库；聚合结果（overview / insights / sans / providers / history）
在导出时由 Python 端一次算好，Worker 只负责读取与按条件筛选，保证线上与本地口径一致。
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
from .db import get_conn

DEFAULT_OUT = Path(__file__).resolve().parents[2] / "cloudflare" / "seed"

DDL = """
DROP TABLE IF EXISTS docs;
DROP TABLE IF EXISTS universities;
DROP TABLE IF EXISTS details;

CREATE TABLE docs (
    key  TEXT PRIMARY KEY,
    body TEXT NOT NULL
);

CREATE TABLE universities (
    id   INTEGER PRIMARY KEY,
    body TEXT NOT NULL
);

CREATE TABLE details (
    id   INTEGER PRIMARY KEY,
    body TEXT NOT NULL
);
""".strip()


def _sql_str(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def _dump(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def _build_history(conn) -> dict:
    scans = conn.execute("SELECT * FROM scans ORDER BY id DESC LIMIT 20").fetchall()
    out = []
    for s in scans:
        counts = {
            r["cert_type"]: r["c"]
            for r in conn.execute(
                "SELECT cert_type, COUNT(*) AS c FROM results WHERE scan_id=? AND status='ok' GROUP BY cert_type",
                (s["id"],),
            ).fetchall()
        }
        ok = s["succeeded"] or 0
        out.append({
            "id": s["id"], "started_at": s["started_at"], "finished_at": s["finished_at"],
            "status": s["status"], "trigger": s["trigger"], "total": s["total"],
            "succeeded": s["succeeded"], "failed": s["failed"], "duration_ms": s["duration_ms"],
            "commercial": counts.get("commercial", 0), "free": counts.get("free", 0),
            "other": counts.get("other", 0) + counts.get("self_signed", 0),
            "commercial_rate": analytics.pct(counts.get("commercial", 0), ok),
            "free_rate": analytics.pct(counts.get("free", 0), ok),
        })
    return {"history": out}


def _build_details(conn, scan: dict, rows: list[dict], now: datetime) -> list[dict]:
    """与 analytics.get_university_detail 同口径，但只用一条连接批量取。"""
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
        WHERE s.status = 'completed'
        ORDER BY s.id DESC
        """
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
            "days_left": math.floor((vt - now).total_seconds() / 86400) if vt else None,
        })
    out = []
    for row in rows:
        uid = row["id"]
        detail = dict(row)
        detail["chain"] = analytics._loads(chains.get(uid), [])
        detail["history"] = history.get(uid, [])
        out.append(detail)
    return out


def build_snapshot() -> dict:
    scan, rows = analytics.load_dataset()
    if scan is None:
        raise SystemExit("数据库里还没有已完成的扫描，请先运行 python -m app.scanner")
    now = datetime.now(timezone.utc)
    meta = analytics.build_meta(scan, rows)
    overview = analytics.build_overview(scan, rows)
    insights = analytics.build_insights(rows, scan)
    sans = analytics.build_san_analytics(rows)
    providers = {
        "scan": {"id": scan["id"], "finished_at": scan["finished_at"]},
        "providers": analytics.build_provider_stats(rows),
    }
    conn = get_conn()
    try:
        history = _build_history(conn)
        details = _build_details(conn, scan, rows, now)
    finally:
        conn.close()

    total = scan.get("total") or len(rows)
    succeeded = scan.get("succeeded") or 0
    failed = scan.get("failed") or 0
    published_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    scan_status = {
        "running": False,
        "id": scan["id"],
        "status": "completed" if scan.get("status") == "completed" else scan.get("status"),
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
        "note": "线上版本是发布时刻的只读快照。重新采集请在本地运行扫描器后重新发布。",
    }
    health = {
        "ok": True, "version": API_VERSION, "has_data": True,
        "universities": len(rows), "mode": "snapshot", "snapshot_at": published_at,
    }
    snapshot = {
        "generated_at": published_at,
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
    return {"docs": docs, "rows": rows, "details": details, "snapshot": snapshot}


def render_sql(bundle: dict, chunk: int = 20) -> str:
    """生成可执行的 SQL 文本；大 JSON 按 40KB 左右切块，避免单条语句过大。"""
    docs: dict[str, Any] = bundle["docs"]
    rows: list[dict] = bundle["rows"]
    details: list[dict] = bundle["details"]

    parts: list[str] = [DDL, ""]

    def chunked_statements(table: str, key_col: str, value_col: str, items: list[tuple[int, str]], soft_limit: int = 36000) -> list[str]:
        stmts: list[str] = []
        buf: list[str] = []
        size = 0
        for k, body in items:
            piece = f"({k},{_sql_str(body)})"
            if buf and size + len(piece) > soft_limit:
                stmts.append(f"INSERT INTO {table} ({key_col}, {value_col}) VALUES " + ",".join(buf) + ";")
                buf, size = [], 0
            buf.append(piece)
            size += len(piece)
        if buf:
            stmts.append(f"INSERT INTO {table} ({key_col}, {value_col}) VALUES " + ",".join(buf) + ";")
        return stmts

    doc_items = []
    for key, value in docs.items():
        body = _dump(value)
        # 单条 doc 超过 32KB 时切成多块（key#0、key#1…），Worker 读取后拼接
        if len(body) > 32000:
            for i in range(0, len(body), 28000):
                doc_items.append((f"{key}#{i // 28000}", body[i:i + 28000]))
        else:
            doc_items.append((key, body))
    parts.extend(chunked_statements("docs", "key", "body", [(_sql_str(k), v) for k, v in doc_items]))
    parts.extend(chunked_statements("universities", "id", "body", [(r["id"], _dump(r)) for r in rows]))
    parts.extend(chunked_statements("details", "id", "body", [(d["id"], _dump(d)) for d in details]))
    parts.append("")
    return "\n".join(parts)


def main() -> None:
    parser = argparse.ArgumentParser(description="导出 Cloudflare D1 种子数据（只读快照）")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="输出目录（默认 cloudflare/seed）")
    args = parser.parse_args()
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    bundle = build_snapshot()
    sql = render_sql(bundle)
    (out_dir / "seed.sql").write_text(sql, encoding="utf-8", newline="\n")
    (out_dir / "snapshot.json").write_text(
        json.dumps(bundle["snapshot"], ensure_ascii=False, indent=2), encoding="utf-8"
    )

    doc_sizes = {k: len(_dump(v)) for k, v in bundle["docs"].items()}
    print(f"snapshot  scan #{bundle['snapshot']['scan_id']} · rows={bundle['snapshot']['rows']} · details={bundle['snapshot']['details']}")
    print("docs      " + ", ".join(f"{k}={v // 1024}KB" for k, v in sorted(doc_sizes.items(), key=lambda kv: -kv[1])))
    print(f"seed.sql  {(out_dir / 'seed.sql').stat().st_size / 1024:.1f} KB -> {out_dir / 'seed.sql'}")


if __name__ == "__main__":
    main()
