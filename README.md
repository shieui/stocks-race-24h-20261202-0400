# stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/shieui/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/shieui/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A breakout-plus-dip trading bot for the four tokenized stocks (NVDAX, QQQX, SPYX, TSLAX). Minute bars of these xStocks are mostly flat with occasional multi-hour drifts, and a full round trip costs about 42 bps, so the bot only trades when a move is big enough to pay for itself: it buys on a 4-hour breakout (close above the highest close of the previous 240 bars) or on a sharp dip (close at least 60 bps below its 120-bar EMA), sizing each buy at 30% of equity. It exits a breakout when the close falls below the lowest close of the previous 90 bars, exits a dip buy when the price recovers to its EMA, and always caps losses with a 200 bps trailing stop from the position peak and a 200 bps hard stop below average cost.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=6vamqe3w&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
