#!/usr/bin/env node
/**
 * 将 assets/logos/us_stock_icons/ 下的美股图标统一入库：
 *  - 以 Nasdaq Trader 官方代码清单 + SEC 公司名清单为参照，把文件名归一为 <SYMBOL>.US
 *    （如 BRKB.png -> BRK.B.US.png，AAC.U.png -> AAC.U.US.png）
 *  - 校验是否为有效 PNG，跳过 placeholder / 指数等非个股文件
 *  - 图片移动到 assets/logos/<SYMBOL>.US.png，写入 manifest.json 与 .progress.jsonl
 *  - 清理 us_stock_icons 源目录（许可证文本保留为 assets/logos/LICENSE-us-icons.txt）
 *
 * 用法：node scripts/import-us-icons.mjs [--refresh-refs]
 */
import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parsePng } from './lib/png.mjs';
import { parseSymbol } from './lib/symbol.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOGO_DIR = join(ROOT, 'assets', 'logos');
const SRC_DIR = join(LOGO_DIR, 'us_stock_icons');
const MANIFEST = join(LOGO_DIR, 'manifest.json');
const PROGRESS = join(LOGO_DIR, '.progress.jsonl');
const LICENSE_OUT = join(LOGO_DIR, 'LICENSE-us-icons.txt');
const REF_CACHE = join(ROOT, 'node_modules', '.cache', 'stock-logo', 'us-tickers.json');
const SOURCE_NAME = 'nvstly-icons';
const SKIP_BASENAMES = new Set(['placeholder', 'NIFTY50']);

const { values } = parseArgs({ options: { 'refresh-refs': { type: 'boolean', default: false } } });

function norm(value) {
  return String(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function fetchWithRetry(url, headers, retries = 4) {
  let lastError;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(25_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (error) {
      lastError = error;
      await sleep(800 * 2 ** attempt);
    }
  }
  throw lastError;
}

async function loadReference(refresh) {
  if (!refresh) {
    try {
      const cached = JSON.parse(await readFile(REF_CACHE, 'utf8'));
      if (cached.ref?.length && cached.secTitles) {
        console.log(`复用美股代码参考缓存（${cached.fetchedAt}）`);
        return cached;
      }
    } catch {
      // 重新拉取
    }
  }

  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) stock-logo/0.1.0 (one-off ticker list)';
  const nasdaqText = await fetchWithRetry(
    'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt',
    { 'user-agent': UA },
  );
  const otherText = await fetchWithRetry(
    'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt',
    { 'user-agent': UA },
  );

  const ref = [];
  const bySymbol = new Map();
  const add = (entry) => {
    if (!entry.symbol || bySymbol.has(entry.symbol)) return;
    bySymbol.set(entry.symbol, entry);
    ref.push(entry);
  };

  for (const line of nasdaqText.split(/\r?\n/).slice(1)) {
    if (!line || line.startsWith('File Creation Time')) continue;
    const r = line.split('|');
    if (!r[0] || r[3] === 'Y') continue; // 跳过测试代码
    add({ symbol: r[0], name: r[1], exchange: 'NASDAQ' });
  }
  for (const line of otherText.split(/\r?\n/).slice(1)) {
    if (!line || line.startsWith('File Creation Time')) continue;
    const r = line.split('|');
    if (!r[0] || r[6] === 'Y') continue;
    const exchange = r[2] === 'N' ? 'NYSE' : r[2] === 'A' ? 'AMEX' : 'OTHER';
    add({
      symbol: r[0],
      name: r[1],
      exchange,
      aliases: [r[3], r[6]].filter(Boolean),
    });
  }

  let secTitles = {};
  try {
    console.log('拉取 SEC company_tickers.json 用于补充公司名…');
    const secText = await fetchWithRetry(
      'https://www.sec.gov/files/company_tickers.json',
      {
        'user-agent': 'stock-logo-research admin@stock-logo.local',
        accept: 'application/json',
      },
      3,
    );
    for (const item of Object.values(JSON.parse(secText))) {
      if (item.ticker && item.title) {
        const key = norm(item.ticker);
        if (!secTitles[key]) secTitles[key] = item.title;
      }
    }
  } catch (error) {
    console.warn(`SEC 名称清单不可用（不影响主流程）：${error.message}`);
  }

  const data = { fetchedAt: new Date().toISOString(), ref, secTitles };
  await mkdir(dirname(REF_CACHE), { recursive: true });
  await writeFile(REF_CACHE, JSON.stringify(data), 'utf8');
  return data;
}

/** 从交易所证券名/公司名中提取较短的展示名称 */
function cleanShortName(rawName, ticker) {
  if (!rawName) return ticker;
  let name = String(rawName).replace(/\s+/g, ' ').trim();
  const dash = name.indexOf(' - ');
  if (dash > 0) name = name.slice(0, dash).trim();

  const suffix =
    /\s+(?:(?:Class|Series)\s+[A-Z0-9][A-Za-z0-9 ]*.*|New Common Stock|Common Stock.*|Common Shares?.*|Ordinary Shares?.*|American Depositary.*|Depositary Shares.*|New York Registry Shares|Units?\b.*|Warrants?\b.*|Rights?\b.*|Preferred Stock.*|Shares of Beneficial Interest.*)$/i;
  for (let i = 0; i < 4; i++) {
    const next = name.replace(suffix, '').trim();
    if (next === name || next.length < 2) break;
    name = next;
  }
  name = name.replace(/[\s,;]+$/, '').trim();
  return name || ticker;
}

/** Nasdaq Trader 用 $ 表示优先股系列分隔符：ATH$A -> ATH-A；DCOM$ -> 保留原文件名 DCOMP */
function normalizeTickerSymbol(symbol, rawBase) {
  if (!symbol.includes('$')) return symbol;
  if (symbol.endsWith('$')) return rawBase;
  return symbol.replace(/\$/g, '-');
}

function resolveReference(raw, bySymbol, normMap) {
  if (bySymbol.has(raw)) {
    return { canonical: raw, ref: bySymbol.get(raw), via: 'exact' };
  }
  const candidates = normMap.get(norm(raw)) || [];
  if (candidates.length === 1) {
    const canonical = normalizeTickerSymbol(candidates[0], raw);
    return { canonical, ref: bySymbol.get(candidates[0]), via: 'normalized' };
  }
  if (candidates.length > 1) {
    // 例如 CTA-A：官方 ACT Symbol 为 CTA$A，转换成 - 后与文件名一致
    for (const candidate of candidates) {
      const entry = bySymbol.get(candidate);
      const forms = [candidate, ...(entry.aliases || [])].map((s) => s.replace(/\$/g, '-'));
      if (forms.some((f) => f.toUpperCase() === raw.toUpperCase())) {
        return { canonical: raw, ref: entry, via: 'alias' };
      }
    }
    return { conflict: candidates };
  }
  return null;
}

async function moveFile(src, dest) {
  await rm(dest, { force: true });
  try {
    await rename(src, dest);
  } catch {
    await copyFile(src, dest);
    await unlink(src);
  }
}

async function main() {
  let files;
  try {
    files = (await readdir(SRC_DIR)).filter((name) => name.toLowerCase().endsWith('.png'));
  } catch {
    console.log(`未找到源目录 ${SRC_DIR}，无需导入`);
    return;
  }
  console.log(`发现美股图标 ${files.length} 个，读取代码参考清单…`);

  const { ref, secTitles } = await loadReference(values['refresh-refs']);
  const bySymbol = new Map(ref.map((item) => [item.symbol, item]));
  const normMap = new Map();
  for (const item of bySymbol.values()) {
    const keys = new Set([item.symbol, ...(item.aliases || [])].map(norm));
    for (const key of keys) {
      if (!normMap.has(key)) normMap.set(key, []);
      normMap.get(key).push(item.symbol);
    }
  }
  console.log(`参考清单：${bySymbol.size} 个代码，SEC 名称 ${Object.keys(secTitles).length} 条`);

  const now = new Date().toISOString();
  const entries = [];
  const skipped = [];
  const stats = { exact: 0, normalized: 0, alias: 0, sec: 0, tickerOnly: 0 };

  for (const filename of files) {
    const base = filename.slice(0, -4);
    if (SKIP_BASENAMES.has(base)) {
      skipped.push(`${filename}（非个股/占位图）`);
      continue;
    }

    const srcPath = join(SRC_DIR, filename);
    const bytes = await readFile(srcPath);
    const info = parsePng(bytes);
    if (!info) {
      skipped.push(`${filename}（不是有效 PNG，实际文件头 ${bytes.subarray(0, 4).toString('hex')}）`);
      continue;
    }

    let canonical = base;
    let rawName = '';
    let via = '';
    const resolved = resolveReference(base, bySymbol, normMap);
    if (resolved?.conflict) {
      skipped.push(`${filename}（代码歧义：${resolved.conflict.join(' / ')}）`);
      continue;
    }
    if (resolved) {
      canonical = resolved.canonical;
      rawName = resolved.ref.name || '';
      via = resolved.via;
      stats[via]++;
    } else {
      const secName = secTitles[norm(base)];
      if (secName) {
        rawName = secName;
        via = 'sec';
        stats.sec++;
      } else {
        via = 'tickerOnly';
        stats.tickerOnly++;
      }
    }

    const parsed = parseSymbol(canonical);
    if (!parsed.ok || parsed.value.exchange !== 'US') {
      skipped.push(`${filename}（代码 ${canonical} 归一化失败）`);
      continue;
    }
    const symbol = parsed.value.symbol;

    const shortName = cleanShortName(rawName, canonical);
    const targetFile = `${symbol}.png`;
    await moveFile(srcPath, join(LOGO_DIR, targetFile));

    entries.push({
      symbol,
      status: 'found',
      file: targetFile,
      name: shortName,
      fullName: rawName && rawName !== shortName ? rawName : '',
      source: SOURCE_NAME,
      width: info.width,
      height: info.height,
      bytes: bytes.byteLength,
      hash: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
      fetchedAt: now,
    });
  }

  // 更新 manifest：按导入结果合并/覆盖，保留已有的其他 .US 记录
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const items = manifest.items ?? {};
  for (const entry of entries) items[entry.symbol] = entry;
  const counts = { found: 0, not_found: 0, error: 0, skipped: 0 };
  for (const entry of Object.values(items)) {
    counts[entry.status] = (counts[entry.status] ?? 0) + 1;
  }
  manifest.items = items;
  manifest.counts = counts;
  manifest.total = Object.keys(items).length;
  manifest.updatedAt = new Date().toISOString();
  await writeFile(MANIFEST, JSON.stringify(manifest), 'utf8');

  // 更新 .progress.jsonl（保留 A 股/港股与其他美股行，替换本次导入的代码）
  const importedSymbols = new Set(entries.map((entry) => entry.symbol));
  const keptLines = [];
  try {
    const raw = await readFile(PROGRESS, 'utf8');
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (!importedSymbols.has(String(entry.symbol ?? ''))) keptLines.push(line);
      } catch {
        // 丢弃损坏行
      }
    }
  } catch {
    // 无进度文件
  }
  const usLines = entries.map((entry) => JSON.stringify(entry));
  await writeFile(PROGRESS, [...keptLines, ...usLines].join('\n') + '\n', 'utf8');

  // 保留许可证并清理源目录
  try {
    await copyFile(join(SRC_DIR, 'LICENSE'), LICENSE_OUT);
  } catch {
    // 无 LICENSE 文件
  }
  await rm(SRC_DIR, { recursive: true, force: true });

  const totalNameMissing = stats.tickerOnly;
  console.log(`\n导入完成：${entries.length} 张美股图标 -> assets/logos/<SYMBOL>.US.png`);
  console.log(
    `代码匹配：官方清单精确 ${stats.exact}，去点/横线匹配 ${stats.normalized}，别名匹配 ${stats.alias}；` +
      `名称补充：SEC ${stats.sec}，仅代码作名称 ${totalNameMissing}`,
  );
  console.log(`跳过 ${skipped.length} 个：`);
  for (const item of skipped) console.log(`  - ${item}`);
  console.log(`manifest 合计 ${manifest.total} 条：${JSON.stringify(counts)}`);
  console.log(`许可证已保存：${LICENSE_OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
