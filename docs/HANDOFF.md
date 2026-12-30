# 專案交接 (`riichi-mahjong`)

## 目標與使用情境
獨立靜態 Web App「日本立直麻將 (`riichi-mahjong`)」，為麻將類遊戲家族第二款完整 App（對齊母版 `taiwan-mahjong`）。支援桌機 `1280×800` 單頁雙欄、手機 `390×844` 滿版牌桌搭底部 4 輕分頁（`牌桌 / 記牌 / 紀錄 / 評估`），純休閒零賭博、純內嵌 SVG 牌面與零外部 CDN。

## 使用者已確認的偏好、專案例外及原因
- 使用者全權授權自主開工、通過 6 道品質驗收、完成本地 `git commit`，並嘗試 `gh` 建庫推送與啟用 GitHub Pages（若遇建庫速率限制則保留本地 commit 並於本檔留一鍵補推指令）。
- 專案例外：`offline.html` 保留 R042 `moreAppsLink`（`https://peterkuo.github.io/webApps/`）與意見許願箱連結（`https://peterkuo.github.io/webApps/feedback/?app=riichi-mahjong...`）；`p2p-net.js` 僅於連網版載入，離線單檔停用線上房。

## 檔案分工、資料保存、版本與快取機制
- `mahjong-tiles.js`：標準 136 張日麻編碼（`27=東, 28=南, 29=西, 30=北, 31=白, 32=發, 33=中`）＋赤寶牌（`16/52/88`）＋`doraFromIndicator`＋純 SVG 立體牌面
- `mental-poker.js`：257-bit SRA 加密牌牆（經 `plan.publicStock` 索引，支援 136 張頭尾摸牌與搶牌承諾雜湊）
- `p2p-net.js`：零 CDN WebRTC / BroadcastChannel P2P 通道（prefix `taione-rmj-`，重放與亂序防護）
- `rmj-core.js`：完整日麻引擎（東風/半莊、25,000 點、供託立直棒/本場棒、14 張王牌區、吃碰大明槓暗槓加槓搶槓、待確認立直/雙立直/一發、三層嚴格振聽、高點法役種與符番算點、滿貫～役滿、途中流局、流局滿貫、Undo/Forward、牌譜 `RIICHI-MAHJONG-RECORD`、8 題 WWYD）
- `rmj-ai.js`：視野隔離 `makePublicView`、精確 13 張向聽（標準＋七對＋國士）、進張數、現物/筋/壁 Betaori 風險評估、L1–L6 AI 與 `◎ 評估`
- `app.js` / `style.css` / `index.html` / `locales.js`：18 語系（含 `ja` 完整與 `ar` RTL）、4 套護眼桌布、兩段式點選防誤觸、橫置立直宣言牌、振聽徽章、手機雙排手牌
- 本機儲存鍵：`riichi-mahjong:state:v1`（`schemaVersion: 1`）
- 版號：`v002`（`version.js`）
- `sw.js` 離線快取所有本機資源（不含 `history/`）

## 單檔離線版產生與驗收、授權和素材來源
- 以 `node tools/offline.mjs` 產生 `offline.html`（內嵌完整 MIT 授權與所有離線腳本，排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`）。
- 全站 SVG 牌面與 `icons/app-{180,192,512}.png` 皆由純程式碼產生，MIT License © 2026 TaiOne。

## 本機預覽、測試、建置及發布指令
```powershell
node tools/prepare-preview.mjs
node tools/preview.mjs
node ..\webapp-kit\tools\stability-lint.mjs riichi-mahjong
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 16
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 狀態：**已完成本地 Git 提交（`main` 分支，首次提交 `8bcfdf9`）；`gh repo create` 遇 GitHub 建庫速率限制（`You have created too many repositories, too quickly`），尚未建立遠端儲存庫與啟用 Pages**（`2026-12-25`）。
- 預期儲存庫：`https://github.com/peterkuo/riichi-mahjong`（`public`）
- 預期分支與 Pages 來源：`main` 根目錄 `/`、`https_enforced: true`
- 預期正式網址：`https://peterkuo.github.io/riichi-mahjong/`
- **一鍵補推與啟用 GitHub Pages 指令**（待冷卻結束後執行）：
```powershell
Set-Location C:\projects\webApp\riichi-mahjong
gh repo create peterkuo/riichi-mahjong --public --source=. --remote=origin --push
gh api -X POST repos/peterkuo/riichi-mahjong/pages -f "source[branch]=main" -f "source[path]=/" -F "https_enforced=true"
```

## 已測項目與結果、實機待測項目
- 已測並全數通過：`stability-lint`（0 error / 0 warn）、`verify.mjs`（16/16）、6 道品質驗收全數 PASS（詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)）。
- 2026-12-26 七點式靜態 QA 審查＋千局無頭壓測（`tools/state-test.mjs`）：
  - 修復 7 項問題：
    1. `rmj-core.js`：終局函式（`finishAbortiveDraw`/`finishExhaustiveDraw`/`finishWin`）完整清空 `pendingRiichiSeat` 與 `_pendingRiichiDouble`（修復三響後殘留）。
    2. `rmj-core.js`：新增純 JSON `seq`、`controllerEpoch`、`seatEpochs`、`processedReqIds` 與 `applyAction`／`bumpSeatEpoch`，防護重複 `reqId`、舊 `seq` 與過期控制權 epoch。
    3. `rmj-core.js`：`exportRecordText`／`importRecordText` 補齊 `_pendingRiichiDouble`、`matchOver`、`seq`、`controllerEpoch`、`seatEpochs`、`processedReqIds` 往返對稱。
    4. `rmj-core.js` & `app.js`：將 P2P 快照過濾統一收斂至 `C.sanitizeStateForPlayer(state, targetSeat)`，修復原本漏遮蔽 `seed`、根層級 `lastDrawnUid`（誤寫 `p.lastDrawnUid`）、`deadWall.supplement`/`rinshan`、他家暗槓 `tile`/`uids` 與 `pendingClaims.eligible`（含榮和分解）。
    5. `app.js`：新增 `cancelPendingTimers()` 與集中式 `cleanup()`（綁定 `pagehide`）；`scheduleAITurn` 補齊 `controllerEpoch`/`expectedSeq`/`expectedPhase`/`expectedTurn`/`expectedPending` 二次檢查並驗證 `res.ok`；修復 `onUndo`/`onRedo`/`ioImportBtn`/`onPeerJoin`/`onPeerLeave`/`applyModeDialog` 計時器與 P2P 狀態同步缺口。
    6. `app.js`：修復 P2P `action_discard` 房主誤廣播與客端重複套用，以及 `sync_state` 缺少 `syncSeq` 單調遞增防護與房主／客端角色隔離。
    7. `p2p-net.js`：`ws.onclose` 立即 `clearInterval(this.heartbeatTimer)` 防止心跳計時器洩漏。
  - 驗證結果：`tools/state-test.mjs` → `PASS: [riichi-mahjong] 1000 games, 0 errors`；`tools/offline.mjs` 重建；`verify.mjs` 16/16；`stability-lint` 0 error / 0 warn；`test-properties.mjs`、`test-mutation.mjs`（12/12 KILLED）、`test-crypto-p2p.mjs`、`test-e2e-edge.mjs`（4 分頁 P2P SRA-136 隱私驗證）全數 PASS。
  - `[KNOWN_BUGS_CANDIDATE]` [資訊隔離殘缺] `sanitizeStateForPlayer` 僅遮蔽玩家 `hand[]` 卻漏清根層級 `seed`/`lastDrawnUid`、`deadWall.supplement`/`rinshan`、暗槓 `tile`/`uids` 與 `pendingClaims.eligible`（含未宣告榮和役種），且誤清不存在的 `p.lastDrawnUid` -> 必將快照過濾收斂為核心引擎單一函式 `sanitizeStateForPlayer(state, seat)`，並於 `state-test.mjs` 以實際過濾結果對照機密欄位清單逐欄斷言。
- 2026-12-26 依 `docs/REVIEW.md` 完成 `v002` Top 3 與關鍵 Bug 修繕：
  1. **P2P 鳴牌／自摸／開槓與真 SRA 牌牆接線**：補齊 `action_claim`（房主彙整多真人與 AI 搶牌仲裁、斷線自動 AI 補位解除卡頓）與 `action_self`（`tsumo`/`kyuushu`/`ankan`/`kakan`）雙向同步；房主開局／下一局實際採用 `MP.runFullProtocol` 驗證後的 136 張 `deckOrder` 發牌並向客端同步驗證徽章。
  2. **操作邏輯、防呆與 Pass & Play 防窺**：修正單機 `onUndo()` 精準退回人類上一次出牌前；`riichiArmed` 預備立直時鎖定並變暗所有不可維持聽牌之手牌，全面改用 18 語系錯誤提示（消滅 `riichi_not_tenpai` 英文代碼）；`Pass & Play` 進入鳴牌詢問前強制觸發 `#passCurtain` 並支援多真人依序表態；`#kongSelfBtn` 多組可槓時顯示選擇器；`boot()` 讀回本機保存點數並支援 `#seed=` 重現牌局；`↺ New` 與 `Reset` 補齊雙擊防誤觸確認（R099）。
  3. **介面收斂、6 張一排牌河與傳播升級**：移除冗餘 `#clearSelBtn` / `#hintBtn`，手機版隱藏重複 `.pane-side .side-toolbar`、顯示模式標籤並將 `#discardBtn` 設為 `flex: 2` 且高度 `44px` 主焦點（R100）；四家 `.river` 改為固定 6 張一排網格；`#modeSegRow` 新增 WWYD 直達入口；`#resultShareBtn` 帶出役種戰報摘要與 `#seed=` 深連結。
  4. **驗證結果**：`tools/offline.mjs` 重建 `v002`、`verify.mjs`（16/16）、`stability-lint`（0 error / 0 warn）、`test-properties.mjs`、`test-crypto-p2p.mjs`、`test-e2e-edge.mjs`（0 errors）、`stability-smoke.mjs`（5/5 gates）全數 PASS。
- 2026-12-27 版面與共通規範對齊（依 `POKER-GAME-SPEC.md` / `MAHJONG-GAME-SPEC.md`）：
  1. **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**：採 CSS Grid ＋ `.workspace { display: contents }` 將 `.topbar` 收進右側欄（`308px–344px`）最上方（零重複 DOM id、不影響手機頂列），左側從頂到底滿屏留給牌桌並依寬高自適應放大牌河（`repeat(6, minmax(0, clamp(20px, 2.35vw, 36px)))`）與手牌（`clamp(46px, 4.35vw, 64px)`）；同步移置 `@media (min-width: 960px)` 至檔案尾端確保層疊順序正確。
  2. **修復既有關鍵 CSS 層疊遮擋（由座標 Hit-Test 抓獲）**：將 `.mj-svg` 移至 `.mj-mini-back` 之前並強化 `.mj-svg.mj-mini-back` 權重，修復原本對家 13 張牌背被撐滿導致 `#seat2` 暴增至 `1216px`、將 `#playerHand` 推出 `1280×800` 視窗外的問題。
  3. **明確標示玩家門風／方位（18 語系同步）**：新增 `windEast`/`windSouth`/`windWest`/`windNorth`/`seatSelf`/`seatWindNum` 18 語系詞條，`seatDisplayName()` 動態依 `state.dealerSeat` 同步顯示於牌桌座位、計分板、出牌紀錄與結算明細（如 `東家（你）` / `East (You)`），並放寬 `.seat-name` 與 `.sb-name` 避免截字。
  4. **消滅偽按鈕＋結算彈窗 `×` 關閉鍵**：將 `#evalStatusTag` 由 `<span>` 改為可點擊切換的 `<button>`（鎖定時 `disabled`）；`#roundResult` 新增 `#resultCloseBtn`（`×`）並以 `resultDismissed` 狀態確保重繪不跳回，支援 `Esc` 關閉與 RTL 對位。
  5. **防遮擋 hygiene 與 E2E 強化**：`.tile-preview-strip` / `.risk-dot` / `.tile-btn svg` 補 `pointer-events: none`；`tools/test-e2e-edge.mjs` 補齊桌機左側滿屏對齊、方位標籤、`document.elementFromPoint` 桌機／手機 Hit-Test、`#evalStatusTag` 切換、`#resultCloseBtn` 關閉與重繪不彈回斷言。
  6. **驗證結果**：`node tools/offline.mjs` 重建離線檔、`node --test tools/verify.mjs`（16/16 PASS）、`stability-lint.mjs`（0 error / 0 warn）、`node tools/test-e2e-edge.mjs`（0 errors）全數 PASS。
- 2026-12-27 Wave 2 規範對齊（`v006`）：
  1. 對齊 `MAHJONG-GAME-SPEC.md` 與 `taiwan-mahjong` `v006` 母版金絲雀（未更動 `rmj-core.js` / `rmj-ai.js`）：新增 `R163` 綠氈校準護眼主題（6 色票＋自訂 `<input type="color">`，相對亮度自動推導對比度 ≥ 7:1，18 語系完整，持久化至 `riichi-mahjong:state:v1`；深色模式下 34 張記牌矩陣、評估表、`.tai-tag.dora-tag`、`.status-pill.on`、`.result-crypto` 與 `.app-toast` 全面 token 化）；`#p2pLobbyBox` 補「連線大廳」標題與 `#p2pInviteBtn` 一鍵邀請 / QR 按鈕，移除 `#modeDialog` 重複外觀區塊（R141），將 `<select id="language">` 移入「？」外觀偏好消除 `header-language-select` 警告；補齊 R105 `@media screen`、`#appToast` 頂部安全區、`.room-input` 防縮水、升版 `v006` 重建 `offline.html` 並於 `test-e2e-edge.mjs` 補 CDP `setDownloadBehavior: deny`（R115）與連線大廳／R163 斷言。
  2. **驗證結果（`v006`）**：`stability-lint`（0 error / 0 warn）、`verify.mjs`（16/16）、Gate 1/2/4/5、`state-test.mjs`（1000 games / 0 errors）、`stability-smoke`（8/8 gates）、Gate 6 `test-e2e-edge.mjs`（0px / errors=0）全數 PASS。
- 實機待測項目：iPhone Safari / Android Chrome 真機加入主畫面、雙指縮放與長局舒適度、跨網路真實 WebRTC 連線（PeerJS 雲端信令）。

## 已知限制與下一步
- 線上 P2P 跨裝置目前依賴 PeerJS 免費公共信令伺服器（WebRTC DataChannel 本身零伺服器）；離線版停用線上對戰。
- 若需將 `riichi-mahjong` 納入 `webApps` 公開清單，於 Pages 上線後執行 `publish-app.mjs riichi-mahjong --publish --queue` 投遞。

## v007 回歸檢查

日麻支援每人自訂起始點數。以整百點為單位，保留原有符、翻、滿貫及莊閒支付。開房依本桌起始點數建立新局，牌譜保留原分值。新增連線抽位定莊、擲骰切牆、按墩發牌及牌譜紀錄。

## v008 回歸檢查

單人新場由四家等機率抽莊。新場和續局分流，連莊、輪莊、牌譜與指定題目依原局面。驗收需涵蓋玩家及 AI 起莊，固定手牌測試另載指定牌譜。

## 2026-12-29 · wave4 RIICHI-MAHJONG-P2-001

已修正「評估狀態兼開關，觸控區偏小」。Chrome 本機與離線版回測及專案驗證 16 項通過，靜態檢查無新增項目。v009 僅本機預覽，未提交、未發布。

## T5 靜態回測 · v009

已處理 clipboard-missing-execcommand、css-grid-unbounded-single-col、i18n-undefined-key、moreapps-id-nonstandard。Chrome 網頁與離線版、專案測試 16 項及 strict 通過。沿用本機候選，未提交、未發布。

## 2026-12-30 · v009 擲骰開局

- 沿用本機候選版，未提交、未發布，Actions 維持暫停。莊家為東，兩骰定開牆。136 張無花牌。開門前不亮寶牌，發牌時合併 122 張及 14 張王牌後旋轉整牆，再切分王牌。
- 真人手動擲，AI 自動。連線房主核對該手與指定座位。擲骰前不發手牌，略過動畫只影響自己的畫面。單機可直接略過。牌譜保留骰點與開門位置，舊牌譜不重擲。
- 已重建 offline.html。tools/verify.mjs 和 tools/points.test.mjs 通過，stability-lint 零錯誤與警告。Chrome 1280×800、390×844、離線單檔、同機四人加觀戰、觀戰者開局前離房後恢復單機牌牆均通過。檢查待擲時的寶牌指示數、完整牌牆還原與開門後亮牌。未測實體手機與跨裝置 WebRTC。
- 參考[EMA 立直規則](https://mahjong-europe.org/portal/images/docs/Riichi-rules-2025-EN.pdf#page=7)。
- 六道驗收通過，AI 強度測試每組輪換 128 手，牌題 8/8。另跑 tools/state-test.mjs，1,000 局零錯誤。

## 2026-12-30 · v009 牌桌局況

- 場風和自風役牌各一翻，雙風兩翻，另列本場數。牌譜還原時從 roundIndex 算回 roundWind，避免場風未定義。牌桌常駐開門方位與加番提示，點整列可查明細。舊譜無骰點則開門未知。矮橫向視窗手牌改為單列。
- 本機候選，未提交或發布，Actions 維持暫停。已重建離線檔。六道驗收、stability-lint、桌機與手機尺寸、離線版、同瀏覽器四人加觀戰通過。未測實體手機或跨裝置 WebRTC。

## 2026-12-30 · v009 暗槓牌面

- 日麻維持公開牌種。修正連線對手與觀戰席收到空的暗槓實體牌號時，桌面和動作提示漏畫整組牌的問題。
- 本次授權提交 v009 至 main 並發布至 https://peterkuo.github.io/riichi-mahjong/ ，封存 v008，Actions 維持暫停。桌機、手機尺寸、離線版與同瀏覽器四人加觀戰通過。未測實體手機或跨裝置 WebRTC。

## 2026-12-30 · v010 手機搶牌

- 真人回報小螢幕的搶牌按鈕被牌遮擋。限制牌河繪製範圍、獨立保留動作列與至少 44px 觸控區；短螢幕搶牌時暫收次要操作，短橫向手牌分區顯示。未改牌例、AI 或搶牌仲裁。
- 已重建離線檔。本機 Chrome 觸控模擬驗證吃與二次選組、碰、過，核對副露、輪到自己和兩段出牌。網頁 320×568、360×640、375×667、390×844、568×320、844×390、1280×800；離線檔 360×640、844×390。未測實體手機及跨機連線。本次授權提交 v010 至 main 並發布至 https://peterkuo.github.io/riichi-mahjong/ ，封存 v009。自訂 Actions 維持暫停。

## 2026-12-30 · v011 精簡牌桌

- 左上角改用「東二局」等短標籤，點按可看詳情。「開門」跟隨實際開門座位，舊牌譜缺開門資訊時不推算。移除獨立打出按鈕，同張手牌點兩次出牌，改點另一張只換選。立直宣告牌仍橫置，每列最多六張。
- 四家牌河共用自適應牌寬，短橫向分開牌河與手牌。手機搶牌時將放大牌置於中央，載入牌譜清除前局提示。未變更玩法、計分或 AI。
- 已重建 offline.html。六道驗收、單元測試與密集牌河測試通過。Chrome 模擬手機直橫向及桌面，含 320×568、568×320、1280×720，也測試離線檔及同機五分頁連線。未測實體手機或跨機連線。本次授權提交 v011 至 main 並發布至 https://peterkuo.github.io/riichi-mahjong/ ，封存 v010。自訂 Actions 維持暫停。

## 2026-12-30 · v012 最新出牌置頂

- 出牌時收起前一次副露的放大提示及發光效果，保留已副露的牌組。放大出牌和牌河最新未被取走的牌均優先於副露提示，搶牌按鈕仍能操作。未改玩法及計分。
- 重建離線檔。驗收涵蓋 Chrome 模擬觸控，吃（兩種選組）和碰後立即點同張牌兩次，檢查牌面九點、舊提示、實際副露及按鈕。未測實體手機。本次授權提交 v012 至 main 並發布至 https://peterkuo.github.io/riichi-mahjong/ ，封存 v011。自訂 Actions 維持暫停。

## 2026-12-31 · v013 結算顯示胡牌與來源

- 結算上方放大實際胡牌，區分自摸、放槍、搶槓及一炮多響。攤牌時把該張牌移到手牌末端加金框，紀錄同步補牌名與來源。保留赤寶牌外觀，依 winTileUid 判斷自摸或榮和所用的牌。
- 已重建離線單檔，靜態檢查、單元測試與 --wins 測試通過。Chrome 模擬網頁 1280×800、390×844、320×568 和離線版 390×844。使用合成結算牌譜驗證顯示，未測實體手機。一般瀏覽器回歸測試通過，未修改計分或牌例。本次授權提交 v013 至 main 並發布至 https://peterkuo.github.io/riichi-mahjong/ ，封存 v012。自訂 Actions 維持暫停。
