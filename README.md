# Japanese Riichi Mahjong (`riichi-mahjong`)

Second flagship title in the TaiOne Mahjong Web App family (aligned with master template `taiwan-mahjong`). Pure HTML/CSS/JS, zero external images or CDNs, virtual points only (25,000 start, zero gambling).

- **Live URL (after Pages publish)**: `https://peterkuo.github.io/riichi-mahjong/`
- **Tile encoding**: Standard 136 tiles `uid 0..135` (Characters `0..35`, Dots `36..71`, Bamboos `72..107`, Winds/Dragons E/S/W/N/White/Green/Red `108..135`), optional Aka Dora (red `5m`/`5p`/`5s`).
- **Core Riichi rules**:
  - East-only (`Tonpuusen`) / Hanchan (`Soutansen`), 25,000 starting points, Riichi sticks (`1,000`), Honba (`+300`), 14-tile dead wall (4 rinshan, 5 dora indicators, 5 ura indicators).
  - Full calls: Chi (left seat only), Pon, Daiminkan, Ankan, Kakan (Chankan / robbing the kong; Kokushi rob on Ankan), pending Riichi (refunded if declaration tile is Ronned!), Double Riichi, Ippatsu, locked tsumogiri.
  - Strict 3-layer **Furiten**: discard furiten, same-turn temporary furiten, permanent riichi furiten (Tsumo only when furiten).
  - High-point method exact Yaku & Fu (`20/25/30..110`), Mangan/Haneman/Baiman/Sanbaiman/Kazoe/Yakuman (Kokushi, Suuankou, Daisangen, Shousuushii, Daisuushii, Tsuuiisou, Chinroutou, Ryuuiisou, Chuuren, Suukantsu, Tenhou, Chihou), Nagashi Mangan & Noten Bappu.
  - Variant presets & toggles: M-League / Tenhou / East Fast / Classic No-Aka-No-Open (`length`, `akaDora`, `kuitan`, `headBump` vs Multi-Ron, `abortiveDraws`: Kyuushu Kyuuhai, Suufon Renda, Suucha Riichi, Suukan Sanra, Sanchahou).
- **Play modes**: Solo vs Lv.1–6 AI, Pass & Play (anti-peek curtain), Online P2P (257-bit SRA 136-tile Mental Poker wall, simultaneous claim arbitration, up to 8 spectators), and 8 curated WWYD/Defense puzzles (`#puzzle=<id>`).
- **Assist**: Real-time `◎ Eval` panel (exact 13-tile shanten across Standard + Chiitoitsu + Kokushi, ukeire, genbutsu/suji/kabe risk, Riichi suggestion, betaori fold advice) + 34-tile tracker + `↶ Undo │ ↷ Forward`.
- **UI**: Pure embedded SVG tiles (amber Riichi tile back, red 5 Aka Dora, sideways Riichi discard), 4 eye-care felt themes, desktop dual-pane (`1280×800`), mobile 4-tab full-viewport (`390×844`) with 2-row hand & two-tap discard highlighting matching river tiles, 18 locales (incl. RTL Arabic), `#ioDialog` export/download/paste restore, QR share SVG, and standalone `offline.html`.

## Install as App
- **iPhone / iPad (Safari)**: Tap Share → Add to Home Screen → Add.
- **Android (Chrome)**: Open ⋮ menu → Install or Add to Home screen.

## Local Preview & Verification
```powershell
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 16
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

MIT License © 2026 TaiOne.
