const EXCHANGE_BY_ALIAS = {
  SH: 'SSE',
  SSE: 'SSE',
  SZ: 'SZSE',
  SZSE: 'SZSE',
  BJ: 'BJSE',
  BJSE: 'BJSE',
  BSE: 'BJSE',
  HK: 'HKEX',
  HKEX: 'HKEX',
  US: 'US',
  NASDAQ: 'US',
  NYSE: 'US',
  AMEX: 'US',
};

const SUFFIX_BY_EXCHANGE = {
  SSE: 'SH',
  SZSE: 'SZ',
  BJSE: 'BJ',
  HKEX: 'HK',
  US: 'US',
};

const A_SHARE_PREFIX = [
  [['60', '68', '90'], 'SSE'],
  [['00', '30', '20', '15', '16', '18'], 'SZSE'],
  [['43', '82', '83', '87', '88', '92'], 'BJSE'],
];

const US_TICKER = /^[A-Z][A-Z0-9.-]{0,9}$/;

function inferAShareExchange(code) {
  for (const [prefixes, exchange] of A_SHARE_PREFIX) {
    if (prefixes.some((prefix) => code.startsWith(prefix))) return exchange;
  }
  return null;
}

function build(input, code, exchange) {
  return { input, symbol: `${code}.${SUFFIX_BY_EXCHANGE[exchange]}`, code, exchange };
}

/** 将 600519 / SSE:600519 / 0700.HK / HK0700 / AAPL 等输入归一化简写 */
export function parseSymbol(input) {
  const raw = (input ?? '').trim();
  if (!raw) return { ok: false, message: '股票代码不能为空' };
  const text = raw.toUpperCase();

  let exchange;
  let code = '';

  const colon = text.match(/^([A-Z]+)\s*[:/]\s*([A-Z0-9.-]+)$/);
  const dotted = text.match(/^([A-Z0-9.-]+)\.([A-Z]{2,6})$/);
  const glued = text.match(/^(SH|SZ|BJ|HK)(\d{1,6})$/);

  if (colon) {
    const [, prefix, body] = colon;
    exchange = EXCHANGE_BY_ALIAS[prefix ?? ''];
    if (!exchange) return { ok: false, message: `无法识别的交易所前缀：${prefix}` };
    code = body ?? '';
  } else if (glued) {
    exchange = EXCHANGE_BY_ALIAS[glued[1] ?? ''];
    code = glued[2] ?? '';
  } else if (dotted) {
    const [, body, suffix] = dotted;
    const matched = EXCHANGE_BY_ALIAS[suffix ?? ''];
    if (matched) {
      exchange = matched;
      code = body ?? '';
    } else {
      code = text;
    }
  } else {
    code = text;
  }

  if (!code) return { ok: false, message: `无法解析股票代码：${raw}` };

  if (!exchange) {
    if (/^\d{6}$/.test(code)) {
      const inferred = inferAShareExchange(code);
      if (!inferred) return { ok: false, message: `无法根据代码段推断 A 股交易所：${raw}` };
      return { ok: true, value: build(raw, code, inferred) };
    }
    if (/^\d{1,5}$/.test(code)) {
      return { ok: true, value: build(raw, code.padStart(5, '0'), 'HKEX') };
    }
    if (US_TICKER.test(code)) {
      return { ok: true, value: build(raw, code, 'US') };
    }
    return { ok: false, message: `无法识别的股票代码：${raw}` };
  }

  switch (exchange) {
    case 'HKEX': {
      if (!/^\d{1,5}$/.test(code)) return { ok: false, message: `港股代码应为 1-5 位数字：${raw}` };
      return { ok: true, value: build(raw, code.padStart(5, '0'), 'HKEX') };
    }
    case 'US': {
      if (!US_TICKER.test(code)) return { ok: false, message: `美股代码格式不合法：${raw}` };
      return { ok: true, value: build(raw, code, 'US') };
    }
    default: {
      if (!/^\d{6}$/.test(code)) return { ok: false, message: `A 股代码应为 6 位数字：${raw}` };
      const inferred = inferAShareExchange(code);
      if (inferred && inferred !== exchange) {
        return {
          ok: false,
          message: `代码 ${code} 属于 ${SUFFIX_BY_EXCHANGE[inferred]} 市场，与指定交易所不一致`,
        };
      }
      return { ok: true, value: build(raw, code, exchange) };
    }
  }
}
