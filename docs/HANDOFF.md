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
- 版號：`v001`（`version.js`）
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
- 實機待測項目：iPhone Safari / Android Chrome 真機加入主畫面、雙指縮放與長局舒適度、跨網路真實 WebRTC 連線（PeerJS 雲端信令）。

## 已知限制與下一步
- 線上 P2P 跨裝置目前依賴 PeerJS 免費公共信令伺服器（WebRTC DataChannel 本身零伺服器）；離線版停用線上對戰。
- 若需將 `riichi-mahjong` 納入 `webApps` 公開清單，於 Pages 上線後執行 `publish-app.mjs riichi-mahjong --publish --queue` 投遞。
