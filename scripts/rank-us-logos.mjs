#!/usr/bin/env node
/**
 * 为美股图标补充市值排名（rank），供站点按市值从高到低展示。
 * 数据来源：腾讯行情 qt.gtimg.cn
 *  - 股票取「总市值」字段（亿美元）
 *  - ETF 没有总市值字段，用 最新价 × 份额（f71）估算基金规模，口径同为亿美元
 *
 * 用法：node scripts/rank-us-logos.mjs [--dry-run]
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOGO_DIR = join(ROOT, 'assets', 'logos');
const MANIFEST = join(LOGO_DIR, 'manifest.json');
const PROGRESS = join(LOGO_DIR, '.progress.jsonl');
const CACHE = join(ROOT, 'node_modules', '.cache', 'stock-logo', 'us-market-cap.json');

const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });

async function fetchBatch(symbols) {
  const q = symbols.map((s) => 'us' + s).join(',');
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch('https://qt.gtimg.cn/q=' + encodeURIComponent(q), {
        headers: { 'user-agent': 'Mozilla/5.0 stock-logo/0.1.0 (US market cap rank)' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new TextDecoder('gbk').decode(Buffer.from(await res.arrayBuffer()));
    } catch (error) {
      lastError = error;
      await sleep(800);
    }
  }
  throw lastError;
}

async function main() {
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const items = manifest.items ?? {};
  const usEntries = Object.values(items).filter((item) => item.symbol.endsWith('.US'));
  const symbols = usEntries.map((entry) => entry.symbol.slice(0, -3));
  if (!symbols.length) throw new Error('manifest 中没有美股记录');

  const caps = new Map();
  for (let i = 0; i < symbols.length; i += 40) {
    const batch = symbols.slice(i, i + 40);
    const text = await fetchBatch(batch);
    for (const line of text.split(';').filter((part) => part.trim())) {
      const match = /^v_([^=]+)="(.*)"$/.exec(line.trim());
      if (!match) continue;
      const key = match[1].toUpperCase().replace(/^US/, '');
      const fields = match[2].split('~');
      const price = Number(fields[3]) || 0;
      const totalMarketCap = Number(fields[45]) || 0; // 亿美元
      const shares = Number(fields[71]) || 0;
      let value = totalMarketCap;
      let kind = 'stock';
      if (!(value > 0) && price > 0 && shares > 0) {
        value = (price * shares) / 1e8; // 亿美元
        kind = 'etf';
      }
      if (value > 0) caps.set(key, { value, kind });
    }
    await sleep(250);
  }

  const missing = symbols.filter((symbol) => !caps.has(symbol));
  if (missing.length) {
    console.log(`未获取到市值 ${missing.length} 个：${missing.join(', ')}（排在最后）`);
  }

  const ranked = symbols
    .map((symbol) => ({ symbol, ...(caps.get(symbol) ?? { value: 0, kind: 'unknown' }) }))
    .sort((a, b) => b.value - a.value || a.symbol.localeCompare(b.symbol));
  const ranks = {};
  ranked.forEach((entry, index) => {
    ranks[entry.symbol] = entry.value > 0 ? index + 1 : 0;
  });

  console.log('市值排名前 20：');
  ranked.slice(0, 20).forEach((entry, index) => {
    const billions = (entry.value / 10).toFixed(1); // 亿美元 -> 十亿美元
    console.log(
      `  ${String(index + 1).padStart(2)}. ${entry.symbol.padEnd(6)} ${entry.kind.padEnd(5)} ${billions}B USD`,
    );
  });

  if (values['dry-run']) {
    console.log('dry-run 模式：未做任何修改');
    return;
  }

  // 写入 manifest
  let updated = 0;
  for (const entry of usEntries) {
    const base = entry.symbol.slice(0, -3);
    const rank = ranks[base] ?? 0;
    if (entry.rank !== rank) updated++;
    entry.rank = rank;
  }
  manifest.updatedAt = new Date().toISOString();
  await writeFile(MANIFEST, JSON.stringify(manifest), 'utf8');

  // 同步写入 .progress.jsonl
  const rawProgress = await readFile(PROGRESS, 'utf8').catch(() => '');
  let progressUpdated = 0;
  const outLines = rawProgress.split('\n').map((line) => {
    if (!line.trim()) return line;
    try {
      const entry = JSON.parse(line);
      if (String(entry.symbol ?? '').endsWith('.US')) {
        const base = entry.symbol.slice(0, -3);
        const rank = ranks[base] ?? 0;
        if (entry.rank !== rank) progressUpdated++;
        entry.rank = rank;
        return JSON.stringify(entry);
      }
      return line;
    } catch {
      return line;
    }
  });
  await writeFile(PROGRESS, outLines.join('\n'), 'utf8');

  const snapshot = {
    fetchedAt: new Date().toISOString(),
    source: 'qt.gtimg.cn',
    ranks,
    marketCapYiUsd: Object.fromEntries(
      ranked.filter((entry) => entry.value > 0).map((entry) => [entry.symbol, entry.value]),
    ),
  };
  await writeFile(CACHE, JSON.stringify(snapshot), 'utf8');

  console.log(`\n完成：${symbols.length} 个美股写入市值排名（更新 manifest ${updated} 条、progress ${progressUpdated} 条）`);
  console.log('请运行 node scripts/build-site.mjs 重新生成站点索引');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
