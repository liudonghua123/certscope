"""统计与分析：将最近一次扫描结果加工为 API 所需的聚合数据。"""
from __future__ import annotations

import json
import math
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timezone

from .classifier import expiry_bucket, parse_dt, registrable_domain, validity_bucket
from .db import get_conn, latest_scan, load_latest_rows, scan_for_date, snapshot_payload

TIER_ORDER = ["985", "211", "双一流", "其他本科", "港澳台"]
TYPE_ORDER = ["commercial", "free", "other", "self_signed"]
TYPE_LABELS = {
    "commercial": "商业证书",
    "free": "免费证书",
    "other": "其他 / 未识别",
    "self_signed": "自签名",
}
EXPIRY_ORDER = ["已过期", "30天内", "31–90天", "91–180天", "181–365天", "365天以上"]
VALIDITY_ORDER = ["≤100天", "101–200天", "201–300天", "301–366天", "367–400天", "400天以上"]
SAN_ORDER = ["1", "2–3", "4–9", "10–19", "20+"]
VALIDATION_ORDER = ["DV", "OV", "EV", "自签名"]
FLAG_LABELS = {
    "wildcard": "通配符证书",
    "shared_san": "SAN 跨主域",
    "expiring30": "30 天内到期",
    "expired": "已过期",
    "untrusted": "未通过信任校验",
    "hostname_mismatch": "主机名不匹配",
    "ov_ev": "OV / EV 证书",
    "ev": "EV 证书",
    "weak": "弱密钥 / SHA-1",
    "no_tls13": "不支持 TLS 1.3",
    "multi_san": "SAN ≥ 4",
}

CHINESE_CA_HINTS = (
    "TrustAsia", "CFCA", "WoSign", "SHECA", "GDCA", "vTrus", "BJCA", "CNNIC",
    "sslTrus", "KeepTrust", "信查查", "cnTrus", "WoTrus", "DNSPod", "XinNet",
    "Keymatic", "CATrust", "CerSign", "Hongkong Post", "TWCA", "Chunghwa", "GRCA",
)

FREE_PROVIDERS = {"Let's Encrypt", "Google Trust Services", "ZeroSSL", "Buypass"}


def pct(part: float, total: float) -> float:
    return round(part / total * 100, 1) if total else 0.0


def _mean(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 1) if values else None


def _median(values: list[float]) -> float | None:
    return round(float(statistics.median(values)), 1) if values else None


def _loads(text: str | None, default):
    if not text:
        return default
    try:
        return json.loads(text)
    except Exception:
        return default


def serialize_row(row, now: datetime) -> dict:
    """把 results JOIN universities 的一行转换为 JSON 友好的对象。"""
    data = dict(row)
    valid_to = parse_dt(data.get("valid_to")) if data.get("status") == "ok" else None
    if valid_to is not None:
        days_left = math.floor((valid_to - now).total_seconds() / 86400)
        bucket = expiry_bucket(days_left)
        validity_days = data.get("validity_days") or 0
        valid_bucket = validity_bucket(int(validity_days))
    else:
        days_left = None
        bucket = "未获取"
        valid_bucket = None

    sans = _loads(data.get("sans_json"), []) if data.get("status") == "ok" else []
    bases = _loads(data.get("san_bases_json"), []) if data.get("status") == "ok" else []
    own_base = data.get("base_domain") or registrable_domain(data.get("domain") or "")
    external_bases = [b for b in bases if b != own_base]
    external_sans = [s for s in sans if registrable_domain(s.lstrip("*.").lower()) != own_base]
    wildcard_sans = [s for s in sans if s.startswith("*.")]
    ok = data.get("status") == "ok"
    san_count = int(data.get("san_count") or 0) if ok else 0
    err = (data.get("verify_error") or "").lower()
    if not ok:
        trust_status = None
    elif data.get("trusted"):
        trust_status = "trusted"
    elif "校验握手失败" in (data.get("verify_error") or ""):
        trust_status = "handshake_failed"
    elif "expired" in err:
        trust_status = "expired"
    elif "hostname" in err:
        trust_status = "mismatch"
    elif "unable to get local issuer" in err or "unable to get issuer" in err:
        trust_status = "incomplete_chain"
    else:
        trust_status = "untrusted"

    return {
        "id": data["university_id"],
        "name": data["name"],
        "short_name": data.get("short_name"),
        "province": data.get("province"),
        "city": data.get("city"),
        "tier": data.get("tier"),
        "category": data.get("category"),
        "domain": data.get("domain"),
        "homepage": data.get("homepage"),
        "status": data.get("status"),
        "error": data.get("error"),
        "scanned_host": data.get("scanned_host"),
        "ip": data.get("ip"),
        "tls_version": data.get("tls_version"),
        "tls13": bool(data.get("tls13")),
        "cipher": data.get("cipher"),
        "alpn": data.get("alpn"),
        "key_type": data.get("key_type"),
        "key_bits": data.get("key_bits"),
        "sig_alg": data.get("sig_alg"),
        "serial": data.get("serial"),
        "subject_cn": data.get("subject_cn"),
        "subject_o": data.get("subject_o"),
        "issuer_cn": data.get("issuer_cn"),
        "issuer_o": data.get("issuer_o"),
        "issuer_c": data.get("issuer_c"),
        "valid_from": data.get("valid_from"),
        "valid_to": data.get("valid_to"),
        "validity_days": data.get("validity_days"),
        "validity_bucket": valid_bucket,
        "days_left": days_left,
        "expiry_bucket": bucket,
        "trusted": bool(data.get("trusted")),
        "trust_status": trust_status,
        "verify_error": data.get("verify_error"),
        "hostname_match": bool(data.get("hostname_match")),
        "chain_len": data.get("chain_len"),
        "provider": data.get("provider"),
        "cert_type": data.get("cert_type"),
        "validation": data.get("validation"),
        "wildcard": bool(data.get("wildcard")),
        "san_count": san_count,
        "sans": sans,
        "wildcard_sans": wildcard_sans,
        "base_domain": own_base,
        "shared_san": bool(data.get("shared_san")),
        "external_san_count": int(data.get("external_san_count") or 0),
        "external_bases": external_bases,
        "external_sans": external_sans,
        "san_bases": bases,
        "weak_key": bool(data.get("weak_key")),
        "sha1_sig": bool(data.get("sha1_sig")),
        "scanned_at": data.get("scanned_at"),
        "flags": {
            "wildcard": bool(data.get("wildcard")),
            "shared_san": bool(data.get("shared_san")),
            "expiring30": bool(ok and days_left is not None and 0 <= days_left <= 30),
            "expired": bool(ok and days_left is not None and days_left < 0),
            "untrusted": bool(ok and not data.get("trusted")),
            "hostname_mismatch": bool(ok and not data.get("hostname_match")),
            "ov_ev": bool(ok and data.get("validation") in ("OV", "EV")),
            "ev": bool(ok and data.get("validation") == "EV"),
            "weak": bool(ok and (data.get("weak_key") or data.get("sha1_sig"))),
            "no_tls13": bool(ok and not data.get("tls13")),
            "multi_san": bool(ok and san_count >= 4),
        },
    }


class UnknownDate(ValueError):
    """请求的观测日期不存在。"""


def dataset_context(date: str | None = None) -> tuple[dict | None, list[dict], datetime]:
    """解析观测日期，返回 (scan, rows, as_of)。

    date 为空 → 最新一次完成扫描；指定日期 → 当日快照。
    两种情况的 as_of 都取「该次扫描完成时刻」：days_left / 到期分桶等相对指标固定在那一次
    观测的瞬间，不随访问时间漂移，也让本地 FastAPI 与线上发布的快照逐字段一致。
    """
    conn = get_conn()
    try:
        if date:
            snap = scan_for_date(conn, date)
            if snap is None:
                raise UnknownDate(f"没有 {date} 的观测快照")
            scan, raw = load_latest_rows(conn, snap["scan_id"])
        else:
            scan, raw = load_latest_rows(conn)
        as_of = (parse_dt(scan["finished_at"]) if scan else None) or datetime.now(timezone.utc)
        if scan is None:
            return None, [], as_of
        rows = [serialize_row(r, as_of) for r in raw]
        return dict(scan), rows, as_of
    finally:
        conn.close()


def load_dataset(date: str | None = None) -> tuple[dict | None, list[dict]]:
    """兼容旧签名：(scan, rows)。带 date 时为历史快照。"""
    scan, rows, _ = dataset_context(date)
    return scan, rows


def build_snapshots() -> dict:
    conn = get_conn()
    try:
        return snapshot_payload(conn)
    finally:
        conn.close()


def build_history(conn, upto_date: str | None = None) -> dict:
    """与 /api/history 同口径的历次扫描记录；upto_date 时只显示该日及之前的批次。"""
    from .db import local_date
    scans = conn.execute("SELECT * FROM scans ORDER BY id DESC LIMIT 60").fetchall()
    out = []
    for s in scans:
        if upto_date and (local_date(s["finished_at"]) or "9999") > upto_date:
            continue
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
            "commercial_rate": pct(counts.get("commercial", 0), ok),
            "free_rate": pct(counts.get("free", 0), ok),
        })
    return {"history": out[:20]}


def _tier_sort_key(tier: str) -> tuple[int, str]:
    return (TIER_ORDER.index(tier) if tier in TIER_ORDER else 99, tier)


def _group_stats(rows: list[dict], key: str, order: list[str] | None = None) -> list[dict]:
    groups: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        groups[r.get(key) or "未知"].append(r)
    keys = order if order is not None else sorted(groups, key=lambda k: (-len(groups[k]), k))
    result = []
    for k in keys:
        grp = groups.get(k, [])
        if not grp and order is None:
            continue
        ok = [r for r in grp if r["status"] == "ok"]
        n = len(ok)
        type_counts = Counter(r["cert_type"] for r in ok)
        days = [r["days_left"] for r in ok if r["days_left"] is not None]
        result.append({
            "key": k,
            "total": len(grp),
            "ok": n,
            "failed": len(grp) - n,
            "commercial": type_counts.get("commercial", 0),
            "free": type_counts.get("free", 0),
            "other": type_counts.get("other", 0),
            "self_signed": type_counts.get("self_signed", 0),
            "commercial_rate": pct(type_counts.get("commercial", 0), n),
            "free_rate": pct(type_counts.get("free", 0), n),
            "other_rate": pct(type_counts.get("other", 0) + type_counts.get("self_signed", 0), n),
            "ov_ev": sum(1 for r in ok if r["validation"] in ("OV", "EV")),
            "ov_ev_rate": pct(sum(1 for r in ok if r["validation"] in ("OV", "EV")), n),
            "wildcard": sum(1 for r in ok if r["wildcard"]),
            "wildcard_rate": pct(sum(1 for r in ok if r["wildcard"]), n),
            "shared_san": sum(1 for r in ok if r["shared_san"]),
            "tls13": sum(1 for r in ok if r["tls13"]),
            "tls13_rate": pct(sum(1 for r in ok if r["tls13"]), n),
            "expiring30": sum(1 for r in ok if r["flags"]["expiring30"]),
            "expired": sum(1 for r in ok if r["flags"]["expired"]),
            "avg_days_left": _mean(days),
            "avg_san": _mean([r["san_count"] for r in ok]),
        })
    return result


def _distribution(counter: Counter, order: list[str] | None = None, labels: dict | None = None) -> list[dict]:
    keys = order if order is not None else [k for k, _ in counter.most_common()]
    total = sum(counter.values())
    out = []
    for k in keys:
        count = counter.get(k, 0)
        label = labels.get(k, k) if labels else k
        out.append({"key": k, "label": label, "count": count, "share": pct(count, total)})
    return out


def build_provider_stats(rows: list[dict]) -> list[dict]:
    ok = [r for r in rows if r["status"] == "ok"]
    groups: dict[str, list[dict]] = defaultdict(list)
    for r in ok:
        groups[r.get("provider") or "未知"].append(r)
    out = []
    for provider, grp in groups.items():
        n = len(grp)
        kinds = Counter(r["cert_type"] for r in grp)
        kind = kinds.most_common(1)[0][0]
        vals = Counter(r["validation"] for r in grp)
        tiers = Counter(r["tier"] for r in grp)
        days = [r["days_left"] for r in grp if r["days_left"] is not None]
        validity = [r["validity_days"] for r in grp if r["validity_days"]]
        schools = sorted(grp, key=lambda r: (_tier_sort_key(r["tier"]), r["days_left"] if r["days_left"] is not None else 99999))
        out.append({
            "provider": provider,
            "cert_type": kind,
            "is_free": kind == "free",
            "is_chinese": any(h in provider for h in CHINESE_CA_HINTS),
            "count": n,
            "share": pct(n, len(ok)),
            "validation": {v: vals.get(v, 0) for v in VALIDATION_ORDER},
            "ov_ev": vals.get("OV", 0) + vals.get("EV", 0),
            "dv": vals.get("DV", 0),
            "tiers": {t: tiers.get(t, 0) for t in TIER_ORDER},
            "wildcard_count": sum(1 for r in grp if r["wildcard"]),
            "wildcard_rate": pct(sum(1 for r in grp if r["wildcard"]), n),
            "shared_san_count": sum(1 for r in grp if r["shared_san"]),
            "avg_san": _mean([r["san_count"] for r in grp]),
            "max_san": max((r["san_count"] for r in grp), default=0),
            "avg_validity_days": _mean([float(v) for v in validity]),
            "avg_days_left": _mean(days),
            "expiring30": sum(1 for r in grp if r["flags"]["expiring30"]),
            "expired": sum(1 for r in grp if r["flags"]["expired"]),
            "top_schools": [
                {"id": r["id"], "name": r["name"], "domain": r["domain"], "tier": r["tier"],
                 "days_left": r["days_left"], "san_count": r["san_count"]}
                for r in schools[:6]
            ],
        })
    out.sort(key=lambda p: (-p["count"], p["provider"]))
    for p in out:
        p["rank"] = out.index(p) + 1
    return out


def build_overview(scan: dict | None, rows: list[dict]) -> dict:
    if scan is None:
        return {"empty": True, "scan": None}

    total = len(rows)
    ok = [r for r in rows if r["status"] == "ok"]
    failed = total - len(ok)
    n = len(ok)
    type_counts = Counter(r["cert_type"] for r in ok)
    val_counts = Counter(r["validation"] for r in ok)
    days = [r["days_left"] for r in ok if r["days_left"] is not None]
    validity = [int(r["validity_days"]) for r in ok if r["validity_days"]]
    validity_vals = [float(v) for v in validity]
    sans = [r["san_count"] for r in ok]
    providers = build_provider_stats(rows)

    expiry_counts = Counter(r["expiry_bucket"] for r in ok)
    validity_counts = Counter(r["validity_bucket"] for r in ok if r["validity_bucket"])
    san_bucket_counts = Counter()
    for c in sans:
        if c <= 1:
            san_bucket_counts["1"] += 1
        elif c <= 3:
            san_bucket_counts["2–3"] += 1
        elif c <= 9:
            san_bucket_counts["4–9"] += 1
        elif c <= 19:
            san_bucket_counts["10–19"] += 1
        else:
            san_bucket_counts["20+"] += 1

    key_counts = Counter(r["key_type"] or "未知" for r in ok)
    key_spec_counts = Counter(f"{r['key_type']} {r['key_bits']}" for r in ok)
    sig_counts = Counter(r["sig_alg"] or "未知" for r in ok)
    tls_counts = Counter(r["tls_version"] or "未知" for r in ok)
    cipher_counts = Counter(r["cipher"] or "未知" for r in ok)
    alg_counts = Counter("h2" if r["alpn"] == "h2" else "HTTP/1.1" if r["alpn"] == "http/1.1" else "未协商 ALPN" for r in ok)

    tier_stats = _group_stats(rows, "tier", TIER_ORDER)
    category_stats = _group_stats(rows, "category")
    province_stats = _group_stats(rows, "province")
    province_stats.sort(key=lambda p: (-p["ok"], -p["total"], p["key"]))

    mainland = [r for r in rows if r["tier"] != "港澳台"]
    hmt = [r for r in rows if r["tier"] == "港澳台"]

    def _region(grp: list[dict]) -> dict:
        g_ok = [r for r in grp if r["status"] == "ok"]
        tc = Counter(r["cert_type"] for r in g_ok)
        return {
            "total": len(grp), "ok": len(g_ok),
            "commercial": tc.get("commercial", 0), "free": tc.get("free", 0),
            "other": tc.get("other", 0) + tc.get("self_signed", 0),
            "commercial_rate": pct(tc.get("commercial", 0), len(g_ok)),
            "free_rate": pct(tc.get("free", 0), len(g_ok)),
        }

    ok_prov = [p for p in province_stats if p["ok"] >= 5]
    top_provider = providers[0] if providers else None
    top3_share = round(sum(p["share"] for p in providers[:3]), 1)

    wildcard_count = sum(1 for r in ok if r["wildcard"])
    shared_count = sum(1 for r in ok if r["shared_san"])
    expiring30 = sum(1 for r in ok if r["flags"]["expiring30"])
    expiring90 = sum(1 for r in ok if r["days_left"] is not None and 0 <= r["days_left"] <= 90)
    expired = sum(1 for r in ok if r["flags"]["expired"])
    ov_ev = sum(1 for r in ok if r["validation"] in ("OV", "EV"))
    tls13 = sum(1 for r in ok if r["tls13"])
    ecdsa = sum(1 for r in ok if r["key_type"] in ("ECDSA", "Ed25519", "Ed448"))
    weak = sum(1 for r in ok if r["flags"]["weak"])
    untrusted = sum(1 for r in ok if r["flags"]["untrusted"])
    mismatch = sum(1 for r in ok if r["flags"]["hostname_mismatch"])
    trust_breakdown = Counter(r["trust_status"] for r in ok if r["trust_status"] and r["trust_status"] != "trusted")
    chinese_ca = sum(1 for r in ok if r["cert_type"] == "commercial" and any(h in (r["provider"] or "") for h in CHINESE_CA_HINTS))

    kpis = {
        "total": total, "ok": n, "failed": failed, "fail_rate": pct(failed, total),
        "commercial": type_counts.get("commercial", 0),
        "free": type_counts.get("free", 0),
        "other": type_counts.get("other", 0) + type_counts.get("self_signed", 0),
        "self_signed": type_counts.get("self_signed", 0),
        "commercial_rate": pct(type_counts.get("commercial", 0), n),
        "free_rate": pct(type_counts.get("free", 0), n),
        "other_rate": pct(type_counts.get("other", 0) + type_counts.get("self_signed", 0), n),
        "ov_ev": ov_ev, "ov_ev_rate": pct(ov_ev, n),
        "dv": val_counts.get("DV", 0), "dv_rate": pct(val_counts.get("DV", 0), n),
        "ev": val_counts.get("EV", 0),
        "avg_days_left": _mean([float(d) for d in days]),
        "median_days_left": _median([float(d) for d in days]),
        "min_days_left": min(days) if days else None,
        "avg_validity_days": _mean(validity_vals),
        "expiring30": expiring30, "expiring90": expiring90, "expired": expired,
        "wildcard": wildcard_count, "wildcard_rate": pct(wildcard_count, n),
        "shared_san": shared_count, "shared_san_rate": pct(shared_count, n),
        "avg_san": _mean([float(s) for s in sans]), "median_san": _median([float(s) for s in sans]),
        "max_san": max(sans) if sans else 0,
        "multi_san": sum(1 for s in sans if s >= 4),
        "tls13": tls13, "tls13_rate": pct(tls13, n),
        "ecdsa": ecdsa, "ecdsa_rate": pct(ecdsa, n),
        "weak": weak, "sha1_sig": sum(1 for r in ok if r["sha1_sig"]),
        "untrusted": untrusted, "hostname_mismatch": mismatch,
        "trust_incomplete_chain": trust_breakdown.get("incomplete_chain", 0),
        "trust_handshake_failed": trust_breakdown.get("handshake_failed", 0),
        "trust_expired": trust_breakdown.get("expired", 0),
        "trust_mismatch": trust_breakdown.get("mismatch", 0),
        "trust_other": trust_breakdown.get("untrusted", 0),
        "chinese_ca": chinese_ca, "chinese_ca_rate": pct(chinese_ca, type_counts.get("commercial", 0)),
        "top_provider": top_provider["provider"] if top_provider else None,
        "top_provider_share": top_provider["share"] if top_provider else 0.0,
        "top3_provider_share": top3_share,
        "provider_count": len(providers),
    }

    return {
        "empty": False,
        # 切片生成时刻 == 该次扫描完成时刻，历史快照回放时固定不变（线上/本地口径一致）
        "generated_at": (parse_dt(scan["finished_at"]) or datetime.now(timezone.utc)).isoformat(timespec="seconds"),
        "scan": {
            "id": scan["id"], "started_at": scan["started_at"], "finished_at": scan["finished_at"],
            "duration_ms": scan["duration_ms"], "trigger": scan["trigger"],
            "total": scan["total"], "done": scan["done"],
            "succeeded": scan["succeeded"], "failed": scan["failed"],
        },
        "kpis": kpis,
        "cert_type": _distribution(Counter(r["cert_type"] for r in ok), TYPE_ORDER, TYPE_LABELS),
        "validation": _distribution(val_counts, VALIDATION_ORDER),
        "expiry": _distribution(expiry_counts, EXPIRY_ORDER),
        "validity": _distribution(validity_counts, VALIDITY_ORDER),
        "san_dist": _distribution(san_bucket_counts, SAN_ORDER),
        "providers": providers,
        "provider_top": [
            {k: p[k] for k in ("provider", "count", "share", "cert_type", "is_free", "is_chinese",
                               "ov_ev", "dv", "wildcard_count", "avg_days_left", "avg_san")}
            for p in providers[:12]
        ],
        "tiers": tier_stats,
        "categories": category_stats[:9],
        "provinces": province_stats,
        "regions": {"mainland": _region(mainland), "hmt": _region(hmt)},
        "tls_versions": _distribution(tls_counts),
        "key_types": _distribution(key_counts),
        "key_specs": _distribution(key_spec_counts),
        "sig_algs": _distribution(sig_counts),
        "ciphers": _distribution(cipher_counts)[:8],
        "alpn": _distribution(alg_counts),
        "validation_by_tier": [
            {"tier": t["key"], "ok": t["ok"], "ov_ev": t["ov_ev"], "ov_ev_rate": t["ov_ev_rate"], "dv_rate": round(100 - t["ov_ev_rate"], 1) if t["ok"] else 0}
            for t in tier_stats if t["key"] != "港澳台"
        ],
    }


def build_meta(scan: dict | None, rows: list[dict]) -> dict:
    providers = sorted({r["provider"] for r in rows if r["status"] == "ok" and r.get("provider")})
    provinces = sorted({r["province"] for r in rows if r.get("province")}, key=lambda p: (p in ("中国香港", "中国澳门", "中国台湾"), p))
    categories = sorted({r["category"] for r in rows if r.get("category")})
    latest = None
    if scan is not None:
        latest = {
            "id": scan["id"], "status": scan["status"], "started_at": scan["started_at"],
            "finished_at": scan["finished_at"], "duration_ms": scan["duration_ms"],
            "trigger": scan["trigger"], "total": scan["total"], "done": scan["done"],
            "succeeded": scan["succeeded"], "failed": scan["failed"], "message": scan["message"],
        }
    return {
        "app": "CertScope 高校证书观测台",
        "version": "1.0.0",
        "scan": latest,
        "total_universities": len(rows),
        "filters": {
            "provinces": provinces,
            "tiers": TIER_ORDER,
            "categories": categories,
            "providers": providers,
            "cert_types": [{"key": k, "label": TYPE_LABELS[k]} for k in TYPE_ORDER],
            "validations": VALIDATION_ORDER,
            "flags": [{"key": k, "label": v} for k, v in FLAG_LABELS.items()],
        },
        "notes": {
            "cert_type": "免费 CA 指 Let's Encrypt、Google Trust Services、ZeroSSL、Buypass；其余有明确商业品牌的公共 CA 归为商业证书；未识别机构/内部 CA 归为其他。",
            "validation": "OV/EV 依据证书主体是否包含经核验的组织名称及 EV 策略 OID 推断；DV 仅验证域名控制权。",
            "trust": "信任校验使用 certifi 根证书库，对实际访问的官网主机名执行完整链校验。",
            "target": "扫描目标优先为 www.<domain>，不可达时回退裸域；有效期、SAN 等均来自实时 TLS 握手获得的叶证书。",
        },
    }


def _sort_rows(items: list[tuple[dict, dict | None]], sort: str, order: str) -> list[tuple[dict, dict | None]]:
    desc = order.lower() == "desc"

    def key(pair):
        r = pair[0]
        v = r.get(sort)
        if sort == "days_left":
            return (v is None, 0 if v is None else (-v if desc else v))
        if sort == "san_count":
            return (r["status"] != "ok", 0 if v is None else (-v if desc else v))
        if sort == "external_san_count":
            return (r["status"] != "ok", 0 if v is None else (-v if desc else v))
        if sort in ("valid_to", "valid_from", "name", "provider", "province", "tier", "validity_days", "id"):
            if v is None:
                return (True, "")
            if isinstance(v, (int, float)):
                return (False, -v if desc else v)
            text = str(v)
            if sort == "name":
                # 中文按 Unicode 码位排序；港澳台/分页展示仍以默认顺序为主
                return (False, text)
            if sort == "provider":
                return (False, _neg_str(text) if desc else text)
            return (False, _neg_str(text) if desc else text)
        return (False, 0)

    def _neg_str(s: str) -> str:
        return "".join(chr(0x10FFFF - ord(ch)) for ch in s)

    return sorted(items, key=key)


def query_universities(rows: list[dict], params: dict) -> dict:
    items: list[dict] = list(rows)
    search = (params.get("search") or "").strip().lower()
    if search:
        def match(r: dict) -> bool:
            hay = " ".join(str(r.get(k) or "") for k in (
                "name", "short_name", "domain", "scanned_host", "provider", "issuer_cn", "issuer_o",
                "subject_cn", "subject_o", "province", "city", "ip", "error",
            )).lower()
            return all(token in hay for token in search.split())
        items = [r for r in items if match(r)]

    province = (params.get("province") or "").strip()
    if province:
        vals = {v.strip() for v in province.split(",") if v.strip()}
        items = [r for r in items if r.get("province") in vals]
    category = (params.get("category") or "").strip()
    if category:
        items = [r for r in items if r.get("category") == category]
    city = (params.get("city") or "").strip()
    if city:
        items = [r for r in items if r.get("city") == city]
    tier = (params.get("tier") or "").strip()
    if tier:
        vals = {v.strip() for v in tier.split(",") if v.strip()}
        items = [r for r in items if r.get("tier") in vals]
    cert_type = (params.get("cert_type") or "").strip()
    if cert_type:
        vals = {v.strip() for v in cert_type.split(",") if v.strip()}
        items = [r for r in items if r.get("cert_type") in vals]
    provider = (params.get("provider") or "").strip()
    if provider:
        vals = {v.strip() for v in provider.split(",") if v.strip()}
        items = [r for r in items if r.get("provider") in vals]
    validation = (params.get("validation") or "").strip()
    if validation:
        vals = {v.strip() for v in validation.split(",") if v.strip()}
        items = [r for r in items if r.get("validation") in vals]
    status = (params.get("status") or "ok").strip()
    if status == "ok":
        items = [r for r in items if r["status"] == "ok"]
    elif status == "failed":
        items = [r for r in items if r["status"] != "ok"]
    flags = [f.strip() for f in (params.get("flag") or "").split(",") if f.strip()]
    if flags:
        items = [r for r in items if all(r["flags"].get(f) for f in flags)]

    sort = (params.get("sort") or "id").strip()
    order = (params.get("order") or ("asc" if sort in ("id", "name", "days_left", "valid_to", "provider") else "desc")).strip().lower()
    if sort not in ("id", "name", "days_left", "valid_to", "san_count", "external_san_count", "provider", "province", "tier", "validity_days"):
        sort = "id"
    items = [p[0] for p in _sort_rows([(r, None) for r in items], sort, order)]

    try:
        page = max(1, int(params.get("page") or 1))
    except ValueError:
        page = 1
    try:
        page_size = min(100, max(1, int(params.get("page_size") or 15)))
    except ValueError:
        page_size = 15
    total = len(items)
    start = (page - 1) * page_size
    page_items = items[start:start + page_size]

    # 摘要字段，减少列表响应体积
    slim_keys = (
        "id", "name", "short_name", "province", "city", "tier", "category", "domain", "homepage",
        "status", "error", "scanned_host", "tls_version", "tls13", "key_type", "key_bits",
        "provider", "cert_type", "validation", "valid_from", "valid_to", "validity_days",
        "validity_bucket", "days_left", "expiry_bucket", "trusted", "trust_status", "verify_error", "hostname_match",
        "wildcard", "san_count", "sans", "shared_san", "external_san_count", "external_bases", "chain_len", "flags",
        "issuer_o", "issuer_cn", "subject_cn", "subject_o", "sig_alg", "ip",
    )
    return {
        "total": total, "page": page, "page_size": page_size,
        "pages": max(1, math.ceil(total / page_size)) if total else 1,
        "items": [{k: r.get(k) for k in slim_keys} for r in page_items],
    }


def get_university_detail(uid: int, date: str | None = None) -> dict | None:
    conn = get_conn()
    try:
        if date:
            snap = scan_for_date(conn, date)
            if snap is None:
                raise UnknownDate(f"没有 {date} 的观测快照")
            scan, raw = load_latest_rows(conn, snap["scan_id"])
            now = parse_dt(scan["finished_at"]) if scan else None
            now = now or datetime.now(timezone.utc)
        else:
            scan, raw = load_latest_rows(conn)
        now = (parse_dt(scan["finished_at"]) if scan else None) or datetime.now(timezone.utc)
        if scan is None:
            return None
        rows = [serialize_row(r, now) for r in raw]
        row = next((r for r in rows if r["id"] == uid), None)
        if row is None:
            return None
        raw_row = next((r for r in raw if r["university_id"] == uid), None)
        row["chain"] = _loads(raw_row["chain_json"] if raw_row else None, [])
        # 历史扫描记录（包含当前）
        history = []
        hist_rows = conn.execute(
            """
            SELECT s.id AS scan_id, s.finished_at, r.provider, r.cert_type, r.validation, r.valid_to, r.status, r.trusted
            FROM results r JOIN scans s ON s.id = r.scan_id
            WHERE r.university_id = ? AND s.status = 'completed' AND s.id <= ?
            ORDER BY s.id DESC LIMIT 12
            """,
            (uid, scan["id"]),
        ).fetchall()
        for h in hist_rows:
            vt = parse_dt(h["valid_to"]) if h["valid_to"] else None
            history.append({
                "scan_id": h["scan_id"], "finished_at": h["finished_at"], "provider": h["provider"],
                "cert_type": h["cert_type"], "validation": h["validation"], "status": h["status"],
                "trusted": bool(h["trusted"]) if h["trusted"] is not None else None,
                "valid_to": h["valid_to"],
                "days_left": math.floor((vt - now).total_seconds() / 86400) if vt else None,
            })
        row["history"] = history
        return row
    finally:
        conn.close()


def build_insights(rows: list[dict], scan: dict | None) -> dict:
    if scan is None or not rows:
        return {"cards": [], "watchlist": [], "san_watch": [], "largest_san": [], "notes": []}

    ok = [r for r in rows if r["status"] == "ok"]
    n = len(ok)
    tc = Counter(r["cert_type"] for r in ok)
    commercial, free = tc.get("commercial", 0), tc.get("free", 0)
    tier_map = {t["key"]: t for t in _group_stats(rows, "tier", TIER_ORDER)}
    t985, t_other = tier_map.get("985", {}), tier_map.get("其他本科", {})
    prov = build_provider_stats(rows)
    top_prov = prov[0] if prov else None
    top3 = round(sum(p["share"] for p in prov[:3]), 1)
    expiring = sorted([r for r in ok if r["days_left"] is not None and 0 <= r["days_left"] <= 30], key=lambda r: r["days_left"])
    expired = [r for r in ok if r["flags"]["expired"]]
    wildcard = [r for r in ok if r["wildcard"]]
    shared = sorted([r for r in ok if r["shared_san"]], key=lambda r: -r["external_san_count"])
    ov_ev = [r for r in ok if r["validation"] in ("OV", "EV")]
    tls13 = [r for r in ok if r["tls13"]]
    weak = [r for r in ok if r["flags"]["weak"]]
    untrusted = [r for r in ok if r["flags"]["untrusted"]]
    trust_breakdown = Counter(r["trust_status"] for r in ok if r["trust_status"] and r["trust_status"] != "trusted")
    chinese = [r for r in ok if r["cert_type"] == "commercial" and any(h in (r["provider"] or "") for h in CHINESE_CA_HINTS)]
    all_chinese = [r for r in ok if any(h in (r["provider"] or "") for h in CHINESE_CA_HINTS)]
    provinces_ok = [p for p in _group_stats(rows, "province") if p["ok"] >= 5]
    free_leader = max(provinces_ok, key=lambda p: p["free_rate"]) if provinces_ok else None
    commercial_leader = max(provinces_ok, key=lambda p: p["commercial_rate"]) if provinces_ok else None
    region = {k: _region_stats(v) for k, v in {
        "mainland": [r for r in rows if r["tier"] != "港澳台"],
        "hmt": [r for r in rows if r["tier"] == "港澳台"],
    }.items()}

    cards = []

    # 1. 免费 vs 商业
    if free >= commercial:
        title = f"免费证书以 {pct(free, n)}% 的占比略胜一筹"
    else:
        title = f"商业证书仍占上风：{pct(commercial, n)}% 的官网在用"
    cards.append({
        "id": "mix", "tone": "ink", "metric": f"{pct(free, n)}%", "metric_label": "免费证书占比",
        "title": title,
        "body": f"成功获取证书的 {n} 所高校中，商业证书 {commercial} 所、免费证书 {free} 所、其他或自签名 {n - commercial - free} 所。",
        "points": [
            {"label": "商业证书", "value": commercial, "share": pct(commercial, n)},
            {"label": "免费证书", "value": free, "share": pct(free, n)},
            {"label": "其他 / 自签名", "value": n - commercial - free, "share": pct(n - commercial - free, n)},
        ],
    })

    # 2. 院校层次差异
    if t985.get("ok") and t_other.get("ok"):
        gap = round(t985["commercial_rate"] - t_other["commercial_rate"], 1)
        if gap >= 0:
            title = f"985 高校的商业证书偏好高出其他本科 {gap} 个百分点"
            body = (f"985 高校商业证书占比 {t985['commercial_rate']}%（免费 {t985['free_rate']}%），"
                    f"其他本科为 {t_other['commercial_rate']}%（免费 {t_other['free_rate']}%）。")
        else:
            title = f"其他本科的商业证书占比反超 985 高校 {abs(gap)} 个百分点"
            body = (f"985 高校商业证书占比 {t985['commercial_rate']}%（免费 {t985['free_rate']}%），"
                    f"其他本科为 {t_other['commercial_rate']}%（免费 {t_other['free_rate']}%）。")
        cards.append({
            "id": "tier", "tone": "blue", "metric": f"{abs(gap)} pp", "metric_label": "商业证书占比差",
            "title": title, "body": body,
            "points": [
                {"label": "985 高校", "value": t985.get("ok"), "share": t985.get("commercial_rate")},
                {"label": "211 高校", "value": tier_map.get("211", {}).get("ok"), "share": tier_map.get("211", {}).get("commercial_rate")},
                {"label": "其他本科", "value": t_other.get("ok"), "share": t_other.get("commercial_rate")},
            ],
        })

    # 3. 提供商集中度
    if top_prov:
        dc_family = sum(p["count"] for p in prov if p["provider"] in ("DigiCert", "GeoTrust", "RapidSSL", "Thawte"))
        dc_note = ""
        if dc_family and top_prov["provider"] in ("DigiCert", "GeoTrust", "RapidSSL", "Thawte"):
            dc_note = f"若把 DigiCert 旗下 GeoTrust、RapidSSL、Thawte 合并计算，DigiCert 系合计 {dc_family} 所（{pct(dc_family, n)}%）。"
        cards.append({
            "id": "provider", "tone": "vermilion", "metric": f"{top_prov['share']}%", "metric_label": "第一大提供商份额",
            "title": f"{top_prov['provider']} 领先，TOP3 合计拿下 {top3}%",
            "body": (f"共识别 {len(prov)} 家签发机构；{top_prov['provider']} 服务 {top_prov['count']} 所高校，"
                     f"前三名合计占比 {top3}%。" + dc_note),
            "points": [
                {"label": p["provider"], "value": p["count"], "share": p["share"]} for p in prov[:3]
            ],
        })

    # 4. 到期预警
    next_exp = expiring[0] if expiring else None
    cards.append({
        "id": "expiry", "tone": "amber" if (expiring or expired) else "green",
        "metric": str(len(expiring) + len(expired)),
        "metric_label": "30 天内到期 / 已过期",
        "title": ("有证书已过期或进入 30 天续期窗口" if (expiring or expired) else "暂无 30 天内到期的证书"),
        "body": (
            f"已过期 {len(expired)} 所，30 天内到期 {len(expiring)} 所，90 天内到期合计 "
            f"{sum(1 for r in ok if r['days_left'] is not None and 0 <= r['days_left'] <= 90)} 所。"
            + (f"最早到期的是 {next_exp['name']}（剩余 {next_exp['days_left']} 天）。" if next_exp else "")
        ),
        "points": [
            {"label": "已过期", "value": len(expired), "share": None},
            {"label": "30 天内", "value": len(expiring), "share": None},
            {"label": "31–90 天", "value": sum(1 for r in ok if r["days_left"] is not None and 30 < r["days_left"] <= 90), "share": None},
        ],
    })

    # 5. SAN 外溢与通配符
    san_top = shared[0] if shared else None
    cards.append({
        "id": "san", "tone": "green", "metric": f"{pct(len(shared), n)}%", "metric_label": "证书 SAN 跨越其他主域",
        "title": f"{len(wildcard)} 所高校使用通配符证书，{len(shared)} 所的证书覆盖了其他主域",
        "body": (
            f"平均每张证书携带 {_mean([float(r['san_count']) for r in ok])} 个 SAN 域名；"
            + (f"外域覆盖最多的是 {san_top['name']}，一张证书包含 {san_top['external_san_count']} 个外域 SAN、涉及 {len(san_top['external_bases'])} 个其他主域。" if san_top else "未发现跨主域使用 SAN 的情况。")
        ),
        "points": [
            {"label": "通配符证书", "value": len(wildcard), "share": pct(len(wildcard), n)},
            {"label": "跨主域 SAN", "value": len(shared), "share": pct(len(shared), n)},
            {"label": "SAN ≥ 4", "value": sum(1 for r in ok if r["san_count"] >= 4), "share": pct(sum(1 for r in ok if r["san_count"] >= 4), n)},
        ],
    })

    # 6. 验证级别
    if n:
        cards.append({
            "id": "validation", "tone": "blue", "metric": f"{pct(len(ov_ev), n)}%", "metric_label": "OV / EV 证书占比",
            "title": f"近 {pct(len(ov_ev), n)}% 的官网展示了经核验的组织身份",
            "body": (f"OV/EV 证书共 {len(ov_ev)} 张，其余 {n - len(ov_ev)} 张为 DV 域名验证证书。"
                     f"985 高校的 OV/EV 占比为 {t985.get('ov_ev_rate', 0)}%，其他本科为 {t_other.get('ov_ev_rate', 0)}%。"),
            "points": [
                {"label": "DV 域名验证", "value": n - len(ov_ev), "share": pct(n - len(ov_ev), n)},
                {"label": "OV 组织验证", "value": sum(1 for r in ok if r["validation"] == "OV"), "share": pct(sum(1 for r in ok if r["validation"] == "OV"), n)},
                {"label": "EV 扩展验证", "value": sum(1 for r in ok if r["validation"] == "EV"), "share": pct(sum(1 for r in ok if r["validation"] == "EV"), n)},
            ],
        })

    # 7. 协议与算法
    cards.append({
        "id": "tls", "tone": "ink", "metric": f"{pct(len(tls13), n)}%", "metric_label": "支持 TLS 1.3",
        "title": f"TLS 1.3 支持率 {pct(len(tls13), n)}%，ECC 证书占比 {pct(sum(1 for r in ok if r['key_type'] in ('ECDSA', 'Ed25519', 'Ed448')), n)}%",
        "body": (f"{len(weak)} 张证书仍存在弱密钥或 SHA-1 签名；{len(untrusted)} 张未通过 certifi 完整链校验"
                 f"（其中证书链不完整 {trust_breakdown.get('incomplete_chain', 0)} 张、校验握手失败 {trust_breakdown.get('handshake_failed', 0)} 张，"
                 f"主机名不匹配 {sum(1 for r in ok if not r['hostname_match'])} 张）。"),
        "points": [
            {"label": "TLS 1.3", "value": len(tls13), "share": pct(len(tls13), n)},
            {"label": "RSA 证书", "value": sum(1 for r in ok if r["key_type"] == "RSA"), "share": pct(sum(1 for r in ok if r["key_type"] == "RSA"), n)},
            {"label": "ECC / EdDSA", "value": sum(1 for r in ok if r["key_type"] in ("ECDSA", "Ed25519", "Ed448")), "share": pct(sum(1 for r in ok if r["key_type"] in ("ECDSA", "Ed25519", "Ed448")), n)},
        ],
    })

    # 8. 国产 CA
    if commercial:
        cards.append({
            "id": "chinese_ca", "tone": "vermilion", "metric": f"{pct(len(chinese), commercial)}%", "metric_label": "商业证书中的国产 CA 份额",
            "title": f"国产商业 CA 拿下 {pct(len(chinese), commercial)}% 的商业证书",
            "body": (f"在 {commercial} 张商业证书中，{len(chinese)} 张由国产商业 CA 签发；"
                     f"若计入所有类型，国产 CA 共服务 {len(all_chinese)} 所高校。"),
            "points": [
                {"label": "国产商业 CA", "value": len(chinese), "share": pct(len(chinese), commercial)},
                {"label": "外资商业 CA", "value": commercial - len(chinese), "share": pct(commercial - len(chinese), commercial)},
                {"label": "免费 CA", "value": free, "share": pct(free, n)},
            ],
        })

    # watchlist：按剩余天数升序，优先展示已过期与 90 天内到期
    watch_pool = sorted(
        [r for r in ok if r["days_left"] is not None],
        key=lambda r: (r["days_left"], r["name"]),
    )
    watch = [r for r in watch_pool if r["days_left"] <= 90][:10]
    if len(watch) < 8:
        rest = [r for r in watch_pool if r not in watch][: 8 - len(watch)]
        watch.extend(rest)

    notes = []
    if free_leader:
        notes.append(f"{free_leader['key']} 的免费证书占比最高（{free_leader['free_rate']}%，{free_leader['ok']} 所样本）")
    if commercial_leader:
        notes.append(f"{commercial_leader['key']} 的商业证书占比最高（{commercial_leader['commercial_rate']}%，{commercial_leader['ok']} 所样本）")
    if region["mainland"]["ok"] and region["hmt"]["ok"]:
        notes.append(
            f"内地高校免费证书占比 {region['mainland']['free_rate']}%，港澳台高校为 {region['hmt']['free_rate']}%"
        )

    san_watch = [
        {
            "id": r["id"], "name": r["name"], "domain": r["domain"], "provider": r["provider"],
            "cert_type": r["cert_type"], "san_count": r["san_count"],
            "external_san_count": r["external_san_count"], "external_bases": r["external_bases"],
            "wildcard": r["wildcard"], "days_left": r["days_left"],
            "preview": r["sans"][:8],
        }
        for r in shared[:6]
    ]
    largest_san = [
        {
            "id": r["id"], "name": r["name"], "domain": r["domain"], "provider": r["provider"],
            "san_count": r["san_count"], "external_san_count": r["external_san_count"],
            "external_bases": r["external_bases"], "wildcard": r["wildcard"],
            "days_left": r["days_left"], "preview": r["sans"][:10],
        }
        for r in sorted(ok, key=lambda r: (-r["san_count"], r["name"]))[:8]
    ]
    watchlist = [
        {
            "id": r["id"], "name": r["name"], "short_name": r["short_name"], "province": r["province"],
            "tier": r["tier"], "domain": r["domain"], "scanned_host": r["scanned_host"],
            "provider": r["provider"], "cert_type": r["cert_type"], "validation": r["validation"],
            "valid_to": r["valid_to"], "days_left": r["days_left"], "wildcard": r["wildcard"],
            "san_count": r["san_count"], "trusted": r["trusted"], "hostname_match": r["hostname_match"],
            "expired": r["flags"]["expired"],
        }
        for r in watch
    ]
    return {"cards": cards, "watchlist": watchlist, "san_watch": san_watch, "largest_san": largest_san, "notes": notes}


def _region_stats(grp: list[dict]) -> dict:
    g_ok = [r for r in grp if r["status"] == "ok"]
    tc = Counter(r["cert_type"] for r in g_ok)
    return {
        "total": len(grp), "ok": len(g_ok),
        "commercial": tc.get("commercial", 0), "free": tc.get("free", 0),
        "commercial_rate": pct(tc.get("commercial", 0), len(g_ok)),
        "free_rate": pct(tc.get("free", 0), len(g_ok)),
    }


def build_san_analytics(rows: list[dict]) -> dict:
    ok = [r for r in rows if r["status"] == "ok"]
    n = len(ok)
    sans = [r["san_count"] for r in ok]
    wildcard = [r for r in ok if r["wildcard"]]
    shared = [r for r in ok if r["shared_san"]]
    own_base = [r for r in ok if r["san_count"] == 1 and r["sans"] and r["sans"][0].replace("*.", "", 1) == (r["base_domain"] or r["domain"])]
    apex_and_wildcard = [
        r for r in ok
        if r["wildcard"] and any(s == (r["base_domain"] or r["domain"]) for s in r["sans"])
    ]
    wildcard_scope = Counter()
    for r in ok:
        own = r["base_domain"] or r["domain"]
        for s in r["wildcard_sans"]:
            rest = s[2:]
            if rest == own:
                wildcard_scope["*.主域（泛解析）"] += 1
            elif rest.endswith("." + own):
                wildcard_scope["*.子域通配"] += 1
            else:
                wildcard_scope["*.外域通配"] += 1

    buckets = Counter()
    for c in sans:
        if c <= 1:
            buckets["1"] += 1
        elif c <= 3:
            buckets["2–3"] += 1
        elif c <= 9:
            buckets["4–9"] += 1
        elif c <= 19:
            buckets["10–19"] += 1
        else:
            buckets["20+"] += 1

    return {
        "kpi": {
            "n": n,
            "avg_san": _mean([float(s) for s in sans]), "median_san": _median([float(s) for s in sans]),
            "max_san": max(sans) if sans else 0, "single_san": buckets.get("1", 0),
            "multi_san": sum(1 for s in sans if s >= 4),
            "wildcard": len(wildcard), "wildcard_rate": pct(len(wildcard), n),
            "wildcard_apex_both": len(apex_and_wildcard),
            "shared": len(shared), "shared_rate": pct(len(shared), n),
            "own_base_only": len(own_base),
            "external_san_total": sum(r["external_san_count"] for r in ok),
        },
        "distribution": _distribution(buckets, SAN_ORDER),
        "wildcard_scopes": _distribution(wildcard_scope),
        "shared_cases": [
            {
                "id": r["id"], "name": r["name"], "domain": r["domain"], "provider": r["provider"],
                "cert_type": r["cert_type"], "validation": r["validation"], "wildcard": r["wildcard"],
                "san_count": r["san_count"], "external_san_count": r["external_san_count"],
                "external_bases": r["external_bases"], "external_sans": r["external_sans"][:40],
                "sans": r["sans"][:40], "days_left": r["days_left"], "valid_to": r["valid_to"],
            }
            for r in sorted(shared, key=lambda r: (-r["external_san_count"], -r["san_count"]))[:30]
        ],
        "largest": [
            {
                "id": r["id"], "name": r["name"], "domain": r["domain"], "provider": r["provider"],
                "cert_type": r["cert_type"], "wildcard": r["wildcard"], "san_count": r["san_count"],
                "external_san_count": r["external_san_count"], "external_bases": r["external_bases"],
                "sans": r["sans"][:40], "days_left": r["days_left"],
            }
            for r in sorted(ok, key=lambda r: (-r["san_count"], r["name"]))[:12]
        ],
    }
