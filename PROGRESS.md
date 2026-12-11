# Slivie 開発進捗・引き継ぎ記録（PROGRESS.md）

最終更新フェーズ：**Phase 3 完了**（Git Tag: `phase-3-done`）

---

## 1. 完了済みフェーズ（Phase 1 〜 Phase 3）のビルド／テスト結果

### 1.1 型チェック・本番バンドルビルド
- **実行コマンド**：`npm run build`（内部で `tsc --noEmit && electron-vite build` を実行）
- **結果**：**PASS（Exit Code 0 / 型エラー 0件 / 警告 0件）**
  - `out/main/index.js`（Electron Main プロセス：`.slv`/`.slvz` I/O・WAV 尺自動解析・別ウィンドウ切り離し＆デュアルビュー独立ウィンドウ `viewport-free` 管理）
  - `out/preload/index.js`（contextBridge セキュア Preload ブリッジ）
  - `out/renderer/index.html` およびアセット群（React 19 + 3D透視投影・同一Z平面裏面自動反転・全9種カメラトランジション・HUD固定描画パス対応 WebGL2 マルチパスコンポジタ + ハイブリッド補間・AP待機ループ評価器 + Web Audio エンジン）

### 1.2 単体・結合・静的品質ゲートテスト（Vitest）
- **実行コマンド**：`npm run test:unit`
- **結果**：**6 Test Files / 26 Tests 全件 PASS**
  1. `tests/unit/codeQualityGate.test.ts`（4 tests PASS）
     - `src/` 配下全 TypeScript / TSX ファイルに対する `TODO`・`FIXME` 残存ゼロ検査
     - 空イベントハンドラ（`() => {}` 等のモック／ダミー実装）残存ゼロ検査
     - 内蔵 Liquid Glass 標準プリセット（`resources/presets/builtin_glass_presets.json` 全4種）の Zod スキーマ整合性検証
  2. `tests/unit/schemaAndGeometry.test.ts`（5 tests PASS）
     - `.slv` プロジェクト初期値（`1920×1080` / `60fps` / `schemaVersion: "1.0.0"`）および Zod バリデーション
     - 親子コンテナ階層における 2D/3D ワールド変換行列伝播・ワールド深度 `Z` 合成・ヒットテスト
     - スマートスナップおよび `Alt` 押下時の一時スナップ無効化検証、秒表記（`00:01.50`）⇔ フレーム表記（`00:01:30`）変換検証
  3. `tests/unit/storeUndoRedo.test.ts`（3 tests PASS）
     - Zustand + Immer `produceWithPatches` による Undo / Redo、連続スクラブ・ドラッグのトランザクション統合
     - コンテナ親子付け時のワールド座標維持・循環参照防止・サブツリー削除＆復元、Liquid Glass マイプリセット再利用
  4. `tests/unit/projectIOAndRelink.test.ts`（2 tests PASS）
     - `.slv` 保存/読込、Media Offline 検出、フォルダ一括再リンク＆個別ファイル再リンク
     - `.slvz` パッケージ保存＆自己完結読込、および `SPEC.md` §1.3 一方向変換制約（`.slvz` → `.slv` 逆展開拒否）検証
  5. `tests/unit/phase2HybridTimelineAndAudio.test.ts`（7 tests PASS）
     - ベジェ曲線ソルバー・イージングプリセット・周期波形関数、`To`＋`By`（加算／乗算／波形）重ね掛け補間、多対多＋Stagger、AP 待機ループ方式①・方式②のワープゼロ連続性、フォルダトラック継承、APスナップ編集、WAV PCM デコード＆波形／Mute・Solo 検証
  6. `tests/unit/phase3SpaceCameraAndHud.test.ts`（5 tests PASS）
     - デフォルトカメラ（`Z=1000, fov=53.13010235°`）での 2D 厳密一致・3D 透視遠近スケール（`Z=+500` で 2 倍、`Z=-1000` で 0.5 倍）・HUD 直交投影・3D レイ逆投影と平面交差の往復精度検証
     - Z 距離深度ソート、斜め前方カメラでも破綻しない同一平面クラスタリング、**裏面回り込み（$s = (\mathbf{p}_{\text{cam}} - \mathbf{p}_{\text{obj}}) \cdot \mathbf{n}_w < 0$）時の `autoFlipCoplanarOrder` ON/OFF 描画順制御**、および `backfaceMode`（`mirror` / `cull`）と 3D レイヒットテストのカリング整合性検証
     - トラック単位（`spaceOverride`）・フォルダトラック継承・親コンテナ継承・オブジェクト単位の **HUD / World 空間解決** 検証
     - 複数カメラ間のクリップ境界切替と **全9種カメラトランジション**（`cut` / `spatial3d` / `crossfade` / `slide` / `push` / `wipe` / `zoomBlur` / `dipToBlack` / `dipToWhite`）の評価精度検証
     - カメラ CRUD（追加・トランザクション統合 Undo/Redo・複製・削除時の `CameraClip` フォールバック再割当・最後の1台保護）、フリービューオービットカメラ構築、3D フラスタム線分生成検証

### 1.3 実アプリ起動・マルチウィンドウ・WebGL2・3D空間／カメラ／HUD・タイムライン E2E テスト（Playwright Electron）
- **実行コマンド**：`npm run test:e2e`
- **結果**：**9 E2E シナリオ 全件 PASS（Phase 1・Phase 2 デグレゼロ）**
  - `tests/e2e/phase1WorkspaceAndWebGL.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase2TimelineAndAudio.spec.ts`（3 E2E シナリオ PASS）
  - `tests/e2e/phase3SpaceCameraHudAndViews.spec.ts`（3 E2E シナリオ PASS）
    1. **同一Z平面の裏面覗き込み自動反転＆カリング／鏡像ミラー GPU ピクセル検証**：表面カメラ（`Z=+1000`）で Track 1（赤）が手前 → 裏面カメラ（`Z=-1000, Ry=180°`）で Track 2（青）へ自動反転 → `autoFlipCoplanarOrder` OFF で赤固定復帰 → `backfaceMode: 'cull'` で裏面非表示化（カリング統計＋赤露出）→ 異なる Z 深度（`Z=-220`）の距離優先ソート → オフセンター図形の左右鏡像反転ピクセル検証
    2. **全9種カメラトランジション＋トラック／オブジェクト HUD 固定 GPU ピクセル検証**：赤／青 2 分割カメラ1 と 緑カメラ2 間で `cut`・`spatial3d`・`crossfade`・`slide`・`push`（青領域の左押し出しで `slide` との差異を実ピクセル証明）・`wipe`・`zoomBlur`・`dipToBlack`・`dipToWhite` の全9種を実 GPU 描画検証し、ブラックアウト／ホワイトアウト中およびカメラ大移動中もトラック HUD（黄）とオブジェクト HUD（シアン）が画面固定維持されることを確認
    3. **通常2D `Z=0` 平面ロック・3Dギズモ・ビューポート3モード（カメラ／フリー／デュアル＋別ウィンドウ）検証**：通常ドラッグ時の `Z=0` 厳密ロック、3D ギズモ（Z 軸・Ry 回転＋単一 Undo・ユニフォームスケールハンドル）、フリービューでのオービットドラッグ／背面プリセット／カメラフラスタムラベル選択、デュアルビュー左右2画面同時レンダリング、および別ウィンドウ（`floating-window-viewport-free`）切り離し＆再ドッキング同期を実アプリで検証

---

## 2. Phase 3 で作成・更新した主要ファイル・モジュールの役割とエントリーポイント

| パス | 役割・エントリーポイント |
|---|---|
| `src/shared/math/math3d.ts` | **Phase 3 中核の純粋 3D 数学＆同一平面リゾルバ**。列優先 4×4 行列（`Mat4`）・透視投影（`mat4Perspective`）・HUD 直交投影（`mat4OrthoCanvas`）・3D 階層ワールド行列（`computeWorldMat4`）・カメラ基底行列（`computeCameraMatrices`）・オービットカメラ生成（`buildOrbitCameraNode`）・カメラ補間（`interpolateCameraNodes`）・3D フラスタム線分生成（`buildCameraFrustumLineSegments`）・3D レイ逆投影＆ヒットテスト（`hitTestObject3DRay`）・HUD 空間解決（`resolveEffectiveObjectSpace`）・深度＆同一平面表裏自動反転ソート（`resolveWorldDrawOrder`） |
| `src/renderer/engine/webgl/shaders/CameraTransitionShader.ts` | **全マルチパス FBO カメラトランジション GLSL 300 es シェーダー**（`crossfade` / `slide` / `push` / `wipe` / `zoomBlur` / `dipToBlack` / `dipToWhite`、4方向指定対応）および Free View 用 **3D ワイヤーフレームラインシェーダー**（`LINE_3D_VERT_GLSL` / `LINE_3D_FRAG_GLSL`） |
| `src/renderer/engine/webgl/shaders/LiquidGlassShader.ts` | 2D アフィン投影から **3D MVP 行列（`u_mvpMat`）＋3D ビュー空間法線変換（`u_viewModelDirMat`）＋`fwidth` 適応アンチエイリアス** へ拡張。3D 傾き・遠近・裏面視点下でも Liquid Glass のベベル屈折・エッジハイライト・ステンシルクリッピングが破綻なく動作 |
| `src/renderer/engine/webgl/Compositor.ts` | **3D 透視ワールドパス → マルチパス FBO トランジション合成 → Free View 3D ヘルパー（グリッド・キャンバス枠・XYZ 軸・全カメラフラスタム＆飛行軌道）→ HUD スクリーン空間固定パス** の統合パイプライン。`transitionFromFbo` / `transitionToFbo` の遅延確保、カメラ別 Liquid Glass 屈折、描画統計 `getLastDrawStats()` を実装 |
| `src/renderer/engine/evaluator/TimelineEvaluator.ts` | `evaluateCameraStateAtTime` を追加し、`EvaluatedSceneSnapshot` に `cameraEvaluation`（補間済み `resolvedCamera`・`transition`）・`activeTrackIdByObjId`・`effectiveSpaceByObjId` を統合。`ANIMATABLE_PROPERTIES` に `transform.scaleZ` を追加 |
| `src/renderer/components/viewport/Gizmo3DOverlay.tsx` | **投影型 3D 操作ギズモ**。3軸移動矢印（X/Y/Z）、3軸回転リング（Rx/Ry/Rz）、X/Y/ユニフォームスケールハンドル、および Z/Rx/Ry/Rz 数値ピルドラッグをカメラビュー／フリービュー共通で提供（AP スナップ自動キーフレーム・1ステップ Undo 対応） |
| `src/renderer/components/viewport/FreeViewViewport.tsx` | **独立 WebGL2 フリー3Dビュー**。ドラッグオービット・Shift/中ボタンドラッグパン・ホイールドリー、3/4・Front・Back・Top プリセット、HUD オーバーレイ切替、全カメラのクリック可能投影ラベル、3D レイピッキング、別ウィンドウ切り離し／再ドッキング対応 |
| `src/renderer/components/viewport/ViewportPane.tsx` | **ビューポート3モード統合**（Camera / Free 3D / Dual 左右分割＋ドラッグ境界リサイズ＋別ウィンドウ切替）、通常 2D 時の `Z = objWorldZ` 平面ロックドラッグ、HUD 優先＋3D レイピッキング、投影 3D ギズモ表示 |
| `src/renderer/components/toolbar/TopToolbar.tsx` / `LeftPane.tsx` / `InspectorPane.tsx` / `TimelinePane.tsx` / `App.tsx` | ビューポート3モード切替＆別ウィンドウ起動ボタン、アウトライナーの Cameras 管理セクション、カメラ3D姿勢＆プリセットインスペクタ（単独＆カメラクリップ内埋込）、オブジェクト3D裏面設定（`mirror`/`cull`・`autoFlipCoplanarOrder`・`Scale Z`）、タイムライントラック単位 `spaceOverride`（Auto/3D/HUD）UI、および別ウィンドウ `viewport-free` ルーティング |
| `src/renderer/store/projectStore.ts` / `uiStore.ts` / `windowSync.ts` / `src/main/windowManager.ts` / `src/shared/ipc/channels.ts` | カメラ CRUD コマンド（`updateCameraNode` / `deleteCameraNode` / `duplicateCameraNode`）、`viewportMode` / `freeViewCamera` / `selectedCameraId` 状態管理、および `viewport-free` 独立 Electron ウィンドウと `BroadcastChannel` 同期 |

---

## 3. 実装上採用した重要な設計判断・制約・データ構造の注意点

1. **右手系 3D GL ワールド座標と既存 2D キャンバスの厳密互換**
   - 論理キャンバス座標 `(x, y, z)`（X 右・Y 下・Z 手前）を右手系 GL ワールド座標 `(X = x, Y = -y, Z = z)` に写像し、デフォルトカメラ `(x = W/2, y = H/2, z = 1000, fov = 2·atan((H/2)/1000))` において `Z = 0` 上の全頂点が Phase 1・Phase 2 の 2D 投影と float32 精度（$< 10^{-3}\text{ px}$）で完全一致する設計とした。
   - オブジェクトのローカル行列は `T(x, -y, z) · Rz(-rz) · Ry(ry) · Rx(rx) · S(sx, sy, sz) · T(anchorOffset)` であり、親子コンテナ階層（`M_world = M_parent · M_local`）の 3D 回転・ステンシルクリッピングも単一パイプラインで整合する。
2. **同一平面クラスタリングと裏面覗き込み自動反転（`SPEC.md` §4.2）**
   - オブジェクトをまず法線 $\mathbf{n}_w$ と平面オフセット $d = \mathbf{n}_w \cdot \mathbf{p}$ の許容誤差内で同一平面クラスタへ分類し、異なる平行平面間はカメラからの法線垂直距離 $|s|$ で厳密比較することで、カメラが斜め横に回り込んでも同一平面上のオブジェクトが水平パララックスで前後破綻しない設計とした。
   - 同一平面クラスタ内ではタイムライントラック順＋生成順を正規化標高 $e_i \in (0, 1)$ として扱い、$s = (\mathbf{p}_{\text{cam}} - \mathbf{p}_{\text{obj}}) \cdot \mathbf{n}_w < 0$ かつ `autoFlipCoplanarOrder === true` のオブジェクトはスコアを $-e_i$ へ符号反転する全順序スコアを採用した。これにより `autoFlipCoplanarOrder` の ON/OFF が混在してもソート推移律が常に成立する。
3. **HUD スクリーン空間固定パスの実行順序と Liquid Glass 合成**
   - `Compositor.renderFrame` は **① ワールド 3D パス（＋マルチパス FBO カメラトランジション合成）→ ② HUD 直交投影パス** の順で同一 `accumFbo` に合成する。これによりカメラの 3D 移動・回転・ズーム・ブラックアウト／ホワイトアウト中も HUD が 100% 画面固定され、さらに HUD に Liquid Glass を設定した場合は背後を流れる 3D ワールド映像をリアルタイムにぼかし屈折できる。
4. **マルチパス FBO の遅延確保と通常2D時の `Z` ロック**
   - `transitionFromFbo` / `transitionToFbo` はマルチパストランジション実行時のみ遅延確保し、通常描画時の VRAM 消費を抑えた。
   - 2D 通常モード（`gizmo3dEnabled === false`）でのキャンバスドラッグは、ポインタレイをオブジェクトの現在 Z 平面（`Z = objWorldZ`）へ交差投影して `x, y` のみを更新するため、3D カメラが傾いていても `Z`・`Rx`・`Ry` を誤操作しない。

---

## 4. 未解決の課題・既知のバグ・次フェーズへの申し送り事項

- **既知のバグ・未解決エラー**：Phase 3 スコープにおいて未解決のバグ・型エラー・テスト失敗は **0件**。
- **Phase 4 への申し送り事項**：
  1. **全オブジェクト種別の本実装と WebGL2 統合**：
     - 現在の `Compositor.ts` は `shape`（基本プリミティブ SDF）・`container`・`image` の描画に対応しており、`project.ts` のスキーマには `text`・`math`・`code`・`chart`・`video`・`model3d` およびカスタムベジェパス（`bezierPath` / `morphTargetPath`）の型定義が既に整備されている。
     - Phase 4 では、カスタムベジェ頂点編集・図形の結合全5種（Paper.js ヘッドレス幾何演算）・線描画トリミング・頂点パスモーフィング、テキスト（1文字アニメーション・タイピング・カウントアップ・特定行ハイライト）、LaTeX 数式（オフライン MathJax `tex-svg`）、コードブロック（シンタックスハイライト・行番号・テーマ・特定行ハイライト）、グラフ全9種（ミニ表エディタ＋要素別アニメーション）、動画（MP4/WebM テクスチャ同期）、3D モデル（`.glb`/`.gltf` Three.js ローダー／WebGL2 パス統合）を本実装し、すべて現行の 3D 透視カメラ・Liquid Glass 背景・HUD・ステンシル `Clip Content` パイプライン上で統一描画できるようにすること。
  2. **JSON プリセット共有と外部スクリプト拡張（レベル2）**：
     - イージング／Liquid Glass／アニメーション構成の JSON エクスポート・インポート、および `@slivie-script` メタデータ宣言パーサからのインスペクタ専用 UI 自動生成・サンドボックス毎フレーム評価（`TimelineEvaluator.ts` 後段フック）＋サンプルスクリプト同梱（`resources/sample_scripts/`）を実装すること。

---

## 5. 次に着手すべきフェーズ（Phase 4）の開始手順

次チャットで Phase 4 を開始する際は、以下の手順で着手すること：

1. **仕様・進捗の確認**
   - `SPEC.md`（特に §6「対応オブジェクト種別・表現機能・拡張性」）、`IMPLEMENTATION_PLAN.md`（§1、§4.1・§4.3、および §5 Phase 4）、および本 `PROGRESS.md` を読み込む。
   - `git status` および `git tag` で `phase-3-done` セーブポイント上にいることを確認し、`npm run build && npm run test:unit` がクリーンに PASS することを確認する。
2. **Phase 4 実装タスク（`IMPLEMENTATION_PLAN.md` §5 Phase 4 準拠）**
   - 必要ライブラリ（`paper`, `mathjax-full` 等、完全オフライン動作可能なもの）の導入とベクター演算モジュール（頂点編集・図形の結合全5種・線トリミング・パスモーフィング）の実装
   - 全オブジェクト種別（カスタム図形・テキスト・LaTeX 数式・コードブロック・グラフ全9種＆ミニ表エディタ・画像色調/クロマキー/トリミング・動画・`.glb`/`.gltf` 3D モデル）の生成 UI・インスペクタ・WebGL2 描画器およびキーフレーム連携の本実装
   - JSON プリセット共有（イージング／Liquid Glass／アニメーション構成）と外部拡張スクリプトシステム（`@slivie-script` パーサ・サンドボックス実行器・インスペクタ自動 UI 生成・サンプルスクリプト同梱）の実装
3. **Phase 4 完了ゲートの検証とセーブポイント作成**
   - 全オブジェクト種別の作成・キーフレーム・Undo/Redo・`.slv`/`.slvz` 往復テスト、図形結合／モーフィング／スクリプト自動 UI 生成テスト、および既存 Phase 1〜3 全テストの PASS を確認後、`PROGRESS.md` を更新し `git tag phase-4-done` を作成する。

---

# Phase 4A 完了報告（ベクター演算・テキスト・数式・コード・グラフ）

**ステータス**：完了（`phase-4a-done` タグ）。`npm run build` / `npm run test:unit`（7 ファイル・32 テスト）/ `npm run test:e2e`（Phase 1〜4A 全 12 シナリオ）すべて PASS。

## 新規・主要モジュール
- `src/renderer/engine/vector/VectorEngine.ts`：ベジェ頂点編集、Paper.js ヘッドレスによる図形結合全5種（unite / subtract / intersect / exclude / fragment）、弧長ベースの線トリミング（`trimStart` / `trimEnd` / `trimOffset`）、頂点パスモーフィング、`resolveShapeBezierPath`。
- `src/renderer/engine/vector/VectorShapeRasterizer.ts`：カスタム／モーフ／トリム線を RGBA マスク（R=塗り, G=SDF, B=トリム線）へラスタライズ。
- `src/renderer/engine/webgl/ProceduralTextureCache.ts`：ベクターマスクおよびテキスト／数式／コード／グラフのオーバーレイテクスチャ GPU キャッシュ。
- `src/renderer/engine/webgl/renderers/`：`TextRenderer`（1文字アニメ・タイピング・カウントアップ・行ハイライト）、`MathLatexRenderer`（オフライン MathJax）、`CodeBlockRenderer`（Prism、`prismInit.ts`）、`ChartRenderer`（全9種）。
- UI：`VectorVertexOverlay.tsx`（オンキャンバス頂点／ハンドル編集）、`Phase4AInspectorSections.tsx`（テキスト・数式・コード・グラフ用インスペクタとミニ表エディタ）。
- スキーマ拡張：`src/shared/schema/project.ts`（text / math / code / chart、トリム線、モーフ関連）。
- テスト：`tests/unit/phase4aVectorTextMathCodeCharts.test.ts`、`tests/e2e/phase4aVectorTextMathCodeCharts.spec.ts`。

## 仕上げ時に修正した根本原因（2件）
1. **レンダラー起動時クラッシュ**（`ReferenceError: require is not defined`）：`mathjax-full` の `components/version.js` が `PACKAGE_VERSION` 未定義時に `eval("require")` へフォールバックするため。`electron.vite.config.ts` の renderer に `define: { PACKAGE_VERSION: <mathjax-full の version> }` を追加して解消。
2. **デフォルトカメラ FOV の不一致**：設計（`fov = 2·atan((H/2)/1000)`）に反し `53.13010235°`（= `2·atan(0.5)`）になっており、`Z=0` 上のオブジェクトが 1.08 倍に描画されていた。`56.738092586557165°` に修正（`projectStore.ts` と `project.ts` の2箇所）。これによりピクセル厳密一致（トリム線・パンチ穴の GPU ピクセル検証）が成立。

## Phase 4B への申し送り
- 残タスク：画像色調／クロマキー／トリミング、動画（MP4/WebM テクスチャ同期）、3D モデル（`.glb`/`.gltf`）、JSON プリセット共有、`@slivie-script` 外部スクリプト（パーサ・サンドボックス・インスペクタ自動 UI・`resources/sample_scripts/`）。
- **E2E は Electron GUI を起動するため、サンドボックス外で実行する必要がある**（サンドボックス内では `Process failed to launch!`）。
- 本番バンドルは約 5.2 MB（MathJax・Paper.js・Prism 同梱）。必要なら動的 import でコード分割を検討。
- 既知の未解決バグ：なし。
