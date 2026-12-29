"""SQLite 存储与高校名单初始化。"""
from __future__ import annotations

import csv
import sqlite3
from datetime import timedelta, timezone
from pathlib import Path

from .classifier import parse_dt
from .config import DB_PATH, UNIVERSITIES_CSV

# 观测日历统一使用 GMT+8（中国标准时间）：一天的边界按北京时间 00:00 划分
LOCAL_TZ = timezone(timedelta(hours=8))


def local_date(value: str | None) -> str | None:
    """把 UTC ISO 时间戳换算成 GMT+8 的自然日 YYYY-MM-DD。"""
    dt = parse_dt(value)
    return dt.astimezone(LOCAL_TZ).date().isoformat() if dt else None


def today() -> str:
    from datetime import datetime
    return datetime.now(LOCAL_TZ).date().isoformat()

SCHEMA = """
CREATE TABLE IF NOT EXISTS universities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    short_name TEXT,
    province TEXT,
    city TEXT,
    tier TEXT,
    category TEXT,
    domain TEXT NOT NULL UNIQUE,
    homepage TEXT
);

CREATE TABLE IF NOT EXISTS scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL DEFAULT 'running',
    trigger TEXT,
    total INTEGER NOT NULL DEFAULT 0,
    done INTEGER NOT NULL DEFAULT 0,
    succeeded INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    message TEXT
);

CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id INTEGER NOT NULL,
    university_id INTEGER NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    scanned_host TEXT,
    ip TEXT,
    tls_version TEXT,
    tls13 INTEGER,
    cipher TEXT,
    alpn TEXT,
    key_type TEXT,
    key_bits INTEGER,
    sig_alg TEXT,
    serial TEXT,
    subject_cn TEXT,
    subject_o TEXT,
    issuer_cn TEXT,
    issuer_o TEXT,
    issuer_c TEXT,
    valid_from TEXT,
    valid_to TEXT,
    validity_days INTEGER,
    trusted INTEGER,
    verify_error TEXT,
    hostname_match INTEGER,
    chain_len INTEGER,
    chain_json TEXT,
    provider TEXT,
    cert_type TEXT,
    validation TEXT,
    wildcard INTEGER,
    san_count INTEGER,
    sans_json TEXT,
    base_domain TEXT,
    shared_san INTEGER,
    external_san_count INTEGER,
    san_bases_json TEXT,
    weak_key INTEGER,
    sha1_sig INTEGER,
    scanned_at TEXT,
    UNIQUE(scan_id, university_id)
);

CREATE INDEX IF NOT EXISTS idx_results_scan ON results(scan_id);
CREATE INDEX IF NOT EXISTS idx_results_provider ON results(scan_id, provider);
"""


def get_conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(conn: sqlite3.Connection | None = None) -> None:
    own = conn is None
    conn = conn or get_conn()
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript(SCHEMA)
        load_universities(conn)
        conn.commit()
    finally:
        if own:
            conn.close()


def load_universities(conn: sqlite3.Connection, csv_path: Path | None = None) -> int:
    path = csv_path or UNIVERSITIES_CSV
    if not path.exists():
        return 0
    count = 0
    with open(path, "r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            domain = row["domain"].strip().lower()
            if not domain:
                continue
            conn.execute(
                """
                INSERT INTO universities (name, short_name, province, city, tier, category, domain, homepage)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(domain) DO UPDATE SET
                    name = excluded.name,
                    short_name = excluded.short_name,
                    province = excluded.province,
                    city = excluded.city,
                    tier = excluded.tier,
                    category = excluded.category,
                    homepage = excluded.homepage
                """,
                (
                    row["name"].strip(),
                    row["short_name"].strip(),
                    row["province"].strip(),
                    row["city"].strip(),
                    row["tier"].strip(),
                    row["category"].strip(),
                    domain,
                    f"https://www.{domain}" if not domain.startswith("www.") else f"https://{domain}",
                ),
            )
            count += 1
    conn.commit()
    return count


def latest_completed_scan(conn: sqlite3.Connection) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT * FROM scans WHERE status = 'completed' ORDER BY finished_at DESC, id DESC LIMIT 1"
    ).fetchone()


def latest_scan(conn: sqlite3.Connection) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM scans ORDER BY id DESC LIMIT 1").fetchone()


def load_latest_rows(conn: sqlite3.Connection, scan_id: int | None = None) -> tuple[sqlite3.Row | None, list[sqlite3.Row]]:
    """返回一次已完成扫描及全部结果（与高校信息连接）。

    scan_id 指定时读取那一次扫描（时间机器），否则取最近一次完成的扫描。
    """
    scan = (
        conn.execute("SELECT * FROM scans WHERE id = ? AND status = 'completed'", (scan_id,)).fetchone()
        if scan_id is not None
        else latest_completed_scan(conn)
    )
    if scan is None:
        return None, []
    rows = conn.execute(
        """
        SELECT r.*, u.name, u.short_name, u.province, u.city, u.tier, u.category,
               u.domain, u.homepage
        FROM results r
        JOIN universities u ON u.id = r.university_id
        WHERE r.scan_id = ?
        ORDER BY u.id
        """,
        (scan["id"],),
    ).fetchall()
    return scan, rows


def list_snapshots(conn: sqlite3.Connection) -> list[dict]:
    """按 GMT+8 自然日汇总已完成扫描：一天取最后一次完成的扫描，按日期倒序。

    「时间机器」的可用日期即由此产生 —— 数据完全来自真实扫描，不合成历史。
    """
    scans = conn.execute(
        "SELECT * FROM scans WHERE status = 'completed' AND finished_at IS NOT NULL ORDER BY id DESC"
    ).fetchall()
    seen: set[str] = set()
    out: list[dict] = []
    for s in scans:
        date = local_date(s["finished_at"])
        if not date or date in seen:
            continue
        seen.add(date)
        out.append({
            "date": date,
            "scan_id": s["id"],
            "started_at": s["started_at"],
            "finished_at": s["finished_at"],
            "succeeded": s["succeeded"] or 0,
            "failed": s["failed"] or 0,
            "total": s["total"] or 0,
            "duration_ms": s["duration_ms"],
            "trigger": s["trigger"],
        })
    # 按自然日倒序（真实数据里 id 与完成时刻同序；显式排序可兼容导入/回补的乱序批次）
    out.sort(key=lambda x: x["date"], reverse=True)
    return out


def scan_for_date(conn: sqlite3.Connection, date: str) -> dict | None:
    return next((s for s in list_snapshots(conn) if s["date"] == date), None)


def snapshot_payload(conn: sqlite3.Connection) -> dict:
    snaps = list_snapshots(conn)
    return {
        "latest": snaps[0]["date"] if snaps else None,
        "today": today(),
        "dates": snaps,
        "count": len(snaps),
        "updated_today": any(s["date"] == today() for s in snaps),
    }
