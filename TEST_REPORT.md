# Slivie 最終総合テスト・品質検証レポート（TEST_REPORT.md）

作成日：2026-12-13  
対象バージョン：Slivie v0.1.0（Phase 1 〜 Phase 7 全フェーズ完了 / Git Tag: `phase-7-done`）  
総合判定：**PASS（全単体 56 件・全 E2E 29 シナリオ・複数解像度 UI 21 状態・高負荷耐久／メモリリーク検証 全件合格・未解決不具合 0 件）**

---

## 1. 検証環境・実行構成

| 項目 | 値 |
|---|---|
| **OS** | Windows（完全オフライン動作検証） |
| **ランタイム / ビルド** | Node.js `v24.13.0` / Electron `34.2.0` / Vite `6.4.6` / TypeScript `5.7.3` (Strict) |
| **ハードウェア GPU** | NVIDIA GeForce RTX 5060（`ANGLE Direct3D11 vs_5_0 ps_5_0` / `MAX_TEXTURE_SIZE = 16384`） |
| **ソフトウェアレンダリング検証環境** | Google SwiftShader CPU WebGL2（`--disable-gpu --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader` / `MAX_TEXTURE_SIZE = 8192`） |
| **テスト基盤** | Vitest `3.2.7`（単体・結合・静的品質ゲート） / Playwright `_electron` `1.50.1`（サンドボックス外実アプリ E2E・CDP V8 ヒープ計測） |
| **メディア検査ツール** | 同梱 `ffmpeg-static` / `ffprobe-static` / `pdf-lib` / `fflate` |

---

## 2. ビルド・静的品質ゲート結果

### 2.1 型チェック・本番バンドルビルド
- **実行コマンド**：`npm run build`（`tsc --noEmit && electron-vite build`）
- **結果**：**PASS（Exit Code 0 / 型エラー 0 件 / ビルド警告 0 件）**
  - `out/main/index.js` (`515.72 kB`)
  - `out/preload/index.js` (`6.57 kB`)
  - `out/renderer/index.html` (`0.41 kB`), CSS (`21.54 kB`), JS (`6,093.98 kB`)

### 2.2 静的品質ゲート（`tests/unit/codeQualityGate.test.ts`）
- `src/` 配下の全 `.ts` / `.tsx` に対する `TODO` / `FIXME` マーカー残存検査：**0 件（PASS）**
- UI・ストアコード内の空イベントハンドラ（`() => {}` 等のダミー実装）検査：**0 件（PASS）**
- 内蔵 Liquid Glass 標準プリセット（全 4 種）の Zod スキーマ整合性検証：**PASS**

---

## 3. 全フェーズ単体・結合テスト結果（Vitest）

- **実行コマンド**：`npm run test:unit`
- **結果**：**12 Test Files / 56 Tests 全件 PASS（実行時間 5.39s）**

| # | テストファイル | 対象フェーズ・検証内容 | テスト数 | 結果 | 実行時間 |
|---:|---|---|---:|:---:|---:|
| 1 | `tests/unit/codeQualityGate.test.ts` | 静的品質ゲート（TODO/FIXME ゼロ、空ハンドラゼロ、内蔵プリセット Zod 整合） | 4 | PASS | 67 ms |
| 2 | `tests/unit/schemaAndGeometry.test.ts` | Phase 1：プロジェクトスキーマ・2D/3D 幾何・スナップ・時間書式 | 5 | PASS | 14 ms |
| 3 | `tests/unit/storeUndoRedo.test.ts` | Phase 1：Zustand + Immer パッチベース Undo/Redo・トランザクション統合 | 3 | PASS | 20 ms |
| 4 | `tests/unit/projectIOAndRelink.test.ts` | Phase 1：`.slv` / `.slvz` 往復保存・Media Offline 検出・一括再リンク | 2 | PASS | 59 ms |
| 5 | `tests/unit/phase2HybridTimelineAndAudio.test.ts` | Phase 2：To/By 合成・Stagger・AP 方式①②ワープゼロ動的収束・音声エンベロープ | 7 | PASS | 228 ms |
| 6 | `tests/unit/phase3SpaceCameraAndHud.test.ts` | Phase 3：3D 深度ソート・同一 Z 平面裏面自動反転・全 9 カメラトランジション・HUD | 5 | PASS | 21 ms |
| 7 | `tests/unit/phase4aVectorTextMathCodeCharts.test.ts` | Phase 4A：ベクター結合 5 種・モーフィング・文字アニメ・LaTeX・コード・グラフ 9 種 | 6 | PASS | 166 ms |
| 8 | `tests/unit/phase4bMedia3dPresetsScripts.test.ts` | Phase 4B：画像色調・動画タイミング・`.glb`/`.gltf` 3D・JSON プリセット・外部スクリプト | 6 | PASS | 174 ms |
| 9 | `tests/unit/phase5PresentationMode.test.ts` | Phase 5：本番ステートマシン（1x→4x→スキップ・逆再生・音声ポリシー・マルチモニター） | 6 | PASS | 21 ms |
| 10 | `tests/unit/phase6aPptxImport.test.ts` | Phase 6A：`.pptx` OOXML 解析・Morph 統合・SmartArt 分解・実ファイル `test1/test2.pptx`・WIC `.wdp` | 5 | PASS | 2,352 ms |
| 11 | `tests/unit/phase6bExports.test.ts` | Phase 6B：`.pptx` Mode A（焼き込み／半透明）・Mode B・MP4/WebM (`ffprobe`)・PDF・PNG 連番 | 5 | PASS | 3,246 ms |
| 12 | `tests/unit/phase7QualityAndResourceLifecycle.test.ts` | Phase 7：低 FPS 不規則ステップ（1.5〜5 FPS）タイムベース同期・AP 境界検知・履歴上限検証 | 2 | PASS | 48 ms |
| | **合計** | **全フェーズ網羅** | **56** | **100% PASS** | **5.39 s** |

---

## 4. 全フェーズ実アプリ E2E テスト結果（Playwright Electron）

- **実行コマンド**：`npm run test:e2e`（サンドボックス外で実 Electron GUI ウィンドウを起動して実行）
- **結果**：**11 Spec Files / 29 Scenarios 全件 PASS（実行時間 3.6 分・デグレ 0 件）**

| # | Spec ファイル | フェーズ | シナリオ数 | 結果 | 主な検証内容 |
|---:|---|---:|---:|:---:|---|
| 1 | `tests/e2e/phase1WorkspaceAndWebGL.spec.ts` | Phase 1 | 3 | PASS | 5 ペイン UI・テーマ切替・フローティング分離同期・多層 Liquid Glass GPU ピクセル・ステンシル Clip・`.slvz` 一方向保存制約・Media Offline 再リンク |
| 2 | `tests/e2e/phase2TimelineAndAudio.spec.ts` | Phase 2 | 3 | PASS | 混在型タイムライン・フォルダトラック・ベジェグラフエディタ・To/By+Stagger GPU 描画・AP スナップ編集・方式①②待機ループ・WAV 波形＆Web Audio Mute/Solo |
| 3 | `tests/e2e/phase3SpaceCameraHudAndViews.spec.ts` | Phase 3 | 3 | PASS | 同一 Z 平面裏面覗き込み自動反転・Backface Culling・全 9 カメラトランジション・HUD 固定・2D Z ロック・3D ギズモ・フリー 3D ＆デュアルビュー（別ウィンドウ含む） |
| 4 | `tests/e2e/phase4aVectorTextMathCodeCharts.spec.ts` | Phase 4A | 3 | PASS | 頂点／ハンドル編集・図形結合全 5 種・線トリミング・パスモーフィング・文字アニメ・MathJax SVG 数式・コードハイライト・全 9 種グラフ＆ミニ表エディタ |
| 5 | `tests/e2e/phase4bMedia3dPresetsScripts.spec.ts` | Phase 4B | 4 | PASS | 画像トリミング／色調補正／特定色透過・WebM 動画テクスチャ同期・`.glb` 3D モデル＆ライティング・JSON プリセット共有・外部 `@slivie-script` UI 自動生成 |
| 6 | `tests/e2e/phase5PresentationMode.spec.ts` | Phase 5 | 3 | PASS | デュアルウィンドウ起動（投影＋発表者ツール）・次 AP 到達状態 GPU プレビュー・タイマー・シークバー・1x→4x→スキップ・逆再生・ブラックアウト・レーザー・早回し／逆再生音声ポリシー |
| 7 | `tests/e2e/phase6aPptxImport.spec.ts` | Phase 6A | 3 | PASS | UI 経由 `.pptx` インポート・変換レポートモーダル・SmartArt/Morph GPU 描画・`test1.pptx`（85 スライド・60MB・130 WAV）＆ `test2.pptx`（72 スライド・WDP・グラフ）実描画 |
| 8 | `tests/e2e/phase6bExports.spec.ts` | Phase 6B | 2 | PASS | Export ダイアログ経由 Mode A（GPU 焼き込み PNG／シンプル半透明）・Mode B・MP4/WebM (`ffprobe`)・PDF (`pdf-lib`)・PNG 連番・実行中ライブキャンセル |
| 9 | `tests/e2e/phase7FullFeatureMatrix.spec.ts` | **Phase 7** | 1 | PASS | **全 9 種オブジェクト同時配置＋全機能統合ワークフロー**（詳細は §6） |
| 10 | `tests/e2e/phase7MultiResUiAudit.spec.ts` | **Phase 7** | 1 | PASS | **3 解像度 × 複数レイアウト状態 全 21 パターン DOM バウンディングボックス自動検査**（詳細は §5） |
| 11 | `tests/e2e/phase7StressBenchmarkAndLeaks.spec.ts` | **Phase 7** | 3 | PASS | **8K 高負荷 GPU ベンチ・SwiftShader 低スペック同期・5 サイクル反復メモリリーク検証**（詳細は §7・§8） |
| | **合計** | **Phase 1〜7** | **29** | **100% PASS** | **全要件網羅・デグレゼロ** |

---

## 5. 複数解像度・レイアウト状態 UI 自動検査結果（21 状態・違反 0 件）

Playwright Electron（`--force-device-scale-factor=1`）で `1280×720`・`1920×1080`・`2560×1440` の各解像度を設定し、**ライト／ダークテーマ × デュアルビュー × ペイン折りたたみ × フローティング別ウィンドウ分離 × エクスポートモーダル** の全 21 状態についてスクリーンショット保存と厳密な DOM バウンディングボックス自動検査を実施しました。

- **自動検査項目（全項目 0 違反必須）**：
  1. ウィンドウ解像度一致（`innerWidth × innerHeight`）
  2. ルートおよびツールバー／各ペインヘッダー／タブバー／ステータスバーの横・縦オーバーフロー禁止（`scrollWidth <= clientWidth + 2`）
  3. 全可視コントロール（ボタン・セレクト・入力・タブ・タイトル）の画面外はみ出し・コンテナクリッピング禁止
  4. ボタン・タブ・ペインタイトルの文字切れ（`scrollWidth > clientWidth`）禁止
  5. 同レイヤー内の全可視インタラクティブ要素ペアの重なり（交差領域 `> 1.5px`）ゼロ
  6. ビューポート領域の最小有効面積保証（カメラビュー・フリー 3D ビュー潰れゼロ）
  7. テーマ輝度コントラスト整合（Dark `< 80` / Light `> 170`）

- 機械可読ログ：[`docs/test_screenshots/ui_audit_summary.json`](docs/test_screenshots/ui_audit_summary.json)

| # | 解像度 | テーマ | レイアウト状態 | 検査コントロール数 | 違反件数 | 判定 | スクリーンショット参照 |
|---:|---|---|---|---:|---:|:---:|---|
| 1 | `1280×720` | Dark | 標準 5 ペイン | 104 | 0 | PASS | [`ui_1280x720_dark_default.png`](docs/test_screenshots/ui_1280x720_dark_default.png) |
| 2 | `1280×720` | Light | 標準 5 ペイン | 104 | 0 | PASS | [`ui_1280x720_light_default.png`](docs/test_screenshots/ui_1280x720_light_default.png) |
| 3 | `1280×720` | Light | デュアルビュー（Camera + Free 3D） | 112 | 0 | PASS | [`ui_1280x720_light_dual.png`](docs/test_screenshots/ui_1280x720_light_dual.png) |
| 4 | `1280×720` | Dark | デュアルビュー（Camera + Free 3D） | 112 | 0 | PASS | [`ui_1280x720_dark_dual.png`](docs/test_screenshots/ui_1280x720_dark_dual.png) |
| 5 | `1280×720` | Dark | 全サイド／下部ペイン折りたたみ | 38 | 0 | PASS | [`ui_1280x720_dark_collapsed.png`](docs/test_screenshots/ui_1280x720_dark_collapsed.png) |
| 6 | `1280×720` | Dark | フローティング分離（メインウィンドウ） | 54 | 0 | PASS | [`ui_1280x720_dark_floating_main.png`](docs/test_screenshots/ui_1280x720_dark_floating_main.png) |
| 7 | `364×701` | Dark | フローティング分離（Inspector 別ウィンドウ） | 10 | 0 | PASS | [`ui_1280x720_dark_floating_inspector.png`](docs/test_screenshots/ui_1280x720_dark_floating_inspector.png) |
| 8 | `1064×321` | Dark | フローティング分離（Timeline 別ウィンドウ） | 43 | 0 | PASS | [`ui_1280x720_dark_floating_timeline.png`](docs/test_screenshots/ui_1280x720_dark_floating_timeline.png) |
| 9 | `1280×720` | Dark | エクスポートモーダル表示 | 13 | 0 | PASS | [`ui_1280x720_dark_export_modal.png`](docs/test_screenshots/ui_1280x720_dark_export_modal.png) |
| 10 | `1920×1080` | Dark | 標準 5 ペイン（1 行フル収容ツールバー） | 108 | 0 | PASS | [`ui_1920x1080_dark_default.png`](docs/test_screenshots/ui_1920x1080_dark_default.png) |
| 11 | `1920×1080` | Light | 標準 5 ペイン | 108 | 0 | PASS | [`ui_1920x1080_light_default.png`](docs/test_screenshots/ui_1920x1080_light_default.png) |
| 12 | `1920×1080` | Light | デュアルビュー（Camera + Free 3D） | 116 | 0 | PASS | [`ui_1920x1080_light_dual.png`](docs/test_screenshots/ui_1920x1080_light_dual.png) |
| 13 | `1920×1080` | Dark | デュアルビュー（Camera + Free 3D） | 116 | 0 | PASS | [`ui_1920x1080_dark_dual.png`](docs/test_screenshots/ui_1920x1080_dark_dual.png) |
| 14 | `1920×1080` | Dark | 全サイド／下部ペイン折りたたみ | 38 | 0 | PASS | [`ui_1920x1080_dark_collapsed.png`](docs/test_screenshots/ui_1920x1080_dark_collapsed.png) |
| 15 | `1920×1080` | Dark | フローティング分離（メインウィンドウ） | 54 | 0 | PASS | [`ui_1920x1080_dark_floating_main.png`](docs/test_screenshots/ui_1920x1080_dark_floating_main.png) |
| 16 | `2560×1440` | Dark | 標準 5 ペイン | 117 | 0 | PASS | [`ui_2560x1440_dark_default.png`](docs/test_screenshots/ui_2560x1440_dark_default.png) |
| 17 | `2560×1440` | Light | 標準 5 ペイン | 117 | 0 | PASS | [`ui_2560x1440_light_default.png`](docs/test_screenshots/ui_2560x1440_light_default.png) |
| 18 | `2560×1440` | Light | デュアルビュー（Camera + Free 3D） | 125 | 0 | PASS | [`ui_2560x1440_light_dual.png`](docs/test_screenshots/ui_2560x1440_light_dual.png) |
| 19 | `2560×1440` | Dark | デュアルビュー（Camera + Free 3D） | 125 | 0 | PASS | [`ui_2560x1440_dark_dual.png`](docs/test_screenshots/ui_2560x1440_dark_dual.png) |
| 20 | `2560×1440` | Dark | 全サイド／下部ペイン折りたたみ | 38 | 0 | PASS | [`ui_2560x1440_dark_collapsed.png`](docs/test_screenshots/ui_2560x1440_dark_collapsed.png) |
| 21 | `2560×1440` | Dark | フローティング分離（メインウィンドウ） | 54 | 0 | PASS | [`ui_2560x1440_dark_floating_main.png`](docs/test_screenshots/ui_2560x1440_dark_floating_main.png) |

---

## 6. 全 9 種オブジェクト・全機能網羅マトリクス総合 E2E 検証

単一の実運用プロジェクト内に仕様全 9 種オブジェクトと全主要機能を同時構築し、制作→編集→Undo/Redo→リハーサル→プレゼン本番→保存／再リンク／パッケージ化→全形式エクスポート＆再インポートを一気通貫で検証しました（`tests/e2e/phase7FullFeatureMatrix.spec.ts` / 12.2s **PASS**）。

- 実画面スクリーンショット：[`docs/test_screenshots/phase7_all9_objects_matrix.png`](docs/test_screenshots/phase7_all9_objects_matrix.png)

| 検証カテゴリ | 検証項目 | 結果 |
|---|---|:---:|
| **全 9 種オブジェクト同時描画** | `shape`・`container` (`Clip Content` 子星マスク)・`text` (ガラス背景付)・`math` (MathJax オフライン SVG)・`code` (TS シンタックス＋行ハイライト)・`chart` (縦棒グラフ)・`image` (角丸＋色調補正)・`video` (MP4 ライブデコード)・`model3d` (`.glb` ライティング付) | PASS |
| **多層 Liquid Glass** | 背面オーブの上に 2 層スタックした Liquid Glass（図形＋コンテナ）を WebGL2 Ping-Pong FBO＋Dual-Kawase ブラーでリアルタイム合成 | PASS |
| **3D 空間・カメラ・HUD** | 複数カメラ (`cam_main` → `cam_angle` `spatial3d` 飛行補間)＋トラック単位 HUD 固定（`worldRenderedIds >= 11`, `hudRenderedIds = 1`） | PASS |
| **タイムライン＆AP 方式①②** | 多対多 `To`＋`Stagger`、方式① (`loopUntilNextAP` 周期浮遊 `By`)、方式② (`loopRegion [2.3..3.1]` `immediateDynamic`)、リハーサル停止・ワープゼロ解除 | PASS |
| **外部スクリプト（レベル 2）** | `matrix_wave.slv.js` を読み込み、インスペクタ専用パラメータ UI（スライダー／チェックボックス／セレクト）自動生成と実フレーム座標・スペキュラ変調を確認（エラー 0 件） | PASS |
| **プレゼン本番モード** | デュアルウィンドウ（投影画面＋発表者ツール）起動、次 AP GPU プレビュー、ブラックアウト純黒出力 (`[0,0,0,255]`)、正常終了 | PASS |
| **`.slv` / `.slvz` / 再リンク** | `.slv` 保存→画像移動で `Media Offline` 検出→フォルダ一括再リンク復旧→`.slvz` パッケージ保存→元素材全削除後も全 5 素材オンライン復元＆ `.slv` 保存ボタン無効化（`SPEC §1.3` 一方向制約） | PASS |
| **全形式エクスポート＆往復** | `.pptx` Mode A (`baked-blur` + `<p159:morph>` + Phase 6A 再インポート)・Mode B (`h264` 動画埋込 `ffprobe` + 再インポート)・MP4 (`h264`/`aac` `ffprobe` 検証)・PDF (`pdf-lib` 2 ページ)・PNG 連番 (960×540・AP 間ピクセル差分検証) | PASS |

---

## 7. 高負荷・低スペック耐久ベンチマーク実測値

- 機械可読実測ログ：[`docs/test_screenshots/stress_benchmark_results.json`](docs/test_screenshots/stress_benchmark_results.json)
- 高負荷シーン実画面：[`docs/test_screenshots/phase7_stress_8k_124obj.png`](docs/test_screenshots/phase7_stress_8k_124obj.png)
- フレーム計測方式：Chromium GPU コマンドバッファの非同期キュー積みを排除するため、各フレーム末尾で 1×1 `gl.readPixels` 同期フェンスを実行し、実際の GPU／ソフトウェア描画完了までの真のフレームタイム（ms）を計測。

### 7.1 ハードウェア GPU 高負荷ベンチマーク（NVIDIA GeForce RTX 5060）
- **負荷条件**：**8K 画像（`7680×4320` PNG 実寸検証済）** ＋ **4K キャンバス（`3840×2160` @ 60fps）** ＋ **総オブジェクト数 124 個**（World 123 + HUD 1）＋ **多層 Liquid Glass 17 層** ＋ **`.glb` 3D モデル 4 体** ＋ Text / Math / Code / Chart ＋ 複数同時アニメーション（各モード 24 フレーム計測、ウォームアップ 2 フレーム除外）

| プレビュー品質 / バイパス設定 | 内部 FBO 解像度 | 平均フレームタイム | P95 フレームタイム | 実測 FPS | Full 比高速化 | 描画オブジェクト数 |
|---|---:|---:|---:|---:|---:|---:|
| **`Full`（バイパス OFF）** | `3840 × 2160` | **40.70 ms** | 43.20 ms | **24.6 fps** | 1.00× | 124 (123 + 1 HUD) |
| **`1/2`（バイパス OFF）** | `1920 × 1080` | **9.54 ms** | 10.70 ms | **104.8 fps** | **4.27×** | 124 (123 + 1 HUD) |
| **`1/4`（バイパス OFF）** | `960 × 540` | **5.00 ms** | 6.10 ms | **200.0 fps** | **8.14×** | 124 (123 + 1 HUD) |
| **`Full` ＋ エフェクトバイパス ON** | `3840 × 2160` | **4.15 ms** | 5.90 ms | **240.7 fps** | **9.81×** | 124 (123 + 1 HUD) |
| **`1/2` ＋ エフェクトバイパス ON** | `1920 × 1080` | **3.45 ms** | 4.60 ms | **289.5 fps** | **11.80×** | 124 (123 + 1 HUD) |

> **所見**：4K キャンバス＋8K 画像＋17 層多層 Liquid Glass という極限負荷下でも、`1/2` 切替で **4.27 倍（104.8 fps）**、`1/4` 切替で **8.14 倍（200.0 fps）**、**エフェクトバイパス ON** で **9.81 倍（240.7 fps）** の高速化を達成し、編集時の軽快な操作性を実証しました。

### 7.2 低スペック／ソフトウェアレンダリング耐久＆タイムベース同期検証（SwiftShader CPU WebGL2）
- **実行環境**：`--disable-gpu --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`（`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))`）
- **負荷条件**：**4K 画像（`3840×2160`）** ＋ **FHD キャンバス（`1920×1080`）** ＋ **総オブジェクト数 110 個** ＋ **多層 Liquid Glass 11 層** ＋ **`.glb` 3D モデル 2 体** ＋ WAV 音声

| プレビュー品質 / バイパス設定（CPU ソフトウェア描画） | 内部 FBO 解像度 | 平均フレームタイム | P95 フレームタイム | 実測 FPS | Full 比高速化 |
|---|---:|---:|---:|---:|---:|
| **`Full`（バイパス OFF）** | `1920 × 1080` | **3,698.48 ms** | 3,721.00 ms | **0.3 fps** | 1.00× |
| **`1/2`（バイパス OFF）** | `960 × 540` | **641.02 ms** | 649.20 ms | **1.6 fps** | **5.77×** |
| **`1/4`（バイパス OFF）** | `480 × 270` | **125.66 ms** | 127.40 ms | **8.0 fps** | **29.43×** |
| **`Full` ＋ エフェクトバイパス ON** | `1920 × 1080` | **474.86 ms** | 483.50 ms | **2.1 fps** | **7.79×** |

- **極低 FPS 負荷下タイムベース同期実測（SwiftShader `1/2` バイパス OFF 連続再生）**：
  - 実壁時計経過時間（`wallElapsedSec`）：**`2.622 s`**
  - タイムライン進行時間（`timelineElapsedSec`）：**`2.622 s`**
  - **同期乖離（`driftSec`）**：**`0.000 s`（誤差 1ms 未満）**
  - 実測描画フレーム数 / 実効 FPS：`4 ticks` / **`1.5 fps`**
  - 再生直後の UI 操作応答（`Bypass` トグルクリック→ステータスバー反映）：**即座に応答・フリーズなし（PASS）**

---

## 8. 反復ループ・メモリ＆GPU/音声リソースリーク検証ログ

- **計測手法**：Electron を `--enable-precise-memory-info --js-flags=--expose-gc` で起動し、CDP `HeapProfiler.collectGarbage`（2 回連続メジャー GC）実行後に `Runtime.getHeapUsage` で Renderer V8 ヒープのバイト実測値を取得。同時に Main プロセス `process.memoryUsage()`、WebGL2 コンポジタの GPU リソース数（画像テクスチャ／マスク／オーバーレイ／動画／3D モデル）、および Web Audio デコード済みキャッシュ数を記録。
- **検証ループ（5 サイクル連続実行）**：4K 画像＋3D モデル＋WAV 音声＋40 オブジェクトのプロジェクト上で、各サイクル「8 オブジェクト新規追加（図形・テキスト・コード・グラフ）→ 8 回 Undo → 8 回 Redo → 8 回 Undo → 連続再生 → 奇数サイクルで独立 WebGL2 オフライン PNG 連番書き出し（コンテキスト生成＆破棄）」を実行し、最後に `New Project` でプロジェクト破棄後の全リソース解放を確認。

| 計測フェーズ | Renderer V8 Heap Used | Renderer V8 Heap Total | Main RSS | Main Heap Used | Image Tex | Overlay Tex | Model3D VAO | Audio Cache |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Baseline（ウォームアップ後）** | **16.81 MB** | 18.53 MB | 133.99 MB | 19.98 MB | 1 | 4 | 1 | 1 |
| Cycle 1 End | 16.93 MB | 18.78 MB | 124.87 MB | 16.06 MB | 1 | 4 | 1 | 1 |
| Cycle 2 End | 17.08 MB | 18.78 MB | 124.93 MB | 16.13 MB | 1 | 4 | 1 | 1 |
| Cycle 3 End | 17.36 MB | 19.28 MB | 119.77 MB | 13.44 MB | 1 | 4 | 1 | 1 |
| Cycle 4 End | 17.47 MB | 19.28 MB | 119.79 MB | 13.52 MB | 1 | 4 | 1 | 1 |
| **Cycle 5 End（5 サイクル完了後）** | **17.64 MB** | 19.28 MB | 125.12 MB | 16.27 MB | **1** | **4** | **1** | **1** |
| **After New Project（全解放確認）** | **16.78 MB** | 18.53 MB | 125.13 MB | 16.29 MB | **0** | **0** | **0** | **0** |

- **判定**：
  - 5 サイクル反復後の保持ヒープ差分：`+0.83 MB`（Cycle 2→5 傾き `+0.56 MB`、`New Project` 後は **`16.78 MB`（ベースライン比 `-0.03 MB`）** へ完全復帰）。
  - GPU テクスチャ・3D VAO/VBO・オーバーレイキャッシュ・Web Audio PCM バッファの残留リーク：**0 件（100% 解放確認）**。

---

## 9. Phase 7 検証で発見・根本修正した不具合一覧

Phase 7 の自動検査・実画面目視確認・高負荷／ソフトウェアレンダリング検証・メモリプロファイリングの過程で検出した以下の不具合をすべてテスト緩和なしで根本修正し、再検証で 0 違反を確認しました。

| ID | 区分 | 検出された不具合・現象 | 根本原因と修正内容 | 修正対象ファイル |
|---|---|---|---|---|
| **BUG-P7-01** | UI レイアウト | `1280×720` および `1920×1080` で上部ツールバーが横幅 `2111px` に膨らみ、`New`〜`Save` や `Present`・テーマ切替ボタンが画面外へクリッピングされていた。 | レスポンシブ密度メディアクエリ（`<=1960px` で 1 行フル収容、`<=1780px` で `flex-wrap: wrap` 2 行整列・スペーサ非表示）と `overflow: visible` へ改修。全 3 解像度で横はみ出し 0 を達成。 | `src/renderer/theme/styles.css` |
| **BUG-P7-02** | UI レイアウト | `1280×720` のデュアルビュー時、`Free 3D View` ヘッダー（幅 328px）でタイトルが `Free...` に切れ、Orbit 数値が 3 行折り返しで縦クリッピング、右端の Reset / Detach ボタンが画面外へはみ出していた。 | Orbit 数値（`Yaw / Pitch / Dist`）をビューポート左上 HUD ピルへ分離し、ヘッダーを `min-height: 29px; flex-wrap: wrap` 化。全 7 ボタンとタイトルの文字切れ・はみ出しを解消。 | `src/renderer/components/viewport/FreeViewViewport.tsx`, `src/renderer/components/viewport/ViewportPane.tsx` |
| **BUG-P7-03** | UI レイアウト | フローティング分離した Timeline ウィンドウ（旧幅 `960px`）で `toolbarExtras` が `flexWrap: 'nowrap'` だったため、ペインタイトル `"Timeline"` が幅 `3px` に潰れていた。 | `PaneHeader` と `TimelinePane` のアクション列を `flex-wrap: wrap` 化、`.slv-pane-title` を `flex-shrink: 0` に保護、再生モード選択肢文言を簡潔化し、フローティング初期幅を `1080×360` へ適正化。 | `src/renderer/components/floating/PaneHeader.tsx`, `src/renderer/components/timeline/TimelinePane.tsx`, `src/renderer/theme/styles.css`, `src/main/windowManager.ts` |
| **BUG-P7-04** | UI 視認性 | ① タイムライン AP バッジが半透明（`rgba(..., 0.25)`）でルーラー秒表記 `00:03.00` と重なり判読困難だった。② トラック空間セレクト（`Auto`）が幅 `46px` で右端文字切れしていた。③ 100 個超オブジェクト時に `Outliner (124)` タブが `Outliner (1...` と切れていた。 | ① AP バッジを不透明高コントラストピル（ダーク／ライト両対応）へ変更。② セレクト幅を `54px`・トラックヘッダー幅を `340px` へ拡張。③ `.slv-tab` を均等固定 `flex: 1` から内容適応 `flex: 1 1 auto` へ修正。 | `src/renderer/components/timeline/TimelinePane.tsx`, `src/renderer/theme/styles.css` |
| **BUG-P7-05** | ビューポート UX | ウィンドウ解像度切替（`1280×720` → `1920×1080`）やペイン折りたたみ・デュアルビュー切替時にキャンバスズームが追従せず、小表示（14%）のまま残っていた。 | `ViewportPane` の自動フィット `useEffect` が `usableW > 100` の真偽値依存だった不具合を修正し、ステージ実寸変化・モード切替・明示フィットトリガー時に再フィット（手動ズーム／パンは保持）するよう改修。 | `src/renderer/components/viewport/ViewportPane.tsx` |
| **BUG-P7-06** | リソースリーク | 長時間の編集・オブジェクト削除・Undo/Redo・プロジェクト新規作成時に、`WebGLTextureCache`・`ProceduralTextureCache`・`VideoTextureManager`・`Model3DRenderer`・`WebAudioEngine` の各キャッシュから削除済みアセット／オブジェクトの GPU テクスチャ・VAO・`<video>`・PCM バッファが解放されず残留する潜在リークが存在した。 | 全 5 キャッシュ管理クラスへ `pruneUnusedAssets` / `pruneUnusedObjects` を実装し、`Compositor.renderFrame` および `WebAudioEngine.ensureProjectAudioAssetsLoaded` で自動解放するよう統合。`New Project` 後全リソース 0 残留を実証。 | `src/renderer/engine/webgl/TextureCache.ts`, `ProceduralTextureCache.ts`, `VideoTextureManager.ts`, `Model3DRenderer.ts`, `Compositor.ts`, `src/renderer/engine/audio/WebAudioEngine.ts` |
| **BUG-P7-07** | 低スペック互換 | 8K 画像（`7680×4320`）を `MAX_TEXTURE_SIZE = 4096` の低スペック GPU / ソフトウェアレンダラへアップロードすると `GL_INVALID_VALUE` となるリスクがあった。 | `WebGLTextureCache` で `gl.getParameter(gl.MAX_TEXTURE_SIZE)` を参照し、上限超過時のみオフスクリーン 2D キャンバスで安全にリサイズしてアップロード（対応 GPU ではネイティブ 8K 無劣化維持）する処理を追加。 | `src/renderer/engine/webgl/TextureCache.ts` |
| **BUG-P7-08** | タイムベース同期 | `useMasterPlaybackLoop.ts` のフレーム `dt` が `Math.min(0.1, ...)` に制限され、かつ RAF の VSync タイムスタンプ基準だったため、SwiftShader 等の極低 FPS（1〜5 FPS・`200〜800ms/frame`）負荷下で壁時計に対してタイムライン進行が遅れる乖離が発生していた。 | `performance.now()` ベースの真の壁時計差分計測と上限 `4.0s` ガードへ改修（エディタ／プレゼン双方）。SwiftShader 1.5 FPS 実測で壁時計乖離 `0.000s` を達成。 | `src/renderer/engine/useMasterPlaybackLoop.ts` |
| **BUG-P7-09** | GPU 計測精度 | Chromium GPU コマンドバッファ上で `gl.finish()` が非同期 IPC 扱いとなり、ベンチマーク時に前モードの 4K キューが次モードの計測へ流れ込んでいた。 | `Compositor.finishGpuWork()` に 1×1 `gl.readPixels` クロスプロセス同期フェンスを導入し、各プレビュー品質・バイパス設定の真の GPU／CPU 完了フレームタイムを正確に分離計測。 | `src/renderer/engine/webgl/Compositor.ts` |
