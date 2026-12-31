import process from 'node:process';

const API_BASE = 'https://api.predicted.gg';
const HL_INFO_URL = 'https://api.hyperliquid.xyz/info';

const apiKey = process.env.CT_API_KEY;
const raceCommit = process.env.RACE_COMMIT8;

if (!apiKey) {
  console.error('Error: CT_API_KEY environment variable is required.');
  process.exit(1);
}
if (!raceCommit || !/^[0-9a-fA-F]{8}$/.test(raceCommit)) {
  console.error('Error: RACE_COMMIT8 environment variable is required and must be exactly 8 hex characters.');
  process.exit(1);
}
const commit8 = raceCommit.toLowerCase();

const symbolsEnv = process.env.TRADE_SYMBOLS || 'BTC-PERP.HYPERLIQUID,ETH-PERP.HYPERLIQUID,SOL-PERP.HYPERLIQUID';
const symbols = symbolsEnv.split(',').map(s => s.trim()).filter(Boolean);

const pollIntervalSec = Math.max(20, parseInt(process.env.POLL_INTERVAL_SEC || '60', 10) || 60);
const once = process.env.ONCE === '1';
const dryRun = process.env.DRY_RUN === '1';

// Rolling price history per symbol: array of numbers (max 480)
const priceHistory = new Map();
symbols.forEach(s => priceHistory.set(s, []));

// Order counter n starting at floor(Date.now()/1000)
let orderCounter = Math.floor(Date.now() / 1000);

async function fetchJson(url, options = {}, timeoutMs = 15000, isPost = false) {
  const attemptFetch = async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...options,
        signal: controller.signal
      });
      clearTimeout(timeout);
      const text = await res.text();
      let data;
      try {
        data = text ? JSON.parse(text) : null;
      } catch (e) {
        throw new Error(`Failed to parse JSON from ${url}: ${text.slice(0, 200)}`);
      }
      if (!res.ok) {
        const err = new Error(`HTTP error ${res.status} from ${url}: ${text.slice(0, 300)}`);
        err.status = res.status;
        throw err;
      }
      return data;
    } catch (err) {
      clearTimeout(timeout);
      if (err.name === 'AbortError') {
        throw new Error(`Request timeout (${timeoutMs}ms) for ${url}`);
      }
      throw err;
    }
  };

  try {
    return await attemptFetch();
  } catch (err) {
    // If POST or non-retryable status / error, rethrow immediately
    if (isPost || (err.status && err.status < 500 && err.status !== 429)) {
      throw err;
    }
    // Retry once after 2 seconds for GET/read requests on network error or 5xx/429
    console.error(`Read request failed (${err.message}), retrying in 2s...`);
    await new Promise(resolve => setTimeout(resolve, 2000));
    return await attemptFetch();
  }
}

async function getAccountEquity() {
  const data = await fetchJson(`${API_BASE}/v1/account`, {
    headers: { 'Authorization': `Bearer ${apiKey}` }
  }, 15000, false);
  const equity = data?.equity ?? data?.account?.equity;
  if (typeof equity !== 'number') {
    const parsed = parseFloat(equity);
    if (isNaN(parsed)) throw new Error(`Invalid equity received from API: ${JSON.stringify(data)}`);
    return parsed;
  }
  return equity;
}

async function getPositions() {
  const data = await fetchJson(`${API_BASE}/v1/positions`, {
    headers: { 'Authorization': `Bearer ${apiKey}` }
  }, 15000, false);
  return data?.items || data || [];
}

async function getAllMids() {
  const data = await fetchJson(HL_INFO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'allMids' })
  }, 15000, false); // Hyperliquid info query is a read operation
  return data || {};
}

function calculateEMA(prices, tau) {
  if (prices.length === 0) return 0;
  const alpha = 1 - Math.exp(-Math.LN2 / tau);
  let ema = prices[0];
  for (let i = 1; i < prices.length; i++) {
    ema = alpha * prices[i] + (1 - alpha) * ema;
  }
  return ema;
}

async function runCycle() {
  const equity = await getAccountEquity();
  const rawPositions = await getPositions();
  const positionMap = new Map();
  rawPositions.forEach(p => {
    positionMap.set(p.symbol, {
      qty: parseFloat(p.qty || 0),
      avg_cost: parseFloat(p.avg_cost || p.avgCost || 0),
      mark_price: parseFloat(p.mark_price || p.markPrice || 0)
    });
  });

  const allMids = await getAllMids();

  for (const sym of symbols) {
    const coin = sym.split('-')[0];
    const midPrice = parseFloat(allMids[coin]);
    if (isNaN(midPrice) || midPrice <= 0) {
      console.error(`Error: Invalid or missing mid price for symbol ${sym} (coin ${coin})`);
      continue;
    }

    const history = priceHistory.get(sym);
    history.push(midPrice);
    if (history.length > 480) {
      history.shift();
    }

    const pos = positionMap.get(sym) || { qty: 0, avg_cost: 0, mark_price: midPrice };
    const markPrice = pos.mark_price > 0 ? pos.mark_price : midPrice;

    let forceFlat = false;
    if (pos.qty !== 0 && pos.avg_cost > 0) {
      if (pos.qty > 0) {
        if ((markPrice / pos.avg_cost) - 1 <= -0.06) {
          forceFlat = true;
          console.error(`Stop-loss triggered for long position on ${sym}: mark=${markPrice}, avg_cost=${pos.avg_cost}`);
        }
      } else if (pos.qty < 0) {
        if (1 - (markPrice / pos.avg_cost) <= -0.06) {
          forceFlat = true;
          console.error(`Stop-loss triggered for short position on ${sym}: mark=${markPrice}, avg_cost=${pos.avg_cost}`);
        }
      }
    }

    let signal = 0;
    if (!forceFlat && history.length >= 120) {
      const fast = calculateEMA(history, 15);
      const slow = calculateEMA(history, 120);
      const lastPrice = history[history.length - 1];

      if (fast > slow * (1 + 0.0015) && lastPrice > slow) {
        signal = 1;
      } else if (fast < slow * (1 - 0.0015) && lastPrice < slow) {
        signal = -1;
      }
    }

    const targetNotional = forceFlat ? 0 : signal * 0.12 * equity;
    const currentNotional = pos.qty * markPrice;

    const diff = targetNotional - currentNotional;
    if (Math.abs(diff) < 0.03 * equity) {
      continue;
    }

    let side, typeField, amountVal;
    const currentQty = pos.qty;

    if (diff > 0) {
      side = 'buy';
      typeField = 'notional';
      amountVal = Math.max(1.00, Math.abs(diff)).toFixed(2);
    } else {
      side = 'sell';
      if (currentQty > 0) {
        // When closing the whole long position (forceFlat), sell exactly the held quantity.
        // When selling part of a long position, round the sell quantity DOWN to 4 decimals (floor).
        let sellQty = forceFlat ? currentQty : Math.floor(Math.min(Math.abs(diff) / midPrice, currentQty) * 10000) / 10000;
        if (sellQty <= 0) continue;
        typeField = 'qty';
        // A stop-loss, a flat target or a short target closes the whole long: sell exactly the held quantity.
        const closeWhole = forceFlat || targetNotional <= 0;
        amountVal = closeWhole ? String(currentQty) : sellQty.toFixed(4);
      } else {
        let sellQty = Math.floor((Math.abs(diff) / midPrice) * 10000) / 10000;
        if (sellQty <= 0) continue;
        typeField = 'qty';
        amountVal = sellQty.toFixed(4);
      }
    }

    if (parseFloat(amountVal) <= 0) continue;

    const clientOrderId = `mf1.${commit8}.${orderCounter}`;
    const orderBody = {
      client_order_id: clientOrderId,
      symbol: sym,
      asset_class: 'crypto',
      side: side,
      type: 'market',
      time_in_force: 'gtc'
    };
    orderBody[typeField] = amountVal;

    if (dryRun) {
      orderCounter++;
      const timestamp = new Date().toISOString();
      console.log(`DRY-RUN would place ${side} ${amountVal} ${sym} ${clientOrderId}`);
      continue;
    }

    try {
      const resData = await fetchJson(`${API_BASE}/v1/orders`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(orderBody)
      }, 15000, true); // isPost = true, never retried

      orderCounter++;
      const timestamp = new Date().toISOString();
      const status = resData?.status || resData?.order?.status || 'accepted';
      console.log(`${timestamp} ${side} ${amountVal} ${sym} ${clientOrderId} ${status}`);
    } catch (err) {
      console.error(`Error placing order for ${sym} (${clientOrderId}):`, err.message);
    }
  }
}

async function main() {
  console.log(`Quiet Compass bot starting with symbols: ${symbols.join(', ')}, commit8: ${commit8} (dryRun=${dryRun})`);
  
  while (true) {
    try {
      await runCycle();
    } catch (err) {
      console.error('Cycle error:', err.message);
    }

    if (once) {
      break;
    }

    await new Promise(resolve => setTimeout(resolve, pollIntervalSec * 1000));
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
