# Slivie 開発進捗・引き継ぎ記録（PROGRESS.md）

最終更新フェーズ：**Phase 6 完了**（Git Tag: `phase-6-done`）

---

## 1. 完了済みフェーズ（Phase 1 〜 Phase 6）のビルド／テスト結果

### 1.1 型チェック・本番バンドルビルド
- **実行コマンド**：`npm run build`（内部で `tsc --noEmit && electron-vite build` を実行）
- **結果**：**PASS（Exit Code 0 / 型エラー 0件 / 警告 0件）**
  - `out/main/index.js`（Electron Main プロセス：`.slv`/`.slvz` I/O・`.pptx` OOXML フルインポータ＆デュアルモードエクスポータ［Mode A 構造維持・Mode B 動画全面自動再生］・SmartArt 分解・Windows WIC `.wdp` デコード・`ffmpeg-static` / `ffprobe-static` 連携 MP4/WebM エンコーダ＆48kHz ステレオオフライン PCM オーディオミキサー・`pdf-lib` PDF ＆ PNG 連番エクスポータ・非同期エクスポート進捗＆キャンセル統合コーディネータ・HTTP `Range` (`206 Partial Content`) ＆ `.gltf` 外部参照ディレクトリ対応 `slivie-media://` プロトコル・マルチモニタープレゼン＆フローティングペイン管理）
  - `out/preload/index.js`（contextBridge セキュア Preload ブリッジ：`importPptxDialog`・`startExport`・`cancelExport`・`revealExportPath`・`onExportProgress`・`onExportRenderCommand`・`sendExportRenderResponse` IPC 含む）
  - `out/renderer/index.html` およびアセット群（React 19 + 全9種オブジェクト＆ブラックアウト・オフライン書き出し解像度指定・Liquid Glass 個別切り出し対応 WebGL2 マルチパスコンポジタ + Main/Renderer 共有 `TimelineEvaluator` ＆ `audioWaveform` + オフライン WebGL2 レンダリングワーカー `OfflineWebGLRendererWorker` + 投影画面 `AudienceView` ＆ 発表者ツール `PresenterView` + PPTX 変換レポートモーダル `PptxImportReportModal` + 統合エクスポート設定＆リアルタイム進捗／キャンセルモーダル `ExportDialogModal`）

### 1.2 単体・結合・静的品質ゲートテスト（Vitest）
- **実行コマンド**：`npm run test:unit`
- **結果**：**11 Test Files / 54 Tests 全件 PASS（Phase 1〜6A デグレゼロ）**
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
      - `!!` 命名規則・`a16:creationId` による Morph 同一オブジェクト統合、`advClick="0"` 自動進行展開、SmartArt 分解（`dsp:drawing` ＆ `dgm:dataModel`）、`<asvg:svgBlip>`・WAV 音声・インク Non-Goal レポート、`.slv`/`.slvz` ラウンドトリップ、実アセット `test_assets/test1.pptx`（85スライド）・`test_assets/test2.pptx`（72スライド）、Windows WIC `.wdp` デコード＆表・グラフ変換検証
  11. `tests/unit/phase6bExports.test.ts`（5 tests PASS）
      - **Mode A（①ぼかし背景焼き込み PNG 埋め込み）**：AP 到達状態のみ 3 スライド出力（0 秒自動切替なし）、連続 AP 間の `<p159:morph option="byObject"/>`・`!!` 命名・同一 `<a16:creationId>`、焼き込みガラス PNG の実バイト＆PNG ヘッダ検証、編集可能 `<p:txBody>`・OMML 数式・ネイティブ Chart 出力、3D カメラパン／ズームの逆変換配置（World オブジェクト拡大・移動 vs HUD 固定）、および Phase 6A `importPptxFromFile` による再インポート整合性検証
      - **Mode A（②シンプル半透明図形変換）**：焼き込み PNG 0 件、OOXML `<a:solidFill><a:alpha>`＋リム枠線出力、および `importPptxFromFile` 再インポートでの半透明図形復元検証
      - **Mode B（ビジュアル完全再現）**：AP 区間ごとの H.264/AAC MP4 動画エンコード＆全面配置・自動再生 `<p:timing>`（`cmd="playFrom(0.0)"` / `showWhenStopped="1"`）、埋め込み MP4 の `ffprobe-static` 検証（`h264`・解像度・FPS・尺・`aac` 音声）、および `importPptxFromFile` による `VideoObject` 再インポート検証
      - **MP4（H.264/AAC）＆ WebM（VP9/Opus）書き出し**：AP 別 `exportHoldSeconds`・Method ② `loopRegion` × `exportLoopCycles`・`uniform-override` 一括上書き、ミュートトラック除外の 48kHz ステレオオフライン音声合成、`ffprobe-static` による解像度（320×180 ＆ FHD 1920×1080 @ 60fps）・FPS・尺・音声ストリーム検証、および `AbortSignal` 途中キャンセル検証
      - **PDF（`pdf-lib`）＆ PNG 連番書き出し**：AP 到達状態ごとのページ数・ページサイズ（pt）・PNG 解像度およびスライド間ピクセル差分検証

### 1.3 実アプリ起動・WebGL2 GPU ピクセル検証 E2E テスト（Playwright Electron）
- **実行コマンド**：`npm run test:e2e`（Electron GUI 起動のためサンドボックス外で実行）
- **結果**：**24 E2E シナリオ 全件 PASS（Phase 1〜6A デグレゼロ）**
  - `tests/e2e/phase1WorkspaceAndWebGL.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase2TimelineAndAudio.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase3SpaceCameraHudAndViews.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase4aVectorTextMathCodeCharts.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase4bMedia3dPresetsScripts.spec.ts`（4 E2E シナリオ PASS）
  - `tests/e2e/phase5PresentationMode.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase6aPptxImport.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase6bExports.spec.ts`（2 E2E シナリオ PASS）
    1. **エクスポート UI 経由 Mode A（GPU 焼き込み PNG／シンプル半透明 両方式）＆ Mode B `.pptx` 書き出し＋OOXML・`ffprobe`・Phase 6A 再インポート検証**：`btn-open-export` から設定モーダルを開き、①ぼかし背景焼き込み（WebGL2 Dual-Kawase ブラー＋Liquid Glass シェーダーによる実 GPU PNG 切り出し、カメラ逆変換 2 倍ズーム vs HUD 固定、`<p159:morph>`・`!!`・`importPptxFromFile` 再インポート）、②シンプル半透明図形変換（ガラス PNG 0 件・`<a:alpha>`）、および Mode B（実 WebGL2 オフライン描画→`ffmpeg-static` H.264/AAC MP4 埋め込み→`ffprobe` ストリーム検証＆`importPptxFromFile` 再インポート）まで通し検証
    2. **エクスポート UI 経由 MP4 / WebM 動画・PDF・PNG 連番書き出し＋ライブキャンセル検証**：`ExportDialogModal` から MP4（`uniform-override` AP 停止秒数＋オフライン音声合成→`ffprobe` `h264`/`aac`/30fps/尺検証）、WebM（`ffprobe` `vp9`/`opus` 検証）、PDF（`pdf-lib` ページ数＆サイズ検証）、PNG 連番（実 WebGL2 GPU レンダリング画像サイズ＆AP 間ピクセル差分検証）、さらに 60fps FHD 書き出し中の `btn-cancel-export` による即時キャンセル＆UI 正常復帰を検証

---

## 2. Phase 6（6A・6B 統合）で作成・更新した主要ファイル・モジュール

| パス | 役割・エントリーポイント |
|---|---|
| `src/shared/evaluator/TimelineEvaluator.ts` / `src/shared/audio/audioWaveform.ts` / `src/shared/math/textInterpolation.ts` | **Main/Renderer 共有コア**。タイムライン評価器（`evaluateProjectAtState`・`releaseWaitingActionPoint`）・WAV PCM デコード＆トラック Mute/Solo ゲイン計算・テキスト補間を `@shared` へ集約し、ライブ描画とオフライン書き出しの 100% 同一評価を保証 |
| `src/shared/schema/export.ts` / `src/shared/export/exportSchedule.ts` | **エクスポート共通スキーマ＆スケジューラ**。AP 到達状態解決（`resolveApArrivalStates`）、Mode B AP 区間解決（`resolveModeBIntervals`）、AP 停止秒数・Method ①/② 待機ループ回数反映の動画タイムラインスケジューラ（`buildVideoExportSchedule`）、および Mode A 用 3D カメラ逆変換投影（`resolveOrderedProjectedSlideObjects`） |
| `src/main/pptx/ooxmlXml.ts` / `ooxmlThemeAndStyle.ts` / `ooxmlSmartArtAndChart.ts` / `pptxImporter.ts` | **Phase 6A `.pptx` OOXML フルインポータ（`SPEC.md` §8.1）**。スライド→AP 展開、`advClick="0"` 自動進行、4 段階 Morph 統合、SmartArt 分解、OMML 数式・グラフ・表・SVG/WDP/音声/タイミング変換＋変換レポート生成 |
| `src/main/pptx/ooxmlPackageBuilder.ts` | **ECMA-376 OOXML `.pptx` パッケージビルダー**。`[Content_Types].xml`・マスター／レイアウト／テーマ・メディア重複排除・ネイティブグラフ登録・決定論的 `<a16:creationId>` GUID 生成 |
| `src/main/pptx/pptxExporterModeA.ts` | **Phase 6B `.pptx` モード A エクスポータ（`SPEC.md` §8.2）**。各 AP 到達状態 1 スライド出力、`<p159:morph>`＋`!!`＋`a16:creationId` 付与、3D カメラ移動・ズーム逆変換（HUD 固定維持）、および Liquid Glass の「①ぼかし背景焼き込み PNG 埋め込み（GPU WebGL2 優先＋ヘッドレス用ソフトウェアぼかしフォールバック）」「②シンプル半透明図形変換」選択出力 |
| `src/main/pptx/pptxExporterModeB.ts` | **Phase 6B `.pptx` モード B エクスポータ（`SPEC.md` §8.2）**。各 AP 区間を `WebGL2Compositor`＋`evaluateProjectAtState` でオフライン描画＆`ffmpeg-static` H.264/AAC MP4 エンコードし、ポスター画像＋自動再生 `<p:timing>` 付きで各スライド全面へ埋め込み |
| `src/main/export/videoExporter.ts` / `src/main/export/pngEncoder.ts` | **動画エンコーダ・オフライン音声ミキサー・`ffprobe` 検証器（`SPEC.md` §8.3）**。`ffmpeg-static` による MP4（H.264/AAC）・WebM（VP9/Opus）ストリーミング書き出し（WebGL bottom-up `-vf vflip`・静的 AP 停止フレーム再利用・バックプレッシャ・キャンセル対応）、48kHz ステレオオフライン PCM ミキサー（WAV/MP3/OGG/AAC/動画音声・Mute/Solo・トリム・フェード・AP ループ対応）、および `ffprobe-static` 検査 `probeMediaFile` |
| `src/main/export/documentExporter.ts` | **PDF・PNG 連番エクスポータ（`SPEC.md` §8.3）**。`pdf-lib` を用いた AP 到達状態ごとの PDF 書き出し（`exportPdfFile`）および連番 PNG 書き出し（`exportPngSequence`） |
| `src/main/export/exportCoordinator.ts` / `src/renderer/engine/export/OfflineWebGLRenderer.ts` / `src/renderer/engine/webgl/Compositor.ts` | **オフライン WebGL2 レンダラブリッジ＆統合コーディネータ**。メインウィンドウのプレビュー状態を乱さずに専用オフスクリーン `WebGL2Compositor` で任意解像度（FHD/4K 等）のフレーム・非同期素材ロード待ち・Liquid Glass 個別レイヤー切り出し PNG を取得し、リアルタイム進捗・キャンセル・保存先フォルダ表示を制御 |
| `src/renderer/components/dialogs/ExportDialogModal.tsx` / `PptxImportReportModal.tsx` / `TopToolbar.tsx` / `WorkspaceDialogs.tsx` | **インポート／エクスポート UI 統合**。上部ツールバーの `Import PPTX` / `Export` ボタン、全 6 形式対応エクスポート設定モーダル（モード A ガラス 2 方式切替・解像度/FPS/品質・AP 停止秒数／ループ回数の一括／個別指定・リアルタイム進捗バー・キャンセル・保存先表示＆フォルダを開く） |

---

## 3. 実装上採用した重要な設計判断・制約・注意点

1. **ライブ描画とオフライン書き出しの 100% 同一パイプライン共有**
   - `WebGL2Compositor.renderFrame` に `outputWidth` / `outputHeight` 指定および `hasPendingAsyncAssets()`・`renderIsolatedGlassCropCanvas()` を拡張し、Renderer 内の専用オフスクリーンコンテキスト（`OfflineWebGLRendererWorker`）経由で全エクスポート形式が同一の WebGL2 マルチパスシェーダー（多層 Liquid Glass・3D カメラ・ステンシル Clip・HUD・MathJax・チャート）を使用するようにした。
   - WebGL の `readPixels`（bottom-up RGBA）は JS 側での行反転を行わず `ffmpeg-static` の `-vf vflip` へ直接パイプする設計とし、さらに静的 AP 停止区間では同一 RGBA バッファを再利用することでエンコード速度を大幅に最適化した。
2. **Mode A `.pptx` のガラス表現 2 方式とカメラ逆変換**
   - 方式①（`baked-blur`）では対象ガラスレイヤーより背面の全オブジェクト（下層ガラス含む）を描画した FBO に対して Dual-Kawase ブラーを実行し、対象オブジェクトのみを透明 FBO 上で Liquid Glass シェーダー描画して切り出した RGBA PNG を埋め込む。テキスト・数式・コード・グラフにガラス背景がある場合は背面 `<p:pic>` として配置し、前面テキストの再編集性を 100% 維持している。
   - 方式②（`simple-translucent`）では PNG を一切生成せず OOXML 半透明 `<a:solidFill><a:alpha>` とリム枠線へ変換するため、軽量かつ PowerPoint 側での再編集に最適である。
3. **テスト実行環境の注意（全フェーズ共通）**
   - **Playwright Electron E2E テスト（`npm run test:e2e`）は Electron GUI ウィンドウを起動するため、必ずサンドボックス外で実行すること**。
   - `tests/unit/codeQualityGate.test.ts` により、`src/` 配下の `TODO` / `FIXME` および空アロー関数 `() => {}` は単体テストで自動失敗となる。
   - `pdf-lib` を Vitest 単体テストで呼び出すファイルは `jsdom` のクロスレルム `Uint8Array` 判定エラーを避けるため `// @vitest-environment node` または `new Uint8Array(...)` を使用すること。

---

## 4. 未解決の課題・既知のバグ・Phase 7 への申し送り事項

- **既知のバグ・未解決エラー**：Phase 1 〜 Phase 6 スコープにおいて未解決のバグ・型エラー・テスト失敗は **0件**。
- **Phase 7（総合テスト・高負荷耐久検証・品質仕上げ・`TEST_REPORT.md` 完成）への申し送り事項**：
  1. **起動・複数解像度 UI 自動検証**：`1280×720`、`1920×1080`、`2560×1440` × ライト／ダーク × デュアルビュー × ペイン折りたたみ／フローティング分離状態の全パターンでスクリーンショット撮影＋DOM バウンディングボックス自動検査（文字切れ・ボタン重なり・はみ出しゼロ確認）を実施すること。
  2. **全オブジェクト・機能網羅マトリクス検証**：全 9 種オブジェクト＋Liquid Glass＋3D 空間／カメラ／HUD＋タイムライン To/By＋AP 方式①②＋外部スクリプト＋`.slv`/`.slvz` 往復＋`.pptx` 双方向・動画・PDF・PNG の総合検証を完了すること。
  3. **高負荷・低スペック耐久ベンチマーク**：4K〜8K 画像＋多層 Liquid Glass＋100 個超オブジェクト＋`.glb` 3D モデル同時配置プロジェクトで、`Full` / `1/2` / `1/4` / `エフェクトバイパス ON` ごとの実測 FPS・フレームタイム比較、ソフトウェアレンダリング相当環境でのタイムベース同期確認、および反復再生・編集ループでのメモリリーク検証を実施すること。
  4. **最終レポート作成**：全エビデンス（実測値テーブル・スクリーンショット・検証ログ）をまとめた `TEST_REPORT.md` を作成し、`PROGRESS.md` を最終更新して `git tag phase-7-done` を作成すること。

---

## 5. 次に着手すべきフェーズ（Phase 7）の開始手順

次チャットで Phase 7 を開始する際は、以下の手順で着手すること：

1. **仕様・進捗・セーブポイントの確認**
   - `SPEC.md`、`IMPLEMENTATION_PLAN.md`（§5 Phase 7）、および本 `PROGRESS.md` を読み込む。
   - `git status` および `git tag` で `phase-6-done` セーブポイント上にいること、および `npm run build && npm run test:unit`（11 ファイル／54 テスト）と `npm run test:e2e`（24 シナリオ）がクリーンに PASS することを確認する。
2. **Phase 7 総合検証＆ベンチマーク実装・実行**
   - 多解像度 UI 検査、総合実践シナリオ、高負荷・低スペック耐久＆メモリリーク検証 E2E スイートを実装・実行し、発見された不具合や UI レイアウト崩れがあればすべて修正して再検証する。
3. **`TEST_REPORT.md`・`PROGRESS.md` 完成＆最終タグ作成**
   - 実測エビデンスとスクリーンショットを `TEST_REPORT.md` にまとめ、`PROGRESS.md` を更新して `git tag phase-7-done` を作成する。
