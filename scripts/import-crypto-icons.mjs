#!/usr/bin/env node
/**
 * 将 assets/crypto_icons/ 下的加密货币图标统一入库：
 *  - 校验 PNG，统一命名为 assets/logos/<SYMBOL>.CRYPTO.png
 *  - 从 CoinPaprika / CoinGecko 公开币种清单补充币种名称（失败或缺失时用代码兜底）
 *  - 写入 manifest.json 与 .progress.jsonl，清理源目录
 *
 * 用法：node scripts/import-crypto-icons.mjs [--refresh-names]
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

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOGO_DIR = join(ROOT, 'assets', 'logos');
const SRC_DIR = join(ROOT, 'assets', 'crypto_icons');
const MANIFEST = join(LOGO_DIR, 'manifest.json');
const PROGRESS = join(LOGO_DIR, '.progress.jsonl');
const NAME_CACHE = join(ROOT, 'node_modules', '.cache', 'stock-logo', 'crypto-names.json');
const SOURCE_NAME = 'nvstly-icons';
const MARKET_SUFFIX = 'CRYPTO';

/** 少量已更名/旧代码的补充名称 */
const NAME_OVERRIDES = {
  MIOTA: 'IOTA',
  RNDR: 'Render',
  TOMO: 'Viction',
  TERN: 'Ternoa',
  MEETONE: 'MEET.ONE',
  ORMEUS: 'Ormeus Coin',
  IOV: 'Starname',
  GTO: 'Gifto',
  MOAC: 'MOAC',
  EBST: 'eBoost',
};

const { values } = parseArgs({ options: { 'refresh-names': { type: 'boolean', default: false } } });

async function fetchJson(url, headers, retries = 3) {
  let lastError;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(40_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (error) {
      lastError = error;
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw lastError;
}

function pickBetter(current, candidate) {
  if (!current) return candidate;
  // 优先活跃币种，其次排名更靠前
  const curScore = (current.active === false ? 1e9 : 0) + (current.rank || 1e9);
  const newScore = (candidate.active === false ? 1e9 : 0) + (candidate.rank || 1e9);
  return newScore < curScore ? candidate : current;
}

async function loadCoinNames(refresh) {
  if (!refresh) {
    try {
      const cached = JSON.parse(await readFile(NAME_CACHE, 'utf8'));
      if (cached.names && cached.ranks && cached.fetchedAt) {
        console.log(
          `复用币种名称/排名缓存（${cached.fetchedAt}）：${Object.keys(cached.names).length} 个代码`,
        );
        return { names: cached.names, ranks: cached.ranks };
      }
    } catch {
      // 重新拉取
    }
  }

  const headers = { 'user-agent': 'stock-logo/0.1.0 (one-off coin name list)' };
  const names = {};
  const ranks = {};

  console.log('拉取 CoinPaprika 币种清单…');
  const paprika = await fetchJson('https://api.coinpaprika.com/v1/coins', headers);
  const best = new Map();
  for (const coin of paprika) {
    if (!coin.symbol || !coin.name) continue;
    const key = String(coin.symbol).toUpperCase();
    const candidate = {
      name: String(coin.name).replace(/\s+/g, ' ').trim(),
      rank: Number(coin.rank) || 0,
      active: coin.is_active,
    };
    best.set(key, pickBetter(best.get(key), candidate));
  }
  for (const [key, entry] of best) {
    if (entry.name) names[key] = entry.name;
    if (entry.rank > 0 && entry.active !== false) ranks[key] = entry.rank;
  }
  console.log(
    `CoinPaprika 提供 ${Object.keys(names).length} 个代码名称，${Object.keys(ranks).length} 个代码市值排名`,
  );

  try {
    console.log('拉取 CoinGecko 币种清单用于补充…');
    const gecko = await fetchJson('https://api.coingecko.com/api/v3/coins/list', headers);
    const geckoBySymbol = new Map();
    for (const coin of gecko) {
      if (!coin.symbol || !coin.name) continue;
      const key = String(coin.symbol).toUpperCase();
      if (!geckoBySymbol.has(key)) geckoBySymbol.set(key, []);
      geckoBySymbol.get(key).push(String(coin.name).replace(/\s+/g, ' ').trim());
    }
    let filled = 0;
    for (const [key, list] of geckoBySymbol) {
      if (!names[key] && list.length === 1) {
        names[key] = list[0];
        filled++;
      }
    }
    console.log(`CoinGecko 补充 ${filled} 个唯一匹配代码`);
  } catch (error) {
    console.warn(`CoinGecko 清单不可用（不影响主流程）：${error.message}`);
  }

  const data = { fetchedAt: new Date().toISOString(), names, ranks };
  await mkdir(dirname(NAME_CACHE), { recursive: true });
  await writeFile(NAME_CACHE, JSON.stringify(data), 'utf8');
  return { names, ranks };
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
  console.log(`发现加密货币图标 ${files.length} 个，读取币种名称与市值排名…`);
  const { names, ranks } = await loadCoinNames(values['refresh-names']);

  const now = new Date().toISOString();
  const entries = [];
  const skipped = [];
  let named = 0;
  let tickerOnly = 0;

  for (const filename of files) {
    const base = filename.slice(0, -4).toUpperCase();
    if (!/^[A-Z0-9]+$/.test(base)) {
      skipped.push(`${filename}（代码格式不符合预期）`);
      continue;
    }
    const srcPath = join(SRC_DIR, filename);
    const bytes = await readFile(srcPath);
    const info = parsePng(bytes);
    if (!info) {
      skipped.push(`${filename}（不是有效 PNG，文件头 ${bytes.subarray(0, 4).toString('hex')}）`);
      continue;
    }

    const displayName = NAME_OVERRIDES[base] || names[base] || base;
    if (displayName !== base) named++;
    else tickerOnly++;

    const symbol = `${base}.${MARKET_SUFFIX}`;
    const targetFile = `${symbol}.png`;
    await moveFile(srcPath, join(LOGO_DIR, targetFile));

    entries.push({
      symbol,
      status: 'found',
      file: targetFile,
      name: displayName,
      fullName: '',
      source: SOURCE_NAME,
      width: info.width,
      height: info.height,
      bytes: bytes.byteLength,
      hash: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
      rank: ranks[base] || 0,
      fetchedAt: now,
    });
  }

  // 合并 manifest（保留其他市场）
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

  // 更新 .progress.jsonl（替换本次导入的代码）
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
  await writeFile(
    PROGRESS,
    [...keptLines, ...entries.map((entry) => JSON.stringify(entry))].join('\n') + '\n',
    'utf8',
  );

  await rm(SRC_DIR, { recursive: true, force: true });

  console.log(`\n导入完成：${entries.length} 张加密货币图标 -> assets/logos/<SYMBOL>.CRYPTO.png`);
  console.log(`名称：${named} 个有名称，${tickerOnly} 个使用代码兜底`);
  console.log(`市值排名：${entries.filter((entry) => entry.rank > 0).length} 个有排名（无排名排在最后）`);
  if (skipped.length) {
    console.log(`跳过 ${skipped.length} 个：`);
    for (const item of skipped) console.log(`  - ${item}`);
  }
  console.log(`manifest 合计 ${manifest.total} 条：${JSON.stringify(counts)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
