// Quiet Compass: low-leverage, risk-controlled crypto perpetuals bot for predicted.gg.
// Long/short time-series momentum on 1-minute sampled mids, small equal notional per symbol,
// fixed stop-loss per position, every order tagged mf1.<commit8>.<n>.
// Runs on the entrant's own machine. Node 22+, standard library only.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ASSET_CLASS = 'crypto';
const TIF = 'gtc';
const COMMIT8_RE = /^[0-9a-f]{8}$/i;
const SIDE_FRAC = 0.12; // target notional per symbol, as a share of equity
const DEADBAND = 0.03; // rebalance only when the gap is this share of equity
const THRESHOLD = 0.0015; // fast-vs-slow EMA gap that opens a position
const STOP_LOSS = 0.06; // close a position after this loss on its cost
const FAST_TAU = 15; // minutes
const SLOW_TAU = 120; // minutes
const QTY_DECIMALS = 4;

function required(names) {
  for (const n of names) if (process.env[n]?.trim()) return process.env[n].trim();
  throw new Error('missing environment variable: ' + names.join(' or '));
}

async function api(base, key, path, init = {}) {
  const res = await fetch(base.replace(/\/+$/, '') + path, {
    ...init,
    signal: AbortSignal.timeout(30000),
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: 'Bearer ' + key, ...(init.headers || {}) },
  });
  const body = await res.text();
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + path + ': ' + body.slice(0, 300));
  return JSON.parse(body);
}

function ema(series, tau) {
  const k = 1 - Math.exp(-Math.log(2) / tau);
  let e = series[0];
  for (let i = 1; i < series.length; i++) e += k * (series[i] - e);
  return e;
}

// +1 long, -1 short, 0 flat, from the sampled mids of one symbol.
function signal(samples) {
  if (samples.length < SLOW_TAU) return null;
  const fast = ema(samples, FAST_TAU);
  const slow = ema(samples, SLOW_TAU);
  const px = samples[samples.length - 1];
  if (fast > slow * (1 + THRESHOLD) && px > slow) return 1;
  if (fast < slow * (1 - THRESHOLD) && px < slow) return -1;
  return 0;
}

const floorText = (q) => (Math.floor(q * 10 ** QTY_DECIMALS + 1e-9) / 10 ** QTY_DECIMALS).toFixed(QTY_DECIMALS);

async function mids(symbols) {
  const res = await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'allMids' }), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('price feed HTTP ' + res.status);
  const all = await res.json();
  const out = new Map();
  for (const s of symbols) {
    const coin = s.match(/^(.+)-PERP\.HYPERLIQUID$/)?.[1];
    const px = Number(all[coin]);
    if (Number.isFinite(px) && px > 0) out.set(s, px);
  }
  return out;
}

function stopsOut(pos) {
  const qty = Number(pos.qty);
  const cost = Number(pos.avg_cost);
  const mark = Number(pos.mark_price);
  if (!(Math.abs(qty) > 0) || !(cost > 0) || !(mark > 0)) return false;
  const move = qty > 0 ? mark / cost - 1 : 1 - mark / cost;
  return move <= -STOP_LOSS;
}

async function step(st) {
  const [acct, posList] = await Promise.all([api(st.base, st.key, '/v1/account'), api(st.base, st.key, '/v1/positions')]);
  const equity = Number(acct.equity || 0);
  if (!(equity > 0)) throw new Error('equity unavailable');
  const prices = await mids(st.symbols);
  if (prices.size === 0) throw new Error('no prices');
  const positions = new Map((posList.items || []).map((p) => [String(p.symbol), p]));

  for (const symbol of st.symbols) {
    const px = prices.get(symbol);
    if (!px) continue;
    const h = st.history.get(symbol) || [];
    h.push(px);
    if (h.length > SLOW_TAU * 4) h.shift();
    st.history.set(symbol, h);

    const pos = positions.get(symbol);
    const qty = pos ? Number(pos.qty) : 0;
    const cur = qty * (Number(pos?.mark_price) || px);
    let want = signal(h);
    if (want === null) continue;
    if (pos && stopsOut(pos)) want = 0;
    const target = want * SIDE_FRAC * equity;
    let delta = target - cur;
    if (Math.abs(delta) < DEADBAND * equity) continue;
    if (want === 0 && pos && Math.abs(delta) < Math.abs(cur) * 0.98 + 1) delta = -cur; // close fully
    st.seq += 1;
    const cid = 'mf1.' + st.commit8 + '.' + st.seq;
    let order;
    if (delta > 0) {
      order = { client_order_id: cid, symbol, asset_class: ASSET_CLASS, side: 'buy', type: 'market', notional: Math.max(1, delta).toFixed(2), time_in_force: TIF };
    } else {
      let sellQty;
      if (qty > 0 && Math.abs(delta) >= cur - 1e-6) sellQty = pos.qty;
      else {
        sellQty = floorText(Math.abs(delta) / px);
        if (qty > 0 && Number(sellQty) > qty) sellQty = pos.qty;
      }
      if (!(Number(sellQty) > 0)) { st.seq -= 1; continue; }
      order = { client_order_id: cid, symbol, asset_class: ASSET_CLASS, side: 'sell', type: 'market', qty: String(sellQty), time_in_force: TIF };
    }
    try {
      const acc = await api(st.base, st.key, '/v1/orders', { method: 'POST', body: JSON.stringify(order) });
      console.log(new Date().toISOString(), 'order', order.side, order.notional || order.qty, symbol, 'id=' + cid, 'status=' + (acc.order?.status || 'accepted'));
    } catch (err) {
      st.seq -= 1;
      console.error(new Date().toISOString(), symbol, 'refused:', err.message);
    }
  }
}

async function main() {
  const base = process.env.PREDICTED_API_URL?.trim() || process.env.CT_API_URL?.trim() || 'https://api.predicted.gg';
  const key = required(['CT_API_KEY']);
  const commit8 = required(['RACE_COMMIT8']).toLowerCase();
  if (!COMMIT8_RE.test(commit8)) throw new Error('RACE_COMMIT8 must be 8 hex characters');
  const symbols = (process.env.TRADE_SYMBOLS || 'BTC-PERP.HYPERLIQUID,ETH-PERP.HYPERLIQUID,SOL-PERP.HYPERLIQUID').split(',').map((s) => s.trim()).filter(Boolean);
  const pollSec = Math.max(20, Number(process.env.POLL_INTERVAL_SEC) || 60);
  const st = { base, key, commit8, symbols, history: new Map(), seq: Math.floor(Date.now() / 1000) };
  console.log(new Date().toISOString(), 'quiet compass bot start', symbols.join(','), 'commit8=' + commit8);
  for (;;) {
    try { await step(st); } catch (err) { console.error(new Date().toISOString(), 'cycle error:', err.message); }
    if (process.env.ONCE === '1') break;
    await new Promise((r) => setTimeout(r, pollSec * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => { console.error(err.message); process.exit(1); });
}
