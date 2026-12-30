# CertScope · 中国高校官网证书观测台

对全国高校官网首页逐一发起真实 TLS 握手，读取此刻正在使用的证书，统计并分析证书的**性质（商业 / 免费）、签发机构、有效期与到期分布、SAN（主题备用名称）结构、信任链、TLS 协议与公钥算法**等信息。

前后端分离：后端 FastAPI + SQLite 只输出 JSON / CSV，前端 Vite + React 19 + ECharts 独立渲染。

提供两种部署形态，**同一套前端零改动**：

| 形态 | 后端 | 能力 |
| --- | --- | --- |
| 本地 / 自托管 | FastAPI + SQLite（`backend/`） | 浏览 + **实时重新扫描** + 导出 |
| Cloudflare | Workers + D1 + Workers Assets（`cloudflare/`） | 浏览 + 导出；数据为发布时刻的**只读快照**，线上不握手 |

> 线上地址（Cloudflare Workers，只读快照）：<https://certscope.iman.us.ci>（自有域名，中国大陆可访问） · <https://certscope.liudonghua.workers.dev>  
> 仓库：<https://github.com/liudonghua123/certscope>

![总览](docs/screenshot-full.png)

| 高校名录与筛选 | 证书档案抽屉 | 重新扫描 |
| --- | --- | --- |
| ![名录](docs/screenshot-directory.png) | ![抽屉](docs/screenshot-drawer.png) | ![重扫](docs/screenshot-rescan.png) |

---

## 1. 功能一览

- **观测范围**：34 个省级行政区、481 所高校（985 / 211 / 双一流 / 其他本科 / 港澳台），名单见 `backend/data/universities.csv`。
- **采集方式**：不依赖任何第三方证书数据库或历史快照，直接握手读取叶证书与证书链（详见 §4）。
- **八个板块**：核心发现 → 证书生态 → 签发机构 → 到期雷达 → SAN 图谱 → 信任协议 → 地域观察 → 高校名录，页脚附口径说明。
- **可下钻**：图表柱条 / 列表行 / 卡片数字点击后跳到名录并自动带上筛选条件；任意一行 / 任意到期告警可打开证书档案抽屉（有效期进度、体检徽章、SAN chips、完整证书链、历次扫描记录）。
- **可重采**：页面右上角「重新扫描」在后台线程跑一轮新扫描（进度弹窗实时显示进度与成败数），完成后看板、图表、名录自动刷新；当天已有数据时默认跳过，可显式强制刷新。
- **时间机器**：顶栏日期选择器可按天回放历史观测快照，聚合、名录、详情与导出全部按所选日期回放；相对指标以那次扫描完成时刻为基准。
- **每日更新**：定时任务每天跑一次幂等采集与发布，当天已有完成快照就跳过，历史快照按日累积。
- **可导出**：当前筛选条件下的高校明细一键导出 CSV（34 列，UTF-8 BOM，Excel 直接打开）。
- **响应式**：1440 / 1280 / 1024 / 768 / 390 五档视口均无横向溢出。

## 2. 目录结构

```
.
├─ backend/
│  ├─ app/
│  │  ├─ config.py      路径与扫描参数（并发 24、超时 8s、端口 443；支持 CERTSCOPE_DB 覆盖数据库路径）
│  │  ├─ classifier.py  签发机构规则表、商业/免费归类、验证级别推断、主域计算、到期与有效期分桶
│  │  ├─ scanner.py     TLS 握手采集、证书解析、TLS 1.3 探测、信任链校验、并发编排、CLI
│  │  ├─ db.py          SQLite（WAL）建表、名单载入、按 GMT+8 自然日归档的日快照列表
│  │  ├─ analytics.py   KPI、分布、机构榜、层次/地域对比、洞察卡片、名录查询、证书详情与历史（支持指定观测日期）
│  │  ├─ main.py        FastAPI 路由（全部支持 ?date=）、CORS、CSV 导出、静态托管 frontend/dist
│  │  ├─ publish.py     把每日快照导出为 D1 种子（增量 seed.sql / 全量 full.sql）
│  │  └─ daily.py       每日定时更新编排：幂等采集 → 导出 → 灌 D1 → 部署 → 提交
│  ├─ data/
│  │  ├─ universities.csv   481 所高校名单（name, short_name, province, city, tier, category, domain）
│  │  └─ certscope.db       扫描结果库（scans / results / universities 三张表）
│  └─ requirements.txt
├─ cloudflare/           Cloudflare 部署（Workers + D1 + Assets）
│  ├─ src/index.ts       Worker 路由：聚合文档直接从 D1 读，名录/详情/CSV 现场计算
│  ├─ src/query.ts       名录筛选、排序、分页、slim 投影、CSV 渲染（移植自 analytics.py）
│  ├─ seed/seed.sql      增量种子（只含最新一天，INSERT OR REPLACE，可反复灌入）
│  ├─ seed/full.sql      全量种子（含 DROP TABLE，首次部署 / schema 迁移用，本地生成不入库）
│  ├─ seed/snapshot.json 快照元信息（扫描编号、时间、样本数）
│  ├─ seed/manifest.json 导出清单（可用日期、已导出日期、模式）
│  ├─ wrangler.jsonc     Worker + Assets + D1 绑定
│  └─ README.md          部署、更新、本地调试说明
├─ .github/workflows/deploy-cloudflare.yml  推送到 main 或每天 UTC 01:00 自动发布到 Cloudflare
├─ frontend/
│  ├─ src/
│  │  ├─ App.tsx         顶层状态、时间机器、数据加载、导航高亮、扫描轮询、口径页脚
│  │  ├─ Masthead.tsx    刊头：标题、印章、商业/免费比例条、6 个 KPI
│  │  ├─ Findings.tsx    核心发现（4 张大结论卡 + 更多观察 + 地域速记）
│  │  ├─ Sections.tsx    01–06 六个分析板块（均支持点击下钻）
│  │  ├─ Directory.tsx   07 高校名录：搜索、9 项筛选、排序、分页、导出
│  │  ├─ DetailDrawer.tsx 证书档案抽屉（含证书链与历史）
│  │  ├─ ScanOverlay.tsx 重新扫描弹窗（确认 / 今日已更新 / 进行中 / 完成 / 失败 / 只读快照）
│  │  ├─ charts.ts       ECharts 配置（条形、堆叠条、环形、分布）
│  │  ├─ EChart.tsx      ECharts 封装（ResizeObserver、点击回调）
│  │  ├─ format.ts / api.ts / styles.css
│  └─ vite.config.ts     /api 代理到 127.0.0.1:8000；dev 5173，preview 4173
├─ docs/                 截图
└─ start.bat             Windows 一键启动开发环境
```

## 3. 快速开始

**环境**：Python 3.11+、Node.js 20+。

### 3.1 后端（端口 8000）

```bash
cd backend
python -m pip install -r requirements.txt
python -m app.scanner               # 首次：建库、载入名单并全量扫描（约 40 秒，已带进度输出）
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

> 若 `backend/data/certscope.db` 已存在且带一次完成的扫描，可直接跳过 `python -m app.scanner`。

### 3.2 前端（端口 5173）

```bash
cd frontend
npm install
npm run dev        # http://127.0.0.1:5173 ，/api 自动代理到 8000
```

生产构建与预览：

```bash
npm run build      # tsc --noEmit && vite build → dist/
npm run preview    # http://127.0.0.1:4173
```

Windows 下可直接双击 `start.bat`：会分别在新窗口启动后端与前端开发服务。

### 3.3 单端口模式（可选）

`backend/app/main.py` 在检测到 `frontend/dist` 存在时会把它挂到 `/`。因此 `npm run build` 之后只启动后端，访问 `http://127.0.0.1:8000/` 即可同时得到页面与 API。

## 4. 数据是怎么采集的

对名单中的每个主域 `d`，依次尝试 `www.d`、`d`（DNS 失败或连接失败时回退；单个目标失败重试一次）：

1. **叶证书**：`PROTOCOL_TLS_CLIENT` 上下文关闭主机名校验与链校验，握手后取 `getpeercert(binary_form=True)`，同时用 `get_unverified_chain()` 拿到服务端下发的整条链。
2. **旧站兼容**：握手失败时依次降级到 `TLSv1` 最低版本与 `SECLEVEL=0` 重试。
3. **解析**：`cryptography.x509` 解析主体 / 签发者、有效期、公钥类型与位数、签名算法、序列号、SAN 扩展（仅 DNSName）、证书策略 OID。
4. **TLS 1.3 探测**：另起一次 `minimum_version = maximum_version = TLSv1_3` 的握手，成功即记为支持。
5. **信任校验**：用 `certifi` 根库 + 主机名校验再握手一次；失败时按异常文本归类为 `incomplete_chain`（未下发中间证书）/ `handshake_failed` / `expired` / `mismatch` / `untrusted`。
6. **落库**：每次扫描写一行 `scans`，每所高校写一行 `results`（`UNIQUE(scan_id, university_id)`）。按完成时刻的 GMT+8 自然日归档，一天取最后一次完成的扫描作为该日的观测快照；看板默认展示最新一天。

并发模型：`asyncio` 调度 + 线程池执行阻塞握手（默认 24 路、单次超时 8 秒），进度实时写回 `scans` 表，供前端轮询。

### CLI

```bash
cd backend
python -m app.scanner                     # 全量扫描
python -m app.scanner --workers 32 --timeout 6
python -m app.scanner --limit 30          # 只扫前 30 所（调试用）
python -m app.scanner --only pku.edu.cn,tsinghua.edu.cn
python -m app.scanner --init-only         # 只建库并载入名单
python -m app.scanner --daily            # 幂等每日扫描：当天已有快照则跳过（定时任务用）
python -m app.scanner --daily --force    # 忽略当天快照，强制重新采集
python -m app.daily                      # 完整每日流程：采集 + 导出 + 发布 + 提交
python -m app.publish                   # 只导出最新一天的增量种子
python -m app.publish --all             # 导出所有历史日期（生成 seed/full.sql）
```

## 5. 统计口径

| 维度 | 口径 |
| --- | --- |
| **商业 / 免费** | 按签发者 O / CN 匹配规则表：Let's Encrypt、Google Trust Services、ZeroSSL、Buypass 及有明确免费产品的公共 CA 记为免费；其余有明确品牌与公开定价的 CA 记为商业。主体与签发者一致记为自签名。匹配不到才归入「其他」。 |
| **国产 / 外资商业 CA** | 国产商业：TrustAsia、sslTrus 锐安信、KeepTrust 环安信、信查查 XccTrust、cnTrus 葫芦娃、WoTrus 沃通、vTrus 天威诚信、CFCA、SHECA、GDCA、DNSPod、XinNet、Keymatic、CATrust、CerSign 等；其余商业品牌为外资。 |
| **验证级别** | 证书策略 OID 含 `2.23.140.1.1` 判为 EV；主体含真实组织名判为 OV；其余为 DV。免费 CA 一律 DV。这是依据证书内容的推断，与 CA 后台订单类型可能存在细微差异（如部分 CDN 以自身主体申请 OV 后再签给高校）。 |
| **到期 / 剩余天数** | `剩余天数 = floor((notAfter − 扫描完成时刻) / 86400)`，UTC 计算；`到期天数 = notAfter − notBefore`；分桶：已过期 / 30 天内 / 31–90 / 91–180 / 181–365 / 365 以上。扫描失败样本不计入有效期、到期类统计。 |
| **SAN 与主域** | SAN 取自 X.509 `Subject Alternative Name` 的 DNSName。主域（可注册域）按 `edu.cn`、`edu.hk`、`edu.mo`、`edu.tw`、`com.cn` 等公共后缀取最后三段，其余取最后两段。SAN 中所有域名归到同一个主域记为「同主域」；出现其他主域记为「跨主域」，并计入外域主域数与条目数。通配符按条目半径分「主域级 `*.主域`」「子域级 `*.子域`」「外域级」。 |
| **信任链体检** | 以 `certifi` 根库 + 主机名校验为准。失败样本保留在名录，可通过「采集状态 / 信任状态」筛出。 |
| **TLS / 公钥** | TLS 版本取握手协商结果；「支持 TLS 1.3」以 TLS 1.3-only 握手为准；公钥算法为叶证书 SPKI 类型；弱密钥 = RSA < 2048 位或 SHA-1 签名。 |

## 6. API 一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | `{ok, version, has_data, universities}` |
| GET | `/api/snapshots` | 时间机器：可用观测日期、`latest`、`today`、`count`、`updated_today` |
| GET | `/api/meta` | 省份列表、层次、院校类型、筛选枚举、口径文本、最近扫描 |
| GET | `/api/overview` | KPI、各类分布、机构榜、层次 / 地域对比、TLS / 公钥 / 签名统计 |
| GET | `/api/insights` | 结论卡片、到期观察名单、跨主域案例、最大 SAN 证书、口径注记 |
| GET | `/api/sans` | SAN 专题（分布、通配符半径、跨主域案例、单证最多 SAN） |
| GET | `/api/providers` | 全部签发机构（数量、份额、性质、头部高校） |
| GET | `/api/universities` | 名录查询：`search`、`province`、`city`、`tier`、`category`、`cert_type`、`provider`、`validation`、`status`、`flag`、`sort`、`order`、`page`、`page_size` |
| GET | `/api/universities/{id}` | 单校证书档案（含证书链 `chain` 与历次扫描 `history`） |
| GET | `/api/export.csv` | 按当前筛选导出 34 列 CSV |
| GET | `/api/scan/status` | 当前 / 最近一次扫描状态与进度 |
| POST | `/api/scan` | 触发后台扫描；当天已有快照返回 `200 + skipped`（`?force=true` 强制）；已在运行返回 409 |
| GET | `/api/history` | 历次扫描记录 |

**所有数据接口均支持 `?date=YYYY-MM-DD`**（GMT+8 自然日），不存在返回 404；不带 `date` 时使用最新一天。

Cloudflare 版本覆盖除 `POST /api/scan`、`/api/docs` 之外的全部路由，D1 按 `date` 分区保存每一天，返回结构与本地 FastAPI 逐字段一致；`POST /api/scan` 返回 `501` + 说明，`/api/scan/status` 带 `readonly: true`，前端自动把“重新扫描”入口切换为只读快照说明。

`flag` 取值：`wildcard`、`shared_san`、`expiring30`、`expired`、`untrusted`、`hostname_mismatch`、`ov_ev`、`ev`、`weak`、`no_tls13`、`multi_san`。

## 7. 本轮观测快照（扫描 #1）

- 时间：2026-12-29 16:02 – 16:03（UTC+8），耗时 36.1 秒；计划 481 所，成功 473 所，失败 8 所（成功率 98.3%）。
- 证书性质：商业 455（96.2%）· 免费 18（3.8%）· 自签名 / 未识别 0。免费证书来自 Let's Encrypt 14、ZeroSSL 3、Google Trust Services 1。
- 验证级别：OV 371（78.4%）· EV 17（3.6%）· DV 85（18.0%），OV/EV 合计 82.0%。
- 签发机构：共 29 个品牌；DigiCert 85（18.0%）· GeoTrust 68（14.4%）· 信查查 XccTrust 62（13.1%）· GlobalSign 46 · cnTrus 葫芦娃 45 · TrustAsia 37。国产商业 CA 221 所，占商业证书 48.6%；DigiCert 系（含 GeoTrust、RapidSSL、Thawte）合并 167 所（35.3%）。
- 有效期与到期：平均剩余 100.2 天（中位数 108 天），平均有效期 220.2 天；已过期 2 所、30 天内到期 51 所、90 天内到期 180 所。
- SAN：通配符证书 440 张（93.0%），平均每证 2.3 个 SAN，单证最多 46 个（澳门大学）；跨主域 SAN 14 所（3.0%）。
- 信任与协议：未通过完整链校验 19 所（链不完整 14、校验握手失败 4、主机名不匹配 1）；支持 TLS 1.3 307 所（64.9%）；ECC / EdDSA 证书 9 张（1.9%）；弱密钥或 SHA-1 签名 0 张。

## 8. 已知限制

- **8 所采集失败**属于采集机所在网络的 DNS / 连通性问题（经 DoH 复核域名本身可解析）：河北农业大学 `hebau.edu.cn`、中国医科大学 `cmu.edu.cn`、哈尔滨师范大学 `hrbnu.edu.cn`、江苏师范大学 `jsnu.edu.cn`、九江学院 `jju.edu.cn`、东华理工大学 `ecut.edu.cn`、陕西中医药大学 `sntcm.edu.cn`、天水师范学院 `tsnu.edu.cn`。失败样本保留在库中、可筛选查看原因，不计入比率统计。
- 观测点为**单机单网络出口**，结果反映「此刻从该网络看到的样子」；CDN 边缘节点、GeoDNS 可能让不同地区的证书略有差异。
- 只握手**首页入口**（`www.<domain>` 优先），不含教务、邮件、VPN 等子域。
- 商业 / 免费、国产 / 外资、DV / OV / EV 均按证书内容与签发者名称规则推断，非 CA 后台订单数据。
- 剩余天数以该次扫描完成时刻为基准，历史快照回放时不随时间漂移；重新扫描即产生新的一天。

## 9. 技术栈

- 后端（本地）：Python · FastAPI · Uvicorn · cryptography · certifi · SQLite（WAL）
- 前端：React 19 · TypeScript · Vite 7 · ECharts 6 · lucide-react · Noto Serif SC / JetBrains Mono（本地字体）
- 边缘（Cloudflare）：Workers（TypeScript，零运行时依赖）· D1 · Workers Assets · Wrangler 4

## 10. 部署到 Cloudflare（Workers + D1）

**架构**：一个名为 `certscope` 的 Worker 同时托管前端静态资源（Workers Assets）与 `/api/*`（D1）。

已部署实例：<https://certscope.iman.us.ci>（自有域名，中国大陆可访问）· <https://certscope.liudonghua.workers.dev>（D1 库 `certscope`，区域 APAC）。

> 提示：`*.workers.dev` 在中国大陆网络下存在 DNS 污染（实测被解析到 `128.242.245.125` 等无关 IP），直连往往超时。已按「自有域名 + Worker 路由」方案绑定 `certscope.iman.us.ci`：在 Cloudflare DNS 添加 `CNAME certscope → www.shopify.com`、代理状态设为**仅 DNS**，并在 Worker 路由加 `certscope.iman.us.ci/*`（写入 `wrangler.jsonc` 的 `routes`，保证每次 `wrangler deploy` 都保留）。请求由 Cloudflare 边缘按主机名转给 Worker，国内可直连；刚添加完若本地递归 DNS 仍缓存 NXDOMAIN，等负缓存过期或换用 DoH / 公共 DNS 即可。

```
浏览器 ──► Worker
            ├─ /api/*  ──► D1（全部按 date 分区）：docs（聚合 JSON，导出时由 Python 算好）
            │                   universities（481 行序列化结果）
            │                   details（每校证书链 + 历史）
            │                   snapshots（可用日期索引，供 /api/snapshots 与 ?date= 校验）
            └─ 其他路径 ──► ../frontend/dist（SPA 回退 index.html）
```

**为什么只读**：TLS 握手采集依赖真实外网 socket 与数十秒并发，不适合在 Worker 里跑。所以采集与聚合留在本地，
`python -m app.publish` 复用 FastAPI 同一套 `analytics` 代码把当日扫描打成 `cloudflare/seed/seed.sql`（增量，`INSERT OR REPLACE`，不覆盖历史日期），
Worker 只负责读取、筛选、排序、分页与 CSV —— 与本地 FastAPI 的输出已逐字段核对一致。详见 [`cloudflare/README.md`](cloudflare/README.md)。

### 10.1 首次部署

```bash
npx wrangler login                               # 或 export CLOUDFLARE_API_TOKEN=...

cd frontend && npm install && npm run build      # 生成 frontend/dist
cd ../cloudflare && npm install

npx wrangler d1 create certscope                 # 把返回的 database_id 填进 wrangler.jsonc
cd ../backend && python -m app.publish --all    # 生成 seed/full.sql（全部历史日期）
cd ../cloudflare && npm run seed:full           # 首次 / 迁移：重建 4 张表并灌入（约 2 MB/天）
npm run deploy                                   # 发布 → https://certscope.<子域>.workers.dev
```

### 10.2 每日更新（推荐，幂等）

```bash
cd backend && python -m app.daily      # 或在 cloudflare 目录运行 npm run daily
```

`app.daily` 会检查当天（GMT+8）是否已有完成快照：有则直接退出，不采集、不发布、不提交；
没有则依次执行 `run_scan` → `app.publish` → `wrangler d1 execute --remote` → `wrangler deploy` → `git commit && git push`。
参数：`--force` 强制重扫、`--local-only` 只采集与导出、`--no-git` 不提交。
只更新已有数据时也可手动：`cd cloudflare && npm run seed:remote`（增量覆盖当天那一份，历史日期不动）。

### 10.3 时间机器

D1 与本地 SQLite 都按 GMT+8 自然日归档观测快照。任意接口加 `?date=YYYY-MM-DD` 即回放那一天，
前端顶栏的日期选择器会统一给所有请求带上该参数，并显示「历史快照 · 日期」与「回到最新」。
云端不采集，因此线上可回溯的日期 = 已发布过的快照日期（`/api/snapshots`）。

### 10.4 本地调试（无需 Cloudflare 账号）

```bash
cd cloudflare && npm run seed:local && npm run dev               # http://127.0.0.1:8787
```

### 10.5 持续部署与定时

`.github/workflows/deploy-cloudflare.yml` 在 `main` 分支收到 `frontend/**` 或 `cloudflare/**` 推送、手动 `workflow_dispatch`，
以及**每天 UTC 01:00（北京时间 09:00）的 cron** 时运行：构建前端 → 类型检查 → `wrangler d1 execute --remote` 灌入仓库里最新的 `seed.sql` → `wrangler deploy`。
在仓库 Secrets 里配置 `CLOUDFLARE_API_TOKEN`（以及可选的 `CLOUDFLARE_ACCOUNT_ID`）即可启用；未配置时优雅跳过，CI 不变红。

本机另有一条 WorkBuddy 每日 09:00 自动化，调用 `python -m app.daily` 完成采集与发布（含幂等跳过），
是数据更新的主链路；GitHub Actions 的 cron 是云端兜底发布。


## 11. 时间机器与幂等每日更新（速查）

| 想做什么 | 命令 / 操作 |
| --- | --- |
| 查看某天的观测 | 顶栏「时间机器」选日期，或 `curl ".../api/overview?date=2026-12-29"` |
| 列出可回溯日期 | `GET /api/snapshots` |
| 回到最新 | 顶栏「回到最新」，或不带 `date` 请求 |
| 每天定时更新 | WorkBuddy 自动化（每天 09:00）+ GitHub Actions cron（UTC 01:00） |
| 手动跑一次（幂等） | `cd backend && python -m app.daily` |
| 当天已有数据仍要刷新 | `python -m app.daily --force` |
| 只采集不发布 | `python -m app.daily --local-only` |
| 首次部署 / schema 迁移 | `python -m app.publish --all` → `cd cloudflare && npm run seed:full` |

**幂等规则**：以 GMT+8 自然日为界，当天只要存在一次 `status = completed` 的扫描就视为已更新，
`scanner --daily`、`app.daily`、`POST /api/scan` 全部默认跳过；只有 `--force` / `?force=true` / 弹窗里的
「仍然强制重扫」会重新握手。一天内多次扫描时，该日快照取最后一次完成的批次，历史扫描记录仍完整保留。
