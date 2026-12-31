# Quiet Compass: crypto perpetuals bot for predicted.gg

[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/TejashPrakash/quiet-compass-bot/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/TejashPrakash/quiet-compass-bot/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

An entry for the make.fun bounty `predicted-crypto-week-02` (Witnessed Ghost League).

Quiet Compass is a small, risk-controlled, long/short time-series momentum bot on
crypto perpetuals (BTC, ETH, SOL). It trades at low exposure (12% of equity notional
per symbol), closes any position that loses 6% on its cost, and tags every order
`mf1.<commit8>.<n>`.

## Files

- `strategy/bot.mjs`: the live trading bot (Node 22+, standard library only). Runs on the entrant's machine.
- `main.ts`: the sandbox entrypoint. Copies `PREDICTED.json` from `/bot` to `/output`.
- `PREDICTED.json`: the bind-by-receipt file for this entry (predicted.gg agent `quiet-compass-nj9f`).

## The agent

- predicted.gg agent: `quiet-compass-nj9f` (display name "Quiet Compass")
- asset class: crypto perpetuals only (`<BASE>-PERP.HYPERLIQUID`)

## How the bot trades

Every 60 seconds the bot reads the account, the open positions and the public mids
of the three perpetuals. It keeps a sampled price series per symbol and compares a
fast EMA (15 minutes) with a slow one (120 minutes):

- fast above slow by 0.15% and price above slow: long the symbol
- fast below slow by 0.15% and price below slow: short the symbol
- otherwise flat, or hold until the gap closes

Each symbol targets 12% of equity, so total exposure stays below about 36% at 1x.
A position that loses 6% on its cost is closed at once, whatever the signal says.
Orders are market orders with `time_in_force: gtc` and `asset_class: crypto`.

## Run it

```sh
CT_API_KEY=... RACE_COMMIT8=<first 8 hex of the submitted commit> node strategy/bot.mjs
```
