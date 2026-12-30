#!/usr/bin/env node
/**
 * 生成静态站点数据：
 *  - 读取 assets/logos/manifest.json，仅收录有真实 logo 的股票
 *  - 从代码清单缓存合并股票简称，输出 site/stocks.json
 *  - 将 logo 复制到 site/logos/，使 site/ 成为可直接部署的完整静态目录
 *
 * stocks.json 字段说明：
 *   s = 规范符号（如 600519.SH），同时也是图片文件名（logos/<s>.png）
 *   n = 股票简称（如 贵州茅台 / Apple Inc.）
 *   f = 公司全称或证券全称（缺省为空）
 *   m = 市场（SH / SZ / BJ / HK / US / CRYPTO）
 *   r = 市值排名（US / CRYPTO 记录；0 表示无排名，排在最后）
 *   l = 1 表示白色系 Logo（前端需深色缩略图背景，仅部分美股）
 *   p = 简称/全称的拼音首字母（前端用于拼音首字母搜索）
 *
 * 用法：node scripts/build-site.mjs
 */
import { copyFile, mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { pinyin } from 'pinyin-pro';
import { parseSymbol } from './lib/symbol.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOGO_DIR = join(ROOT, 'assets', 'logos');
const MANIFEST = join(LOGO_DIR, 'manifest.json');
const UNIVERSE = join(ROOT, 'node_modules', '.cache', 'stock-logo', 'universe.json');
const SITE = join(ROOT, 'site');
const SITE_LOGOS = join(SITE, 'logos');
const SITE_URL = 'https://tombcato.github.io/stock-logo-data/site/';
const MARKET_ORDER = { SH: 0, SZ: 1, BJ: 2, HK: 3, US: 4, CRYPTO: 5 };

/** 生成拼音首字母串（英文/数字原样保留，去掉符号与空白） */
function pinyinInitials(text) {
  const raw = String(text ?? '');
  if (!raw) return '';
  try {
    return pinyin(raw, { pattern: 'first', toneType: 'none', type: 'array' })
      .join('')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  } catch {
    return '';
  }
}

async function loadShortNames() {
  const map = new Map();
  try {
    const universe = JSON.parse(await readFile(UNIVERSE, 'utf8'));
    for (const item of universe.codes ?? []) {
      const parsed = parseSymbol(String(item.input ?? ''));
      if (parsed.ok && item.name) {
        map.set(parsed.value.symbol, String(item.name).replace(/\s+/g, '').trim());
      }
    }
  } catch {
    console.warn('提示：未找到代码清单缓存，股票简称将回退为公司全称');
  }
  return map;
}

async function syncLogos(found) {
  await mkdir(SITE_LOGOS, { recursive: true });
  const wanted = new Set();
  let copied = 0;
  let skipped = 0;
  let failed = 0;

  for (const item of found) {
    const file = `${item.symbol}.png`;
    wanted.add(file);
    const src = join(LOGO_DIR, file);
    const dst = join(SITE_LOGOS, file);
    try {
      const [srcStat, dstStat] = await Promise.all([stat(src), stat(dst).catch(() => null)]);
      if (dstStat && dstStat.size === srcStat.size) {
        skipped++;
        continue;
      }
      await copyFile(src, dst);
      copied++;
    } catch (error) {
      failed++;
      console.warn(`复制失败：${file}（${error.message}）`);
    }
  }

  let removed = 0;
  for (const name of await readdir(SITE_LOGOS)) {
    if (name.endsWith('.png') && !wanted.has(name)) {
      await unlink(join(SITE_LOGOS, name));
      removed++;
    }
  }
  return { copied, skipped, failed, removed };
}

/** 判断 Logo 是否几乎全为白色（透明底白图在浅色卡片上不可见，需要深色底） */
function isLightLogo(bytes) {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    let palette = null;
    let transparency = null;
    const idat = [];
    while (offset + 8 <= bytes.length) {
      const len = view.getUint32(offset);
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7],
      );
      const start = offset + 8;
      if (type === 'IHDR') {
        width = view.getUint32(start);
        height = view.getUint32(start + 4);
        bitDepth = bytes[start + 8];
        colorType = bytes[start + 9];
        interlace = bytes[start + 12];
      } else if (type === 'PLTE') {
        palette = bytes.subarray(start, start + len);
      } else if (type === 'tRNS') {
        transparency = bytes.subarray(start, start + len);
      } else if (type === 'IDAT') {
        idat.push(Buffer.from(bytes.buffer, bytes.byteOffset + start, len));
      } else if (type === 'IEND') {
        break;
      }
      offset = start + len + 4;
    }
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
    if (!width || !height || bitDepth !== 8 || interlace !== 0 || !channels) return false;
    const stride = width * channels;
    const raw = inflateSync(Buffer.concat(idat));
    if (raw.length < (stride + 1) * height) return false;
    const out = new Uint8Array(stride * height);
    const paeth = (a, b, c) => {
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    };
    let pos = 0;
    for (let y = 0; y < height; y++) {
      const filter = raw[pos++];
      for (let x = 0; x < stride; x++) {
        const cur = raw[pos++];
        const left = x >= channels ? out[y * stride + x - channels] : 0;
        const up = y > 0 ? out[(y - 1) * stride + x] : 0;
        const upLeft = y > 0 && x >= channels ? out[(y - 1) * stride + x - channels] : 0;
        let value;
        if (filter === 0) value = cur;
        else if (filter === 1) value = (cur + left) & 255;
        else if (filter === 2) value = (cur + up) & 255;
        else if (filter === 3) value = (cur + ((left + up) >> 1)) & 255;
        else if (filter === 4) value = (cur + paeth(left, up, upLeft)) & 255;
        else return false;
        out[y * stride + x] = value;
      }
    }
    let visible = 0;
    let lumSum = 0;
    let lightCount = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * stride + x * channels;
        let r;
        let g;
        let b;
        let a = 255;
        if (colorType === 6) {
          r = out[i];
          g = out[i + 1];
          b = out[i + 2];
          a = out[i + 3];
        } else if (colorType === 2) {
          r = out[i];
          g = out[i + 1];
          b = out[i + 2];
        } else if (colorType === 3) {
          const idx = out[i];
          if (!palette || idx * 3 + 2 >= palette.length) continue;
          r = palette[idx * 3];
          g = palette[idx * 3 + 1];
          b = palette[idx * 3 + 2];
          a = transparency && idx < transparency.length ? transparency[idx] : 255;
        } else if (colorType === 0) {
          r = g = b = out[i];
        } else {
          r = g = b = out[i];
          a = out[i + 1];
        }
        if (a < 32) continue;
        visible++;
        lumSum += 0.299 * r + 0.587 * g + 0.114 * b;
        if (Math.min(r, g, b) >= 200) lightCount++;
      }
    }
    if (!visible) return false;
    return lumSum / visible >= 225 && lightCount / visible >= 0.8;
  } catch {
    return false;
  }
}

async function main() {
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const found = Object.values(manifest.items ?? {}).filter((item) => item.status === 'found');
  if (!found.length) throw new Error('manifest 中没有 found 记录，请先下载 logo');

  // 为美股图标识别“白底不可见”的白 Logo，前端用深色缩略图背景
  const lightLogos = new Set();
  for (const item of found) {
    if (!String(item.symbol).endsWith('.US')) continue;
    try {
      const bytes = await readFile(join(LOGO_DIR, item.file ?? `${item.symbol}.png`));
      if (isLightLogo(bytes)) lightLogos.add(item.symbol);
    } catch {
      // 忽略读取失败
    }
  }

  const shortNames = await loadShortNames();
  const records = found
    .map((item) => {
      const symbol = String(item.symbol);
      const dot = symbol.lastIndexOf('.');
      const code = dot > 0 ? symbol.slice(0, dot) : symbol;
      const market = dot > 0 ? symbol.slice(dot + 1) : '';
      const shortName = shortNames.get(symbol) || (item.name ?? '').trim() || code;
      const fullName = (item.fullName ?? item.name ?? '').trim();
      const record = {
        s: item.symbol,
        n: shortName,
        f: fullName && fullName !== shortName ? fullName : '',
        m: market,
      };
      if (market === 'CRYPTO' || market === 'US') record.r = Number(item.rank) || 0;
      if (lightLogos.has(symbol)) record.l = 1;
      const initials = Array.from(
        new Set([pinyinInitials(shortName), pinyinInitials(fullName)].filter(Boolean)),
      ).join(' ');
      if (initials) record.p = initials;
      return record;
    })
    .sort((a, b) => {
      const marketDiff = (MARKET_ORDER[a.m] ?? 9) - (MARKET_ORDER[b.m] ?? 9);
      if (marketDiff !== 0) return marketDiff;
      if (a.m === 'CRYPTO' || a.m === 'US') {
        const rankA = a.r || Number.POSITIVE_INFINITY;
        const rankB = b.r || Number.POSITIVE_INFINITY;
        if (rankA !== rankB) return rankA - rankB;
      }
      return a.s.localeCompare(b.s);
    });

  await mkdir(SITE, { recursive: true });
  const generatedAt = new Date().toISOString();
  const payload = {
    generatedAt,
    total: records.length,
    stocks: records,
  };
  await writeFile(join(SITE, 'stocks.json'), JSON.stringify(payload), 'utf8');

  const lastmod = generatedAt.slice(0, 10);
  await writeFile(
    join(SITE, 'sitemap.xml'),
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      '  <url>',
      `    <loc>${SITE_URL}</loc>`,
      `    <lastmod>${lastmod}</lastmod>`,
      '    <changefreq>weekly</changefreq>',
      '    <priority>1.0</priority>',
      '  </url>',
      '</urlset>',
      '',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    join(SITE, 'robots.txt'),
    ['User-agent: *', 'Allow: /', '', `Sitemap: ${SITE_URL}sitemap.xml`, ''].join('\n'),
    'utf8',
  );

  const logoStats = await syncLogos(found);
  const byMarket = {};
  for (const r of records) byMarket[r.m] = (byMarket[r.m] ?? 0) + 1;
  const indexSize = (JSON.stringify(payload).length / 1024).toFixed(0);

  console.log(`站点数据生成完成：${records.length} 只`);
  console.log(`市场分布：${JSON.stringify(byMarket)}`);
  console.log(`索引大小：约 ${indexSize} KB`);
  console.log(
    `logo 同步：复制 ${logoStats.copied}，已存在跳过 ${logoStats.skipped}，失败 ${logoStats.failed}，清理多余 ${logoStats.removed}`,
  );
  if (!shortNames.size) console.log('提示：本次未合并到股票简称，可用 company 全称替代');
  console.log(`站点目录：${SITE}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
