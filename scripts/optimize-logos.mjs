#!/usr/bin/env node
/**
 * 压缩 assets/logos 下的 PNG（无损重编码 / 256 色自适应调色板二选一取更小者），
 * 并同步到 site/logos，同时更新 manifest 的 bytes/hash。
 * 目的：把仓库体积压到 jsDelivr 的 GitHub 仓库 50MB 限制以内。
 *
 * 用法：node scripts/optimize-logos.mjs [--dry-run]
 */
import { createHash } from 'node:crypto';
import { copyFile, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { parsePng } from './lib/png.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOGO_DIR = join(ROOT, 'assets', 'logos');
const SITE_LOGO_DIR = join(ROOT, 'site', 'logos');
const MANIFEST = join(LOGO_DIR, 'manifest.json');

const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });
const CONCURRENCY = 6;

async function optimizeOne(file) {
  const source = join(LOGO_DIR, file);
  const original = await readFile(source);
  const info = parsePng(new Uint8Array(original));
  if (!info) return { file, skipped: true, reason: 'invalid-png' };

  // 候选 1：无损重编码；候选 2：256 色自适应调色板（quality 100，保留透明通道）
  const candidates = [];
  const compressor = sharp(original, { failOn: 'none' });
  try {
    candidates.push(
      await compressor
        .clone()
        .png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10, palette: false })
        .toBuffer(),
    );
  } catch {
    // 忽略
  }
  try {
    candidates.push(
      await compressor
        .clone()
        .png({
          compressionLevel: 9,
          effort: 10,
          palette: true,
          quality: 100,
          colours: 256,
          dither: 0,
        })
        .toBuffer(),
    );
  } catch {
    // 忽略
  }
  if (!candidates.length) return { file, skipped: true, reason: 'sharp-failed' };

  let optimized = null;
  for (const candidate of candidates) {
    const candidateInfo = parsePng(new Uint8Array(candidate));
    if (
      !candidateInfo ||
      candidateInfo.width !== info.width ||
      candidateInfo.height !== info.height
    ) {
      continue;
    }
    if (!optimized || candidate.length < optimized.length) optimized = candidate;
  }
  if (!optimized || optimized.length >= original.length) {
    return { file, skipped: true, reason: 'not-smaller-or-invalid' };
  }

  if (values['dry-run']) {
    return { file, before: original.length, after: optimized.length, optimized };
  }

  await writeFile(source, optimized);
  await copyFile(source, join(SITE_LOGO_DIR, file)).catch(() => undefined);
  return { file, before: original.length, after: optimized.length, optimized };
}

async function main() {
  const files = (await readdir(LOGO_DIR)).filter((name) => name.endsWith('.png'));
  console.log(`待处理 ${files.length} 个 PNG${values['dry-run'] ? '（dry-run，不写入）' : ''}…`);

  const results = new Map();
  let index = 0;
  let processed = 0;
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (index < files.length) {
      const file = files[index++];
      const result = await optimizeOne(file);
      results.set(file, result);
      processed++;
      if (processed % 500 === 0 || processed === files.length) {
        console.log(`进度 ${processed}/${files.length}`);
      }
    }
  });
  await Promise.all(workers);

  let totalBefore = 0;
  let totalAfter = 0;
  let optimized = 0;
  let skipped = 0;
  for (const result of results.values()) {
    if (result.skipped) {
      skipped++;
      continue;
    }
    totalBefore += result.before;
    totalAfter += result.after;
    optimized++;
  }
  console.log(
    `优化 ${optimized} 个，跳过 ${skipped} 个；体积 ${(totalBefore / 1048576).toFixed(1)} MB -> ${(totalAfter / 1048576).toFixed(1)} MB（${((totalAfter / Math.max(1, totalBefore)) * 100).toFixed(1)}%）`,
  );

  if (values['dry-run']) return;

  // 更新 manifest 中与压缩后文件一致的 bytes / hash
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  let manifestUpdated = 0;
  for (const entry of Object.values(manifest.items ?? {})) {
    if (entry.status !== 'found') continue;
    const file = entry.file ?? `${entry.symbol}.png`;
    if (!results.has(file)) continue;
    try {
      const bytes = await readFile(join(LOGO_DIR, file));
      const record = {
        size: bytes.byteLength,
        hash: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
      };
      if (entry.bytes !== record.size || entry.hash !== record.hash) {
        entry.bytes = record.size;
        entry.hash = record.hash;
        manifestUpdated++;
      }
    } catch {
      // 忽略缺失文件
    }
  }
  manifest.updatedAt = new Date().toISOString();
  await writeFile(MANIFEST, JSON.stringify(manifest), 'utf8');
  console.log(`manifest 更新 ${manifestUpdated} 条 bytes/hash`);

  const siteLogos = await stat(SITE_LOGO_DIR);
  if (!siteLogos.isDirectory()) throw new Error('site/logos 不存在，请先运行 pnpm site:build');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
