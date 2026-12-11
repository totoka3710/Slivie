# Slivie 開発進捗・引き継ぎ記録（PROGRESS.md）

最終更新フェーズ：**Phase 5 完了**（Git Tag: `phase-5-done`）

---

## 1. 完了済みフェーズ（Phase 1 〜 Phase 5）のビルド／テスト結果

### 1.1 型チェック・本番バンドルビルド
- **実行コマンド**：`npm run build`（内部で `tsc --noEmit && electron-vite build` を実行）
- **結果**：**PASS（Exit Code 0 / 型エラー 0件 / 警告 0件）**
  - `out/main/index.js`（Electron Main プロセス：`.slv`/`.slvz` I/O・MP4 `mvhd` 尺解析・WAV 尺自動解析・HTTP `Range` (`206 Partial Content`) ＆ `.gltf` 外部参照ディレクトリ対応 `slivie-media://` プロトコル・JSON プリセット入出力・外部スクリプト読み込み＆サンプル探索・フローティング切り離しペイン・`screen.getAllDisplays()` 活用のプレゼン投影 `audience` ＆ 発表者ツール `presenter` マルチモニターウィンドウ管理）
  - `out/preload/index.js`（contextBridge セキュア Preload ブリッジ：プレゼン開始／終了・ディスプレイ切替／スワップ・発表者ツールトグル・フルスクリーン制御 IPC 含む）
  - `out/renderer/index.html` およびアセット群（React 19 + 全9種オブジェクト＆ブラックアウト対応 WebGL2 マルチパスコンポジタ + ハイブリッド補間・AP 待機ループ・`@slivie-script` 決定論的サンドボックス評価器 + 本番インタラクションステートマシン＆早回し／逆再生音声ポリシー対応 Web Audio エンジン + 投影フルスクリーン画面 `AudienceView` ＆ 発表者ツール `PresenterView`）

### 1.2 単体・結合・静的品質ゲートテスト（Vitest）
- **実行コマンド**：`npm run test:unit`
- **結果**：**9 Test Files / 44 Tests 全件 PASS（Phase 1〜4 デグレゼロ）**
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
     - デュアルモニター自動配置（セカンダリ＝投影フルスクリーン／プライマリ＝発表者ツール）・ディスプレイ指定／スワップ・シングルモニター自動単独フルスクリーン＆デュアルプレビュー横並び配置計算（`resolvePresentationWindowPlan`）検証
     - 次へ入力ステートマシン（待機中→ワープゼロ解除 1x 通常再生→再生中1回目 4x 早回し→早回し中2回目 次 AP 瞬間スキップ／終端ジャンプ）検証
     - 戻る入力ステートマシン（前 AP 到達状態までの -4x 早回し逆再生＆連打・再入力時のさらに前 AP／先頭瞬間スキップ、逆再生中の次へ入力による順再生復帰）検証
     - `Space` 一時停止／再開（方式① AP 待機ループ位相の完全フリーズ維持含む）、任意時刻シーク、AP ジャンプ、および次の AP 到達状態ターゲット算出（`computeNextActionPointTarget`）検証
     - 早回し／逆再生音声ポリシー優先順位（**Clip > Track > Folder Track > AP > 既定［早回し＝ON／逆再生＝OFF］**）および `derivePresentationAudioTransport` 検証
     - `PresentationStore` のブラックアウト切替、レーザーポインター座標クランプ＆色切替、経過タイマー開始／一時停止／リセット／表示 ON-OFF 検証

### 1.3 実アプリ起動・WebGL2 GPU ピクセル検証 E2E テスト（Playwright Electron）
- **実行コマンド**：`npm run test:e2e`（Electron GUI 起動のためサンドボックス外で実行）
- **結果**：**19 E2E シナリオ 全件 PASS（Phase 1〜4 デグレゼロ）**
  - `tests/e2e/phase1WorkspaceAndWebGL.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase2TimelineAndAudio.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase3SpaceCameraHudAndViews.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase4aVectorTextMathCodeCharts.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase4bMedia3dPresetsScripts.spec.ts`（4 E2E シナリオ PASS）
  - `tests/e2e/phase5PresentationMode.spec.ts`（3 E2E シナリオ PASS）
    1. **デュアルウィンドウ起動（投影＋発表者ツール）・次 AP 到達状態 GPU プレビュー・経過タイマー・AP ジャンプ＆シークバー同期検証**：上部ツールバーメニューから Audience＋Presenter の 2 ウィンドウ（計 3 BrowserWindow）を起動し、発表者ツールの「次の AP 到達状態プレビュー」が同一 WebGL2＋評価器パイプラインで次 AP 座標を正確に描画すること、AP 一覧クリックによる両ウィンドウ同期＆次 AP プレビュー自動追従、経過タイマーの進行／一時停止／リセット／表示切替、シークバーシーク、終了時のクリーン復帰を実 GPU ピクセルで検証
    2. **本番インタラクションステートマシン全遷移・ブラックアウト GPU ピクセル・レーザーポインター双方向同期検証**：左クリック／`→`／`Enter` による `1x → 4x 早回し → 次 AP 瞬間スキップ`、AP 待機解除、`Space` 一時停止／再開、`←`／`Backspace` による `-4x 早回し逆再生` ＆ 連打時のさらに前 AP への瞬間スキップ＆通常完了、`B` ブラックアウト時の投影 WebGL2 フレームバッファ完全黒 `[0, 0, 0, 255]` ＆復帰、`L` レーザーポインターの発表者ツール→投影画面リアルタイム座標同期、`Esc` プレゼン終了を検証
    3. **早回し／逆再生音声ポリシー（Web Audio 実ボイス＆オーバーライド）・動画テクスチャ速度同期・シングルモニター発表者ツール切替検証**：実 WAV 音声＋実 WebM 動画を読み込み、シングルモニター単独投影起動→`P` キーでの発表者ツール動的トグル、通常 1x 再生、4x 早回し時の既定音声あり（`playbackRate = 4`）＆動画 `4x` 同期、`Space` での音声・動画完全停止、逆再生時の既定無音（ポリシー抑止）、さらにインスペクタからの AudioClip 個別オーバーライド（早回し OFF／逆再生 ON→実リバースバッファ `isReversed = true` 再生）および AP 単位オーバーライド（早回し OFF／逆再生 ON）を実 Web Audio 診断で検証

---

## 2. Phase 5 で作成・更新した主要ファイル・モジュール

| パス | 役割・エントリーポイント |
|---|---|
| `src/shared/presentation/displayLayout.ts` | **マルチ／シングルモニター配置プランナ**。`resolvePresentationWindowPlan` によりデュアルモニター時の自動配置（セカンダリ投影フルスクリーン＋プライマリ発表者ツール）、ディスプレイ指定・スワップ、シングルモニター単独フルスクリーンおよび横並び `dual-preview` レイアウトを決定論的に算出 |
| `src/main/windowManager.ts` / `src/main/index.ts` / `src/preload/index.ts` / `src/shared/ipc/channels.ts` | **プレゼンウィンドウ＆ディスプレイ管理 IPC**。`screen.getAllDisplays()`・ホットプラグ監視、`audience`／`presenter` ウィンドウ生成・スワップ・ディスプレイ切替・発表者ツール動的トグル・フルスクリーン制御、`backgroundThrottling: false` 設定による非前面時 60fps 維持 |
| `src/renderer/engine/presentation/PresentationStateMachine.ts` | **本番インタラクションステートマシン＆音声ポリシー解決器（`SPEC.md` §7.2）**。`1x → 4x 早回し → 次 AP 瞬間スキップ`、`-4x 早回し逆再生 → 連打でさらに前 AP 瞬間スキップ`、`Space` 一時停止／再開（方式①待機ループ位相維持）、任意シーク／AP ジャンプ、`computeNextActionPointTarget`、および Clip > Track > Folder > AP > 既定の音声速度ポリシー解決（`resolveAudioPlaybackPolicy`） |
| `src/renderer/store/presentationStore.ts` / `src/renderer/store/windowSync.ts` | **プレゼン状態管理＆マルチウィンドウ同期**。Main ウィンドウを単一権威クロック＆音声ホストとし、`BroadcastChannel`（`PRESENTATION_SYNC` / `PRESENTATION_COMMAND`）で Audience・Presenter と低遅延同期（レーザーポインター楽観更新含む） |
| `src/renderer/engine/audio/WebAudioEngine.ts` | **早回し・逆再生音声エンジン統合**。`playbackRate` 連動再生＆ドリフト補正、ポリシー抑止クリップ管理、および逆再生音声 ON オーバーライド時の反転 `AudioBuffer` 遅延生成＆逆再生サポート |
| `src/renderer/engine/webgl/VideoTextureManager.ts` / `src/renderer/engine/webgl/Compositor.ts` / `src/renderer/engine/useMasterPlaybackLoop.ts` | **動画テクスチャ＆描画パイプラインのプレゼン統合**。早回し倍率再生、逆再生時のミュート＆フレーム逆シーク、`Space` 一時停止、発表者ツール用強制ミュート（二重音声防止）、`B` ブラックアウト時の純黒クリア＆動画停止、およびプレゼン専用 60fps＋経過タイマー駆動ループ統合 |
| `src/renderer/components/presentation/AudienceView.tsx` | **発表用フルスクリーン投影 UI**。アスペクト維持 Full 品質 WebGL2 出力、ブラックアウト暗転、発光レーザーポインター描画＆追従、左クリック／キーボード全操作、ホバー表示 HUD（シングルモニター用発表者ツール切替 `P`・ブラックアウト・レーザー・終了） |
| `src/renderer/components/presentation/PresenterView.tsx` | **発表者ツール UI（`SPEC.md` §7.1）**。現在投影リアルタイムプレビュー（レーザーポインター操作面＋ブラックアウト警告バナー）、**次の AP 到達状態プレビュー**（同一 WebGL2＋評価器パイプライン）、経過タイマー（表示 ON/OFF・開始／一時停止・リセット）、AP マーカー付きタイムラインシークバー、AP 一覧ジャンプ、操作ボタン群、ディスプレイ切替・スワップ・終了 |
| `src/renderer/components/toolbar/TopToolbar.tsx` / `ViewportPane.tsx` / `InspectorPane.tsx` / `WorkspaceDialogs.tsx` / `App.tsx` / `styles.css` | **ワークスペース統合 UI**。上部ツールバーのプレゼン開始／終了ボタン（`F5` / `Shift+F5`）＆ディスプレイ・レイアウト切替メニュー、プレゼン中のエディタ描画一時停止＆ライブ操作バナー、プロジェクト設定の早回し倍率（`fastForwardMultiplier`）編集、オーディオクリップインスペクタのトラック単位 FF/Rev ポリシー切替、`?windowMode=audience` / `presenter` ルーティング |

---

## 3. 実装上採用した重要な設計判断・制約・注意点

1. **単一権威クロック・単一音声出力アーキテクチャと `backgroundThrottling: false`**
   - Main ウィンドウをプレゼンステートマシン・経過タイマー・`WebAudioEngine` の単一権威ホストとし、全ウィンドウ（Main / Audience / Presenter / Floating）に `webPreferences.backgroundThrottling: false` を適用することで、フルスクリーン投影で背面隠蔽されても 60fps 駆動と音声同期が一切スロットリングされない構造とした。
   - 動画音声は Audience ウィンドウのみが担当し、Main ワークスペースはプレゼン中に描画・動画を停止、Presenter の現在／次 AP プレビューは `muteVideos: true` として二重音声を完全に防止した。
2. **早回し・逆再生時の音声＆動画同期設計**
   - `WebAudioEngine` は早回し時に `AudioBufferSourceNode.playbackRate` を倍率同期させ、逆再生時は既定無音（ポリシー抑止）としつつ、Clip / Track / AP のいずれかで逆再生音声が ON にオーバーライドされた場合のみ反転 `AudioBuffer` を遅延生成して実逆再生する。
   - Chromium `<video>` は負の `playbackRate` に非対応のため、逆再生時は `video.pause()`＋`video.muted = true` のうえで `pendingSeekTime` 制御付きフレーム逆シークを行い、デコーダ詰まりなしに滑らかな逆再生映像を WebGL2 へ描画する。
3. **テスト実行環境の注意（Phase 1〜5 共通）**
   - **Playwright Electron E2E テスト（`npm run test:e2e`）は Electron GUI ウィンドウを起動するため、必ずサンドボックス外（`BypassSandbox: true`）で実行すること**。
   - `tests/unit/codeQualityGate.test.ts` により、`src/` 配下の `TODO` / `FIXME` および空アロー関数 `() => {}` は単体テストで自動失敗となる。

---

## 4. 未解決の課題・既知のバグ・Phase 6 への申し送り事項

- **既知のバグ・未解決エラー**：Phase 1 〜 Phase 5 スコープにおいて未解決のバグ・型エラー・テスト失敗は **0件**。
- **Phase 6（インポート／エクスポート：`.pptx` 双方向変換・MP4/WebM 動画・PDF・PNG 連番書き出し）への申し送り事項**：
  1. **`.pptx` インポート（`SPEC.md` §8.1 / `IMPLEMENTATION_PLAN.md` §5 Phase 6）**：
     - `test_assets/test1.pptx`（85スライド・Morph・音声付き）および `test_assets/test2.pptx`（72スライド・Morph）がリポジトリに配置済み。実ファイルを使って、各スライド→AP 区間展開（`advClick="0"` 音声連動スライドの AP 停止なし自動進行展開含む）、連続スライド間 `<p159:morph>` / `!!` 命名 / `a16:creationId` 検出による同一オブジェクト統合＆絶対指定 `To` アニメーション自動変換、SmartArt（`ppt/diagrams/`）の図形・テキスト・頂点分解、画像（SVG/PNG/WDP）・埋め込み音声・`<p:timing>` マッピングおよび変換レポート UI を実装すること。
  2. **`.pptx` エクスポート（デュアルモード：`SPEC.md` §8.2）**：
     - **モード A（構造維持・近似変換）**：各 AP 到達状態のみを 1 スライドとして出力し、AP 間に `<p159:morph>` 付与、カメラ移動／ズームの逆変換配置、Liquid Glass の「①ぼかし背景焼き込み PNG 埋め込み」「②シンプル半透明変換」選択出力を実装すること。
     - **モード B（ビジュアル完全再現）**：各 AP 区間を既存の同一 `WebGL2Compositor`＋`evaluateProjectAtState` パイプラインでオフラインフレーム描画＋`ffmpeg-static` で MP4 エンコードし、スライド全面に自動再生埋め込みすること。
  3. **動画（MP4 / WebM）・PDF・PNG 連番書き出し（`SPEC.md` §8.3）**：
     - `ffmpeg-static` / `ffprobe-static` を用いた解像度（FHD / 4K 等）・FPS（30 / 60fps）・AP 停止秒数（`exportHoldSeconds`）および待機ループ回数（`exportLoopCycles`）反映の動画書き出し＋オフライン音声合成。
     - `pdf-lib` を用いた AP 到達状態ごとの PDF 書き出しおよび PNG 連番書き出し。

---

## 5. 次に着手すべきフェーズ（Phase 6）の開始手順

次チャットで Phase 6 を開始する際は、以下の手順で着手すること：

1. **仕様・進捗・セーブポイントの確認**
   - `SPEC.md`（特に §8「インポート／エクスポート仕様」）、`IMPLEMENTATION_PLAN.md`（§5 Phase 6）、および本 `PROGRESS.md` を読み込む。
   - `git status` および `git tag` で `phase-5-done` セーブポイント上にいること、`test_assets/test1.pptx` と `test_assets/test2.pptx` の存在、および `npm run build && npm run test:unit` がクリーンに PASS することを確認する。
2. **Phase 6 実装タスク（`IMPLEMENTATION_PLAN.md` §5 Phase 6 準拠）**
   - `src/main/pptx/pptxImporter.ts`・`pptxExporterModeA.ts`・`pptxExporterModeB.ts`、および `src/main/export/videoExporter.ts`・`documentExporter.ts` を実装し、IPC・インポート／エクスポートダイアログ・変換レポート UI を接続する。
3. **Phase 6 完了ゲートの検証とセーブポイント作成**
   - `test1.pptx` / `test2.pptx` / SmartArt `.pptx` インポート、モード A（両方式）・モード B `.pptx` 出力＆再インポート、MP4/WebM の `ffprobe` 検証、PDF/PNG 書き出し検証を含む単体＆Playwright Electron E2E テスト（および既存 Phase 1〜5 全テストのデグレゼロ確認）がすべて PASS したことを確認後、`PROGRESS.md` を更新し `git tag phase-6-done` を作成する。
