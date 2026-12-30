# Stock Logo Data（股票 Logo 静态数据集）

A 股、港股、美股与加密货币的 Logo 静态数据集，附带一个可搜索、可按市场筛选的静态展示站点。仓库为**纯静态数据仓库**：没有在线抓取库、没有后端，克隆后可直接部署、直接经 CDN 引用，或本地启动预览。

- 收录：**9,388** 个真实 Logo（A 股/港股 7,868、美股 551、加密货币 969）
- 图片：`site/logos/<SYMBOL>.png`，单张约 1–6KB，全量约 33MB
- 索引：`site/stocks.json`（字段见下）
- 展示页：`site/index.html`（网格 + 拼音首字母搜索 + 搜索历史/热门搜索 + 市场筛选 + 主题切换（跟随系统/浅色/深色） + 卡片下载 / 复制 URL·Markdown·HTML + 版权声明）

## 目录结构

```text
site/                         可直接部署的完整静态站点
  index.html / style.css / app.js
  stocks.json                 前端使用的轻量索引
  logos/<SYMBOL>.png          优化后的发布图片（仓库唯一一份图片）
  favicon.svg / robots.txt / sitemap.xml / og-cover.png
assets/logos/
  manifest.json               完整元数据（含 found / not_found 统计、来源、尺寸、hash）
  LICENSE-us-icons.txt        美股图标来源授权说明
scripts/
  build-site.mjs              从 manifest 生成 site/stocks.json 并同步图片
  optimize-logos.mjs          PNG 压缩（无损 / 256 色调色板），保证仓库 < 50MB
  serve-site.mjs              本地预览服务器
  download-all-logos.mjs      A 股 / 港股全市场抓取（新浪代码清单 + 同花顺 F10/eq）
  fetch-crypto-coingecko.mjs  用 CoinGecko 市值 Top 1000 重建加密货币图标
  import-crypto-icons.mjs     从本地 assets/crypto_icons/ 导入加密货币图标（备用）
  import-us-icons.mjs         从本地 assets/logos/us_stock_icons/ 导入美股图标（备用）
  trim-us-logos.mjs           按 S&P 500 + 中概股 + 主流 ETF 精简美股，并可用 LogoAPI 补齐
  rank-us-logos.mjs           美股按腾讯行情市值写入排名
  lib/                        纯 JS 工具（parsePng / parseSymbol / stock-client）
.nojekyll                     供 GitHub Pages 直接部署
LICENSE                       代码 MIT 许可（Logo 与数据不在许可范围内）
ATTRIBUTION.md                数据来源、版权与使用限制说明
```

> `assets/logos/*.png`（采集源文件）与 `.progress.jsonl` 已在 `.gitignore` 中忽略；仓库只跟踪 `site/logos` 一份图片。抓取与维护脚本都在 `scripts/`；旧 TypeScript 在线取图库（`src/`）已移至本地 `.legacy/`，不参与仓库发布。

## 直接使用

### 本地预览

```bash
node scripts/serve-site.mjs          # 默认 http://localhost:4173/
node scripts/serve-site.mjs --port 8080
```

### 部署到 GitHub Pages / 任意静态托管

把 `site/` 目录作为站点根目录即可（已带 `.nojekyll` 的仓库可直接 Pages 部署）。图片路径为相对路径 `logos/`，放在子路径下也能正常工作。

### jsDelivr 引用

推送到 GitHub 并打 tag 后可用的稳定地址：

```text
页面  https://tombcato.github.io/stock-logo-data/site/
索引  https://cdn.jsdelivr.net/gh/tombcato/stock-logo-data@v1.1.0/site/stocks.json
图片  https://cdn.jsdelivr.net/gh/tombcato/stock-logo-data@v1.1.0/site/logos/AAPL.US.png
```

```html
<img
  src="https://cdn.jsdelivr.net/gh/tombcato/stock-logo-data@v1.1.0/site/logos/600519.SH.png"
  loading="lazy"
  alt="贵州茅台"
/>
```

```js
const BASE = 'https://cdn.jsdelivr.net/gh/tombcato/stock-logo-data@v1.1.0/site';
const { stocks } = await (await fetch(`${BASE}/stocks.json`)).json();
const logoUrl = (symbol) => `${BASE}/logos/${symbol}.png`; // logoUrl('BTC.CRYPTO')
```

- 符号规则：`600519.SH`（沪）、`000001.SZ`（深）、`920000.BJ`（北）、`00001.HK`（港）、`AAPL.US`、`BRK.B.US`（美）、`BTC.CRYPTO`（加密货币）
- 建议用 `@v1.1.0` 这类 tag 固定版本；`@main` 会跟随更新但 CDN 缓存有延迟
- 页面卡片悬停可下载 Logo 或复制图片地址（支持 URL / Markdown / HTML）；复制的地址由 `index.html` 中的 `cdn-logo-base` 控制，默认是 `@main` 的 jsDelivr 地址
- jsDelivr 对 GitHub 仓库有 50MB 限制，仓库本身约 36MB；重建后请用 `pnpm logos:optimize` 保持体积

## 数据说明

### stocks.json 字段

| 字段 | 含义 |
| --- | --- |
| `s` | 规范符号，同时是图片文件名：`logos/<s>.png` |
| `n` | 股票简称 / 公司简称 / 币种名称 |
| `f` | 公司全称（缺省为空） |
| `m` | 市场：`SH` / `SZ` / `BJ` / `HK` / `US` / `CRYPTO` |
| `r` | 市值排名（`US`、`CRYPTO` 记录；0 表示无排名，排最后） |
| `l` | 1 表示白色系 Logo，前端使用深色缩略图背景（仅部分美股） |
| `p` | 简称/全称的拼音首字母（用于拼音搜索，如 贵州茅台 → `gzmt`；仅部分记录有值） |

### 收录范围

| 市场 | 数量 | 说明 |
| --- | --- | --- |
| 沪市 `SH` | 2,317 | A 股 |
| 深市 `SZ` | 2,884 | A 股 |
| 北交所 `BJ` | 360 | A 股 |
| 港股 `HK` | 2,307 | 港股 |
| 美股 `US` | 551 | 标普 500 + 中概股/中国相关 ETF + 主流指数 ETF，按市值排名排序 |
| 加密货币 `CRYPTO` | 969 | CoinGecko 市值 Top 1000 去重并按市值排名排序（排除 Windows 保留文件名 `PRN`） |

`manifest.json` 另记录了 A 股/港股中 236 个上游未提供真实 Logo 的代码（`status: not_found`），站点不展示。

## 维护

```bash
pnpm install                    # site:build 需要 pinyin-pro，logos:optimize 需要 sharp
pnpm site:build                 # 从 assets/logos/manifest.json 生成 site/stocks.json 并同步图片
pnpm logos:optimize             # 压缩 assets/logos PNG 并同步 site/logos，更新 manifest bytes/hash
pnpm site:preview               # 本地预览
```

### 更新 / 抓取数据

抓取脚本会访问外部公开接口，需要网络；默认参数已带限流，请按需调大 `--interval`（毫秒），避免高频请求。

```bash
# A 股 + 港股（会先拉取/复用 code 清单缓存，逐条写入 .progress.jsonl，可断点续传）
pnpm data:download
node scripts/download-all-logos.mjs --interval 1200 --limit 100   # 更保守 / 小批量示例

# 加密货币：CoinGecko 市值 Top 1000 重建（默认；支持 --top N、--refresh）
pnpm data:crypto:fetch
# 备用：从本地 assets/crypto_icons/ 导入旧 nvstly 图标
pnpm data:crypto:import

# 美股：先从本地 nvstly 图标包导入（放到 assets/logos/us_stock_icons/），再精简、排名
pnpm data:us:import
pnpm data:us:trim               # 只保留 S&P 500 + 中概股 + 主流 ETF（缺失时尝试 LogoAPI 补齐）
pnpm data:us:rank               # 腾讯行情市值排名
```

更新完 `assets/logos/manifest.json` 与源图后，按顺序执行：`pnpm site:build` → `pnpm logos:optimize`，再提交；`logos:optimize` 会把图片压到 ~33MB，保证仓库仍在 jsDelivr 50MB 限制内。

注意：
- `scripts/build-site.mjs` 会读取 `node_modules/.cache/stock-logo/universe.json` 里的 A 股/港股简称；该缓存不存在时会回退使用 manifest 中的名称。
- `scripts/download-all-logos.mjs` 会合并已有 `manifest.json`（新环境缺少 `.progress.jsonl` 时不会覆盖美股/加密货币记录）。
- 美股 `import-us-icons` / 加密货币 `import-crypto-icons` 依赖本地图标目录（`assets/logos/us_stock_icons/`、`assets/crypto_icons/`），需自行准备对应来源文件。

## 版权与数据来源

- 本项目与同花顺、CoinGecko 及各上市公司均无关联，不构成投资建议
- 公司名称、Logo、商标版权归各自权利人所有，仅用于识别性展示，不代表获得授权或背书
- A 股/港股 Logo 来自同花顺公开页面；美股来自 NVSTly Ticker Logos（**CC BY-NC-SA 4.0，仅限非商业**）并部分补充自 LogoAPI；加密货币来自 CoinGecko 公开数据
- 侵权可联系维护者核实并删除或更正；完整声明见站点页脚与“版权声明”弹窗
- 仓库级说明：[LICENSE](./LICENSE)（代码 MIT）与 [ATTRIBUTION.md](./ATTRIBUTION.md)（Logo/数据版权与来源，不在 MIT 范围内）
