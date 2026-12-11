# Slivie 開発進捗・引き継ぎ記録（PROGRESS.md）

最終更新フェーズ：**Phase 1 完了**（Git Tag: `phase-1-done`）

---

## 1. 完了済みフェーズ（Phase 1）のビルド／テスト結果

### 1.1 型チェック・本番バンドルビルド
- **実行コマンド**：`npm run build`（内部で `tsc --noEmit && electron-vite build` を実行）
- **結果**：**PASS（Exit Code 0 / 型エラー 0件 / 警告 0件）**
  - `out/main/index.js`（Electron Main プロセス）
  - `out/preload/index.js`（contextBridge セキュア Preload ブリッジ）
  - `out/renderer/index.html` およびアセット群（React 19 + WebGL2 マルチパス描画エンジン）

### 1.2 単体・結合・静的品質ゲートテスト（Vitest）
- **実行コマンド**：`npm run test:unit`
- **結果**：**4 Test Files / 14 Tests 全件 PASS**
  1. `tests/unit/codeQualityGate.test.ts`（4 tests PASS）
     - `src/` 配下全 TypeScript / TSX ファイルに対する `TODO`・`FIXME` 残存ゼロ検査
     - 空イベントハンドラ（`() => {}` 等のモック／ダミー実装）残存ゼロ検査
     - 内蔵 Liquid Glass 標準プリセット（`resources/presets/builtin_glass_presets.json` 全4種）の Zod スキーマ整合性検証
  2. `tests/unit/schemaAndGeometry.test.ts`（5 tests PASS）
     - `.slv` プロジェクト初期値（`1920×1080` / `60fps` / `schemaVersion: "1.0.0"`）および Zod バリデーション（正常系・異常系）
     - 親子コンテナ階層における 2D/3D ワールド変換行列伝播・ワールド深度 `Z` 合成・ヒットテスト
     - スマートスナップ（キャンバス中心・他オブジェクト端/中央・等間隔ガイド）および `Alt` 押下時の一時スナップ無効化検証
     - タイムライン時間表記の秒表記（`00:01.50`）⇔ フレーム表記（`00:01:30`）フォーマット変換検証
  3. `tests/unit/storeUndoRedo.test.ts`（3 tests PASS）
     - Zustand + Immer `produceWithPatches` によるオブジェクト生成・削除・プロパティ編集の Undo / Redo
     - 連続ドラッグ・数値スクラブ操作のトランザクション統合（`beginTransaction`〜`endTransaction` 間の複数更新を1ステップの Undo 履歴に集約）
     - コンテナへの親子付け（`reparentObject`）時の画面上ワールド座標維持・循環参照ブロック・親削除時のサブツリー＆クリップ連動削除と Undo 完全復元
     - Liquid Glass カスタム「マイプリセット」の保存と新規プロジェクトを跨いだ再利用
  4. `tests/unit/projectIOAndRelink.test.ts`（2 tests PASS）
     - PNG バイナリヘッダからの実寸解像度自動抽出、`.slv` 外部参照保存・読み込み
     - 元素材ファイル移動時の **Media Offline** 自動検出、フォルダ走査による一括再リンク（`relinkMissingAssetsInDirectory`）、個別ファイル再リンク（`relinkSingleAssetToFile`）
     - `.slvz`（ZIP パッケージ埋め込み型）への保存、元素材削除後の自己完結ロード検証、および **`SPEC.md` §1.3 に基づく `.slvz` → `.slv` 逆展開保存の拒否（一方向変換制約）** の検証

### 1.3 実アプリ起動・マルチウィンドウ・WebGL2 ピクセル描画 E2E テスト（Playwright Electron）
- **実行コマンド**：`npm run test:e2e`
- **結果**：**3 E2E シナリオ 全件 PASS**（`tests/e2e/phase1WorkspaceAndWebGL.spec.ts`）
  - 5ペインUI（上部ツールバー、左ペイン、中央ビューポート、右インスペクタ、下部タイムライン）起動・ダーク／ライトテーマ即時切替・ペイン折りたたみ＆展開・ペイン境界ドラッグリサイズ
  - インスペクタ等の **別ウィンドウへの切り離し（フローティング `BrowserWindow` 生成）**、`BroadcastChannel` による双方向リアルタイム同期、再ドッキング復帰、ウィンドウ跨ぎの `Ctrl+Z` Undo 検証
  - `Ctrl + ホイール` ビューポートズーム、DaVinci Resolve 方式の数値ボックス左右ドラッグスクラブ＆1ステップ Undo
  - WebGL2 内部 FBO ピクセル直接読み取り（`gl.readPixels`）による GPU 描画検証：
    - プレビュー品質切替（`Full`: `1920×1080` / `1/2`: `960×540` / `1/4`: `480×270`）に応じた内部 FBO 解像度スケーリング確認
    - 多層 Liquid Glass（ガラスレイヤーの上にさらにガラスレイヤーを重ねた際の多段 Dual-Kawase ブラー＆ベベル屈折合成）ピクセル検証
    - エフェクトバイパス ON / OFF 切替時のシェーダーバイパス出力比較検証
    - 親コンテナのステンシルバッファ `Clip Content` ON（はみ出し子要素のマスク切り抜き）⇔ OFF（はみ出し描画）ピクセル検証
    - 参照切れ時の Media Offline 検出とフォルダ一括再リンク E2E 検証

---

## 2. 作成した主要ファイル・モジュールの役割とエントリーポイント

| パス | 役割・エントリーポイント |
|---|---|
| `electron.vite.config.ts` | Electron Main / Preload / Renderer の Vite ビルド構成および `@shared`・`@renderer`・`@main` エイリアス定義 |
| `src/shared/schema/project.ts` | `.slv` / `.slvz` プロジェクト全体型定義（全9種 `SceneObject`、全4種 `TimelineClip`、`ActionPoint`、`MaterialSpec`、`GlassSpec`）、Zod バリデータ、初期ファクトリ関数群 |
| `src/shared/schema/presets.ts` | `resources/presets/builtin_glass_presets.json` の読み込みとプリセット適用・カスタムマイプリセット生成ロジック |
| `src/shared/math/geometry.ts` | 2D/3D アフィン変換行列、親子ワールド座標伝播、AABB・ヒットテスト、スマートスナップ（中心/端/等間隔/グリッド/ガイド）、時間フォーマット関数 |
| `src/shared/ipc/channels.ts` | Main ⇔ Preload ⇔ Renderer 間の型安全 IPC チャンネル定数と `SlivieBridgeAPI` インターフェース |
| `src/main/index.ts` | **Electron Main エントリーポイント**。カスタムプロトコル `slivie-media://` 登録、IPC ハンドラ登録、`WindowManager` 起動 |
| `src/main/projectIO.ts` | `.slv` 保存/読込、`.slvz` ZIP パッケージング/キャッシュ展開（`fflate` 使用）、画像ヘッダ寸法解析、Media Offline 判定・一括/個別再リンク、グローバルマイプリセット永続化 |
| `src/main/windowManager.ts` | メインワークスペースウィンドウおよび切り離しフローティングペイン（`?windowMode=floating&pane=...`）の生成・クローズ時自動再ドッキング通知 |
| `src/preload/index.ts` | **Electron Preload エントリーポイント**。`window.slivieApi` を `contextBridge` で公開 |
| `src/renderer/main.tsx` / `App.tsx` | **Renderer エントリーポイント**。通常5ペインワークスペースとフローティング切り離しウィンドウのルーティング、ペイン境界スプリッタ、グローバルショートカット制御 |
| `src/renderer/store/projectStore.ts` | Zustand + Immer パッチ履歴ベースの状態管理ストア（トランザクション統合対応 Undo/Redo、オブジェクト・階層・プリセット・素材・トラック・クリップ・AP 操作） |
| `src/renderer/store/uiStore.ts` | テーマ、選択状態、ツール、3Dギズモ切替、プレビュー品質、エフェクトバイパス、ビューポートズーム/パン、ペイン寸法/分離状態、再生ヘッド状態管理 |
| `src/renderer/store/windowSync.ts` | `BroadcastChannel` を用いたメインウィンドウ⇔フローティング切り離しペイン間のプロジェクト状態・Undo履歴・選択状態リアルタイム同期 |
| `src/renderer/engine/webgl/Compositor.ts` | **WebGL2 マルチパス描画エンジン中核**。`accumFbo` / `snapshotFbo` / `blurPingFbo` / `blurPongFbo` 管理、Dual-Kawase ブラー、多層 Liquid Glass 合成、ステンシルバッファ多段 `Clip Content` マスク、品質スケーリング、バイパス制御 |
| `src/renderer/engine/webgl/shaders/LiquidGlassShader.ts` | GLSL 300 es シェーダー群（背景グラデーション、9-tap Kawase-Gaussian ブラー、解析的 SDF 図形＋3Dベベル法線屈折＋色収差＋背景彩度/輝度/コントラスト補正＋エッジスペキュラ＋フロストグレイン） |
| `src/renderer/engine/webgl/TextureCache.ts` | 画像アセットの WebGL テクスチャ非同期キャッシュおよび参照切れ時のプロシージャル `MEDIA OFFLINE` 診断テクスチャ生成 |
| `src/renderer/components/common/ScrubNumberInput.tsx` | DaVinci Resolve 方式の左右ドラッグ数値スクラブ＆直接入力コンポーネント（Shift 高速 / Alt 微調整 / Undo トランザクション統合） |
| `src/renderer/components/toolbar/TopToolbar.tsx` | 上部ツールバー（プロジェクト I/O、Undo/Redo、図形/ガラス/コンテナ/画像追加、3Dギズモ切替、ルーラー/グリッド/Fit、品質切替、エフェクトバイパス、テーマ切替） |
| `src/renderer/components/left-pane/LeftPane.tsx` | 左ペイン（ドラッグ親子付け対応アウトライナー、ONLINE / MEDIA OFFLINE バッジ付きアセット一覧、内蔵＆マイプリセット管理） |
| `src/renderer/components/viewport/ViewportPane.tsx` | WebGL2 キャンバスホスト、ルーラー（ドラッグでガイド生成）、グリッド、スナップガイド、2D変形＆3Dギズモオーバーレイ、右クリックコンテキストメニュー |
| `src/renderer/components/inspector/InspectorPane.tsx` | 右インスペクタ（階層・`Clip Content`、3D Transform、図形/画像補正、単色/線形/放射グラデーション塗り＆線、Liquid Glass 全パラメータ調整） |
| `src/renderer/components/timeline/TimelinePane.tsx` | 下部タイムライン骨格（通し再生／リハーサル再生ループ、秒⇔フレーム切替、トラック管理、AP配置/移動、オブジェクトクリップ移動/トリミング） |
| `src/renderer/components/dialogs/WorkspaceDialogs.tsx` | プロジェクト設定、キャンバス背景書式設定、素材の再リンク（フォルダ一括／個別指定）、マイプリセット保存モーダル |

---

## 3. 実装上採用した重要な設計判断・制約・データ構造の注意点

1. **親子コンテナのローカル座標系規約（`src/shared/math/geometry.ts`）**
   - ルート直下（`parentId: null`）のオブジェクトはキャンバス左上を `(0, 0)` とするキャンバス座標（既定中心 `(960, 540)`）で `transform.x, y` を保持する。
   - 親を持つ子オブジェクト（`parentId !== null`）は、**親オブジェクトの中心を `(0, 0)` とする親ローカル座標系** で `transform.x, y` を保持する。`projectStore.reparentObject()` は親子付け変更時に逆行列 `invertMat2D(parentWorld)` を用いてローカル座標を自動再計算するため、アウトライナーやインスペクタで親子関係を変更してもキャンバス上の見た目位置が一切ズレない。Phase 2 のアニメーション補間評価器でもこの座標規約を維持すること。
2. **`.slv` と `.slvz` の一方向変換制約（`SPEC.md` §1.3 厳守）**
   - `sourceFormat === 'slvz'` のプロジェクトを開いている間は、ツールバーの `.slv` 保存ボタンを無効化し、Main プロセス `saveSlvToFile()` でも `.slvz` からの外部参照展開保存を明示的にエラー拒否している。`.slvz` の上書きパッケージ保存は引き続き可能。
3. **CORS 汚染ゼロの画像テクスチャ供給方式**
   - Vite 開発サーバー（`http://localhost`）とパッケージ実行（`file://`）の双方で WebGL2 `gl.texImage2D` および `gl.readPixels` が Cross-Origin Taint エラーを起こさないよう、24MB 以下の画像は Base64 `dataUrl`、大容量ファイルは `corsEnabled: true` 付きの特権カスタムスキーム `slivie-media://local?path=...` で配信する設計とした。
4. **マルチウィンドウ状態同期と Undo 履歴の一貫性（`windowSync.ts`）**
   - Immer の `Patch[]` は純粋な JSON シリアライズ可能オブジェクトであるため、`BroadcastChannel('slivie-multiwindow-sync-v1')` で `project` と同時に `past` / `future` スタックも同期している。これによりフローティング切り離しウィンドウ側で行った編集もメインウィンドウ側の `Ctrl+Z` で正確に Undo できる。
5. **WebGL2 FBO の Y軸方向と `readPixelAtCanvasCoord`**
   - 論理キャンバス座標は左上 `(0, 0)`・右下 `(W, H)` だが、WebGL2 FBO の `gl_FragCoord` および `gl.readPixels` は左下 `(0, 0)` である。`Compositor.readPixelAtCanvasCoord(canvasX, canvasY)` 内で Y 座標反転と `previewQuality` スケーリング換算を吸収しているため、テストや将来の `.pptx` ぼかし焼き込み処理では論理キャンバス座標をそのまま渡せばよい。

---

## 4. 未解決の課題・既知のバグ・次フェーズへの申し送り事項

- **既知のバグ・未解決エラー**：Phase 1 スコープにおいて未解決のバグ・型エラー・テスト失敗は **0件**。
- **Phase 2 への申し送り事項**：
  1. **タイムライン評価器（`src/renderer/engine/evaluator/`）の導入**：
     - 現在 `Compositor.renderFrame()` は `project.objects` の静的プロパティを直接参照して描画している。Phase 2 では `evaluateProjectAtTime(project, playbackState)` を実装し、解決済み（アニメーション適用後）の `Record<string, SceneObject>` スナップショットを `Compositor.renderFrame()` と `ViewportPane` のギズモ描画へ渡すパイプラインに拡張すること。
  2. **混在型タイムラインのクリップ拡張**：
     - データスキーマ（`src/shared/schema/project.ts`）には既に `ObjectClip` / `AnimationClip` / `CameraClip` / `AudioClip` および `ActionPoint.loopRegion`（方式②）、`AnimationClip.loopUntilNextAP`（方式①）、`TimelineTrack.parentTrackId / isGroup`（フォルダトラック）をすべて定義済みである。Phase 2 ではこれらをスキーマ破壊なしにそのまま活用できる。
  3. **E2E テスト実行時のユーザーデータ分離**：
     - Playwright Electron 起動時は `--user-data-dir=<tempDir>` を付与して OS の `%APPDATA%` と分離するパターンを `tests/e2e/phase1WorkspaceAndWebGL.spec.ts` で確立済み。Phase 2 以降の E2E テストでも同パターンを踏襲すること。

---

## 5. 次に着手すべきフェーズ（Phase 2）の開始手順

次チャットで Phase 2 を開始する際は、以下の手順で着手すること：

1. **仕様・進捗の確認**
   - `SPEC.md`（特に §5「タイムライン・アニメーション・アクション制御仕様」）、`IMPLEMENTATION_PLAN.md`（§2.3 および §5 Phase 2）、および本 `PROGRESS.md` を読み込む。
   - `git status` および `git tag` で `phase-1-done` セーブポイント上にいることを確認し、`npm run build && npm run test:unit` がクリーンに PASS することを確認する。
2. **Phase 2 実装タスク（`IMPLEMENTATION_PLAN.md` §5 Phase 2 準拠）**
   - **ハイブリッドアニメーション評価器（`src/renderer/engine/evaluator/`）**：
     - 多対多バインディング（`targetObjectIds` + `staggerSeconds`）
     - 絶対指定（`To`・現在値動的キャプチャ始点）＋相対指定（`By` 加算・乗算・周期関数 `sine` / `cosine` / `triangle` / `sawtooth`）の加算合成
     - AP 待機ループ **方式①（個別クリップ `loopUntilNextAP`）** と **方式②（タイムライン待機ループ区間 `loopRegion`：サイクル完了後遷移 `completeCycle` ／ 即時動的補間遷移 `immediateDynamic`）** のワープゼロ動的収束エンジン
   - **混在型汎用タイムライン UI 完全実装（`src/renderer/components/timeline/`）**：
     - オブジェクト／アニメーション／カメラ／オーディオ混在配置、フォルダ（グループ）トラック折りたたみ、スナップ（AP・他クリップ端・再生ヘッド）
     - クリップ詳細展開によるキーフレーム（◇）編集と **ベジェ曲線グラフエディタ**（Linear / Ease In-Out / Spring / Bounce プリセット＋自由ハンドル操作）
     - オブジェクト⇔アニメーションクリップ間の相互ハイライト
     - **AP スナップ編集**（再生ヘッドが AP にスナップ中にキャンバス上でオブジェクトを移動・変形した際、その AP を到達目標とする `To` アニメーションクリップ／キーフレームを自動生成・更新）
   - **Web Audio エンジン＆オーディオクリップ編集（`src/renderer/engine/audio/`）**：
     - 音声素材（WAV / MP3 等）インポート時の波形ピーク抽出・タイムライン波形表示、前後端トリミング、音量ゲイン、フェードイン／フェードアウト、トラック Mute（M）／Solo（S）のリアルタイム再生同期
3. **Phase 2 完了ゲートの検証とセーブポイント作成**
   - To/By 重ね掛け補間・Stagger・AP 解除時の連続性（ワープゼロ数学検証）・タイムライン UI 操作・音声同期の単体＆E2Eテスト全件 PASS を確認後、`PROGRESS.md` を更新し `git tag phase-2-done` を作成する。
