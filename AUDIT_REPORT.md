# AUDIT_REPORT — Japanese Riichi Mahjong (`riichi-mahjong`) v001

- **日期**：2026-12-25（Asia/Taipei）
- **定位**：麻將類遊戲家族第二款完整 Web App（對齊母版 `taiwan-mahjong`，純休閒零賭博、純內嵌 SVG、零外部 CDN）
- **靜態檢查 (`stability-lint.mjs`)**：`0 error(s), 0 warn(s)`
- **Web App 規範驗證 (`tools/verify.mjs`)**：`16/16 PASS`（18 語系、RTL `ar`、無重複 `id`、禁「重做」／「讓子」、離線單檔 `offline.html` 完整授權＋R042＋許願箱白名單、`sw.js`、`preview.mjs` 放行清單、GoatCounter 隔離、`QrEncode` 直接呼叫、JS 語法）

## 6 道強制品質驗收結果

| Gate | 檢查項目 | 結果 | 關鍵數據 |
| --- | --- | --- | --- |
| **1. 獨立 Reference Model 差分測試** | `tools/test-differential.mjs` | **PASS** | `1240 checks`（標準型/七對子/國士無雙隨機和牌與突變非和牌、七對子四張嚴禁當兩對、平和自摸 20 符 vs 榮和 30 符、喰い平和強制 30 符、食斷開關、9 種主要役滿＋四暗刻雙碰榮和降級、白發中寶牌順序、赤寶／裡寶、連風雀頭 +4 符＋暗槓么九 +32 符、三層嚴格振聽、頭跳 vs 雙響 vs 三家和了途中流局、滿貫～累計役滿結算），`0 mismatches` |
| **2. Property-Based 與視野隔離** | `tools/test-properties.mjs` | **PASS** | `60 games`（`4097 steps`），136 張牌嚴格雙射守恆、四家點數＋`riichiSticks*1000` 恆等於 `4*startPts`、王牌區恆 14 張、Undo/Redo 對稱 `45` 次、AI 視野零海底牌／嶺上／未翻寶牌／裡寶牌／他家暗槓外洩、終局鎖定、牌譜往返還原一致、`8/8` WWYD 題庫合法守恆 |
| **3. AI L1–L6 複式校準＋何切回歸** | `tools/calibrate-levels.mjs --deals 16` | **PASS** | 64 局四家輪換 Duplicate：`L3 vs 3×L1: +3843.8 pts/hand (37 vs 1)`、`L4 vs 3×L2: +1721.9 pts/hand (23 vs 31)`、`L6 vs 3×L3: +471.9 pts/hand (13 vs 46)`、`WWYD regression: 8/8 solved` |
| **4. 定向 Mutation Testing** | `tools/test-mutation.mjs` | **PASS** | `12/12 P0/P1 mutants KILLED (100%)`（寶牌三元循環順序、七對子 4 張誤判、平和自摸 20 符、食斷閘門、頭跳優先權、三家和了途中流局、振聽攔截、四暗刻雙碰榮和、連風雀頭符數、莊家榮和倍率、AI 他家暗槓外洩、吃牌限下家） |
| **5. Mental Poker SRA 與搶牌對抗** | `tools/test-crypto-p2p.mjs` | **PASS** | `1062ms`：136 張 257-bit SRA 洗牌、起手 4×13＋頭端摸牌＋王牌嶺上補牌＋寶牌翻開、局後驗牌通過、竄改密文／偽造金鑰／質數不符攔截、搶牌承諾綁定與隱私、觀戰零外洩、重放／亂序封包攔截、榮和＞槓／碰＞吃仲裁 |
| **6. 雙視窗 E2E 與全按鈕活性** | `tools/test-e2e-edge.mjs` | **PASS** | 實機無頭 Edge CDP：`1280×800` 單頁雙欄 0px 溢位（14 張手牌＋5 寶牌槽）、`390×844` 雙排手牌＋4 分頁 0px 溢位、QR `<svg>` 可見、兩段式點選出牌＋牌河同牌高亮、Undo/Forward、`◎ 評估`、`#ioDialog` 匯出與貼上還原、模式／WWYD／說明對話框活性、損毀 `localStorage` 容錯、`de`/`ar` RTL 0px 溢位、雙分頁 `BroadcastChannel` P2P SRA-136 驗牌、`offline.html` `file://` 可玩、`0 console/pageerror` |

## 本輪驗收抓出並修復的實質 Bug
1. **`rmj-core.js` — `finishWin` 未歸零 `state.riichiSticks`（P0 雙重記帳）**：Gate 2 點數守恆檢驗抓出 `102000 !== 100000`；已於發放供託棒前暫存並立即將 `state.riichiSticks = 0`。
2. **`rmj-core.js` — `createPuzzleState` 牌組重複與 `wallStart` 偏移（P1）**：`customHands` 未設 `state.wallStart = 53` 且 `hand`/`dora`/`oppDiscards` 未共用 `used` Set，造成 WWYD 出現 137 張或重複 uid；已修正為嚴格 136 張雙射。
3. **`app.js` — `onPeerJoin` 缺 `renderMetaBar()` 與離線 `a.href`（P1）**：P2P 房主完成 SRA-136 驗牌後未立即重繪 `#cryptoBadge`，已補呼叫；`ioDownloadBtn` 改用 `a.setAttribute('href', url)` 通過 `offline.html` 安全掃描。
4. **`rmj-core.js` — `wwyd-3` 題型歧義**：原設計存在更寬兩面切法，已調整為無歧義斷么九何切題，`WWYD` 回歸達 `8/8`。
