/**
 * 轻量 A 股 / 港股 Logo 抓取客户端（纯 JS）。
 * 由原 TypeScript 库移植而来，仅供 scripts/download-all-logos.mjs 等维护脚本使用。
 * 支持：createClient({ minIntervalMs, timeoutMs, retries, fetchImpl }).getLogo({ symbol })
 */
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { parsePng } from './png.mjs';
import { parseSymbol } from './symbol.mjs';

/** 同花顺“无 logo”时返回的 160x60 全透明占位 PNG（固定 230 字节） */
const PLACEHOLDER_SHA256 = '13d9883ce24f8452eb8da6e662ed0abedae37ac2e5c5503b4591a6cb47e4c09e';
const DEFAULT_USER_AGENT = 'stock-logo/0.1.0 (Node.js script; polite rate-limited client)';
const DEFAULT_MIN_INTERVAL_MS = 1200;
const PAGE_BASE = 'https://basic.10jqka.com.cn';
const LOGO_PATH_PART = 'ai_data/logo/company/';
const EQ_BASE = 'https://eq.10jqka.com.cn/logo';

function shortHash(bytes) {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

function isPlaceholder(bytes) {
  return createHash('sha256').update(bytes).digest('hex') === PLACEHOLDER_SHA256;
}

function decodeGbk(bytes) {
  return new TextDecoder('gbk').decode(bytes);
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

/** 串行限流器：相邻请求开始时间至少间隔 minIntervalMs（带 ±30% 抖动） */
class RateLimiter {
  constructor(minIntervalMs, jitterRatio = 0.3) {
    this.minIntervalMs = minIntervalMs;
    this.jitterRatio = jitterRatio;
    this.tail = Promise.resolve();
    this.lastStartedAt = 0;
  }

  schedule(task) {
    const run = this.tail.then(async () => {
      if (this.minIntervalMs > 0 && this.lastStartedAt > 0) {
        const jitter = 1 + (Math.random() * 2 - 1) * this.jitterRatio;
        const wait = this.lastStartedAt + this.minIntervalMs * jitter - Date.now();
        if (wait > 0) await sleep(wait);
      }
      this.lastStartedAt = Date.now();
      return task();
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

function createFetcher({ fetchImpl, limiter, timeoutMs, retries, userAgent, referer }) {
  async function attempt(url) {
    try {
      const res = await limiter.schedule(() =>
        fetchImpl(url, {
          headers: {
            'user-agent': userAgent,
            accept: 'text/html,image/png,image/*;q=0.8,*/*;q=0.5',
            'accept-language': 'zh-CN,zh;q=0.9',
            ...(referer ? { referer } : {}),
          },
          signal: AbortSignal.timeout(timeoutMs),
        }),
      );
      if (!res.ok) {
        await res.arrayBuffer().catch(() => undefined);
        return { ok: false, reason: 'http', status: res.status };
      }
      return { ok: true, bytes: new Uint8Array(await res.arrayBuffer()) };
    } catch {
      return { ok: false, reason: 'network' };
    }
  }

  async function request(url) {
    let outcome = { ok: false, reason: 'network' };
    for (let i = 0; i <= retries; i++) {
      outcome = await attempt(url);
      if (outcome.ok) return outcome;
      const retryable =
        outcome.reason === 'network' || outcome.status === 429 || (outcome.status ?? 0) >= 500;
      if (!retryable || i === retries) return outcome;
      await sleep(400 * 2 ** i);
    }
    return outcome;
  }

  return { request };
}

/** 从 F10 公司概况页 HTML 中提取公司 logo 地址与公司名称（img alt） */
function parseCompanyPage(html) {
  const tag = html.match(new RegExp(`<img[^>]*${LOGO_PATH_PART}[^>]*>`, 'i'));
  if (!tag) return null;
  const src = tag[0].match(/src="([^"]+)"/i)?.[1];
  if (!src) return null;

  let url = decodeEntities(src);
  if (url.startsWith('//')) url = `https:${url}`;
  else if (url.startsWith('/')) url = `${PAGE_BASE}${url}`;

  const alt = tag[0].match(/alt="([^"]*)"/i)?.[1];
  const name = alt ? decodeEntities(alt) : undefined;
  return { url, name: name || undefined };
}

const thsCompanyProvider = {
  name: 'ths-company',
  async resolve(symbol, ctx) {
    const pageUrl = `${PAGE_BASE}/${symbol.code}/company.html`;
    const page = await ctx.request(pageUrl);
    if (!page.ok) {
      if (page.status === 404 || page.status === 410) {
        return { status: 'not_found', message: `F10 公司概况页不存在（HTTP ${page.status}）` };
      }
      return {
        status: 'error',
        message: `F10 页面请求失败（${page.status ?? page.reason}）`,
        rateLimited: page.status === 429,
      };
    }

    const ref = parseCompanyPage(decodeGbk(page.bytes));
    if (!ref) return { status: 'not_found', message: 'F10 公司概况页中没有 logo 图片' };

    const image = await ctx.request(ref.url);
    if (!image.ok) {
      return {
        status: 'error',
        message: `logo 图片下载失败（${image.status ?? image.reason}）`,
        rateLimited: image.status === 429,
      };
    }
    if (isPlaceholder(image.bytes)) return { status: 'not_found', message: 'logo 为占位图' };
    return { status: 'found', bytes: image.bytes, name: ref.name };
  },
};

const thsEqProvider = {
  name: 'ths-eq',
  async resolve(symbol, ctx) {
    const url = `${EQ_BASE}/${symbol.code}.png`;
    const res = await ctx.request(url);
    if (!res.ok) {
      if (res.status === 404 || res.status === 410) {
        return { status: 'not_found', message: `logo 不存在（HTTP ${res.status}）` };
      }
      return {
        status: 'error',
        message: `logo 请求失败（${res.status ?? res.reason}）`,
        rateLimited: res.status === 429,
      };
    }
    if (isPlaceholder(res.bytes)) {
      return { status: 'not_found', message: '同花顺返回占位图（该代码没有 logo）' };
    }
    return { status: 'found', bytes: res.bytes };
  },
};

export function createClient(options = {}) {
  const limiter = new RateLimiter(options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS);
  const fetcher = createFetcher({
    fetchImpl: options.fetchImpl ?? fetch,
    limiter,
    timeoutMs: options.timeoutMs ?? 8000,
    retries: options.retries ?? 2,
    userAgent: options.userAgent ?? DEFAULT_USER_AGENT,
    referer: 'https://basic.10jqka.com.cn/',
  });
  const ctx = { request: fetcher.request };

  async function getLogo(request) {
    const parsed = parseSymbol(request.symbol);
    if (!parsed.ok) {
      return { ok: false, reason: 'INVALID_SYMBOL', message: parsed.message };
    }
    const sym = parsed.value;
    if (sym.exchange === 'US') {
      return {
        ok: false,
        symbol: sym.symbol,
        reason: 'UNSUPPORTED',
        message: '美股暂未接入，当前仅支持 A 股与港股',
      };
    }

    const provider = sym.exchange === 'HKEX' ? thsEqProvider : thsCompanyProvider;
    const outcome = await provider.resolve(sym, ctx);

    if (outcome.status === 'found') {
      const info = parsePng(outcome.bytes);
      if (!info) {
        return {
          ok: false,
          symbol: sym.symbol,
          reason: 'UPSTREAM_ERROR',
          message: '上游返回的不是有效 PNG 图片',
        };
      }
      return {
        ok: true,
        symbol: sym.symbol,
        exchange: sym.exchange,
        issuer: { name: outcome.name },
        image: {
          data: Buffer.from(outcome.bytes),
          format: 'png',
          width: info.width,
          height: info.height,
          hash: shortHash(outcome.bytes),
        },
        source: provider.name,
        fallback: false,
        fetchedAt: new Date().toISOString(),
      };
    }

    if (outcome.status === 'not_found') {
      return { ok: false, symbol: sym.symbol, reason: 'NOT_FOUND', message: outcome.message };
    }
    return {
      ok: false,
      symbol: sym.symbol,
      reason: outcome.rateLimited ? 'RATE_LIMITED' : 'UPSTREAM_ERROR',
      message: outcome.message,
    };
  }

  return { getLogo };
}
