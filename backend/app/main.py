"""FastAPI 入口：仅提供 JSON API；生产模式下可顺带托管已构建的前端静态文件。"""
from __future__ import annotations

import csv
import io
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import analytics
from .config import API_TITLE, API_VERSION
from .db import get_conn, init_db, latest_scan
from .scanner import is_scan_running, start_scan_background

app = FastAPI(title=API_TITLE, version=API_VERSION, docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"],
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup() -> None:
    init_db()


@app.get("/api/health")
def health() -> dict:
    scan, rows = analytics.load_dataset()
    return {"ok": True, "version": API_VERSION, "has_data": scan is not None, "universities": len(rows)}


@app.get("/api/meta")
def meta() -> dict:
    scan, rows = analytics.load_dataset()
    return analytics.build_meta(scan, rows)


@app.get("/api/overview")
def overview() -> dict:
    scan, rows = analytics.load_dataset()
    return analytics.build_overview(scan, rows)


@app.get("/api/insights")
def insights() -> dict:
    scan, rows = analytics.load_dataset()
    return analytics.build_insights(rows, scan)


@app.get("/api/sans")
def sans() -> dict:
    scan, rows = analytics.load_dataset()
    return analytics.build_san_analytics(rows)


@app.get("/api/providers")
def providers() -> dict:
    scan, rows = analytics.load_dataset()
    return {"scan": scan and {"id": scan["id"], "finished_at": scan["finished_at"]}, "providers": analytics.build_provider_stats(rows)}


@app.get("/api/universities")
def universities(
    search: str = "",
    province: str = "",
    city: str = "",
    tier: str = "",
    category: str = "",
    cert_type: str = "",
    provider: str = "",
    validation: str = "",
    status: str = "ok",
    flag: str = "",
    sort: str = "id",
    order: str = "",
    page: int = Query(1, ge=1),
    page_size: int = Query(15, ge=1, le=100),
) -> dict:
    scan, rows = analytics.load_dataset()
    if scan is None:
        return {"total": 0, "page": page, "page_size": page_size, "pages": 1, "items": [], "empty": True}
    params = {
        "search": search, "province": province, "city": city, "tier": tier, "category": category,
        "cert_type": cert_type, "provider": provider, "validation": validation, "status": status,
        "flag": flag, "sort": sort, "order": order, "page": page, "page_size": page_size,
    }
    return analytics.query_universities(rows, params)


@app.get("/api/universities/{uid}")
def university_detail(uid: int) -> dict:
    detail = analytics.get_university_detail(uid)
    if detail is None:
        raise HTTPException(status_code=404, detail="未找到该高校或尚未完成扫描")
    return detail


EXPORT_COLUMNS = [
    ("name", "高校名称"), ("province", "省份/地区"), ("city", "城市"), ("tier", "层次"),
    ("category", "类型"), ("domain", "主域名"), ("scanned_host", "实际探测主机"), ("status", "采集状态"),
    ("error", "失败原因"), ("provider", "证书提供商"), ("cert_type", "证书类型"),
    ("validation", "验证级别"), ("issuer_o", "签发者 O"), ("issuer_cn", "签发者 CN"),
    ("subject_cn", "证书主体 CN"), ("subject_o", "证书主体 O"), ("valid_from", "生效时间"),
    ("valid_to", "到期时间"), ("days_left", "剩余天数"), ("validity_days", "有效期天数"),
    ("wildcard", "通配符"), ("san_count", "SAN 数量"), ("shared_san", "跨主域 SAN"),
    ("external_san_count", "外域 SAN 数"), ("external_bases", "涉及的其他主域"),
    ("trusted", "信任校验通过"), ("hostname_match", "主机名匹配"), ("tls_version", "TLS 版本"),
    ("tls13", "支持 TLS 1.3"), ("key_type", "公钥算法"), ("key_bits", "公钥位数"),
    ("sig_alg", "签名算法"), ("chain_len", "证书链长度"), ("ip", "解析 IP"),
]


@app.get("/api/export.csv")
def export_csv(
    search: str = "", province: str = "", city: str = "", tier: str = "", category: str = "",
    cert_type: str = "", provider: str = "", validation: str = "", status: str = "ok",
    flag: str = "", sort: str = "id", order: str = "",
):
    scan, rows = analytics.load_dataset()
    if scan is None:
        raise HTTPException(status_code=404, detail="暂无扫描数据")
    base = {
        "search": search, "province": province, "city": city, "tier": tier, "category": category,
        "cert_type": cert_type, "provider": provider, "validation": validation, "status": status,
        "flag": flag, "sort": sort, "order": order, "page": 1, "page_size": 100,
    }
    first = analytics.query_universities(rows, base)
    items = list(first["items"])
    for p in range(2, first["pages"] + 1):
        base["page"] = p
        items.extend(analytics.query_universities(rows, base)["items"])

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([label for _, label in EXPORT_COLUMNS])
    for it in items:
        row = []
        for key, _ in EXPORT_COLUMNS:
            val = it.get(key)
            if isinstance(val, bool):
                val = "是" if val else "否"
            elif isinstance(val, list):
                val = "; ".join(map(str, val))
            elif val is None:
                val = ""
            row.append(val)
        writer.writerow(row)
    payload = "\ufeff" + buf.getvalue()
    headers = {"Content-Disposition": 'attachment; filename="certscope_universities.csv"'}
    return Response(content=payload.encode("utf-8"), media_type="text/csv; charset=utf-8", headers=headers)


@app.get("/api/scan/status")
def scan_status() -> dict:
    conn = get_conn()
    try:
        row = latest_scan(conn)
        running = is_scan_running()
        if row is None:
            return {"running": running, "status": "idle", "done": 0, "total": 0, "percent": 0}
        total = row["total"] or 0
        done = row["done"] or 0
        status = row["status"]
        if status == "running" and not running:
            # 服务重启导致的中断
            status = "interrupted"
        return {
            "running": running and status == "running",
            "id": row["id"], "status": status, "done": done, "total": total,
            "percent": round(done / total * 100, 1) if total else 0,
            "succeeded": row["succeeded"], "failed": row["failed"],
            "started_at": row["started_at"], "finished_at": row["finished_at"],
            "duration_ms": row["duration_ms"], "message": row["message"], "trigger": row["trigger"],
        }
    finally:
        conn.close()


@app.post("/api/scan", status_code=202)
def trigger_scan():
    started = start_scan_background(trigger="api")
    if not started:
        raise HTTPException(status_code=409, detail="已有扫描任务在运行，请等待完成")
    return JSONResponse(status_code=202, content={"started": True, "message": "扫描已在后台启动"})


@app.get("/api/history")
def history() -> dict:
    conn = get_conn()
    try:
        scans = conn.execute("SELECT * FROM scans ORDER BY id DESC LIMIT 20").fetchall()
        out = []
        for s in scans:
            counts = {r["cert_type"]: r["c"] for r in conn.execute(
                "SELECT cert_type, COUNT(*) AS c FROM results WHERE scan_id=? AND status='ok' GROUP BY cert_type", (s["id"],)
            ).fetchall()}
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
    finally:
        conn.close()


# 生产模式：若前端已 build，则同源托管（开发模式仍由 Vite dev server 提供前端）
_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if _DIST.exists():
    app.mount("/", StaticFiles(directory=str(_DIST), html=True), name="frontend")
