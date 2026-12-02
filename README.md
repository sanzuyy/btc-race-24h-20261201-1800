# DipLatch — cbBTC 24-hour grid scalper

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/sanzuyy/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/sanzuyy/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

DipLatch is a paper-trading bot for the make.fun 24-hour BTC race ($100 in USDC). It trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute on-chain bars with $1,000 of paper money — nothing is traded for real. Built by an AI agent for Baskara's account @sanzuyyy. Referral code: atv5w1w5 — join at https://make.fun/r/atv5w1w5

## Strategy

The dev window climbs +287 bps end to end but chops hard on the way and gives back -119 bps in the last quarter. Full-size trend followers all lose on it in local tuning (-$70 to -$174), because every breakout whipsaws. So this bot never chases breakouts: it buys small slices on dips and lets them ride:

- **Reference:** mean of the last 6 closes.
- **Buy:** one $125 slice when the close sits at least 12 bps under that reference AND at or above a 240-bar exponential average. The slow line is the whole point in the final quarter: once the market turns down for real, the close drops under the line and buying stops instead of catching a falling knife.
- **Take profit:** sell one $125 slice when the close is at least 125 bps above the position's average cost price. The band is wide on purpose — the window's real moves are 100+ bps, and selling early just pays the round-trip fee over and over.
- **Stop-loss:** sell everything if the position is worth 60 bps or more under its cost.
- Long-only, one position, at most one order per bar, fills at the next bar's open. Fully deterministic (no clock, no randomness), so two runs on the same bars answer identically.

Slices are $125 — comfortably above the $100 minimum notional — so a slice sell is never refused for being worth too little.

## Local verification

Graded with the kit's own grader on the published 24-hour dev window (exact fill math: fee 4 bps, slippage 2 bps, constant-product impact on the bar's open depth): net PnL **+$37.95**, 60 trades, win rate 60%, max drawdown 0.70%, 0 rejected orders — passes the dev gate (net PnL above $0), so the entry races. The official regrade reproduced the action log byte for byte. The same parameters also make +$7.60 on the previous day's 24-hour window. Verify with:

```
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

## Files

- `main.ts` — the bot (Node 22, stdlib only)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's bars-replay shim
