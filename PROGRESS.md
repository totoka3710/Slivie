# Slivie 開発進捗・引き継ぎ記録（PROGRESS.md）

最終更新フェーズ：**Phase 4 完了**（Git Tag: `phase-4-done` / Phase 4A 中間タグ: `phase-4a-done`）

---

## 1. 完了済みフェーズ（Phase 1 〜 Phase 4）のビルド／テスト結果

### 1.1 型チェック・本番バンドルビルド
- **実行コマンド**：`npm run build`（内部で `tsc --noEmit && electron-vite build` を実行）
- **結果**：**PASS（Exit Code 0 / 型エラー 0件 / 警告 0件）**
  - `out/main/index.js`（Electron Main プロセス：`.slv`/`.slvz` I/O・MP4 `mvhd` 尺解析・WAV 尺自動解析・HTTP `Range` (`206 Partial Content`) ＆ `.gltf` 外部参照ディレクトリ対応 `slivie-media://` プロトコル・JSON プリセット入出力・外部スクリプト読み込み＆サンプル探索・別ウィンドウ切り離し管理）
  - `out/preload/index.js`（contextBridge セキュア Preload ブリッジ）
  - `out/renderer/index.html` およびアセット群（React 19 + 全9種オブジェクト対応 WebGL2 マルチパスコンポジタ［ベクター演算・テキスト・オフライン MathJax 数式・Prism コード・全9種グラフ・画像色調/色相/クロマキー・動画リアルタイムテクスチャ同期・Three.js `GLTFLoader` ＋ネイティブ WebGL2 3D モデル描画］+ ハイブリッド補間・AP 待機ループ・`@slivie-script` 決定論的サンドボックス評価器 + Web Audio エンジン）

### 1.2 単体・結合・静的品質ゲートテスト（Vitest）
- **実行コマンド**：`npm run test:unit`
- **結果**：**8 Test Files / 38 Tests 全件 PASS（Phase 1〜4A デグレゼロ）**
  1. `tests/unit/codeQualityGate.test.ts`（4 tests PASS）
     - `src/` 配下全 TypeScript / TSX ファイルに対する `TODO`・`FIXME` 残存ゼロ検査
     - 空イベントハンドラ（`() => {}` 等のモック／ダミー実装）残存ゼロ検査
     - 内蔵 Liquid Glass 標準プリセット（`resources/presets/builtin_glass_presets.json` 全4種）の Zod スキーマ整合性検証
  2. `tests/unit/schemaAndGeometry.test.ts`（5 tests PASS）
     - `.slv` プロジェクト初期値（`1920×1080` / `60fps` / `schemaVersion: "1.0.0"`）および Zod バリデーション、親子コンテナ階層 2D/3D ワールド変換、スマートスナップ＆`Alt` 無効化、秒⇔フレーム変換
  3. `tests/unit/storeUndoRedo.test.ts`（3 tests PASS）
     - Zustand + Immer `produceWithPatches` による Undo / Redo、トランザクション統合、親子付け＆循環参照防止、Liquid Glass マイプリセット再利用
  4. `tests/unit/projectIOAndRelink.test.ts`（2 tests PASS）
     - `.slv` 保存/読込、Media Offline 検出・一括／個別再リンク、`.slvz` パッケージ保存＆一方向変換制約（`SPEC.md` §1.3）検証
  5. `tests/unit/phase2HybridTimelineAndAudio.test.ts`（7 tests PASS）
     - ベジェ曲線・イージングプリセット・周期波形、`To`＋`By` 重ね掛け補間、多対多＋Stagger、AP 待機ループ方式①・方式②のワープゼロ連続性、フォルダトラック継承、AP スナップ編集、WAV PCM デコード＆波形／Mute・Solo
  6. `tests/unit/phase3SpaceCameraAndHud.test.ts`（5 tests PASS）
     - デフォルトカメラ 2D 厳密一致・3D 透視遠近・HUD 直交投影・3D レイ逆投影、同一平面クラスタリング＆裏面覗き込み時の `autoFlipCoplanarOrder` 自動反転＆`backfaceMode` カリング、HUD 空間解決、全9種カメラトランジション、カメラ CRUD・Free View オービット＆フラスタム線分生成
  7. `tests/unit/phase4aVectorTextMathCodeCharts.test.ts`（6 tests PASS）
     - ベジェ頂点編集・図形結合全5種（合体・型抜き・重なり抽出・単純型抜き・切り出し）・弧長線トリミング・頂点パスモーフィング、テキスト演出（1文字・タイピング・カウントアップ・文字列補間・特定行ハイライト）、オフライン MathJax LaTeX SVG 変換、コードブロック構文ハイライト＆行ハイライト、全9種グラフ＆Excel TSV/CSV パース、Undo/Redo＆`.slv`/`.slvz` 往復検証
  8. `tests/unit/phase4bMedia3dPresetsScripts.test.ts`（6 tests PASS）
     - 画像高度編集（上下左右クロップ・角丸・明度/コントラスト/彩度/色相/モノクロ・クロマキー・不透明度）とキーフレーム補間＆Undo/Redo
     - 動画タイムライン同期演算（`computeVideoSampleTime`：`trimIn`/`trimOut`・ループ・再生速度・クリップ開始位置）および MP4 `mvhd` 尺解析インポート
     - `.glb` 3D モデルインポート、3D 変形・ライティング（環境光／指向性ライト色・強度・方位/仰角）キーフレーム補間、全体カリング非適用＆3D AABB レイピッキング検証
     - JSON プリセット共有（`glass` / `easing` / `animation` / `bundle`）の Zod 検証・シリアライズ／インポート・別プロジェクトへの適用検証
     - `@slivie-script` メタデータ全5種コントロール（`slider` / `number` / `checkbox` / `color` / `select`）パース、`resources/sample_scripts/` 全3種検証、決定論的サンドボックス実行・危険グローバル遮断・スクリプトパラメータのキーフレーム評価検証
     - **全9オブジェクト種別**（`shape` / `container` / `text` / `math` / `code` / `chart` / `image` / `video` / `model3d`［`.glb`＋外部 `.bin` 付き `.gltf`］）＋プリセット＋外部スクリプトの `.slv`（Media Offline 検出＆一括再リンク含む）および `.slvz`（`assets/`・`.gltf` 付随 `.bin`・`scripts/` 同梱＆元ファイル削除後完全復元）往復検証

### 1.3 実アプリ起動・WebGL2 GPU ピクセル検証 E2E テスト（Playwright Electron）
- **実行コマンド**：`npm run test:e2e`（Electron GUI 起動のためサンドボックス外で実行）
- **結果**：**16 E2E シナリオ 全件 PASS（Phase 1〜4A デグレゼロ）**
  - `tests/e2e/phase1WorkspaceAndWebGL.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase2TimelineAndAudio.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase3SpaceCameraHudAndViews.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase4aVectorTextMathCodeCharts.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase4bMedia3dPresetsScripts.spec.ts`（4 E2E シナリオ PASS）
    1. **画像高度編集＆クロマキー GPU ピクセル検証**：緑／赤 2 分割 PNG のクロマキー透過（青キャンバス透過露出）、色相 `+120°`（赤→緑回転）、モノクロ `100%`、左クロップ `49%`＋角丸 `120px`、不透明度 `50%`、キーフレームボタン結線を実 GPU ピクセルで検証
    2. **実 WebM 動画インポート＆タイムライン同期 GPU ピクセル検証**：Chromium `MediaRecorder` で赤→シアン 2 区間 WebM を生成し、`slivie-media://` `Range` ストリーミング経由でリアルタイム WebGL2 テクスチャ描画、`trimIn = 1.1s` 即時シーク、ループ／ミュート／音量／再生速度 `2x`／角丸 `90px` 切り抜きを実 GPU ピクセルで検証
    3. **`.glb` 3D モデル WebGL2 描画・ライティング＆統合パイプライン検証**：バイナリ `.glb` キューブの `GLTFLoader` 解析＆ネイティブ WebGL2 描画、前面指向性ライト（赤）→背面方位 `180°` での陰影変化の GPU ピクセル検証、方位キーフレーム、3軸回転、手前 Liquid Glass カード重畳、Free 3D View 描画を検証
    4. **JSON プリセット共有＆レベル2外部スクリプト自動UI生成・動作検証**：Glass・Easing・Animation バンドル JSON のディスク書き出し→新規プロジェクトへのインポート＆適用、左ペイン Scripts タブからの標準サンプルスクリプト適用と全5種 UI コントロール（`slider` / `number` / `checkbox` / `color` / `select`）の自動生成確認、外部 `.slv.js` インポート適用、決定論的評価＆GPU ピクセル・Undo 動作を検証

---

## 2. Phase 4（4A・4B 統合）で作成・更新した主要ファイル・モジュール

| パス | 役割・エントリーポイント |
|---|---|
| `src/renderer/engine/vector/VectorEngine.ts` / `VectorShapeRasterizer.ts` | **Phase 4A ベクター幾何演算＆マスクラスタライザ**。ベジェ頂点・ハンドル編集、Paper.js ヘッドレスによる図形結合全5種（`unite` / `subtract` / `intersect` / `exclude` / `fragment`）、弧長ベースの線描画トリミング（`trimStart`/`trimEnd`/`trimOffset`）、頂点パスモーフィング、RGBA マスク（R=塗り, G=SDF, B=トリム線）生成 |
| `src/renderer/engine/webgl/ProceduralTextureCache.ts` & `renderers/`（`TextRenderer.ts` / `MathLatexRenderer.ts` / `CodeBlockRenderer.ts` / `prismInit.ts` / `ChartRenderer.ts`） | **Phase 4A 表現オブジェクト描画器群**。1文字アニメーション・タイピング・カウントアップ・文字列補間・特定行ハイライト対応テキスト、完全オフライン MathJax `tex-svg` ベクター数式、Prism 構文ハイライト＆テーマ・行ハイライト対応コードブロック、全9種ベクターグラフ（縦棒・横棒・積み上げ・100%積み上げ・折れ線・円・帯・箱ひげ図・散布図）＋要素別アニメーション |
| `src/renderer/engine/webgl/shaders/LiquidGlassShader.ts` | **画像高度編集シェーダー拡張**。Rodrigues 回転による色相シフト（`u_imageHueRad`）、特定色透過クロマキー（`u_chromaKeyEnabled` / `u_chromaKeyColor` / `u_chromaKeyTolerance`）、上下左右クロップ＆色調補正（明度・コントラスト・彩度・モノクロ）および動画テクスチャ角丸クリッピング統合 |
| `src/shared/math/mediaTiming.ts` & `src/renderer/engine/webgl/VideoTextureManager.ts` | **動画タイムライン同期エンジン**。`computeVideoSampleTime` による `trimIn`/`trimOut`・ループ・再生速度の決定論的フレーム時刻計算と、HTMLVideoElement デコーダ↔WebGL2 テクスチャリアルタイムアップロード・トラック Mute/Solo 連動・非アクティブ時自動停止管理 |
| `src/renderer/engine/webgl/shaders/Model3DShader.ts` & `src/renderer/engine/webgl/Model3DRenderer.ts` | **`.glb`/`.gltf` 3D モデル描画エンジン**。Three.js `GLTFLoader` によるジオメトリ・マテリアル・テクスチャ抽出と単位立方体正規化、`WebGL2Compositor` 同一コンテキスト・同一 `viewProjMat`/`worldMat`/`DEPTH24_STENCIL8` 上でのネイティブ WebGL2 描画（環境光＋指向性ライトの色・強度・方位/仰角対応、HUD・ステンシル `Clip Content`・Liquid Glass・Free View 完全統合） |
| `src/shared/schema/presets.ts` | **JSON プリセット共有基盤（`SPEC.md` §6.3）**。Liquid Glass（`MaterialPreset`）・イージング（`EasingPreset`）・アニメーションクリップ構成（`AnimationClipPreset`）・バンドルの Zod スキーマ定義、シリアライザ／バリデータ、プリセットからのクリップ生成 |
| `src/shared/script/scriptEngine.ts` & `builtinSampleScripts.ts` & `resources/sample_scripts/` | **レベル2外部スクリプト拡張システム（`SPEC.md` §6.3 / `PLAN` §4.3）**。`@slivie-script` メタデータ全5種（`slider` / `number` / `checkbox` / `color` / `select`）パーサ、危険グローバル遮断＆フレーム決定論的 PRNG 付きサンドボックス実行器、標準サンプル3本（`floating_glow_wave.slv.js` / `orbital_3d_spin.slv.js` / `kinetic_pulse_tint.slv.js`） |
| `src/main/index.ts` / `projectIO.ts` / `src/preload/index.ts` / `src/shared/ipc/channels.ts` | **Main I/O & IPC 拡張**。`slivie-media://` の HTTP `Range` (`206 Partial Content`) ストリーミング＆`.gltf` 外部相対参照ディレクトリ（`slivie-media://dir/...`）対応、MP4 `mvhd` 尺解析、`.slvz` への動画・3D モデル（`.gltf` 付随 `.bin`/テクスチャ含む）・`scripts/` 同梱、JSON プリセット入出力＆スクリプト読込／サンプル列挙 IPC |
| `src/renderer/engine/evaluator/TimelineEvaluator.ts` & `src/renderer/store/projectStore.ts` | **後段スクリプトフック＆全プロパティキーフレーム統合**。画像クロップ／色調／色相／クロマキー、動画速度／音量、3D モデルライティング、および外部スクリプトパラメータ（`scriptEffects.<effectId>.params.<key>`）のキーフレーム評価と、毎フレーム後段での決定論的スクリプト実行フック＋Undo/Redo 対応コマンド群 |
| `src/renderer/components/viewport/VectorVertexOverlay.tsx`, `src/renderer/components/inspector/Phase4AInspectorSections.tsx` & `Phase4BInspectorSections.tsx`, `InspectorPane.tsx`, `LeftPane.tsx`, `BezierGraphEditor.tsx` | **Phase 4 UI 群**。オンキャンバス頂点・ハンドル編集、テキスト・数式・コード・グラフ（ミニ表エディタ付き）、画像高度編集、動画、3D モデルライティング、および `@slivie-script` 自動パラメータ UI 生成インスペクタ。左ペインの Presets（JSON 入出力）＆Scripts（サンプル／外部スクリプト読込適用）タブ |

---

## 3. 実装上採用した重要な設計判断・制約・注意点

1. **デフォルトカメラ FOV の 2D 厳密一致と `mathjax-full` バンドル対応（Phase 4A 修正事項）**
   - デフォルトカメラ FOV を厳密式 `2 * atan((H / 2) / 1000) = 56.738092586557165°` に統一し、`Z = 0` 上のオブジェクトが 1:1 ピクセル精度で描画されるように維持している。
   - `electron.vite.config.ts` に `define: { PACKAGE_VERSION: JSON.stringify(mathjaxVersion) }` を設定し、サンドボックス化レンダラー環境での `mathjax-full` オフライン動作を保証している。
2. **ネイティブ WebGL2 コンテキスト統合による 3D モデル描画と 3D AABB ピッキング**
   - `Model3DRenderer` は別コンテキストの `THREE.WebGLRenderer` を使わず、`GLTFLoader` でパースしたメッシュ群を `WebGL2Compositor` 自身の `accumFbo`（`DEPTH24_STENCIL8`）へ直接描画する。これによりカメラ行列・Free View・HUD・ステンシル `Clip Content`・手前 Liquid Glass 屈折との完全な一致および低 VRAM 消費を両立した。
   - `resolveWorldDrawOrder` で `model3d` は全体背面カリングをバイパスしてメッシュ単位 `gl.CULL_FACE` に委譲し、`hitTestObject3DRay` では 3D ローカル AABB 交差判定を行うことで `ry = 90°` 等の側面角度でも確実に選択できる。
3. **`slivie-media://` の HTTP `Range` (`206`) ストリーミング＆ `.gltf` 外部参照解決**
   - Chromium `<video>` の正確なシークおよび大ファイル再生のため、`slivie-media://local?path=...` は Node `fs.createReadStream` による `206 Partial Content` / `Accept-Ranges: bytes` 応答を実装した。
   - 外部 `.bin` やテクスチャを相対参照する `.gltf` 向けに `slivie-media://dir/<base64url-dir>/<relPath>` を併用し、`.slvz` パッケージ保存時は依存ファイル群も `assets/<id>_gltf/` 配下へ自動同梱する。
4. **決定論的スクリプトサンドボックス（`scriptEngine.ts`）**
   - 危険なホストグローバル群（`window`, `document`, `process`, `require`, `slivieApi`, `globalThis`, `Function` 等）のシャドーイング＋静的禁止パターン検査（`eval`, `constructor`, `__proto__`, `prototype`, `import(`）に加え、フレーム＆オブジェクト ID シードの決定論的 PRNG を `Math.random` および `ctx.random` に注入している。
   - Strict Mode で予約語となる `eval` はパラメータリストに含めず静的検査で完全遮断する設計とした。
5. **テスト実行環境の注意**
   - **Playwright Electron E2E テスト（`npm run test:e2e`）は Electron GUI ウィンドウを起動するため、サンドボックス外で実行する必要がある**（サンドボックス内では `Process failed to launch!` で終了する）。
   - 本番レンダラーバンドルは約 5.8 MB（MathJax・Paper.js・Prism・Three.js 同梱）。Phase 5 以降で起動速度最適化が必要になれば動的 import 分割を検討可能。

---

## 4. 未解決の課題・既知のバグ・Phase 5 への申し送り事項

- **既知のバグ・未解決エラー**：Phase 1 〜 Phase 4 スコープにおいて未解決のバグ・型エラー・テスト失敗は **0件**。
- **Phase 5（プレゼン実行モード）への申し送り事項**：
  1. **デュアルモニター出力と発表者ツール（`SPEC.md` §7.1）**：
     - `src/main/windowManager.ts` に既存のフローティングウィンドウ管理（`BroadcastChannel` + IPC 同期）基盤がある。これを拡張し、`screen.getAllDisplays()` を用いた **発表用モニターへのフルスクリーン投影ウィンドウ（`audience`）** と **操作用モニターへの発表者ツールウィンドウ（`presenter`）** の自動起動・シングルモニター時フォールバック＋切替 UI を実装すること。
     - 発表者ツールには「現在の投影リアルタイムプレビュー」「**次の AP 到達状態プレビュー**（同一 `WebGL2Compositor`＋`evaluateProjectAtTime` で次の AP 時刻をレンダリング）」「経過タイマー（ON/OFF・リセット）」「タイムラインシークバー」を実装すること。
  2. **本番インタラクションステートマシン＆音声速度ポリシー（`SPEC.md` §7.2）**：
     - 既存の `TimelineEvaluator.ts`（AP 待機ループ方式①・②＋ワープゼロ動的収束）および `WebAudioEngine.ts`（`playOnFastForward` / `playOnReverse` スキーマ定義済み）を拡張し、以下を完全実装すること：
       - **次へ（左クリック / `→` / `Enter`）**：待機中→AP 解除通常再生（1x）、再生中1回目→**早回し再生（既定4倍速 `fastForwardMultiplier`）**、早回し中2回目→**次の AP 到達状態へ瞬間スキップ**。
       - **戻る（`←` / `Backspace`）**：1つ前の AP 到達状態まで **早回し逆再生**（連打でさらに前の AP へスキップ）。
       - **`Space` 一時停止／再開**（映像・動画・Web Audio すべて同期停止／再開）、**`B` ブラックアウト切替**、投影画面上の **発光レーザーポインター**（キー／発表者ツールからトグル）。
       - 早回し時＝音声あり（既定）／逆再生時＝無音（既定）およびオーディオクリップ／AP 単位の個別 ON/OFF オーバーライド。
     - 動画オブジェクト（`VideoTextureManager.ts`）もプレゼン中の早回し・一時停止・逆再生シーク・ブラックアウトに同期させること。

---

## 5. 次に着手すべきフェーズ（Phase 5）の開始手順

次チャットで Phase 5 を開始する際は、以下の手順で着手すること：

1. **仕様・進捗・セーブポイントの確認**
   - `SPEC.md`（特に §7「プレゼン実行モード（スライドショー）仕様」）、`IMPLEMENTATION_PLAN.md`（§2.1、§5 Phase 5）、および本 `PROGRESS.md` を読み込む。
   - `git status` および `git tag` で `phase-4-done` セーブポイント上にいることを確認し、`npm run build && npm run test:unit` がクリーンに PASS することを確認する。
2. **Phase 5 実装タスク（`IMPLEMENTATION_PLAN.md` §5 Phase 5 準拠）**
   - `windowManager.ts` / `channels.ts` / `preload/index.ts` / `App.tsx` に `audience`（投影フルスクリーン）＆ `presenter`（発表者ツール）ウィンドウ管理とプレゼン開始／終了制御を実装。
   - 本番入力ステートマシン（通常再生 1x → 早回し 4x → 次 AP 瞬間スキップ、早回し逆再生＆連打スキップ、`Space` 一時停止、`B` ブラックアウト、レーザーポインター、早回し／逆再生音声ポリシー制御）を実装。
   - 発表者ツール UI（現在画面プレビュー、次 AP 到達状態プレビュー、経過タイマー、シークバー、操作ボタン、ブラックアウト／レーザートグル）を実装。
3. **Phase 5 完了ゲートの検証とセーブポイント作成**
   - 本番ステートマシン全遷移・音声ポリシー・マルチウィンドウ投影＆発表者ツール・ブラックアウト・レーザーポインターを網羅する単体＆Playwright Electron E2E テスト（および既存 Phase 1〜4 全テストのデグレゼロ確認）がすべて PASS したことを確認後、`PROGRESS.md` を更新し `git tag phase-5-done` を作成する。
