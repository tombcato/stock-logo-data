#!/usr/bin/env node
/**
 * 全市场批量下载：A 股（沪 / 深 / 北交所）+ 港股。
 * - 代码清单来自新浪行情列表接口（仅用于一次性获取代码，不涉及 logo）
 * - logo 走项目自身的 client（共用串行限流，遵守 HANDOFF 第 6 节红线）
 * - 逐条写入 .progress.jsonl，支持断点续传；真实 logo 保存为 <规范符号>.png
 *
 * 用法：
 *   node scripts/download-all-logos.mjs [--out assets/logos] [--interval 100]
 *        [--limit N] [--retry-not-found] [--refresh-codes]
 */
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createClient } from './lib/stock-client.mjs';
import { parseSymbol } from './lib/symbol.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SINA_BASE =
  'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.';
const SINA_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) stock-logo/0.1.0 (one-off code list)',
  referer: 'https://finance.sina.com.cn/',
};
const UNIVERSE_CACHE = join(ROOT, 'node_modules', '.cache', 'stock-logo', 'universe.json');

function parseOptions() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: 'assets/logos' },
      interval: { type: 'string', default: '100' },
      limit: { type: 'string' },
      'retry-not-found': { type: 'boolean', default: false },
      'refresh-codes': { type: 'boolean', default: false },
    },
  });
  const interval = values.interval === undefined ? undefined : Number(values.interval);
  if (interval !== undefined && (!Number.isFinite(interval) || interval < 0)) {
    throw new Error('--interval 必须是非负数字（毫秒）');
  }
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new Error('--limit 必须是非负整数');
  }
  return {
    outDir: resolve(ROOT, values.out),
    interval,
    limit,
    retryNotFound: values['retry-not-found'],
    refreshCodes: values['refresh-codes'],
  };
}

async function fetchText(url, retries = 5) {
  let lastError;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: SINA_HEADERS,
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (error) {
      lastError = error;
      await sleep(800 * 2 ** attempt);
    }
  }
  throw lastError;
}

async function fetchRows(url, retries = 4) {
  let lastError;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const text = (await fetchText(url)).trim();
      if (!text || text === 'null' || text === '[]') return [];
      const rows = JSON.parse(text);
      if (!Array.isArray(rows)) throw new Error('列表响应不是数组');
      return rows;
    } catch (error) {
      lastError = error;
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw lastError;
}

async function fetchCount(url) {
  const raw = (await fetchText(url)).trim();
  const value = Number(raw.replace(/^"|"$/g, ''));
  if (!Number.isFinite(value) || value <= 0) throw new Error(`无法解析代码数量：${raw.slice(0, 80)}`);
  return value;
}

async function fetchUniverse() {
  const totalA = await fetchCount(`${SINA_BASE}getHQNodeStockCount?node=hs_a`);
  const totalHk = await fetchCount(`${SINA_BASE}getHKStockCount?node=qbgg_hk`);
  console.log(`代码清单：A 股 ${totalA}，港股 ${totalHk}`);

  const a = [];
  const pagesA = Math.ceil(totalA / 100);
  for (let page = 1; page <= pagesA; page++) {
    const rows = await fetchRows(
      `${SINA_BASE}getHQNodeData?page=${page}&num=100&sort=symbol&asc=1&node=hs_a`,
    );
    if (!rows.length) throw new Error(`A 股第 ${page} 页返回为空（已累计 ${a.length}/${totalA}）`);
    a.push(...rows);
    if (page % 10 === 0) console.log(`A 股清单 ${a.length}/${totalA}`);
    await sleep(350);
  }

  const hk = [];
  let pageHk = 0;
  while (hk.length < totalHk && pageHk < 100) {
    pageHk++;
    const rows = await fetchRows(
      `${SINA_BASE}getHKStockData?page=${pageHk}&num=100&sort=symbol&asc=1&node=qbgg_hk`,
    );
    if (!rows.length) throw new Error(`港股第 ${pageHk} 页返回为空（已累计 ${hk.length}/${totalHk}）`);
    hk.push(...rows);
    if (pageHk % 10 === 0) console.log(`港股清单 ${hk.length}/${totalHk}`);
    await sleep(350);
  }

  const codes = [
    ...a.map((row) => ({ input: String(row.symbol), name: row.name })),
    ...hk.map((row) => ({ input: String(row.symbol), name: row.name })),
  ];
  if (!codes.length) throw new Error('代码清单为空，放弃写入缓存');
  console.log(`代码清单获取完成：A 股 ${a.length}，港股 ${hk.length}，合计 ${codes.length}`);
  await mkdir(dirname(UNIVERSE_CACHE), { recursive: true });
  await writeFile(
    UNIVERSE_CACHE,
    JSON.stringify({ fetchedAt: new Date().toISOString(), counts: { a: a.length, hk: hk.length }, codes }),
    'utf8',
  );
  return codes;
}

async function loadUniverse(refresh) {
  if (!refresh) {
    try {
      const cached = JSON.parse(await readFile(UNIVERSE_CACHE, 'utf8'));
      if (Array.isArray(cached.codes) && cached.codes.length) {
        console.log(
          `复用代码清单缓存（${cached.fetchedAt}）：${cached.codes.length} 条；如需刷新加 --refresh-codes`,
        );
        return cached.codes;
      }
    } catch {
      // 无缓存或损坏，重新拉取
    }
  }
  return fetchUniverse();
}

async function loadProgress(path) {
  const map = new Map();
  try {
    const raw = await readFile(path, 'utf8');
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (entry && entry.symbol) map.set(entry.symbol, entry);
      } catch {
        // 忽略崩溃导致的半行
      }
    }
  } catch {
    // 首次运行无进度文件
  }
  return map;
}

/** 合并已有 manifest（避免新环境缺少 .progress.jsonl 时覆盖掉美股/加密货币记录） */
async function loadExistingManifestItems(manifestPath) {
  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    return manifest.items ?? {};
  } catch {
    return {};
  }
}

async function fileExists(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function buildManifest(entries) {
  const counts = { found: 0, not_found: 0, error: 0, skipped: 0 };
  const items = {};
  for (const [symbol, entry] of [...entries.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    items[symbol] = entry;
  }
  return { updatedAt: new Date().toISOString(), total: entries.size, counts, items };
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  return h > 0 ? `${h}h${m}m` : m > 0 ? `${m}m${s}s` : `${s}s`;
}

async function main() {
  const options = parseOptions();
  const codes = await loadUniverse(options.refreshCodes);
  await mkdir(options.outDir, { recursive: true });
  const progressPath = join(options.outDir, '.progress.jsonl');
  const manifestPath = join(options.outDir, 'manifest.json');
  const entries = await loadProgress(progressPath);
  const existingItems = await loadExistingManifestItems(manifestPath);
  for (const [symbol, entry] of Object.entries(existingItems)) {
    if (!entries.has(symbol)) entries.set(symbol, entry);
  }

  const client = createClient({
    cache: false,
    minIntervalMs: options.interval,
  });

  let started = 0;
  let processedThisRun = 0;
  let alreadyDone = 0;
  let stopping = false;
  process.on('SIGINT', () => {
    stopping = true;
    console.log('\n收到中断信号，当前条完成后退出并写 manifest…');
  });

  const total = codes.length;
  const runStart = Date.now();

  for (let index = 0; index < total; index++) {
    const item = codes[index];
    const parsed = parseSymbol(item.input);
    if (!parsed.ok) {
      const key = `INVALID:${item.input}`;
      if (!entries.has(key)) {
        const entry = { symbol: key, status: 'skipped', message: parsed.message };
        entries.set(key, entry);
        await appendFile(progressPath, `${JSON.stringify(entry)}\n`, 'utf8');
      }
      continue;
    }
    const sym = parsed.value;
    const file = `${sym.symbol}.png`;
    const filePath = join(options.outDir, file);
    const previous = entries.get(sym.symbol);

    if (previous?.status === 'found' && (await fileExists(filePath))) {
      alreadyDone++;
      continue;
    }
    if (previous?.status === 'not_found' && !options.retryNotFound) {
      alreadyDone++;
      continue;
    }
    if (previous?.status === 'skipped' && previous.message?.includes('暂未接入')) {
      alreadyDone++;
      continue;
    }
    if (options.limit !== undefined && processedThisRun >= options.limit) break;
    if (stopping) break;
    if (started === 0) started = Date.now();

    let outcome;
    try {
      outcome = await client.getLogo({ symbol: sym.symbol, fallback: 'none' });
    } catch (error) {
      // pipeline 约定不抛异常，这里只做兜底
      outcome = { ok: false, reason: 'UPSTREAM_ERROR', message: String(error) };
    }

    let entry;
    if (outcome.ok) {
      await writeFile(filePath, outcome.image.data);
      entry = {
        symbol: sym.symbol,
        status: 'found',
        file,
        name: outcome.issuer.name ?? item.name,
        source: outcome.source,
        width: outcome.image.width,
        height: outcome.image.height,
        bytes: outcome.image.data.byteLength,
        hash: outcome.image.hash,
        fetchedAt: outcome.fetchedAt,
      };
    } else if (outcome.reason === 'NOT_FOUND') {
      entry = {
        symbol: sym.symbol,
        status: 'not_found',
        message: outcome.message,
        fetchedAt: new Date().toISOString(),
      };
    } else if (outcome.reason === 'INVALID_SYMBOL' || outcome.reason === 'UNSUPPORTED') {
      entry = {
        symbol: sym.symbol,
        status: 'skipped',
        message: outcome.message,
        fetchedAt: new Date().toISOString(),
      };
    } else {
      entry = {
        symbol: sym.symbol,
        status: 'error',
        reason: outcome.reason,
        message: outcome.message,
        fetchedAt: new Date().toISOString(),
      };
    }

    entries.set(sym.symbol, entry);
    await appendFile(progressPath, `${JSON.stringify(entry)}\n`, 'utf8');
    processedThisRun++;

    const elapsed = (Date.now() - runStart) / 1000;
    const perItem = elapsed / processedThisRun;
    const remaining = total - (index + 1);
    const eta = formatEta(perItem * remaining);
    const detail =
      entry.status === 'found'
        ? `${entry.source} ${entry.width}x${entry.height} ${entry.bytes}B ${entry.name ?? ''}`.trim()
        : entry.status === 'not_found'
          ? 'NOT_FOUND'
          : `${entry.status}${entry.reason ? `(${entry.reason})` : ''} ${entry.message ?? ''}`.trim();
    const line = `[${index + 1}/${total}] ${sym.symbol} ${detail} | done=${entries.size} eta=${eta}`;
    console.log(line);

    if (processedThisRun % 100 === 0) {
      await writeFile(manifestPath, JSON.stringify(buildManifest(entries)), 'utf8');
    }

    if (outcome.ok === false && outcome.reason === 'RATE_LIMITED') {
      console.log('命中限流（RATE_LIMITED），冷却 30s 后继续…');
      await sleep(30_000);
    }
  }

  await writeFile(manifestPath, JSON.stringify(buildManifest(entries)), 'utf8');
  const manifest = buildManifest(entries);
  console.log(
    `\n完成：本次处理 ${processedThisRun} 条，跳过已完成 ${alreadyDone} 条；清单统计 ${JSON.stringify(manifest.counts)}`,
  );
  console.log(`输出目录：${options.outDir}`);
  console.log(`清单文件：${manifestPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
