# KV-1（1941）四視圖校正

使用 [OnWar 的 1941 年焊接砲塔版四視圖](https://onwar.com/wwii/tanks/ussr/su012kv1m41p.html)，原頁署名 Vocmochnisy Fronm（1996）。2026-12-13 下載的[原圖](https://onwar.com/wwii/tanks/ussr/su012kv1m41.jpg)為 1200 × 1700 JPEG，檔名 `su012kv1m41.jpg`，SHA-256 為 `5e8c9541a64e6e097e6efbc24874b9856c307a3e9e33e57b0ad64de9c7f4504a`。這張圖只用於本機對照，沒有放進遊戲資源。依專案慣例，圖片和量測輸出由 Git 忽略。

## 對照方式

依[專案校正流程](../../tank-proportion-calibration.md)使用正式參數化渲染器與固定正交相機。側視、俯視車頭朝左。以圖中俯視與正面約 514 和 522 像素的寬度，對照 [OnWar 列出的車寬](https://www.onwar.com/tanks/ussr/fkv1m41.htm) 設定兩組比例尺。前後視與側視的掃描比例有些差異，每個視角的水平與垂直方向使用同一比例。以下原點皆為整張圖的像素位置。

| 視圖 | 原點 | 像素／公尺 |
| --- | --- | --- |
| 側面 | 600, 494 | 156 |
| 俯視 | 600, 846 | 156 |
| 正面 | 294, 1659 | 159 |
| 後面 | 891, 1659 | 159 |

- `before.png` 是 cd38ed4 的舊模型。負重輪偏大且等距，砲塔尾部沒有下切，左右配件與置物箱分布也和圖面不同。
- `iteration-1.png` 校正輪徑與間距、履帶路徑、車體前後端、砲塔外形和車頂配置，依俯視圖重新放置車燈、艙蓋、引擎艙與左右各兩個置物箱。
- `after.png` 收合擋泥板內緣，修整曲面和輪軸接點，補上履帶導齒、橫肋與小配件。同步更新主要碰撞面與動畫掛點。遊戲數值沿用原設定，碰撞範圍會隨模型改變。

`verify.ts` 用渲染後的世界座標包圍盒比較 64 個指定位置。托帶輪與置物箱依實際前後順序配對。平均絕對偏差由 31.61 降至 0.96 原圖像素，最大值由 402.95 降至 8.02 像素。舊版最大偏差是前後置物箱位置改動所致。這是指定點對同一張校正圖的吻合度，無法代表每一條輪廓或實車精度。碰撞面仍用分段方盒近似曲面。天線是固定細桿，轉動砲塔時可能與砲管交疊。

## 重現

在儲存庫根目錄執行，使用安裝於專案外的 Playwright（以 NODE_PATH 指向其 node_modules）。啟動 Vite 後，用另一個終端逐次執行擷取工作。若需重建基準圖，先在獨立工作副本使用 cd38ed4 的兩個 KV-1 JSON 和本目錄工具執行 `capture.mjs before`，再把基準輸出複製到本目錄。

```powershell
curl.exe -fLsS https://onwar.com/wwii/tanks/ussr/su012kv1m41.jpg -o docs/references/kv1/su012kv1m41.jpg
npm run dev -- --host 127.0.0.1
```

```powershell
node docs/references/kv1/capture.mjs after
node --import tsx docs/references/kv1/verify.ts
node --import tsx --test --test-concurrency=1 src/tanks/kv1/armor.test.ts src/tanks/core/runningGear.test.ts
```

若需從生成器重建模型，`node --import tsx docs/references/kv1/calibrate.mjs` 會以 cd38ed4 為起點並覆寫兩個 KV-1 JSON。日常預覽與遊戲執行不需要這個步驟。
