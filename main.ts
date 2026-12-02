// Breakout + dip bot for the tokenized-stock 24h race (NVDAX, QQQX, SPYX, TSLAX).
//
// The idea, in one paragraph: minute bars of these four xStocks are mostly flat
// with occasional multi-hour drifts, and a full round trip costs about 42 bps,
// so the bot only trades when a move is big enough to pay for itself. It buys
// in two situations and never otherwise: (1) a 4-hour breakout, the close above
// the highest close of the previous 240 bars, which catches the start of a real
// drift; (2) a sharp dip, the close at least 60 bps below its 120-bar EMA, which
// buys a pullback inside an otherwise intact range. Every buy is 30% of equity.
// It exits a breakout when the close falls below the lowest close of the
// previous 90 bars, exits a dip buy when the price recovers to its EMA, and
// always protects the downside with a 200 bps trailing stop from the position
// peak and a 200 bps hard stop below average cost. It opens no new position
// in the final two hours, when the forced flatten at the last close would not
// leave a fresh trade time to clear the round-trip cost. Sells and buys never
// one reply (a sell's proceeds never fund a buy of the same reply), and every
// decision is pure integer arithmetic on the bars seen, so two runs agree
// byte for byte: no clock, no randomness, no environment reads.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

/** Breakout entry: close above the highest close of the previous N bars. */
const ENTRY_LOOKBACK = 240;
/** Breakout exit: close below the lowest close of the previous N bars. */
const EXIT_LOOKBACK = 90;
/** Dip reference: EMA of the last N closes. */
const EMA_LEN = 120;
/** Dip entry: close at least this many bps below the EMA. */
const DIP_BPS = 60n;
/** Each buy spends this share of equity (bps). */
const SIZE_BPS = 3000n;
/** Trailing stop: sell when the close falls this many bps below the peak. */
const TRAIL_BPS = 200n;
/** Hard stop: sell when the close falls this many bps below average cost. */
const HARD_STOP_BPS = 200n;
/** Orders are rejected if the fill would move more than this from the latest close. */
const MAX_SLIPPAGE_BPS = 300;
/** The scored window is 1,440 bars; stop opening new positions this many bars before its end. */
const WINDOW_BARS = 1440;
/** A fresh position needs time to clear the ~42 bps round trip before the
 *  forced flatten at the last close, so no new buys in the final 2 hours. */
const NO_BUY_TAIL_BARS = 120;

const BPS = 10000n;

interface SymInfo {
  /** Closes actually seen, oldest first (one entry per bar the symbol appeared in). */
  closes: bigint[];
  /** EMA of closes; null before the first bar. */
  ema: bigint | null;
  /** How the current position was entered; null when flat. */
  kind: 'break' | 'dip' | null;
  /** Highest close seen while the current position is held. */
  peak: bigint;
}

const info = new Map<string, SymInfo>();
/** Entry kind decided on a buy order, adopted when the position appears. */
const pendingKind = new Map<string, 'break' | 'dip'>();
/** Scored (non-warm-up) batches answered so far. */
let scoredBars = 0;

function symInfo(symbol: string): SymInfo {
  let s = info.get(symbol);
  if (s === undefined) {
    s = { closes: [], ema: null, kind: null, peak: 0n };
    info.set(symbol, s);
  }
  return s;
}

/** Highest close of the previous `n` bars (excluding the latest close). */
function priorHigh(s: SymInfo, n: number): bigint | null {
  if (s.closes.length <= n) return null;
  let high = s.closes[s.closes.length - n - 1]!;
  for (let i = s.closes.length - n; i < s.closes.length - 1; i++) {
    if (s.closes[i]! > high) high = s.closes[i]!;
  }
  return high;
}

/** Lowest close of the previous `n` bars (excluding the latest close). */
function priorLow(s: SymInfo, n: number): bigint | null {
  if (s.closes.length <= n) return null;
  let low = s.closes[s.closes.length - n - 1]!;
  for (let i = s.closes.length - n; i < s.closes.length - 1; i++) {
    if (s.closes[i]! < low) low = s.closes[i]!;
  }
  return low;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    // Fold in this batch's bars (only symbols that actually have a bar here).
    const seen = new Set<string>();
    for (const bar of batch.bars) {
      seen.add(bar.symbol);
      const s = symInfo(bar.symbol);
      const close = BigInt(bar.c);
      s.closes.push(close);
      // EMA: (2 * close + (n - 1) * prev) / (n + 1), integer arithmetic.
      s.ema = s.ema === null ? close : (2n * close + BigInt(EMA_LEN - 1) * s.ema) / BigInt(EMA_LEN + 1);
    }
    if (state.warmingUp) return [];
    scoredBars++;

    const sells: OrderInput[] = [];
    const buys: OrderInput[] = [];
    // No new positions in the final NO_BUY_TAIL_BARS of the window: a fresh
    // position would be flattened at the last close before it can clear the
    // round-trip cost. Exits still run, so open positions can close out.
    const mayBuy = scoredBars <= WINDOW_BARS - NO_BUY_TAIL_BARS;

    for (const { symbol } of state.hello.symbols) {
      const s = info.get(symbol);
      if (s === undefined || !seen.has(symbol)) continue;
      const close = BigInt(state.latest.get(symbol)!.c);
      const held = state.positions.get(symbol);

      if (held !== undefined) {
        // Adopt the entry kind decided when the buy was sent.
        if (s.kind === null) {
          s.kind = pendingKind.get(symbol) ?? 'break';
          s.peak = close;
        }
        if (close > s.peak) s.peak = close;
        const avgCost = held.cost / held.qty; // cost per unit, fees included
        const retBps = ((close - avgCost) * BPS) / avgCost;
        const ddBps = ((s.peak - close) * BPS) / s.peak;
        let exit = false;
        if (s.kind === 'break') {
          const low = priorLow(s, EXIT_LOOKBACK);
          if (low !== null && close < low) exit = true;
        } else {
          // Dip buy: out once the price has recovered to its EMA.
          if (s.ema !== null && close >= s.ema) exit = true;
        }
        if (ddBps >= TRAIL_BPS) exit = true;
        if (retBps <= -HARD_STOP_BPS) exit = true;
        if (exit) {
          sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
        continue;
      }

      // Flat: clear any stale position state, then test the two entries.
      s.kind = null;
      s.peak = 0n;
      const high = priorHigh(s, ENTRY_LOOKBACK);
      const isBreakout = high !== null && close > high;
      let isDip = false;
      if (s.ema !== null) {
        const gapBps = ((close - s.ema) * BPS) / s.ema;
        isDip = gapBps <= -DIP_BPS;
      }
      if (isBreakout || isDip) {
        if (!mayBuy) continue;
        const kind = isBreakout ? 'break' : 'dip';
        // Size: 30% of equity, capped by the 50% weight room and the cash left.
        const want = (state.equity * SIZE_BPS) / BPS;
        const room = state.weightRoom(symbol);
        let amount = want < room ? want : room;
        const spent = buys.reduce((sum, o) => sum + (o.side === 'buy' ? BigInt(o.notional_quote_units) : 0n), 0n);
        const cashLeft = state.cash - spent;
        if (amount > cashLeft) amount = cashLeft;
        if (amount >= BigInt(state.hello.fees.min_notional_quote_units)) {
          buys.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
          pendingKind.set(symbol, kind);
        }
      }
    }

    // A reply's sells never fund its buys: when anything sells, the buys wait
    // for the next batch, when the proceeds are in cash.
    if (sells.length > 0) return sells;
    return buys;
  },
});
