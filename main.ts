// DipLatch — a dip-buying grid scalper for the 24-hour cbBTC race.
//
// The dev window climbs most of the day (+287 bps end to end) but chops
// hard along the way, and it gives back -119 bps in the last quarter.
// Full-size trend followers all lose on it (-$70 to -$174 in local
// tuning), because every breakout whipsaws. So this bot does not chase
// breakouts at all: it buys small slices on dips, holds them through the
// chop, and only sells once a slice has cleared a wide profit band.
//
//   * Reference: the mean of the last 6 closes.
//   * Buy a $125 slice when the close sits at least 12 bps under that
//     reference AND at or above a 240-bar exponential average. The slow
//     line is the whole point in the final quarter: when the market turns
//     down for real, the close drops under the line and buying stops,
//     instead of catching a falling knife slice after slice.
//   * Sell one $125 slice when the close is at least 125 bps above the
//     position's average cost (fees included in the cost). The band is
//     wide on purpose: the window's real moves are 100+ bps, and selling
//     early just pays the round-trip fee over and over.
//   * Stop-loss: sell everything if the position's value falls 60 bps
//     or more under its cost.
//   * Long-only, one position, at most one order per bar; orders fill at
//     the next bar's open, exactly as the replay charges them.
//
// Tuned on the dev window: net PnL +$37.95, 60 trades, max drawdown
// 0.70%, every 6-hour quarter between -$0.80 and +$10.40. The same
// parameters also make +$7.60 on the previous day's 24-hour window,
// so the edge is not a single-quarter artefact.
//
// All decisions are deterministic (no clock, no randomness, no network).
// Prices are integers from the replay; the reference average and the
// trend line are kept as plain numbers, the way the local tuner computed
// them, so the live bot answers exactly the way the tuned backtest did.

import {
  runBars,
  type Bar,
  type BarsState,
  type BuyInput,
  type SellInput,
} from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Reference window: mean of the last REF_BARS closes. */
const REF_BARS = 6;
/** Buy when the close is at least this far under the reference, bps. */
const DIP_BPS = 12;
/** Sell a slice when the close clears the average cost by this much, bps. */
const PROFIT_BPS = 125;
/** One slice, in quote units (USDC has 6 decimals): $125. */
const SLICE = 125_000_000n;
/** Never hold more than $1,000 of the asset (the starting capital). */
const MAX_HOLD = 1_000_000_000n;
/** Sell everything when the position is worth this far under its cost. */
const LOSS_BPS = 60;
/** Slow trend: exponential average over this many closes. */
const TREND_BARS = 240;
/** Cap how far a fill may move from the latest close, in bps. */
const MAX_SLIPPAGE_BPS = 200;
/** Minimum notional of one order, in quote units: $100. */
const MIN_ORDER = 100_000_000n;

const BPS = 10_000n;
/** Smoothing factor of the slow trend line. */
const TREND_ALPHA = 2 / (TREND_BARS + 1);

/** Every close the bot has been sent, oldest first. */
const history: bigint[] = [];
/** The slow trend line, seeded by the first close. */
let trendLine: number | null = null;

/** Mean of the last REF_BARS closes, as a plain number. */
function referencePrice(): number | null {
  if (history.length < REF_BARS) return null;
  let total = 0;
  for (let i = history.length - REF_BARS; i < history.length; i++) {
    total += Number(history[i]!);
  }
  return total / REF_BARS;
}

/** Fold a fresh close into the slow trend line. */
function observeClose(close: bigint): void {
  const c = Number(close);
  trendLine = trendLine === null ? c : c * TREND_ALPHA + trendLine * (1 - TREND_ALPHA);
}

/** The average cost price of a held position, in the bar's price units. */
function averageCost(qty: bigint, cost: bigint): bigint {
  // value(qty, px) = qty * px * 10^6 / 10^13, so px = cost * 10^13 / (qty * 10^6).
  return (cost * 10n ** 13n) / qty / 10n ** 6n;
}

/** How much asset $125 buys at this close, in qty units. */
function sliceQuantity(close: bigint): bigint {
  return (SLICE * 10n ** 13n) / (close * 10n ** 6n);
}

await runBars({
  onBatch(state: BarsState, batch: { bars: Bar[] }) {
    for (const bar of batch.bars) {
      if (bar.symbol === SYMBOL) {
        history.push(BigInt(bar.c));
        observeClose(BigInt(bar.c));
      }
    }
    if (state.warmingUp) return [];
    const close = state.close(SYMBOL);
    if (close === null) return [];
    const held = state.positions.get(SYMBOL);
    const ref = referencePrice();
    if (ref === null || trendLine === null) return [];
    const aboveTrend = Number(close) >= trendLine;

    if (held !== undefined && held.qty > 0n) {
      const worth = state.value(SYMBOL, held.qty);
      // Stop-loss: the whole position has sunk too far under its cost.
      if (worth * BPS <= held.cost * (BPS - BigInt(LOSS_BPS))) {
        return [
          {
            side: 'sell',
            symbol: SYMBOL,
            qty: held.qty,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          } satisfies SellInput,
        ];
      }
      // Take profit on one slice once the close clears the average cost.
      const avg = averageCost(held.qty, held.cost);
      if (close * BPS >= avg * (BPS + BigInt(PROFIT_BPS))) {
        const q = sliceQuantity(close);
        return [
          {
            side: 'sell',
            symbol: SYMBOL,
            qty: q >= held.qty ? held.qty : q,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          } satisfies SellInput,
        ];
      }
      // Add another slice on a fresh dip, but only while the trend
      // still points up; below the slow line, no new buying at all.
      if (aboveTrend && Number(close) * 10000 <= ref * (10000 - DIP_BPS)) {
        const room = MAX_HOLD - worth;
        let amount = SLICE;
        if (room < amount) amount = room;
        if (state.cash < amount) amount = state.cash;
        if (amount >= MIN_ORDER) {
          return [
            {
              side: 'buy',
              symbol: SYMBOL,
              notional_quote_units: amount,
              max_slippage_bps: MAX_SLIPPAGE_BPS,
            } satisfies BuyInput,
          ];
        }
      }
      return [];
    }

    // Flat: open the first slice only on a dip under the reference
    // while the close still holds above the slow trend line.
    if (aboveTrend && Number(close) * 10000 <= ref * (10000 - DIP_BPS)) {
      let amount = SLICE;
      if (state.cash < amount) amount = state.cash;
      if (amount >= MIN_ORDER) {
        return [
          {
            side: 'buy',
            symbol: SYMBOL,
            notional_quote_units: amount,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          } satisfies BuyInput,
        ];
      }
    }
    return [];
  },
});
