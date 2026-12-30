#!/usr/bin/env node
/**
 * 精简美股图标：只保留 S&P 500 成分股 + 中概股/中国相关 ETF + 主流指数 ETF。
 *  1) 缺失的图标先尝试从 LogoAPI（logoapi.sh）补齐（仅接受 >=48px 的有效 PNG）
 *  2) 未选中的美股图标直接从 assets/logos、manifest.json、.progress.jsonl 删除
 *
 * 用法：node scripts/trim-us-logos.mjs [--dry-run] [--skip-fill]
 */
import { createHash } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parsePng } from './lib/png.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOGO_DIR = join(ROOT, 'assets', 'logos');
const MANIFEST = join(LOGO_DIR, 'manifest.json');
const PROGRESS = join(LOGO_DIR, '.progress.jsonl');
const SP500_URL =
  'https://raw.githubusercontent.com/datasets/s-and-p-500-companies/master/data/constituents.csv';
const MIN_EDGE = 48;

const CN_NAMES = {
  BABA: 'Alibaba',
  PDD: 'PDD Holdings',
  JD: 'JD.com',
  NIO: 'NIO Inc.',
  XPEV: 'XPeng',
  LI: 'Li Auto',
  BIDU: 'Baidu',
  NTES: 'NetEase',
  TME: 'Tencent Music',
  BILI: 'Bilibili',
  IQ: 'iQIYI',
  ZTO: 'ZTO Express',
  BEKE: 'KE Holdings',
  TCOM: 'Trip.com',
  QFIN: 'Qifu Technology',
  FUTU: 'Futu Holdings',
  TIGR: 'UP Fintech',
  VIPS: 'Vipshop',
  HUYA: 'HUYA',
  DOYU: 'DouYu',
  WB: 'Weibo',
  JOYY: 'JOYY Inc.',
  BZ: 'Kanzhun',
  YUMC: 'Yum China',
  MNSO: 'MINISO',
  HTHT: 'H World Group',
  TAL: 'TAL Education',
  EDU: 'New Oriental',
  GOTU: 'Gaotu Techedu',
  GDS: 'GDS Holdings',
  VNET: 'VNET Group',
  KC: 'Kingsoft Cloud',
  ATHM: 'Autohome',
  LEGN: 'Legend Biotech',
  BGNE: 'BeiGene',
  ZLAB: 'Zai Lab',
  ZH: 'Zhihu',
  RERE: 'ATRenew',
  KWEB: 'KraneShares CSI China Internet ETF',
  FXI: 'iShares China Large-Cap ETF',
  MCHI: 'iShares MSCI China ETF',
  ASHR: 'Xtrackers Harvest CSI 300 China A-Shares ETF',
};

const ETF_NAMES = {
  SPY: 'SPDR S&P 500 ETF Trust',
  QQQ: 'Invesco QQQ Trust',
  VOO: 'Vanguard S&P 500 ETF',
  IVV: 'iShares Core S&P 500 ETF',
  DIA: 'SPDR Dow Jones Industrial Average ETF Trust',
  IWM: 'iShares Russell 2000 ETF',
  VTI: 'Vanguard Total Stock Market ETF',
  VEA: 'Vanguard FTSE Developed Markets ETF',
  VWO: 'Vanguard FTSE Emerging Markets ETF',
  VIG: 'Vanguard Dividend Appreciation ETF',
  SCHD: 'Schwab US Dividend Equity ETF',
  VYM: 'Vanguard High Dividend Yield ETF',
  JEPI: 'JPMorgan Equity Premium Income ETF',
  QQQM: 'Invesco NASDAQ 100 ETF',
  TQQQ: 'ProShares UltraPro QQQ',
  SQQQ: 'ProShares UltraPro Short QQQ',
  SOXL: 'Direxion Daily Semiconductor Bull 3X Shares',
  SMH: 'VanEck Semiconductor ETF',
  XLK: 'Technology Select Sector SPDR Fund',
  XLF: 'Financial Select Sector SPDR Fund',
  XLE: 'Energy Select Sector SPDR Fund',
  XLV: 'Health Care Select Sector SPDR Fund',
  XLY: 'Consumer Discretionary Select Sector SPDR Fund',
  XLP: 'Consumer Staples Select Sector SPDR Fund',
  XLI: 'Industrial Select Sector SPDR Fund',
  XLB: 'Materials Select Sector SPDR Fund',
  XLU: 'Utilities Select Sector SPDR Fund',
  XLRE: 'Real Estate Select Sector SPDR Fund',
  XLC: 'Communication Services Select Sector SPDR Fund',
  ARKK: 'ARK Innovation ETF',
};

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    'skip-fill': { type: 'boolean', default: false },
  },
});

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

async function fetchSp500() {
  let lastError;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(SP500_URL, {
        headers: { 'user-agent': 'stock-logo/0.1.0 (S&P 500 constituents)' },
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const csv = (await res.text()).replace(/^\uFEFF/, '');
      const lines = csv.split(/\r?\n/).filter(Boolean);
      const rows = new Map();
      for (const line of lines.slice(1)) {
        const [symbolRaw, name] = parseCsvLine(line);
        const symbol = String(symbolRaw ?? '').trim().toUpperCase();
        if (symbol) rows.set(symbol, String(name ?? '').trim());
      }
      if (rows.size < 400) throw new Error(`S&P 500 成分数量异常：${rows.size}`);
      return rows;
    } catch (error) {
      lastError = error;
      await sleep(1200);
    }
  }
  throw lastError;
}

async function fetchLogoApi(symbol) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`https://logoapi.sh/ticker/${encodeURIComponent(symbol)}.png`, {
        headers: { 'user-agent': 'stock-logo/0.1.0 (US logo fill)' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      const bytes = new Uint8Array(buffer);
      const info = parsePng(bytes);
      if (!info) throw new Error('不是有效 PNG');
      if (Math.max(info.width, info.height) < MIN_EDGE) {
        throw new Error(`分辨率过低 ${info.width}x${info.height}`);
      }
      return { bytes, info };
    } catch (error) {
      lastError = error;
      await sleep(300);
    }
  }
  throw lastError;
}

async function main() {
  const sp500 = await fetchSp500();
  const nameMap = new Map();
  for (const [symbol, name] of sp500) nameMap.set(symbol, name || symbol);
  for (const [symbol, name] of Object.entries(CN_NAMES)) {
    if (!nameMap.has(symbol)) nameMap.set(symbol, name);
  }
  for (const [symbol, name] of Object.entries(ETF_NAMES)) {
    if (!nameMap.has(symbol)) nameMap.set(symbol, name);
  }
  const selected = new Set(nameMap.keys());
  console.log(
    `目标清单：S&P 500 ${sp500.size} + 中概 ${Object.keys(CN_NAMES).length} + ETF ${Object.keys(ETF_NAMES).length}，去重合计 ${selected.size}`,
  );

  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const items = manifest.items ?? {};
  const usEntries = () => Object.values(items).filter((item) => item.symbol.endsWith('.US'));
  let haveBases = new Set(usEntries().map((item) => item.symbol.slice(0, -3)));
  const missingBefore = [...selected].filter((symbol) => !haveBases.has(symbol));
  console.log(`现有美股 ${usEntries().length} 个；目标清单缺少 ${missingBefore.length} 个`);

  if (values['dry-run'] || values['skip-fill']) {
    console.log('跳过补齐阶段');
  } else {
    const now = new Date().toISOString();
    const filled = [];
    const skipped = [];
    let next = 0;
    const workers = Array.from({ length: 4 }, async () => {
      while (next < missingBefore.length) {
        const symbol = missingBefore[next++];
        try {
          const { bytes, info } = await fetchLogoApi(symbol);
          const usSymbol = `${symbol}.US`;
          const file = `${usSymbol}.png`;
          await writeFile(join(LOGO_DIR, file), bytes);
          const name = nameMap.get(symbol) || symbol;
          const entry = {
            symbol: usSymbol,
            status: 'found',
            file,
            name,
            fullName: '',
            source: 'logoapi',
            width: info.width,
            height: info.height,
            bytes: bytes.byteLength,
            hash: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
            fetchedAt: now,
          };
          items[usSymbol] = entry;
          filled.push(entry);
        } catch (error) {
          skipped.push(`${symbol}（${error.message}）`);
        }
        await sleep(120);
      }
    });
    await Promise.all(workers);
    console.log(`LogoAPI 补齐：成功 ${filled.length} 个，跳过 ${skipped.length} 个`);
    if (skipped.length) console.log(`  ${skipped.join('；')}`);
    if (filled.length) {
      // 同步写入 .progress.jsonl
      const addLines = filled.map((entry) => JSON.stringify(entry));
      const raw = await readFile(PROGRESS, 'utf8').catch(() => '');
      const existingLines = raw.split('\n').filter((line) => line.trim());
      await writeFile(PROGRESS, [...existingLines, ...addLines].join('\n') + '\n', 'utf8');
    }
    haveBases = new Set(usEntries().map((item) => item.symbol.slice(0, -3)));
  }

  // 重新计算保留 / 删除
  const kept = [];
  const removed = [];
  for (const entry of usEntries()) {
    const base = entry.symbol.slice(0, -3);
    if (selected.has(base)) kept.push(entry);
    else removed.push(entry);
  }
  const missing = [...selected].filter((symbol) => !haveBases.has(symbol));
  console.log(`保留 ${kept.length} 个，待删除 ${removed.length} 个，仍缺少 ${missing.length} 个：${missing.join(', ') || '无'}`);

  if (values['dry-run']) {
    console.log('dry-run 模式：未做任何修改');
    return;
  }

  for (const entry of removed) {
    try {
      await unlink(join(LOGO_DIR, entry.file ?? `${entry.symbol}.png`));
    } catch {
      // 忽略不存在的文件
    }
  }
  const removedSymbols = new Set(removed.map((entry) => entry.symbol));
  for (const symbol of removedSymbols) delete items[symbol];

  const counts = { found: 0, not_found: 0, error: 0, skipped: 0 };
  for (const entry of Object.values(items)) {
    counts[entry.status] = (counts[entry.status] ?? 0) + 1;
  }
  manifest.items = items;
  manifest.counts = counts;
  manifest.total = Object.keys(items).length;
  manifest.updatedAt = new Date().toISOString();
  await writeFile(MANIFEST, JSON.stringify(manifest), 'utf8');

  // 移除被删美股对应的 progress 行
  const rawProgress = await readFile(PROGRESS, 'utf8').catch(() => '');
  const keptLines = [];
  for (const line of rawProgress.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (!removedSymbols.has(String(entry.symbol ?? ''))) keptLines.push(line);
    } catch {
      // 丢弃损坏行
    }
  }
  await writeFile(PROGRESS, keptLines.join('\n') + '\n', 'utf8');

  console.log(`\n精简完成：删除 ${removedSymbols.size} 个美股条目`);
  console.log(`manifest 合计 ${manifest.total} 条：${JSON.stringify(counts)}`);
  console.log('请运行 node scripts/build-site.mjs 重新生成站点索引并清理 site/logos');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
