# Phase 1 Wave 5 — Pre-Registration: ICT/SMC Primitives, Isolated (2026-07-04)

> Written before any wave-5 computation. Trigger: user request — "worth exploring ICT and smart money concepts, kill zones, FVG, liquidity sweeps, order blocks? do they work? check per pair/asset, different timeframes, confluence."

## Prior evidence (what this wave must not re-litigate)

Phase 0 + wave-1 lineage measured the ICT ENGINE BUNDLES (v4/v5/v6/v9: OB+FVG+BOS+kill zones+confluence with their specific thresholds) at ≈ or below random-entry nulls across ~615k trades, 6.5y, M5. Wave 5 asks the narrower question those runs cannot answer: do the isolated PRIMITIVES carry information when tested one at a time, on higher TFs, with uniform honest geometry?

## Strategy modules (new, `truth/strategies/`, each TDD'd)

All: market entry on the signal bar's close, stop = 2×ATR14 (UNIFORM geometry — deliberately not structure stops, so the existing matched-null machinery applies exactly; noted limitation: "authentic" ICT uses structure stops, that variant is out of scope until a primitive shows any signal).

1. `liq_sweep` — liquidity-sweep reversal. Pivot high/low of length `pivot=10` within lookback `look=50` bars; signal bar trades through it intrabar (BUY: low < pivot low) but closes back beyond it (close > pivot low). Direction: fade the sweep.
2. `ob_retest` — order block retest. Displacement bar: |body| > `disp=1.5`×ATR14; the order block is the last opposite-color bar before it; signal when price first returns to the OB zone (touch) and closes back in the displacement direction, within `expiry=60` bars of the displacement.
3. `fvg_fill` — fair value gap continuation. 3-bar FVG (bull: bar1.high < bar3.low, gap ≥ `mingap=0.25`×ATR14); signal when price first retraces INTO the gap and closes back in the gap direction, within `expiry=60` bars.

All parameters above are FIXED a priori — no tuning in this wave.

> **Ratified semantics (2026-07-04, pre-grid, review-adjudicated):** (1) simultaneous BUY+SELL on one bar → null for ALL three primitives (prevents a systematic first-checked-direction bias in the harness's `sigs[0]`); (2) zones/gaps are consumed on their FIRST touch whether or not it produces a signal — a failed first tap (touch without close-back) kills the zone (the literal reading of "signal when price first returns AND closes back"). Both pinned by tests before any grid result is read.

## Gates

- `none`
- `kz` — kill zones, the legacy sessions: signals only when signal-bar UTC time is in London 07:00–10:00 or NY 13:30–16:30. (Crypto trades 24/7 but gets the same gate when gated — that IS the test of "kill zones work".)

## Grid

3 primitives × gates {none, kz} × TF {M15, H1} × brackets {3,3,3 | trail} = 24 configs × full 36-asset universe (M15 resampled from M5 for all assets). Costs conservative-taker, `--window=512 --maxbars=240 --end=2026-03-31`, per-class judgment (crypto/fx-metals/indices/stocks).

Confluence combos (sweep+OB+FVG stacking) are explicitly OUT of wave 5: components first. If (and only if) a primitive passes its class walk-forward, a wave-6 prereg may test confluence around the surviving primitive. This is the multiple-comparisons discipline — 24 configs is already a wide menu.

## Nulls

M15 × {3,3,3 | trail} × 36 assets × 5 seeds (n=3000, same flags). H1 floors for {3,3,3 | trail} × 36 assets × 5 seeds already exist from wave 2 (`wave2_nulls.log`) — reused, since geometry (tf, stop, bracket, maxbars) is identical.

## Judgment

Wave-3 walk-forward machinery verbatim: folds F1–F5, Mode A (per-asset) + Mode B (per-class), pass = pooled OOS net > 1.0 AND ≥3/5 folds > 1.0 (<10-trade folds excluded; >2 exclusions → inconclusive). Screen-level tables (gross vs null+0.10) reported as context, not gates. Final gate: same weakened Apr–Jun window as wave 4 (already partially exposed in wave 3 — declared), same CONFIRMED/REFUTED thresholds, matched holdout nulls.

## Answer contract

Whatever the outcome, the verdict must answer the user's questions directly, per primitive and per class: "do order blocks / FVGs / sweeps / kill zones work?" with numbers, including the comparison against what the bundled engines already showed.
