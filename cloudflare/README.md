# CertScope on Cloudflare（Workers + D1 + Workers Assets）

一个 Worker 同时承担**静态前端**与**只读快照 API**，数据放在 D1（SQLite）。

```
浏览器 ──► Worker "certscope"
             ├─ /api/*  ──► D1（docs / universities / details / snapshots 四张表，由 publish.py 灌入，按 date 分区）
             │                ?date=YYYY-MM-DD 回放当日快照；不带 date 取最新一天
             └─ 其他路径 ──► Workers Assets（../frontend/dist，SPA 回退 index.html）
```

## 为什么是「只读快照」

TLS 握手采集需要真实的外网 socket 与几十秒的并发执行，Workers 的运行时与请求时长都不适合做全国 481 所高校的批量握手。
因此职责拆成两段：

| 阶段 | 运行位置 | 命令 |
| --- | --- | --- |
| 采集 | 本地（Python，幂等） | `python -m app.scanner --daily`（当天已有快照则跳过） |
| 聚合 + 打包 | 本地（Python，复用 FastAPI 同一套 `analytics`） | `python -m app.publish` → `cloudflare/seed/seed.sql`（当日增量） |
| 存储 | Cloudflare D1 | `npm run seed:remote` |
| 服务 | Cloudflare Workers + Assets | `npm run deploy` |

聚合结果（overview / insights / sans / providers / history / meta）在导出时算好，Worker 只做名录的筛选、排序、分页与 CSV 导出 —— 逻辑逐行移植自 `backend/app/analytics.py`，已用 20+ 组查询与 6 组 CSV 和 FastAPI 做了逐字段对比，结果一致。
线上 `POST /api/scan` 返回 `501` 并附带说明，`/api/scan/status` 带 `readonly: true`，前端据此把"重新扫描"入口改为只读快照说明。

每天一次幂等采集后，`seed.sql` 只覆盖当天那一份数据（`DELETE` 当天行 + `INSERT OR REPLACE`），历史日期原样保留；
`full.sql`（`python -m app.publish --all` 生成）含 `DROP TABLE`，仅用于首次部署或 schema 迁移。

## 目录

```
cloudflare/
├─ src/
│  ├─ index.ts     Worker 入口：路由、缓存、D1 读取、文档分块重组
│  └─ query.ts     名录筛选/排序/分页、slim 投影、CSV 渲染（移植自 analytics.py）
├─ seed/
│  ├─ seed.sql       增量种子：只含最新一天，INSERT OR REPLACE，可反复灌入
│  ├─ full.sql       全量种子（本地生成、不入库）：含 DROP TABLE 与所有历史日期
│  ├─ snapshot.json  最新快照元信息（扫描编号、时间、样本数）
│  └─ manifest.json  导出清单（可用日期 / 已导出日期 / 模式）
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

cd ../backend && python -m app.publish --all    # 2) 生成 seed/full.sql（全部历史日期）
cd ../cloudflare && npm run seed:full             # 3) 建 4 张表并灌入（约 2 MB/天）
npm run deploy                                   # 4) 发布，得到 https://certscope.<子域>.workers.dev
```

## 每日更新（幂等，推荐）

```bash
cd backend && python -m app.daily     # 或 cd cloudflare && npm run daily
```

`app.daily` 检查当天（GMT+8）是否已有完成快照：有则打印「跳过」直接退出，不做任何发布或提交；
没有则采集 → `app.publish` → `npm run seed:remote` → `npm run deploy` → 提交并推送 `seed.sql`。
`--force` 强制重扫、`--local-only` 只采集与导出、`--no-git` 不提交。
本机 WorkBuddy 自动化每天 09:00 调用它；GitHub Actions 另有每天 UTC 01:00 的 cron 作为云端兜底发布。

手动更新已有数据（不重新采集）时也可以只执行 `npm run seed:remote`：它是 `INSERT OR REPLACE`，
只覆盖当天那一份，历史日期不动；Worker 内存缓存 TTL 为 5 分钟，`/api/snapshots` 索引缓存 30 秒。

## 时间机器

D1 的四张表都带 `date` 列（GMT+8 自然日）。`/api/snapshots` 返回全部可回溯日期，
所有数据接口接受 `?date=YYYY-MM-DD` 回放当日快照；不存在返回 404。前端顶栏的日期选择器会统一带上该参数，
并显示「历史快照 · 日期」与「回到最新」。相对指标（剩余天数、到期分桶）以该次扫描完成时刻为基准，
因此回放历史时数字不会随访问时间漂移。每天的快照约 2.2 MB SQL，D1 免费额度 5 GB 可存约 2000 天。

## 本地调试（不需要 Cloudflare 账号）

```bash
cd cloudflare
npm install
npm run seed:local                               # 写入本地 D1（.wrangler/state）
npm run dev                                      # http://127.0.0.1:8787 ，静态资源直接读 frontend/dist
```

`wrangler dev` 会自动重建 `src/*.ts` 并监视 `../frontend/dist`，改完前端重新 `npm run build` 即可刷新。

## 自定义域名（中国大陆访问）

`*.workers.dev` 在国内存在 DNS 污染，直连常超时。已绑定自有域名 <https://certscope.iman.us.ci>，配置分两半：

| 位置 | 配置 |
| --- | --- |
| Cloudflare DNS（zone `iman.us.ci`） | `CNAME` `certscope` → `www.shopify.com`，代理状态 **仅 DNS（DNS only）**，TTL Auto |
| Workers 路由（zone `iman.us.ci`） | `certscope.iman.us.ci/*` → script `certscope`（已写入 `wrangler.jsonc` 的 `routes`） |

DNS only 让国内解析到可达的 Cloudflare 边缘 IP；请求到达边缘后按 `Host` 命中 Worker 路由并交给 `certscope`，因此不需要经过 `workers.dev`。验证方式：`curl --resolve certscope.iman.us.ci:443:<边缘IP> https://certscope.iman.us.ci/api/snapshots`，或用国内 DoH（阿里 `dns.alidns.com/resolve`、腾讯 `doh.pub/dns-query`）确认 `CNAME → www.shopify.com`。
注意：DNS 记录需在 Cloudflare 面板手动创建（wrangler 的 OAuth token 无 DNS 写权限），`routes` 则可由 `wrangler deploy` 自动维护；新建记录后本地递归 DNS 的 NXDOMAIN 负缓存可能需等待过期。

## 端点对照

| 路由 | 本地 FastAPI | Cloudflare Worker |
| --- | --- | --- |
| `GET /api/health` | ✅ | ✅（多 `mode: "snapshot"`） |
| `GET /api/meta` `/api/overview` `/api/insights` `/api/sans` `/api/providers` `/api/history` | ✅ | ✅ 同一份 JSON |
| `GET /api/snapshots`（可用观测日期） | ✅ | ✅ |
| `GET /api/universities`（全部筛选/排序/分页参数） | ✅ | ✅ 逐字段一致 |
| `GET /api/universities/{id}`（含证书链、历史） | ✅ | ✅ 逐字段一致 |
| `GET /api/export.csv`（34 列，BOM + CRLF） | ✅ | ✅ 逐字节一致 |
| `GET /api/scan/status` | ✅ | ✅ 只读：`readonly: true` |
| `POST /api/scan` | ✅ 202 后台扫描 | ❌ 501 + 说明 |
| `/api/docs` `/api/openapi.json` | ✅ | ❌（未移植 Swagger UI） |
| 任意接口 `?date=YYYY-MM-DD` | ✅ | ✅ 同一份当日快照 |

## 成本提示

- Workers 免费计划：10 万次请求/天；D1 免费计划：5 GB 存储、500 万次读/天。单日快照约 3 MB（SQL 约 2.2 MB），每天累积约 1 GB/年以内，单页首屏 6–7 个 API 请求，完全在免费额度内。
- 每个 API 响应都带 `cache-control`，聚合文档在 isolate 内有 5 分钟内存缓存，`/api/universities` 的响应可被边缘缓存 30 秒。
