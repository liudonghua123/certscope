"""TLS 证书采集器。

对每所高校官网的 443 端口发起真实 TLS 握手，采集叶证书、证书链、协议与套件信息，
并基于证书内容完成提供商归类、SAN 分析、域名匹配与信任链校验。

命令行：
    python -m app.scanner            # 全量扫描
    python -m app.scanner --daily    # 幂等每日扫描：当天已有观测快照则跳过（供定时任务调用）
    python -m app.scanner --limit 10 # 仅扫描前 10 所，用于调试
"""
from __future__ import annotations

import argparse
import asyncio
import json
import socket
import ssl
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import certifi
from cryptography import x509
from cryptography.hazmat.primitives.asymmetric import dsa, ec, ed25519, ed448, rsa
from cryptography.x509.oid import ExtensionOID, NameOID

from .classifier import (
    clean_org,
    classify_provider,
    detect_validation,
    hostname_matches,
    registrable_domain,
    strip_wildcard,
)
from .config import SCAN_TIMEOUT, SCAN_WORKERS, TARGET_PORT
from .db import get_conn, init_db, snapshot_payload, today

RESULT_COLUMNS = [
    "scan_id", "university_id", "status", "error", "scanned_host", "ip", "tls_version", "tls13", "cipher", "alpn",
    "key_type", "key_bits", "sig_alg", "serial", "subject_cn", "subject_o", "issuer_cn",
    "issuer_o", "issuer_c", "valid_from", "valid_to", "validity_days", "trusted",
    "verify_error", "hostname_match", "chain_len", "chain_json", "provider", "cert_type",
    "validation", "wildcard", "san_count", "sans_json", "base_domain", "shared_san",
    "external_san_count", "san_bases_json", "weak_key", "sha1_sig", "scanned_at",
]

_scan_lock = threading.Lock()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


# ---------------------------------------------------------------------------
# 单域名探测
# ---------------------------------------------------------------------------

def _make_ctx(min_ver: ssl.TLSVersion | None = None, max_ver: ssl.TLSVersion | None = None,
              legacy: bool = False) -> ssl.SSLContext:
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    if min_ver is not None:
        ctx.minimum_version = min_ver
    if max_ver is not None:
        ctx.maximum_version = max_ver
    if legacy:
        ctx.minimum_version = ssl.TLSVersion.TLSv1
        ctx.set_ciphers("DEFAULT:@SECLEVEL=0")
    elif min_ver is None:
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    try:
        ctx.set_alpn_protocols(["h2", "http/1.1"])
    except Exception:
        pass
    return ctx


def _dial(host: str, ctx: ssl.SSLContext, timeout: float, port: int = TARGET_PORT):
    sock = socket.create_connection((host, port), timeout=timeout)
    ssock = ctx.wrap_socket(sock, server_hostname=host)
    ssock.settimeout(timeout)
    return ssock


def _collect_leaf(host: str, timeout: float, port: int = TARGET_PORT) -> dict:
    try:
        ssock = _dial(host, _make_ctx(), timeout, port)
    except ssl.SSLError as exc:
        # 极老旧站点：放宽安全级别再试一次，仅为了读到证书
        if "protocol" not in str(exc).lower() and "version" not in str(exc).lower() and "handshake" not in str(exc).lower():
            raise
        ssock = _dial(host, _make_ctx(legacy=True), timeout, port)
    try:
        der = ssock.getpeercert(binary_form=True)
        chain_raw = None
        try:
            chain_raw = ssock.get_unverified_chain()
        except Exception:
            chain_raw = None
        version = ssock.version()
        cipher = ssock.cipher()
        alpn = ssock.selected_alpn_protocol()
        ip = ssock.getpeername()[0]
    finally:
        ssock.close()
    chain = []
    if chain_raw:
        for item in chain_raw:
            if isinstance(item, (bytes, bytearray)):
                chain.append(bytes(item))
    if not chain and der:
        chain = [der]
    return {
        "der": der,
        "chain": chain,
        "tls_version": version,
        "cipher": cipher[0] if cipher else None,
        "alpn": alpn,
        "ip": ip,
    }


def _supports_tls13(host: str, timeout: float, port: int = TARGET_PORT) -> bool:
    try:
        ssock = _dial(host, _make_ctx(min_ver=ssl.TLSVersion.TLSv1_3, max_ver=ssl.TLSVersion.TLSv1_3), timeout, port)
        ssock.close()
        return True
    except Exception:
        return False


def _verify_handshake(host: str, timeout: float, port: int = TARGET_PORT) -> tuple[bool, str | None]:
    ctx = ssl.create_default_context(cafile=certifi.where())
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    try:
        ssock = _dial(host, ctx, timeout, port)
        ssock.close()
        return True, None
    except ssl.SSLCertVerificationError as exc:
        msg = getattr(exc, "verify_message", None) or getattr(exc, "reason", None) or str(exc)
        return False, str(msg)[:180]
    except Exception as exc:
        return False, f"校验握手失败: {str(exc)[:150]}"


def _attr(cert: x509.Certificate, oid: x509.ObjectIdentifier) -> str:
    values = cert.subject.get_attributes_for_oid(oid)
    return str(values[0].value).strip() if values else ""


def _sig_alg(cert: x509.Certificate, key_type: str) -> tuple[str, bool]:
    name = getattr(cert.signature_algorithm_oid, "_name", str(cert.signature_algorithm_oid))
    low = name.lower()
    hash_name = "未知摘要"
    for key, label in (("sha512", "SHA-512"), ("sha384", "SHA-384"), ("sha256", "SHA-256"),
                       ("sha1", "SHA-1"), ("md5", "MD5"), ("ed25519", "Ed25519"), ("ed448", "Ed448")):
        if key in low:
            hash_name = label
            break
    family = {"RSA": "RSA", "ECDSA": "ECDSA", "Ed25519": "Ed25519", "Ed448": "Ed448", "DSA": "DSA"}.get(key_type, key_type or "未知")
    if key_type in ("Ed25519", "Ed448"):
        return hash_name, False
    return f"{hash_name} with {family}", ("sha1" in low or "md5" in low)


def _key_info(cert: x509.Certificate) -> tuple[str, int | None, str | None]:
    pub = cert.public_key()
    if isinstance(pub, rsa.RSAPublicKey):
        return "RSA", pub.key_size, None
    if isinstance(pub, ec.EllipticCurvePublicKey):
        return "ECDSA", pub.key_size, pub.curve.name
    if isinstance(pub, ed25519.Ed25519PublicKey):
        return "Ed25519", 256, "Ed25519"
    if isinstance(pub, ed448.Ed448PublicKey):
        return "Ed448", 456, "Ed448"
    if isinstance(pub, dsa.DSAPublicKey):
        return "DSA", pub.key_size, None
    return "未知", None, None


def _parse_san(cert: x509.Certificate) -> list[str]:
    try:
        ext = cert.extensions.get_extension_for_oid(ExtensionOID.SUBJECT_ALTERNATIVE_NAME)
        values = ext.value.get_values_for_type(x509.DNSName)
    except x509.ExtensionNotFound:
        return []
    except Exception:
        return []
    seen: list[str] = []
    for v in values:
        name = str(v).strip().lower().rstrip(".")
        if name and name not in seen:
            seen.append(name)
    return seen


def _is_ev(cert: x509.Certificate) -> bool:
    try:
        ext = cert.extensions.get_extension_for_oid(ExtensionOID.CERTIFICATE_POLICIES)
        return any(p.policy_identifier.dotted_string == "2.23.140.1.1" for p in ext.value)
    except Exception:
        return False


def _chain_json(chain: list[bytes]) -> tuple[str | None, int]:
    items = []
    for idx, raw in enumerate(chain):
        try:
            c = x509.load_der_x509_certificate(raw)
            items.append({
                "index": idx,
                "subject": c.subject.rfc4514_string(),
                "issuer": c.issuer.rfc4514_string(),
                "subject_cn": _attr(c, NameOID.COMMON_NAME),
                "issuer_cn": c.issuer.get_attributes_for_oid(NameOID.COMMON_NAME)[0].value if c.issuer.get_attributes_for_oid(NameOID.COMMON_NAME) else "",
                "not_before": iso(c.not_valid_before_utc),
                "not_after": iso(c.not_valid_after_utc),
                "is_leaf": idx == 0,
                "self_signed": c.subject == c.issuer,
            })
        except Exception:
            continue
    return (json.dumps(items, ensure_ascii=False) if items else None), (len(items) or 1)


def _failed(domain: str, message: str, now: datetime) -> dict:
    return {
        "status": "failed", "error": message[:220], "scanned_at": iso(now),
        "base_domain": registrable_domain(domain),
    }


def _candidate_hosts(domain: str) -> list[str]:
    """官网通常部署在 www 子域；先探测 www，不可达时回退到裸域。"""
    domain = domain.strip().lower()
    if domain.startswith("www."):
        return [domain]
    return [f"www.{domain}", domain]


def probe_domain(domain: str, timeout: float = SCAN_TIMEOUT, port: int = TARGET_PORT) -> dict:
    """同步探测单个域名，返回与 results 表字段对齐的字典。"""
    now = utcnow()
    leaf = None
    last_exc: Exception | None = None
    scanned_host = domain
    for host in _candidate_hosts(domain):
        for attempt in range(2):
            try:
                leaf = _collect_leaf(host, timeout, port)
                scanned_host = host
                break
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
                if isinstance(exc, socket.gaierror):
                    break
                if attempt == 0:
                    time.sleep(0.3)
        if leaf is not None:
            break

    if leaf is None:
        exc = last_exc
        if isinstance(exc, socket.gaierror):
            message = "DNS 解析失败"
        elif isinstance(exc, (socket.timeout, TimeoutError)):
            message = "连接超时"
        elif isinstance(exc, ConnectionRefusedError):
            message = "连接被拒绝（443 端口未开放）"
        elif isinstance(exc, ssl.SSLError):
            message = f"TLS 握手失败：{exc.reason or exc}"
        else:
            message = f"连接失败：{exc}"
        return _failed(domain, message, now)

    try:
        der = leaf["der"]
        cert = x509.load_der_x509_certificate(der)
        chain = leaf["chain"]
    except Exception as exc:  # noqa: BLE001
        return _failed(domain, f"证书解析失败：{exc}", now)

    host = scanned_host

    # 协议能力
    tls_version = leaf["tls_version"] or ""
    tls13 = tls_version == "TLSv1.3"
    if not tls13:
        tls13 = _supports_tls13(host, timeout, port)
    trusted, verify_error = _verify_handshake(host, timeout, port)

    subject_cn = _attr(cert, NameOID.COMMON_NAME)
    subject_o = _attr(cert, NameOID.ORGANIZATION_NAME)
    issuer_cn = str(cert.issuer.get_attributes_for_oid(NameOID.COMMON_NAME)[0].value).strip() if cert.issuer.get_attributes_for_oid(NameOID.COMMON_NAME) else ""
    issuer_o = str(cert.issuer.get_attributes_for_oid(NameOID.ORGANIZATION_NAME)[0].value).strip() if cert.issuer.get_attributes_for_oid(NameOID.ORGANIZATION_NAME) else ""
    issuer_c = str(cert.issuer.get_attributes_for_oid(NameOID.COUNTRY_NAME)[0].value).strip() if cert.issuer.get_attributes_for_oid(NameOID.COUNTRY_NAME) else ""

    subject_rfc = cert.subject.rfc4514_string()
    issuer_rfc = cert.issuer.rfc4514_string()
    chain_json, chain_len = _chain_json(chain)

    key_type, key_bits, _curve = _key_info(cert)
    sig_alg, sha1_sig = _sig_alg(cert, key_type)
    weak_key = bool((key_type == "RSA" and (key_bits or 0) < 2048) or (key_type == "ECDSA" and (key_bits or 0) < 224) or key_type == "DSA")

    sans = _parse_san(cert)
    own_base = registrable_domain(host)

    is_self_signed = subject_rfc == issuer_rfc
    if is_self_signed:
        provider, cert_type, validation = "自签名", "self_signed", "自签名"
    else:
        provider, cert_type = classify_provider(issuer_o, issuer_cn)
        has_org = clean_org(subject_o, issuer_o)
        validation = detect_validation(has_org, _is_ev(cert), cert_type)

    match_names = sans if sans else ([subject_cn] if subject_cn else [])
    host_match = hostname_matches(host, match_names)

    san_bases = sorted({registrable_domain(strip_wildcard(s)) for s in sans if strip_wildcard(s)})
    external_bases = [b for b in san_bases if b != own_base]
    external_san_count = sum(1 for s in sans if registrable_domain(strip_wildcard(s)) != own_base)
    wildcard = any(s.startswith("*.") for s in sans)

    valid_from = cert.not_valid_before_utc
    valid_to = cert.not_valid_after_utc
    validity_days = int(round((valid_to - valid_from).total_seconds() / 86400))

    return {
        "status": "ok",
        "error": None,
        "scanned_host": host,
        "ip": leaf["ip"],
        "tls_version": tls_version,
        "tls13": int(tls13),
        "cipher": leaf["cipher"],
        "alpn": leaf["alpn"],
        "key_type": key_type,
        "key_bits": key_bits,
        "sig_alg": sig_alg,
        "serial": format(cert.serial_number, "X"),
        "subject_cn": subject_cn,
        "subject_o": subject_o,
        "issuer_cn": issuer_cn,
        "issuer_o": issuer_o,
        "issuer_c": issuer_c,
        "valid_from": iso(valid_from),
        "valid_to": iso(valid_to),
        "validity_days": validity_days,
        "trusted": int(trusted),
        "verify_error": verify_error,
        "hostname_match": int(host_match),
        "chain_len": chain_len,
        "chain_json": chain_json,
        "provider": provider,
        "cert_type": cert_type,
        "validation": validation,
        "wildcard": int(wildcard),
        "san_count": len(sans),
        "sans_json": json.dumps(sans, ensure_ascii=False),
        "base_domain": own_base,
        "shared_san": int(bool(external_bases)),
        "external_san_count": external_san_count,
        "san_bases_json": json.dumps(san_bases, ensure_ascii=False),
        "weak_key": int(weak_key),
        "sha1_sig": int(sha1_sig),
        "scanned_at": iso(now),
    }


# ---------------------------------------------------------------------------
# 扫描编排
# ---------------------------------------------------------------------------

class ScanBusyError(RuntimeError):
    pass


async def _scan_all(targets: list[tuple[int, str]], workers: int, timeout: float, on_progress) -> list[dict]:
    loop = asyncio.get_running_loop()
    executor = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="tls-probe")
    sem = asyncio.Semaphore(workers)

    async def one(university_id: int, domain: str) -> dict:
        async with sem:
            try:
                result = await loop.run_in_executor(executor, probe_domain, domain, timeout, TARGET_PORT)
            except Exception as exc:  # noqa: BLE001
                result = _failed(domain, f"探测异常：{exc}", utcnow())
            result["university_id"] = university_id
            return result

    tasks = [asyncio.create_task(one(uid, domain)) for uid, domain in targets]
    results: list[dict] = []
    try:
        for fut in asyncio.as_completed(tasks):
            res = await fut
            results.append(res)
            if on_progress:
                on_progress(len(results), sum(1 for r in results if r.get("status") == "ok"), sum(1 for r in results if r.get("status") != "ok"))
    finally:
        executor.shutdown(wait=False, cancel_futures=True)
    return results


def _run_scan_locked(trigger: str, workers: int, timeout: float, limit: int | None,
                     only: list[str] | None, verbose: bool) -> int:
    conn = get_conn()
    init_db(conn)
    # 清理上一次异常中断遗留的 running 记录
    conn.execute("UPDATE scans SET status = 'failed', finished_at = ?, message = '扫描进程异常中断' WHERE status = 'running'", (iso(utcnow()),))
    conn.commit()

    sql = "SELECT id, name, domain FROM universities"
    params: list = []
    if only:
        placeholders = ",".join("?" for _ in only)
        sql += f" WHERE domain IN ({placeholders})"
        params.extend(only)
    sql += " ORDER BY id"
    unis = conn.execute(sql, params).fetchall()
    if limit:
        unis = unis[:limit]
    if not unis:
        conn.close()
        raise RuntimeError("没有可扫描的高校记录，请检查 universities.csv")

    targets = [(row["id"], row["domain"]) for row in unis]
    total = len(targets)
    started = utcnow()
    t0 = time.perf_counter()
    cur = conn.execute(
        "INSERT INTO scans (started_at, status, trigger, total) VALUES (?, 'running', ?, ?)",
        (iso(started), trigger, total),
    )
    scan_id = int(cur.lastrowid)
    conn.commit()
    if verbose:
        print(f"[scan #{scan_id}] 开始：{total} 所高校，并发 {workers}，超时 {timeout}s", flush=True)

    progress_conn = get_conn()
    last_report = 0

    def on_progress(done: int, ok: int, failed: int) -> None:
        nonlocal last_report
        try:
            progress_conn.execute(
                "UPDATE scans SET done = ?, succeeded = ?, failed = ? WHERE id = ?",
                (done, ok, failed, scan_id),
            )
            progress_conn.commit()
        except Exception:
            pass
        if verbose and (done - last_report >= 15 or done == total):
            last_report = done
            print(f"[scan #{scan_id}] {done}/{total}  成功 {ok}  失败 {failed}", flush=True)

    try:
        results = asyncio.run(_scan_all(targets, workers, timeout, on_progress))
        results.sort(key=lambda r: r["university_id"])
        now = utcnow()
        for res in results:
            row = {
                "scan_id": scan_id,
                "university_id": res["university_id"],
                "status": res["status"],
                "error": res.get("error"),
                "scanned_host": res.get("scanned_host"),
                "ip": res.get("ip"),
                "tls_version": res.get("tls_version"),
                "tls13": res.get("tls13"),
                "cipher": res.get("cipher"),
                "alpn": res.get("alpn"),
                "key_type": res.get("key_type"),
                "key_bits": res.get("key_bits"),
                "sig_alg": res.get("sig_alg"),
                "serial": res.get("serial"),
                "subject_cn": res.get("subject_cn"),
                "subject_o": res.get("subject_o"),
                "issuer_cn": res.get("issuer_cn"),
                "issuer_o": res.get("issuer_o"),
                "issuer_c": res.get("issuer_c"),
                "valid_from": res.get("valid_from"),
                "valid_to": res.get("valid_to"),
                "validity_days": res.get("validity_days"),
                "trusted": res.get("trusted"),
                "verify_error": res.get("verify_error"),
                "hostname_match": res.get("hostname_match"),
                "chain_len": res.get("chain_len"),
                "chain_json": res.get("chain_json"),
                "provider": res.get("provider"),
                "cert_type": res.get("cert_type"),
                "validation": res.get("validation"),
                "wildcard": res.get("wildcard"),
                "san_count": res.get("san_count"),
                "sans_json": res.get("sans_json"),
                "base_domain": res.get("base_domain"),
                "shared_san": res.get("shared_san"),
                "external_san_count": res.get("external_san_count"),
                "san_bases_json": res.get("san_bases_json"),
                "weak_key": res.get("weak_key"),
                "sha1_sig": res.get("sha1_sig"),
                "scanned_at": res.get("scanned_at"),
            }
            conn.execute(
                f"INSERT INTO results ({','.join(RESULT_COLUMNS)}) VALUES ({','.join('?' for _ in RESULT_COLUMNS)}) "
                f"ON CONFLICT(scan_id, university_id) DO UPDATE SET "
                + ",".join(f"{c}=excluded.{c}" for c in RESULT_COLUMNS if c not in ("scan_id", "university_id")),
                [row[c] for c in RESULT_COLUMNS],
            )
        ok = sum(1 for r in results if r["status"] == "ok")
        failed = total - ok
        duration_ms = int((time.perf_counter() - t0) * 1000)
        conn.execute(
            "UPDATE scans SET finished_at=?, status='completed', done=?, succeeded=?, failed=?, duration_ms=?, message=? WHERE id=?",
            (iso(now), total, ok, failed, duration_ms, "扫描完成", scan_id),
        )
        conn.commit()
        if verbose:
            print(f"[scan #{scan_id}] 完成：成功 {ok} / 失败 {failed}，用时 {duration_ms / 1000:.1f}s，写入 {total} 条", flush=True)
        return scan_id
    except Exception as exc:  # noqa: BLE001
        conn.execute(
            "UPDATE scans SET finished_at=?, status='failed', duration_ms=?, message=? WHERE id=?",
            (iso(utcnow()), int((time.perf_counter() - t0) * 1000), f"扫描失败：{exc}"[:300], scan_id),
        )
        conn.commit()
        raise
    finally:
        progress_conn.close()
        conn.close()


def run_scan(trigger: str = "cli", workers: int = SCAN_WORKERS, timeout: float = SCAN_TIMEOUT,
             limit: int | None = None, only: list[str] | None = None, verbose: bool = True) -> int:
    """同步执行一次扫描（CLI 使用）。"""
    if not _scan_lock.acquire(blocking=False):
        raise ScanBusyError("已有扫描任务在运行")
    try:
        return _run_scan_locked(trigger, workers, timeout, limit, only, verbose)
    finally:
        _scan_lock.release()


def is_scan_running() -> bool:
    return _scan_lock.locked()


def start_scan_background(trigger: str = "api", workers: int = SCAN_WORKERS, timeout: float = SCAN_TIMEOUT,
                          limit: int | None = None) -> bool:
    """后台线程启动扫描；若已有任务在跑返回 False。"""
    if not _scan_lock.acquire(blocking=False):
        return False

    def _worker() -> None:
        try:
            _run_scan_locked(trigger, workers, timeout, limit, None, True)
        except Exception as exc:  # noqa: BLE001
            print(f"[scan] 后台扫描失败：{exc}", flush=True)
        finally:
            _scan_lock.release()

    threading.Thread(target=_worker, name="certscope-scan", daemon=True).start()
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="CertScope 高校官网 TLS 证书扫描器")
    parser.add_argument("--workers", type=int, default=SCAN_WORKERS)
    parser.add_argument("--timeout", type=float, default=SCAN_TIMEOUT)
    parser.add_argument("--limit", type=int, default=None, help="只扫描前 N 所（调试）")
    parser.add_argument("--only", default=None, help="逗号分隔的域名列表")
    parser.add_argument("--init-only", action="store_true", help="仅初始化数据库与高校名单")
    parser.add_argument("--daily", action="store_true", help="幂等每日扫描：当天（GMT+8）已有完成快照则跳过")
    parser.add_argument("--force", action="store_true", help="忽略当天已有快照，强制重新采集")
    args = parser.parse_args()

    init_db()
    if args.init_only:
        conn = get_conn()
        n = conn.execute("SELECT COUNT(*) FROM universities").fetchone()[0]
        conn.close()
        print(f"已初始化高校名单：{n} 所")
        return

    if args.daily and not args.force:
        conn = get_conn()
        try:
            snaps = snapshot_payload(conn)
        finally:
            conn.close()
        if snaps["updated_today"]:
            snap = next((s for s in snaps["dates"] if s["date"] == today()), None)
            print(
                f"[daily] {today()} 已有观测快照（scan #{snap['scan_id'] if snap else '—'}，"
                f"{snap['succeeded'] if snap else 0} 成功 / {snap['failed'] if snap else 0} 失败），跳过采集。"
                "如需刷新请加 --force。",
                flush=True,
            )
            return

    only = [s.strip().lower() for s in args.only.split(",") if s.strip()] if args.only else None
    trigger = "daily" if args.daily else ("cli-force" if args.force else "cli")
    run_scan(trigger=trigger, workers=args.workers, timeout=args.timeout, limit=args.limit, only=only)


if __name__ == "__main__":
    main()
