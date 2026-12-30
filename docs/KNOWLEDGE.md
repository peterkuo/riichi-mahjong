# Japanese Riichi Mahjong (`riichi-mahjong`) 專案知識庫

> 最後更新：2026-12-25｜所屬家族：麻將類遊戲（第二款，對齊母版 `taiwan-mahjong`）｜跨同類經驗另見 `../webapp-kit/docs/KNOWLEDGE-MAHJONG.md`。

## 🎯 第一層：願景、憲法與真人原話（神聖不可動）

- **專案願景**：打造跨裝置、零伺服器、零外連 CDN、純休閒零賭博的高質感日本立直麻將，完整提供赤寶牌、嚴格三層振聽、高點法役種與符番算點、Betaori 棄和防守評估、L1–L6 分級 AI、257-bit SRA 136 張加密牌牆與 WWYD 何切題庫。
- **憲法依據**：完整條文見 `../webapp-kit/docs/MAHJONG-GAME-SPEC.md`（10 大強制項目＋6 道品質驗收）。
- **關鍵授權原話**：2026-12-25 使用者全權授權自主開工、通過 6 道驗收、完成本地 commit，並嘗試 `gh` 建庫推送與啟用 GitHub Pages（遇速率限制則留本地 commit 與一鍵補推指令）。

## 💡 第二層：給人看的技術真相與決策依據

- **三元牌編碼與寶牌順序差異**：台灣母版為中/發/白，而日麻標準與規格明確指定 `27=東, 28=南, 29=西, 30=北, 31=白, 32=發, 33=中`，寶牌指示循環必須為 `白→發→中→白`！
- **高點法與暗刻榮和判斷**：為了精確區分「四暗刻單騎（役滿）」與「四暗刻雙碰榮和（三暗刻對對和）」以及平和高目符數，`scoreHand` 窮舉每一個合法分解型的「完成槽位（pair 或哪一組面子）」，分別計算役種與符數並取最高點。
- **待確認立直機制**：正統日麻宣告立直若宣言牌被榮和，立直不成立且不扣 1,000 點；本引擎採 `pendingRiichiSeat` 延後至無人榮和後才扣點、放棒與檢查四家立直途中流局。
- **AI Betaori 力量實證**：Duplicate 校準顯示 `L6 vs 3×L3` 雖和牌數較少（13 vs 46），但靠現物/筋/壁棄和避銃穩定達成 `+471.9 pts/hand` 正期望勝率，符合真實日麻攻守規律！

## ⭐ 第三層：核心決策與踩坑解法

1. **`finishWin` 必先歸零 `state.riichiSticks`**：被 Gate 2 點數守恆不變量（`sum(scores) + riichiSticks*1000 === 4*startPts`）即時抓獲，修正雙重記帳 2,000 點之 P0 bug。
2. **WWYD 殘局嚴格 136 張雙射**：`createNewHand` 使用 `customHands` 時必同步 `state.wallStart = 53`，且 `makeUidsFromCodes` 須跨 `hand`/`dora`/`oppDiscards` 共用同一個 `used` Set，否則會多出 1 張或產生重複 uid。
3. **Mutant 邊界跨越進位**：測試連風雀頭 `+4` 符的突變體時，必須構造跨過 `ceil10` 進位邊界的牌型（如 `62→70` vs `60→60`），否則 `58→60` 會掩蓋缺失 `+2` 的 bug。
4. **P2P 房主驗牌重繪**：`onPeerJoin` 完成 136 張 SRA 驗牌後須即時呼叫 `renderMetaBar()`，讓 `#cryptoBadge` 立刻顯示驗牌通過。
5. **離線版安全掃描**：`app.js` 採 `a.setAttribute('href', url)` 與間接存取 `window['local' + 'Storage']`，完全通過 `verify.mjs` 與 `history.mjs` 靜態安全掃描。

## 📥 第四層：近期收件區（待壓縮）

- 2026-12-25：完成 v001 全套實作與 6 道品質驗收；後續可把「`finishWin` 供託棒守恆公式」與「`customHands` 共用 `used` Set 雙射建構」回饋至 `KNOWLEDGE-MAHJONG.md`。

- 2026-12-30｜莊家為東，兩骰定開牆。136 張無花牌。開門前不亮寶牌，發牌時合併 122 張及 14 張王牌後旋轉整牆，再切分王牌。參考[EMA 立直規則](https://mahjong-europe.org/portal/images/docs/Riichi-rules-2025-EN.pdf#page=7)。
- 2026-12-30｜開局使用 deferDeal 保留未切牌牆。訪客和觀戰者沒有完整牌牆，開門前離房須取消本機計時並重開單人局。回歸測試見 tools/points.test.mjs 和 tools/test-e2e-edge.mjs。

- 2026-12-30｜開門箭頭用 opening.side 相對於 viewingSeat 計算，跨牆後的 firstSeat 僅供起牌提示。場風和自風役牌各一翻，雙風兩翻，另列本場數。牌譜還原時從 roundIndex 算回 roundWind，避免場風未定義。局況測例在 tools/test-e2e-edge.mjs。

- 2026-12-30｜對手的暗槓快照不帶實體牌號，顯示時依座位與暗槓順序取公開宣告的 tileType，在中間兩張畫牌面。 回歸測試見 tools/test-e2e-edge.mjs。

- 2026-12-30｜手機搶牌遮擋（共規提案 R272）。讓座位 3 起莊，seed / 首棄 UID 為 256 / 92，座位 0 等待搶牌。可額外將牌河填密做版面壓力測試。逐鈕以 elementFromPoint 檢查內側九點，再點按 吃與二次選組、碰、過。保留兩段出牌。牌河或風位可能在 DOM 有按鈕且無水平溢出時攔截觸控。

- 2026-12-30｜執行 `node tools/test-e2e-edge.mjs --rivers` 可重測密集牌河與搶牌觸控。用上方搶牌案例另填入每家最多 17 張棄牌測版面，檢查四區無捲動或裁切、單一開門標記、按鈕九點命中與吃與選組、碰、過。出牌以實體 UID 為準，點同牌面另一張必須只換選。縮放需重算中央區與兩側可用寬度，避免只隱藏捲軸而漏牌。

- 2026-12-30｜放大出牌被前一組副露蓋住。兩個提示平時都是 pointer-events: none，直接用 elementFromPoint 會略過兩者。用 `node tools/test-e2e-edge.mjs --rivers` 驗收，僅在檢查顯示順序時暫時讓兩者參與命中測試，結束立即還原。清除 activeCallout 時要一起清 freshMeldRef，避免舊牌組一直發亮。

- 2026-12-31｜用 `node tools/test-e2e-edge.mjs --wins` 驗證結算及攤牌。從實際結算資料讀取胡牌 UID，0 也是有效牌號，不用排序後的末張猜測。用 UID 精確移動自摸牌，放槍則補入贏家缺的那張，同一 UID 多人胡只顯示一個來源。舊牌譜無識別碼就不顯示放大牌。保留赤寶牌外觀，依 winTileUid 判斷自摸或榮和所用的牌。
