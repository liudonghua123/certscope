"""证书归类、SAN 分析与通用工具。

归类规则是启发式的，用于统计展示：
- 免费 CA：Let's Encrypt / Google Trust Services / ZeroSSL / Buypass（自动化 DV 为主）
- 商业 CA：其余有明确商业品牌的公共 CA
- 自签名：签发者与主体一致
- 其他：未识别的机构 CA / 内部 CA
"""
from __future__ import annotations

import re
from datetime import datetime, timezone

# (关键词, 规范名称, 证书类型)
# 顺序敏感：更具体的品牌放在通用机构名之前
_PROVIDER_RULES: list[tuple[tuple[str, ...], str, str]] = [
    (("let's encrypt", "letsencrypt"), "Let's Encrypt", "free"),
    (("google trust services", "gts ca", "gts r"), "Google Trust Services", "free"),
    (("zerossl",), "ZeroSSL", "free"),
    (("buypass",), "Buypass", "free"),
    (("ssltrus",), "sslTrus 锐安信", "commercial"),
    (("keeptrust", "shanghai huandu"), "KeepTrust 环安信", "commercial"),
    (("xinchacha", "xcc trust", "xincha"), "信查查 XccTrust", "commercial"),
    (("huluwa", "cntrus"), "cnTrus 葫芦娃", "commercial"),
    (("wotrus",), "WoTrus 沃通", "commercial"),
    (("vtrus", "itrushina", "itrushina"), "vTrus 天威诚信", "commercial"),
    (("gogetssl",), "GoGetSSL", "commercial"),
    (("dnspod",), "DNSPod 腾讯云", "commercial"),
    (("xin net", "xinnet"), "XinNet 新网", "commercial"),
    (("keymatic", "pki(chongqing)"), "Keymatic 重庆CA", "commercial"),
    (("catrust", "zhejiang xinya"), "CATrust", "commercial"),
    (("cersign",), "CerSign", "commercial"),
    (("trustasia",), "TrustAsia", "commercial"),
    (("geotrust",), "GeoTrust", "commercial"),
    (("thawte",), "Thawte", "commercial"),
    (("rapidssl",), "RapidSSL", "commercial"),
    (("digicert", "encryption everywhere"), "DigiCert", "commercial"),
    (("sectigo", "comodo", "positivessl", "usertrust"), "Sectigo", "commercial"),
    (("globalsign", "alphassl"), "GlobalSign", "commercial"),
    (("entrust", "affirmtrust"), "Entrust", "commercial"),
    (("amazon",), "Amazon Trust Services", "commercial"),
    (("microsoft", "azure"), "Microsoft Azure", "commercial"),
    (("certum", "unizeto"), "Certum", "commercial"),
    (("actalis",), "Actalis", "commercial"),
    (("harica", "hellenic academic"), "HARICA", "commercial"),
    (("ssl.com", "ssl corporation"), "SSL.com", "commercial"),
    (("trustcor",), "TrustCor", "commercial"),
    (("identrust", "digital signature trust"), "IdenTrust", "commercial"),
    (("go daddy", "godaddy", "starfield"), "GoDaddy", "commercial"),
    (("network solutions",), "Network Solutions", "commercial"),
    (("quovadis",), "QuoVadis", "commercial"),
    (("swisssign",), "SwissSign", "commercial"),
    (("t-systems", "telekom"), "T-Systems", "commercial"),
    (("d-trust",), "D-TRUST", "commercial"),
    (("securetrust",), "SecureTrust", "commercial"),
    (("xramp",), "XRamp", "commercial"),
    (("certainly",), "Certainly", "commercial"),
    (("telia",), "Telia", "commercial"),
    (("trustwave",), "Trustwave", "commercial"),
    (("cfca", "china financial certification"), "CFCA", "commercial"),
    (("wosign", "沃通"), "WoSign 沃通", "commercial"),
    (("sheca", "shanghai electronic certification", "上海市数字证书"), "SHECA 上海CA", "commercial"),
    (("guangdong certificate", "gdca", "数安时代"), "GDCA 广东CA", "commercial"),
    (("beijing certificate authority", "bjca"), "BJCA 北京CA", "commercial"),
    (("cnnic", "china internet network information"), "CNNIC", "commercial"),
    (("hongkong post", "hong kong post"), "Hongkong Post 香港邮证", "commercial"),
    (("twca", "台湾网络认证"), "TWCA 台湾网络认证", "commercial"),
    (("chunghwa", "中华电信"), "Chunghwa Telecom 中华电信", "commercial"),
    (("government root certification authority",), "GRCA 台湾政府根CA", "other"),
]

FREE_PROVIDERS = {"Let's Encrypt", "Google Trust Services", "ZeroSSL", "Buypass"}

MULTI_SUFFIXES = {
    "edu.cn", "com.cn", "net.cn", "org.cn", "gov.cn", "ac.cn", "mil.cn",
    "edu.hk", "com.hk", "org.hk", "gov.hk", "net.hk", "idv.hk",
    "edu.mo", "com.mo", "org.mo", "gov.mo", "net.mo",
    "edu.tw", "com.tw", "org.tw", "gov.tw", "net.tw", "idv.tw", "mil.tw",
    "com", "net", "org", "edu", "ac", "gov", "mil", "cn", "hk", "mo", "tw",
    "top", "xyz", "info", "tech", "online", "site", "club", "vip", "cc", "io", "ai",
}

_EV_OID = "2.23.140.1.1"
_ORG_NOISE = (
    "domain control validated", "domain validated", "dv", "essentialssl",
    "positivessl", "domain ssl", "not applicable",
    # CDN / SaaS 平台在共享 DV 证书中可能写入的自身主体
    "cloudflare", "shopify", "squarespace", "wix.com", "automattic", "fastly",
    "akamai", "alibaba", "aliyun", "tencent", "qcloud", "wangsu", "chinacache",
)


def classify_provider(issuer_o: str, issuer_cn: str) -> tuple[str, str]:
    """根据签发者信息返回 (规范提供商名称, 证书类型)。"""
    joined = " ".join([(issuer_o or "").strip(), (issuer_cn or "").strip()]).lower()
    for keys, provider, kind in _PROVIDER_RULES:
        if any(k in joined for k in keys):
            return provider, kind

    label = (issuer_o or issuer_cn or "未识别签发机构").strip()
    label = re.sub(r"\s+", " ", label)[:48]
    return label, "other"


def detect_self_signed(subject_rfc4514: str, issuer_rfc4514: str, chain_len: int) -> bool:
    if subject_rfc4514 and issuer_rfc4514 and subject_rfc4514 == issuer_rfc4514:
        return True
    return chain_len <= 1 and subject_rfc4514 == issuer_rfc4514


def detect_validation(has_org: bool, is_ev: bool, cert_type: str) -> str:
    if cert_type == "self_signed":
        return "自签名"
    if is_ev:
        return "EV"
    if has_org and cert_type in ("commercial", "other"):
        return "OV"
    return "DV"


def clean_org(org: str | None, issuer_o: str | None) -> bool:
    if not org:
        return False
    low = org.strip().lower()
    if not low or len(low) < 2:
        return False
    if any(n in low for n in _ORG_NOISE) and len(low) < 40:
        return False
    if issuer_o and low == issuer_o.strip().lower():
        return False
    return True


def registrable_domain(host: str) -> str:
    """按常见公共后缀截取可注册主域，覆盖 edu.cn / edu.hk / edu.tw 等。"""
    host = (host or "").strip().lower().rstrip(".")
    if not host:
        return ""
    labels = host.split(".")
    if len(labels) <= 2:
        return host
    last2 = ".".join(labels[-2:])
    if last2 in MULTI_SUFFIXES and len(labels) >= 3:
        return ".".join(labels[-3:])
    return ".".join(labels[-2:])


def strip_wildcard(name: str) -> str:
    name = name.strip().lower().rstrip(".")
    if name.startswith("*."):
        return name[2:]
    return name


def wildcard_base(name: str) -> str | None:
    name = name.strip().lower().rstrip(".")
    if name.startswith("*."):
        rest = name[2:]
        if "*" in rest:
            return None
        return rest
    return None


def hostname_matches(host: str, names: list[str]) -> bool:
    host = host.lower().rstrip(".")
    for raw in names:
        pattern = raw.lower().rstrip(".")
        if not pattern:
            continue
        if pattern == host:
            return True
        if pattern.startswith("*."):
            suffix = pattern[2:]
            if suffix and host.endswith("." + suffix) and host.count(".") == suffix.count(".") + 1:
                return True
    return False


def expiry_bucket(days_left: int) -> str:
    if days_left < 0:
        return "已过期"
    if days_left <= 30:
        return "30天内"
    if days_left <= 90:
        return "31–90天"
    if days_left <= 180:
        return "91–180天"
    if days_left <= 365:
        return "181–365天"
    return "365天以上"


def validity_bucket(days: int) -> str:
    if days <= 100:
        return "≤100天"
    if days <= 200:
        return "101–200天"
    if days <= 300:
        return "201–300天"
    if days <= 366:
        return "301–366天"
    if days <= 400:
        return "367–400天"
    return "400天以上"


def parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None
