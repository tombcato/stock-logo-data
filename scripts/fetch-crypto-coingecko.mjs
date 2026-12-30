#!/usr/bin/env node
/**
 * 用 CoinGecko 市值榜重建加密货币图标（默认 Top 1000）：
 *  - 拉取 /coins/markets（按市值降序，带 id / symbol / name / market_cap_rank / image）
 *  - 按代码去重（保留排名更高的币种），跳过无法作为文件名的代码
 *  - 下载官方图标，非 PNG（jpg/webp）用 Windows WIC 转成 PNG
 *  - 用新集合整体替换旧的 .CRYPTO 资源、manifest 与 progress
 *
 * 用法：node scripts/fetch-crypto-coingecko.mjs [--top 1000] [--refresh]
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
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
const MANIFEST = join(LOGO_DIR, 'manifest.json');
const PROGRESS = join(LOGO_DIR, '.progress.jsonl');
const CACHE_DIR = join(ROOT, 'node_modules', '.cache', 'stock-logo');
const MARKET_CACHE = join(CACHE_DIR, 'coingecko-top.json');
const STAGING = join(CACHE_DIR, 'crypto-staging');
const SOURCE_NAME = 'coingecko';
const UA = 'stock-logo/0.1.0 (crypto logo rebuild)';
const SYMBOL_PATTERN = /^[A-Z0-9][A-Z0-9.-]{0,11}$/;

const { values } = parseArgs({
  options: {
    top: { type: 'string', default: '1000' },
    refresh: { type: 'boolean', default: false },
  },
});
const top = Number(values.top);
if (!Number.isInteger(top) || top < 1 || top > 1000) {
  console.error('--top 必须是 1-1000 的整数');
  process.exit(1);
}

async function fetchJson(url, attempts = 8) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (error) {
      lastError = error;
      await sleep(1200 + Math.random() * 800);
    }
  }
  throw lastError;
}

async function loadMarket(topN, refresh) {
  if (!refresh) {
    try {
      const cached = JSON.parse(await readFile(MARKET_CACHE, 'utf8'));
      if (Array.isArray(cached.coins) && cached.coins.length >= topN) {
        console.log(`复用 CoinGecko 市值榜缓存（${cached.fetchedAt}）：${cached.coins.length} 条`);
        return cached.coins.slice(0, topN);
      }
    } catch {
      // 重新拉取
    }
  }
  const coins = [];
  const pages = Math.ceil(topN / 250);
  for (let page = 1; page <= pages; page++) {
    const url =
      'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc' +
      `&per_page=250&page=${page}`;
    const rows = await fetchJson(url);
    if (!Array.isArray(rows) || !rows.length) throw new Error(`CoinGecko 第 ${page} 页返回为空`);
    coins.push(...rows);
    console.log(`CoinGecko 第 ${page}/${pages} 页：${coins.length} 条`);
    if (page < pages) await sleep(2000);
  }
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(
    MARKET_CACHE,
    JSON.stringify({ fetchedAt: new Date().toISOString(), coins }),
    'utf8',
  );
  return coins.slice(0, topN);
}

async function downloadOne(coin, attempts = 8) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetch(coin.image, {
        headers: { 'user-agent': UA, accept: 'image/*' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length < 50 || buffer.length > 5 * 1024 * 1024) {
        throw new Error(`图片大小异常 ${buffer.length}`);
      }
      const isPng =
        buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
      if (isPng) {
        if (!parsePng(new Uint8Array(buffer))) throw new Error('PNG 头无效');
        await writeFile(join(STAGING, `${coin.symbol}.png`), buffer);
        return { format: 'png' };
      }
      await writeFile(join(STAGING, `${coin.symbol}.raw`), buffer);
      return { format: 'raw' };
    } catch (error) {
      lastError = error;
      await sleep(500 + Math.random() * 900);
    }
  }
  throw lastError;
}

function runPowerShell(scriptPath) {
  const candidates = process.platform === 'win32' ? ['pwsh', 'powershell'] : ['pwsh'];
  return new Promise((resolvePromise, reject) => {
    const tryNext = (index) => {
      if (index >= candidates.length) {
        reject(new Error('未找到 PowerShell（pwsh / powershell）'));
        return;
      }
      execFile(
        candidates[index],
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { maxBuffer: 20 * 1024 * 1024 },
        (error, stdout) => {
          if (error && error.code === 'ENOENT') {
            tryNext(index + 1);
            return;
          }
          if (error) reject(error);
          else resolvePromise(stdout);
        },
      );
    };
    tryNext(0);
  });
}

async function convertRawToPng(coins) {
  const rawCoins = [];
  for (const coin of coins) {
    try {
      await readFile(join(STAGING, `${coin.symbol}.raw`));
      rawCoins.push(coin);
    } catch {
      // 不是 raw 文件
    }
  }
  if (!rawCoins.length) return new Map();

  const psPath = join(STAGING, 'convert.ps1');
  const escapedDir = STAGING.replace(/'/g, "''");
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName PresentationCore',
    `$dir = '${escapedDir}'`,
    "Get-ChildItem -LiteralPath $dir -Filter '*.raw' | ForEach-Object {",
    '  $out = [System.IO.Path]::ChangeExtension($_.FullName, ".png")',
    '  try {',
    '    $uri = New-Object System.Uri($_.FullName)',
    '    $dec = [System.Windows.Media.Imaging.BitmapDecoder]::Create($uri, [System.Windows.Media.Imaging.BitmapCreateOptions]::None, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)',
    '    $frame = $dec.Frames[0]',
    '    $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder',
    '    $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($frame))',
    '    $stream = [System.IO.File]::Create($out)',
    '    try { $enc.Save($stream) } finally { $stream.Close() }',
    '    Write-Output ("OK " + $_.BaseName)',
    '  } catch {',
    '    Write-Output ("FAIL " + $_.BaseName + " " + $_.Exception.Message)',
    '  }',
    '}',
  ].join('\n');
  await writeFile(psPath, script, 'utf8');

  console.log(`转换 ${rawCoins.length} 个非 PNG 图标（JPEG/WebP -> PNG）…`);
  const stdout = await runPowerShell(psPath);
  const failures = new Map();
  for (const line of String(stdout).split(/\r?\n/)) {
    const match = /^FAIL (\S+)\s(.*)$/.exec(line.trim());
    if (match) failures.set(match[1], match[2]);
  }
  for (const coin of rawCoins) {
    await unlink(join(STAGING, `${coin.symbol}.raw`)).catch(() => undefined);
  }
  return failures;
}

async function main() {
  const rawCoins = await loadMarket(top, values.refresh);

  const seen = new Set();
  const coins = [];
  const skipped = [];
  for (const coin of rawCoins) {
    const symbol = String(coin.symbol || '').toUpperCase();
    if (!symbol || seen.has(symbol)) continue;
    seen.add(symbol);
    if (!SYMBOL_PATTERN.test(symbol)) {
      skipped.push(`${symbol}（代码格式不支持：${coin.name}）`);
      continue;
    }
    if (!coin.image) {
      skipped.push(`${symbol}（缺少图标链接）`);
      continue;
    }
    coins.push({ ...coin, symbol });
  }
  console.log(
    `目标 Top ${top}：有效 ${coins.length} 个，重复代码跳过 ${rawCoins.length - seen.size} 个（保留市值排名更高者），异常代码跳过 ${skipped.length} 个`,
  );

  await rm(STAGING, { recursive: true, force: true });
  await mkdir(STAGING, { recursive: true });

  const failed = new Map();
  let completed = 0;
  let nextIndex = 0;
  const workers = Array.from({ length: 5 }, async () => {
    while (nextIndex < coins.length) {
      const coin = coins[nextIndex++];
      try {
        await downloadOne(coin);
      } catch (error) {
        failed.set(coin.symbol, `下载失败：${error.message}`);
      }
      completed++;
      if (completed % 100 === 0 || completed === coins.length) {
        console.log(`下载进度 ${completed}/${coins.length}，失败 ${failed.size}`);
      }
    }
  });
  await Promise.all(workers);

  const pending = coins.filter((coin) => !failed.has(coin.symbol));
  const convertFailures = await convertRawToPng(pending);
  for (const [symbol, message] of convertFailures) {
    failed.set(symbol, `格式转换失败：${message}`);
  }

  const now = new Date().toISOString();
  const entries = [];
  for (const coin of coins) {
    if (failed.has(coin.symbol)) continue;
    const stagedPath = join(STAGING, `${coin.symbol}.png`);
    let bytes;
    try {
      bytes = await readFile(stagedPath);
    } catch {
      failed.set(coin.symbol, '缺少下载文件');
      continue;
    }
    const info = parsePng(bytes);
    if (!info) {
      failed.set(coin.symbol, '生成的文件不是有效 PNG');
      continue;
    }
    const symbol = `${coin.symbol}.CRYPTO`;
    const targetFile = `${symbol}.png`;
    entries.push({
      symbol,
      status: 'found',
      file: targetFile,
      name: String(coin.name || coin.symbol).replace(/\s+/g, ' ').trim(),
      fullName: '',
      source: SOURCE_NAME,
      coingeckoId: coin.id,
      width: info.width,
      height: info.height,
      bytes: bytes.byteLength,
      hash: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
      rank: Number(coin.market_cap_rank) || 0,
      fetchedAt: now,
    });
  }

  // 清理旧的加密货币图片，再写入本次生成的文件
  for (const name of await readdir(LOGO_DIR)) {
    if (name.endsWith('.CRYPTO.png')) await unlink(join(LOGO_DIR, name)).catch(() => undefined);
  }
  for (const entry of entries) {
    const stagedFile = `${entry.symbol.slice(0, -'.CRYPTO'.length)}.png`;
    await copyFile(join(STAGING, stagedFile), join(LOGO_DIR, entry.file));
  }
  await rm(STAGING, { recursive: true, force: true });

  // 更新 manifest
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const items = manifest.items ?? {};
  for (const key of Object.keys(items)) {
    if (key.endsWith('.CRYPTO')) delete items[key];
  }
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

  // 更新 .progress.jsonl（移除旧 .CRYPTO 行并追加新记录）
  const keptLines = [];
  try {
    const raw = await readFile(PROGRESS, 'utf8');
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (!String(entry.symbol ?? '').endsWith('.CRYPTO')) keptLines.push(line);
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

  console.log(`\n重建完成：${entries.length} 个加密货币图标（市值排名 ${entries[0]?.rank ?? '-'} ~ ${entries[entries.length - 1]?.rank ?? '-'}）`);
  if (skipped.length) {
    console.log(`跳过 ${skipped.length} 个异常代码：`);
    for (const item of skipped) console.log(`  - ${item}`);
  }
  if (failed.size) {
    console.log(`下载/转换失败 ${failed.size} 个：`);
    for (const [symbol, message] of failed) console.log(`  - ${symbol}：${message}`);
  }
  console.log(`manifest 合计 ${manifest.total} 条：${JSON.stringify(counts)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
