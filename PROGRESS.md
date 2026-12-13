# Slivie 開発進捗・引き継ぎ記録（PROGRESS.md）

最終更新フェーズ：**Phase 6A 完了**（Git Tag: `phase-6a-done`）

---

## 1. 完了済みフェーズ（Phase 1 〜 Phase 6A）のビルド／テスト結果

### 1.1 型チェック・本番バンドルビルド
- **実行コマンド**：`npm run build`（内部で `tsc --noEmit && electron-vite build` を実行）
- **結果**：**PASS（Exit Code 0 / 型エラー 0件 / 警告 0件）**
  - `out/main/index.js`（Electron Main プロセス：`.slv`/`.slvz` I/O・`.pptx` OOXML フルパーサ＆インポータ・SmartArt 分解・Windows WIC `.wdp` デコード・MP4 `mvhd` ＆ WAV/MP3 尺解析・HTTP `Range` (`206 Partial Content`) ＆ `.gltf` 外部参照ディレクトリ対応 `slivie-media://` プロトコル・JSON プリセット入出力・外部スクリプト読み込み・フローティング切り離しペイン・`screen.getAllDisplays()` 活用のプレゼン投影 `audience` ＆ 発表者ツール `presenter` マルチモニターウィンドウ管理）
  - `out/preload/index.js`（contextBridge セキュア Preload ブリッジ：`importPptxDialog` IPC・プレゼン制御・ディスプレイ切替／スワップ・フルスクリーン制御 IPC 含む）
  - `out/renderer/index.html` およびアセット群（React 19 + 全9種オブジェクト＆ブラックアウト対応 WebGL2 マルチパスコンポジタ + ハイブリッド補間・AP 待機ループ・`@slivie-script` 決定論的サンドボックス評価器 + 本番インタラクションステートマシン＆早回し／逆再生音声ポリシー対応 Web Audio エンジン + 投影フルスクリーン画面 `AudienceView` ＆ 発表者ツール `PresenterView` + PPTX 変換レポートモーダル `PptxImportReportModal`）

### 1.2 単体・結合・静的品質ゲートテスト（Vitest）
- **実行コマンド**：`npm run test:unit`
- **結果**：**10 Test Files / 49 Tests 全件 PASS（Phase 1〜5 デグレゼロ）**
  1. `tests/unit/codeQualityGate.test.ts`（4 tests PASS）
     - `src/` 配下全 TypeScript / TSX ファイルに対する `TODO`・`FIXME` 残存ゼロ検査
     - 空イベントハンドラ（`() => {}` 等のモック／ダミー実装）残存ゼロ検査
     - 内蔵 Liquid Glass 標準プリセット（`resources/presets/builtin_glass_presets.json` 全4種）の Zod スキーマ整合性検証
  2. `tests/unit/schemaAndGeometry.test.ts`（5 tests PASS）
  3. `tests/unit/storeUndoRedo.test.ts`（3 tests PASS）
  4. `tests/unit/projectIOAndRelink.test.ts`（2 tests PASS）
  5. `tests/unit/phase2HybridTimelineAndAudio.test.ts`（7 tests PASS）
  6. `tests/unit/phase3SpaceCameraAndHud.test.ts`（5 tests PASS）
  7. `tests/unit/phase4aVectorTextMathCodeCharts.test.ts`（6 tests PASS）
  8. `tests/unit/phase4bMedia3dPresetsScripts.test.ts`（6 tests PASS）
  9. `tests/unit/phase5PresentationMode.test.ts`（6 tests PASS）
  10. `tests/unit/phase6aPptxImport.test.ts`（5 tests PASS）
      - `!!` 命名規則・`a16:creationId` による Morph 同一オブジェクト統合（`SceneObject` / `ObjectClip` 重複ゼロ、楕円→5頂点星への頂点モーフィング変換、`advClick="0"` スライドの AP 停止なし自動進行展開、Rehearsal モードでの自動通過検証）
      - SmartArt 分解（`dsp:drawing` の `<a:custGeom>` ベジェシェブロン＋テキスト＋矢印分解、および `drawing*.xml` なしの `dgm:dataModel`＋`layout*.xml` Cycle トポロジー分解）、`<asvg:svgBlip>` 優先取り込み、スピーカーアイコン抑止＆WAV 音声抽出、インク Non-Goal／`wipe(right)` 近似変換レポート、および取り込み後 `.slv`/`.slvz` ラウンドトリップ保存・再読込検証
      - 実アセット `test_assets/test1.pptx`（85スライド・1920×1200 16:10・全85スライド `advClick="0"` 0 AP・84連続 Morph 統合 800件超・130 WAV ナレーション・16 SVG・19 統合 OMML LaTeX `MathObject`・`<p:timing>` アニメーション）の無エラー完全変換＆タイムライン評価検証
      - 実アセット `test_assets/test2.pptx`（72スライド・1920×1080 16:9・37 AP 停止＋35 `advClick="0"` 自動進行ハイブリッド・57 Morph 遷移・帯グラフ `ChartObject` 統合・`.wdp` アーティスティックレイヤ＆Slide 62 手書きインク 2件の変換レポート記録）の無エラー完全変換検証
      - 単体 `.wdp`（HD Photo / JPEG XR）の Windows WIC → ロスレス PNG デコード、`<a:tbl>` 表のセル分解、および円グラフ（`c:pieChart`）変換検証

### 1.3 実アプリ起動・WebGL2 GPU ピクセル検証 E2E テスト（Playwright Electron）
- **実行コマンド**：`npm run test:e2e`（Electron GUI 起動のためサンドボックス外で実行）
- **結果**：**22 E2E シナリオ 全件 PASS（Phase 1〜5 デグレゼロ）**
  - `tests/e2e/phase1WorkspaceAndWebGL.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase2TimelineAndAudio.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase3SpaceCameraHudAndViews.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase4aVectorTextMathCodeCharts.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase4bMedia3dPresetsScripts.spec.ts`（4 E2E シナリオ PASS）
  - `tests/e2e/phase5PresentationMode.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase6aPptxImport.spec.ts`（3 E2E シナリオ PASS）
    1. **TopToolbar ネイティブダイアログ IPC 経由 `.pptx` インポート・変換レポート UI 全タブ／フィルタ／シーク・SmartArt＆Morph WebGL2 GPU 描画・`advClick="0"` Rehearsal 連続進行検証**：`btn-import-pptx` 押下→変換レポート自動表示→KPI 数値（3スライド／AP 2／`advClick=0` 1／Morph 統合 4／SmartArt 2）検証、近似変換（`wipe(right)`）／未対応（手書きメモ インク 1）フィルタ、SmartArt 分解詳細タブ、スライド＆タイムライン展開タブのプレイヘッドシーク、ツールバーからのレポート再表示、Slide 1 の赤楕円 `!!morphBadge` および SmartArt `<a:custGeom>` 青シェブロン内部塗り＋斜角ベベル抜きの WebGL2 GPU 実ピクセル検証、さらに Rehearsal モードで AP 1（Slide 1）停止→1回解除で Slide 2（`advClick="0"`）を停止せず自動通過→AP 2（Slide 3）で停止し青5頂点星へモーフ済みピクセルとなることを検証
    2. **実ファイル `test_assets/test2.pptx`（72スライド・ハイブリッド AP＋`advClick="0"`・帯グラフ・WDP＆Ink レポート）実アプリ読み込み＆WebGL2 描画＋連続再生検証**：72スライド／37 AP／35自動進行／350件超 Morph 統合をレポート上で確認し、Slide 55（帯グラフスライド）へのシーク後の WebGL2 GPU 実ピクセル描画および `Space` によるタイムライン連続再生を検証
    3. **実ファイル `test_assets/test1.pptx`（85スライド・60MB・Morph・130 WAV・SVG＆OMML 数式）実アプリ読み込み＆1920×1200 WebGL2 数式 GPU 描画＋Web Audio 実ボイス再生検証**：85スライド／85自動進行／0 AP／800件超 Morph 統合をレポート上で確認し、Slide 19 へシークして 1920×1200 解像度かつ 4つの OMML LaTeX `MathObject` それぞれのバウンディングボックス内に MathJax SVG が実際に白ピクセル描画されること、さらに Slide 1 へ戻して `Space` 再生時にタイムライン進行と Web Audio WAV ナレーションの実ボイス（`activeVoices === 1`）再生を検証

---

## 2. Phase 6A で作成・更新した主要ファイル・モジュール

| パス | 役割・エントリーポイント |
|---|---|
| `src/main/pptx/ooxmlXml.ts` | **ECMA-376 OOXML 順序保持 XML パーサ＆リレーション解決器**。`parseXml` により `<p:spTree>` Z-order・`<a:p><a:r>` テキストラン・`<a:custGeom>` パス・`<p:timing>` 構造の要素順を厳密保持し、`<mc:AlternateContent>`（`p14`/`p159`/`a14`/`a16`/`asvg`/`dsp`/`m` 等）を仕様通り解決。`.rels` パス解決（`parseRelationshipsXml`）も提供 |
| `src/main/pptx/ooxmlThemeAndStyle.ts` | **テーマ・カラーマップ・塗り／線・ジオメトリ変換エンジン**。`theme*.xml` のカラー／フォント／フォーマットスキーム、`clrMap`/`clrMapOvr` 継承、sRGB/HSL/linear RGB カラー修飾子（`lumMod`/`lumOff`/`satMod`/`tint`/`shade`/`alpha` 等）、スライド／レイアウト／マスター背景解決、`<a:prstGeom>` ＆ `<a:custGeom>`（ガイド数式評価・ベジェ／円弧パス変換）およびプリミティブ→ベジェ変換（Morph 用）を実装 |
| `src/main/pptx/ooxmlSmartArtAndChart.ts` | **OMML 数式・グラフ・SmartArt・表コンバータ**。`<a14:m>`/`<m:oMath>` → LaTeX 変換（分割 `<m:r>` 間の `√`＋文字の `\sqrt{...}` 統合含む）、OOXML Chart（`bar`/`stacked`/`percentStacked`/`band`/`line`/`pie`/`scatter`/`boxplot`）→編集可能 `ChartObject` 変換、SmartArt 分解（`dsp:drawing` ベクタツリー優先＋`dgm:dataModel`/`layout*.xml` の Cycle/Pyramid/Hierarchy/Matrix/Chevron/Process/List トポロジー展開）、および `<a:tbl>` 表セル分解を実装 |
| `src/main/pptx/pptxImporter.ts` | **`.pptx` → `SlivieProject` 統合インポータ（`importPptxFromFile`）**。スライドサイズ EMU→px 変換（16:9 / 16:10 対応）、非表示スライド除外、`<p:transition>` 解析（`p159:morph`・`advClick="0"` AP なし自動進行・`p14:dur`）、4段階優先度（`!!` → `a16:creationId` → `cNvPr name` → 同一アセット／テキスト／数式）による Morph 同一オブジェクト統合（連続 `ObjectClip` 延長＋絶対指定 `To` `AnimationClip`・形状間ベジェ頂点モーフィング・`rect`⇔`TextObject` インプレース昇格）、`<p:timing>` 音声・アニメーション展開、メディア抽出（`<asvg:svgBlip>` 優先・スピーカーアイコン非表示・Windows WIC による `.wdp`/`.tif` → PNG 変換）、手書きインク Non-Goal 記録、および `PptxImportReport` 生成 |
| `src/shared/schema/pptxReport.ts` | **PPTX インポートレポート共有スキーマ**。`PptxImportOptions`・`PptxImportReport`・`PptxConversionNotice`・`PptxSlideTimelineSummary`・`PptxSmartArtSummary` 型定義 |
| `src/renderer/components/dialogs/PptxImportReportModal.tsx` | **変換レポート UI モーダル（`SPEC.md` §8.1）**。4つの KPI サマリーカード（スライド数／AP・`advClick=0`・総尺、統合 Morph オブジェクト数／`To` クリップ数／`p:timing` 効果、SmartArt 分解数／生成要素数、総要素・アセット・近似／未対応件数）、種別バッジ、3タブ（近似変換・未対応要素一覧＋重要度フィルタ＆検索、スライド＆タイムライン展開テーブル＋ワンクリック Playhead シーク、SmartArt 分解詳細） |
| `src/main/index.ts` / `src/main/projectIO.ts` / `src/preload/index.ts` / `src/shared/ipc/channels.ts` / `src/renderer/env.d.ts` | **Main/Preload IPC ＆メディアヘッダ検査共有**。`slivie:import-pptx-dialog` ネイティブファイル選択＆変換ハンドラ、および画像／音声／動画メタデータ検査関数のエクスポート |
| `src/renderer/components/toolbar/TopToolbar.tsx` / `WorkspaceDialogs.tsx` / `ViewportPane.tsx` / `projectStore.ts` / `uiStore.ts` | **ワークスペース統合**。上部ツールバーの「Import PPTX」ボタン＆「View Last PPTX Conversion Report」再表示ボタン、`importPptxIntoWorkspace` 統合、`lastPptxImportReport` 状態管理、およびテストフック `importPptxPath` |

---

## 3. 実装上採用した重要な設計判断・制約・注意点

1. **Morph 同一オブジェクト統合と `advClick="0"` 音声連動スライドの連続展開**
   - PowerPoint の連続 Morph スライドをスライドごとに別オブジェクトとして複製するとタイムラインが破綻するため、`!!` 命名 → `a16:creationId` → `cNvPr name`（距離・テキスト内容による曖昧性解消）→ 同一画像／テキスト／数式の 4 段階で前スライド要素と照合し、既存 `ObjectClip` を連続延長しつつ差分プロパティのみを絶対指定 `To` `AnimationClip` として生成する設計とした。
   - `advClick="0"` が指定されたスライドはアクションポイント（AP）を挿入せず自動進行区間として展開し、クリック待ちスライドのみに AP を配置することで、`test1.pptx`（85スライド全自動進行）や `test2.pptx`（AP＋自動進行ハイブリッド）が Rehearsal / Presentation モードで意図通り動作する。
2. **SmartArt 分解と OMML 数式精度**
   - `ppt/diagrams/drawing*.xml` が存在する場合は PowerPoint の確定レイアウト座標・`<a:custGeom>` パスをそのまま個別編集可能な図形・テキスト・接続線に分解し、`drawing*.xml` がない場合は `data*.xml`＋`layout*.xml` から Cycle / Pyramid / Hierarchy / Matrix / Chevron / Process / List の各トポロジーへ自動レイアウト分解する。
   - PowerPoint の OMML 数式では `√` と後続文字が別々の `<m:r>` ランに分割されるケース（例：`test1.pptx` Slide 19 の `√` + `3`）があるため、結合後に `\sqrt{}3` → `\sqrt{3}` へ正規化してオフライン MathJax SVG で正しく描画されるようにした。
3. **テスト実行環境の注意（Phase 1〜6A 共通）**
   - **Playwright Electron E2E テスト（`npm run test:e2e`）は Electron GUI ウィンドウを起動するため、必ずサンドボックス外で実行すること**。
   - `tests/unit/codeQualityGate.test.ts` により、`src/` 配下の `TODO` / `FIXME` および空アロー関数 `() => {}` は単体テストで自動失敗となる。

---

## 4. 未解決の課題・既知のバグ・Phase 6B への申し送り事項

- **既知のバグ・未解決エラー**：Phase 1 〜 Phase 6A スコープにおいて未解決のバグ・型エラー・テスト失敗は **0件**。
- **Phase 6B（`.pptx` デュアルモードエクスポート・MP4/WebM 動画・PDF・PNG 連番書き出し）への申し送り事項**：
  1. **`.pptx` エクスポート（デュアルモード：`SPEC.md` §8.2）**：
     - **モード A（構造維持・近似変換：`src/main/pptx/pptxExporterModeA.ts`）**：各 AP 到達状態のみを 1 スライドとして出力し、AP 間に `<p159:morph>`（および同一オブジェクト識別用 `!!` / `a16:creationId`）を付与、カメラ移動／ズームの逆変換配置、Liquid Glass の「①ぼかし背景焼き込み PNG 埋め込み」「②シンプル半透明変換」選択出力を実装すること。書き出した `.pptx` は Phase 6A で実装済みの `importPptxFromFile` で再インポートしてラウンドトリップ整合性を検証できる。
     - **モード B（ビジュアル完全再現：`src/main/pptx/pptxExporterModeB.ts`）**：各 AP 区間を既存の同一 `WebGL2Compositor`＋`evaluateProjectAtState` パイプラインでオフラインフレーム描画＋`ffmpeg-static` で MP4 エンコードし、スライド全面に自動再生埋め込みすること。
  2. **動画（MP4 / WebM）・PDF・PNG 連番書き出し（`SPEC.md` §8.3）**：
     - `src/main/export/videoExporter.ts`：`ffmpeg-static` / `ffprobe-static` を用いた解像度（FHD / 4K 等）・FPS（30 / 60fps）・AP 停止秒数（`exportHoldSeconds`）および待機ループ回数（`exportLoopCycles`）反映の動画書き出し＋オフライン音声合成。
     - `src/main/export/documentExporter.ts`：`pdf-lib` を用いた AP 到達状態ごとの PDF 書き出しおよび PNG 連番書き出し。
  3. **UI・IPC 統合**：
     - 上部ツールバーのエクスポートメニュー／ダイアログから `.pptx`（モード A：ガラス焼き込み／半透明選択、モード B）・MP4 / WebM・PDF・PNG 連番を進行プログレス付きで実行できるようにし、完了レポート／保存先通知まで接続すること。

---

## 5. 次に着手すべきフェーズ（Phase 6B）の開始手順

次チャットで Phase 6B を開始する際は、以下の手順で着手すること：

1. **仕様・進捗・セーブポイントの確認**
   - `SPEC.md`（特に §8.2「`.pptx` エクスポート仕様」・§8.3「動画・PDF・画像連番エクスポート仕様」）、`IMPLEMENTATION_PLAN.md`（§5 Phase 6）、および本 `PROGRESS.md` を読み込む。
   - `git status` および `git tag` で `phase-6a-done` セーブポイント上にいること、および `npm run build && npm run test:unit`（10ファイル／49テスト）がクリーンに PASS することを確認する。
2. **Phase 6B 実装タスク**
   - `src/main/pptx/pptxExporterModeA.ts`・`src/main/pptx/pptxExporterModeB.ts`、および `src/main/export/videoExporter.ts`・`src/main/export/documentExporter.ts` を実装し、オフライン WebGL2 レンダラブリッジ・エクスポート設定モーダル UI・進捗 IPC を接続する。
3. **Phase 6B 完了ゲートの検証とセーブポイント作成**
   - モード A（ガラス焼き込み PNG／半透明の両方式）＆モード B `.pptx` 出力と `importPptxFromFile` 再インポート検証、MP4 / WebM の `ffprobe` 解像度・FPS・尺・音声ストリーム検証、PDF ページ数／サイズ検証、PNG 連番検証を含む単体＆Playwright Electron E2E テスト（および既存 Phase 1〜6A 全テストのデグレゼロ確認）がすべて PASS したことを確認後、`PROGRESS.md` を更新し `git tag phase-6-done` を作成する。
