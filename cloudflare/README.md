# CertScope on Cloudflare（Workers + D1 + Workers Assets）

一个 Worker 同时承担**静态前端**与**只读快照 API**，数据放在 D1（SQLite）。

```
浏览器 ──► Worker "certscope"
             ├─ /api/*  ──► D1（docs / universities / details 三张表，由 publish.py 灌入）
             └─ 其他路径 ──► Workers Assets（../frontend/dist，SPA 回退 index.html）
```

## 为什么是「只读快照」

TLS 握手采集需要真实的外网 socket 与几十秒的并发执行，Workers 的运行时与请求时长都不适合做全国 481 所高校的批量握手。
因此职责拆成两段：

| 阶段 | 运行位置 | 命令 |
| --- | --- | --- |
| 采集 | 本地（Python） | `python -m app.scanner` |
| 聚合 + 打包 | 本地（Python，复用 FastAPI 同一套 `analytics`） | `python -m app.publish` → `cloudflare/seed/seed.sql` |
| 存储 | Cloudflare D1 | `npm run seed:remote` |
| 服务 | Cloudflare Workers + Assets | `npm run deploy` |

聚合结果（overview / insights / sans / providers / history / meta）在导出时算好，Worker 只做名录的筛选、排序、分页与 CSV 导出 —— 逻辑逐行移植自 `backend/app/analytics.py`，已用 20+ 组查询与 6 组 CSV 和 FastAPI 做了逐字段对比，结果一致。
线上 `POST /api/scan` 返回 `501` 并附带说明，`/api/scan/status` 带 `readonly: true`，前端据此把"重新扫描"入口改为只读快照说明。

## 目录

```
cloudflare/
├─ src/
│  ├─ index.ts     Worker 入口：路由、缓存、D1 读取、文档分块重组
│  └─ query.ts     名录筛选/排序/分页、slim 投影、CSV 渲染（移植自 analytics.py）
├─ seed/
│  ├─ seed.sql     由 backend/app/publish.py 生成，含 DDL 与全部数据
│  └─ snapshot.json 快照元信息（扫描编号、时间、样本数）
├─ wrangler.jsonc  Worker + Assets + D1 绑定
├─ package.json
└─ tsconfig.json
```

## 首次部署（约 3 分钟）

前置：Node.js 20+、`npx wrangler login` 成功（或设置 `CLOUDFLARE_API_TOKEN`）。

```bash
cd frontend && npm install && npm run build      # 产出 frontend/dist
cd ../cloudflare && npm install

npx wrangler d1 create certscope                 # 1) 建库，记下返回的 database_id
#    把 database_id 填进 wrangler.jsonc 的 d1_databases[0].database_id

npm run seed:remote                              # 2) 灌入快照（约 2 MB SQL）
npm run deploy                                   # 3) 发布，得到 https://certscope.<子域>.workers.dev
```

## 更新数据（重新采集后发布）

```bash
cd backend
python -m app.scanner                            # 重新握手采集，写入本地 SQLite
python -m app.publish                            # 重新生成 cloudflare/seed/seed.sql（聚合口径与本地一致）

cd ../cloudflare
npm run seed:remote                              # 覆盖线上 D1 快照
npm run deploy                                   # 发布（前端未变时其实只需 seed；保险起见一起跑）
```

> 只更新数据、不改前端时，也可以只执行 `npm run seed:remote`，Worker 内存缓存 TTL 为 5 分钟。

## 本地调试（不需要 Cloudflare 账号）

```bash
cd cloudflare
npm install
npm run seed:local                               # 写入本地 D1（.wrangler/state）
npm run dev                                      # http://127.0.0.1:8787 ，静态资源直接读 frontend/dist
```

`wrangler dev` 会自动重建 `src/*.ts` 并监视 `../frontend/dist`，改完前端重新 `npm run build` 即可刷新。

## 端点对照

| 路由 | 本地 FastAPI | Cloudflare Worker |
| --- | --- | --- |
| `GET /api/health` | ✅ | ✅（多 `mode: "snapshot"`） |
| `GET /api/meta` `/api/overview` `/api/insights` `/api/sans` `/api/providers` `/api/history` | ✅ | ✅ 同一份 JSON |
| `GET /api/universities`（全部筛选/排序/分页参数） | ✅ | ✅ 逐字段一致 |
| `GET /api/universities/{id}`（含证书链、历史） | ✅ | ✅ 逐字段一致 |
| `GET /api/export.csv`（34 列，BOM + CRLF） | ✅ | ✅ 逐字节一致 |
| `GET /api/scan/status` | ✅ | ✅ 只读：`readonly: true` |
| `POST /api/scan` | ✅ 202 后台扫描 | ❌ 501 + 说明 |
| `/api/docs` `/api/openapi.json` | ✅ | ❌（未移植 Swagger UI） |

## 成本提示

- Workers 免费计划：10 万次请求/天；D1 免费计划：5 GB 存储、500 万次读/天。本项目数据约 3 MB，单页首屏 6–7 个 API 请求，完全在免费额度内。
- 每个 API 响应都带 `cache-control`，聚合文档在 isolate 内有 5 分钟内存缓存，`/api/universities` 的响应可被边缘缓存 30 秒。
