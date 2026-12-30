# 数据来源与版权声明（Attribution & Copyright）

本仓库包含两类内容，适用不同条款：

1. **代码**（`scripts/`、`site/index.html`、`site/style.css`、`site/app.js` 等）采用 [MIT License](./LICENSE)。
2. **Logo 图片、名称、商标与整理后的数据**（`site/logos/`、`site/stocks.json`、`assets/logos/manifest.json` 等）**不在 MIT 许可范围内**，其版权与商标权归各自权利人所有，仅用于识别性、信息检索目的展示。

## 与权利人的关系

- 本项目与同花顺、CoinGecko、证券交易所以及任何上市公司均无关联，不是官方产品。
- 展示内容不代表获得权利人的授权、认可或背书。
- 站内内容不构成投资建议，亦不保证数据的完整性、准确性或时效性。

## 各类数据来源

| 数据 | 来源 | 说明 / 限制 |
| --- | --- | --- |
| A 股 Logo | 同花顺 F10 公司概况公开页面（`basic.10jqka.com.cn/{code}/company.html`） | 版权归各上市公司所有；仅识别性展示，批量再分发存在风险 |
| 港股 Logo | 同花顺公开图片服务（`eq.10jqka.com.cn/logo/{code}.png`） | 同上 |
| 美股 Logo | [NVSTly Ticker Logos（Trade Hub Logo Pack）](https://github.com/nvstly/icons)，部分缺失图标补充自 [LogoAPI](https://logoapi.sh/) | NVSTly 图标包按其附带许可为 **CC BY-NC-SA 4.0**（署名、非商业、相同方式共享）；LogoAPI 图标版权归各公司所有 |
| 加密货币图标 | [CoinGecko](https://www.coingecko.com/) 公开 API（市值 Top 1000，去重后收录 969 个） | 图标版权归各加密项目所有；使用需遵守 CoinGecko 服务条款 |
| 美股范围与排名 | 标普 500 成分（公开数据集）、中概股/中国相关 ETF 与主流 ETF 清单、腾讯行情市值 | 仅表示筛选与展示顺序，不代表任何指数官方数据 |
| 股票简称（A 股/港股） | 新浪行情公开列表接口 | 仅用于代码简称映射 |

## 使用限制与要求

- **非商业使用**：由于美股图标包含 CC BY-NC-SA 4.0 素材，本数据集整体应仅用于非商业、识别性展示；如需商业使用，请替换为获得授权或官方许可的图标来源。
- **保留署名与声明**：再分发或引用时，请保留本文件、站点版权声明及来源说明。
- **不得冒充官方**：不得将本项目或图标用于冒充上市公司/交易所/官方产品，或用于误导性宣传。
- **商标权不受影响**：展示 Logo 不意味着商标权人授予任何商标许可。

## 权利人处理 / Takedown

如权利人认为本仓库展示了侵犯其合法权益的内容，请通过 GitHub Issues 联系维护者并说明具体代码与权利依据：

https://github.com/tombcato/stock-logo-data/issues

维护者核实后会尽快删除或更正相关内容。
