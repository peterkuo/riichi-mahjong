# Japanese Riichi Mahjong (`riichi-mahjong`) 專案規範

本專案為**麻將類遊戲家族第二款獨立 Web App**，對齊首款完整母版 `taiwan-mahjong`，遵循：
- [webapp-kit 共用規範](../webapp-kit/AGENTS.md)
- [麻將類遊戲共通規範](../webapp-kit/docs/MAHJONG-GAME-SPEC.md)
- [麻將類共享知識庫](../webapp-kit/docs/KNOWLEDGE-MAHJONG.md)

## 專案定位與專屬設定
- 專案路徑：`C:\projects\webApp\riichi-mahjong`（獨立 Git 儲存庫，預設分支 `main`）
- 公開網址：`https://peterkuo.github.io/riichi-mahjong/`
- 定位：純休閒免費娛樂（起始 25,000 虛擬點數，零真錢、零儲值、零賭博導流）。
- 牌張編碼：標準 136 張 `uid 0..135`（萬 `0..35`、筒 `36..71`、條 `72..107`、**東南西北白發中 `108..135`**，即 `27=東, 28=南, 29=西, 30=北, 31=白, 32=發, 33=中`）；支援赤寶牌（`AKA_5M=16, AKA_5P=52, AKA_5S=88`）。
- 視覺與裝置：桌機 `1280×800` 單頁雙欄；手機 `390×844` 滿版牌桌搭底部 4 輕分頁（`牌桌 / 記牌 / 紀錄 / 評估`），13～14 張手牌自動雙排大張好點、兩段式點選防誤觸（高亮四家牌河／副露同牌），0px 水平溢出；100% 純內嵌 SVG 麻將牌面（琥珀牌背、赤寶牌紅 5、橫置立直宣言牌、角落索引開關），零外部圖片/CDN。
- 專案例外：`offline.html` 保留 R042 `moreAppsLink`（`https://peterkuo.github.io/webApps/`）與意見許願箱連結（`https://peterkuo.github.io/webApps/feedback/?app=riichi-mahjong...`），僅於使用者主動點擊另開分頁時連線；`p2p-net.js` 僅於連網版載入。

## 常用指令
```powershell
# 建置離線單檔與預覽
node tools/prepare-preview.mjs
node tools/preview.mjs

# 靜態檢查與全部 6 道品質驗收
node ..\webapp-kit\tools\stability-lint.mjs riichi-mahjong
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 16
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs

# 發布（確認授權後）
node ../webapp-kit/tools/publish-app.mjs riichi-mahjong --publish
```
