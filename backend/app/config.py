"""全局路径与运行参数。"""
from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_DIR / "data"
DB_PATH = Path(os.environ.get("CERTSCOPE_DB", DATA_DIR / "certscope.db"))
UNIVERSITIES_CSV = DATA_DIR / "universities.csv"

SCAN_WORKERS = int(os.environ.get("CERTSCOPE_WORKERS", "24"))
SCAN_TIMEOUT = float(os.environ.get("CERTSCOPE_TIMEOUT", "8"))
TARGET_PORT = 443

API_TITLE = "CertScope · 中国高校官网 TLS 证书观测 API"
API_VERSION = "1.0.0"
