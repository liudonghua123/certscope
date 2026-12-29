"""CertScope 每日定时更新编排（幂等）。

流程：当天已有观测快照则直接跳过；否则
    1. 本地 TLS 全量采集（``--daily`` 幂等语义）
    2. 导出当日增量 D1 种子（``publish.py``）
    3. 灌入远端 D1 + 发布 Worker
    4. 把新快照提交到 git（可选）

用法::

    python -m app.daily              # 每日任务入口
    python -m app.daily --force      # 当天已有数据也强制重扫
    python -m app.daily --local-only # 只采集 + 导出，不发布、不提交
    python -m app.daily --no-git     # 发布但不提交 git
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from .db import get_conn, snapshot_payload, today
from .scanner import run_scan

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
CF = ROOT / "cloudflare"


def _run(cmd: str, cwd: Path, check: bool = True) -> bool:
    print(f"[daily] $ {cmd}   (cwd={cwd.name})", flush=True)
    try:
        proc = subprocess.run(cmd, cwd=str(cwd), shell=True, text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    except OSError as exc:
        print(f"[daily] 命令无法启动：{exc}", flush=True)
        return False
    out = (proc.stdout or "").strip()
    if out:
        print("\n".join("        " + line for line in out.splitlines()[-12:]), flush=True)
    if proc.returncode != 0:
        print(f"[daily] 命令失败（exit {proc.returncode}）", flush=True)
        if check:
            raise SystemExit(proc.returncode)
        return False
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="CertScope 每日定时更新（当天已有数据则跳过）")
    parser.add_argument("--force", action="store_true", help="强制重新采集（忽略当天已有快照）")
    parser.add_argument("--local-only", action="store_true", help="只采集与导出，不发布、不提交")
    parser.add_argument("--no-git", action="store_true", help="发布但不提交 git")
    args = parser.parse_args()

    conn = get_conn()
    try:
        snaps = snapshot_payload(conn)
    finally:
        conn.close()
    date = today()
    if snaps["updated_today"] and not args.force:
        snap = next((s for s in snaps["dates"] if s["date"] == date), None)
        print(
            f"[daily] {date} 已有观测快照（scan #{snap['scan_id'] if snap else '—'}），"
            "默认不重复更新，跳过采集与发布。",
            flush=True,
        )
        return 0

    print(f"[daily] 开始 {date} 的观测采集…", flush=True)
    scan_id = run_scan(trigger="daily-force" if args.force else "daily")
    print(f"[daily] 采集完成：scan #{scan_id}", flush=True)

    _run(f'"{sys.executable}" -m app.publish', BACKEND)

    if args.local_only:
        print("[daily] --local-only：已完成采集与导出，未发布。", flush=True)
        return 0

    _run("npx wrangler d1 execute certscope --remote --file=seed/seed.sql", CF)
    _run("npx wrangler deploy", CF)

    if not args.no_git:
        tracked = "cloudflare/seed/seed.sql cloudflare/seed/snapshot.json cloudflare/seed/manifest.json"
        _run(f"git add {tracked}", ROOT, check=False)
        committed = _run(f'git commit -m "chore(data): 每日观测快照 {date}（scan #{scan_id}）"', ROOT, check=False)
        if committed:
            _run("git push origin main", ROOT, check=False)

    print(f"[daily] {date} 更新完成（scan #{scan_id}），快照已发布。", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
