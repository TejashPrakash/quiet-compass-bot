# Quiet Compass: crypto perpetuals bot for predicted.gg

[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/TejashPrakash/quiet-compass-bot/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/TejashPrakash/quiet-compass-bot/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02/reward?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

## Overview

**Quiet Compass** is an automated live crypto perpetuals trading bot built for [predicted.gg](https://predicted.gg) (entered in the `predicted-crypto-week-02` bounty on [make.fun](https://make.fun)).

## Strategy & Behavior

- **Trading Pairs**: BTC-PERP.HYPERLIQUID, ETH-PERP.HYPERLIQUID, SOL-PERP.HYPERLIQUID (configurable via `TRADE_SYMBOLS`).
- **Momentum Signal**: Uses dual Exponential Moving Averages (EMA) on 1-minute sampled mid prices from Hyperliquid (`allMids`):
  - Fast EMA ($\tau = 15$ samples) and Slow EMA ($\tau = 120$ samples).
  - Requires at least 120 price samples before generating signals.
  - Generates $+1$ (long) when Fast > Slow $\times (1 + 0.0015)$ and Last Price > Slow.
  - Generates $-1$ (short) when Fast < Slow $\times (1 - 0.0015)$ and Last Price < Slow.
  - Otherwise $0$ (flat).
- **Position Sizing**: Target notional per symbol is $12\%$ of total account equity ($\text{signal} \times 0.12 \times \text{equity}$). Rebalances if the absolute difference between target and current notional exceeds $3\%$ of equity.
- **Risk Management**: Enforces a strict $6\%$ stop loss against average cost (`avg_cost`). If mark price moves $6\%$ or more against the position, target notional immediately forces flat (full close).
- **Order Tagging**: Orders include deterministic client order IDs formatted as `mf1.<commit8>.<n>`.

## Project Structure

- `strategy/bot.mjs`: The live trading bot execution engine (Node.js 22+ native ESM).
- `main.ts`: The sandbox validation entrypoint.
- `PREDICTED.json`: Bounty submission and metadata manifest.
- `README.md`: Project documentation.

## Running the Bot

Set your `CT_API_KEY` and `RACE_COMMIT8` environment variables:

```bash
export CT_API_KEY="ct_sk_..."
export RACE_COMMIT8="3c1a8ace"
node strategy/bot.mjs
```

To run a single cycle test (e.g. for CI or verification):

```bash
ONCE=1 CT_API_KEY="dummy" RACE_COMMIT8="3c1a8ace" node strategy/bot.mjs
```
