# Slivie 開発進捗・引き継ぎ記録（PROGRESS.md）

最終更新フェーズ：**Phase 2 完了**（Git Tag: `phase-2-done`）

---

## 1. 完了済みフェーズ（Phase 1 〜 Phase 2）のビルド／テスト結果

### 1.1 型チェック・本番バンドルビルド
- **実行コマンド**：`npm run build`（内部で `tsc --noEmit && electron-vite build` を実行）
- **結果**：**PASS（Exit Code 0 / 型エラー 0件 / 警告 0件）**
  - `out/main/index.js`（Electron Main プロセス：WAV 尺自動解析・音声 DataURL/カスタムプロトコル供給対応）
  - `out/preload/index.js`（contextBridge セキュア Preload ブリッジ）
  - `out/renderer/index.html` およびアセット群（React 19 + ハイブリッド補間・AP待機ループ評価器 + WebGL2 マルチパス描画エンジン + Web Audio エンジン）

### 1.2 単体・結合・静的品質ゲートテスト（Vitest）
- **実行コマンド**：`npm run test:unit`
- **結果**：**5 Test Files / 21 Tests 全件 PASS**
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
     - ベジェ曲線ソルバー（Newton-Raphson + 二分法）およびイージングプリセット（`Linear` / `Ease In-Out` / `Ease Out` / `Ease In` / `Spring` / `Bounce`）、周期波形関数（`sine` / `cosine` / `triangle` / `sawtooth`）の数学精度検証
     - **絶対指定（`To`・動的現在値 `fromCurrent` 始点）＋相対指定（`By` 加算・乗算・周期波形）の重ね掛け補間**、終了済み `By` オフセットの後続 `To` 始点への吸収、親子コンテナ階層下のワールド座標整合性検証
     - **多対多バインディング＋Stagger（開始遅延間隔）** の各ターゲット実効進行度検証
     - **AP 待機ループ 方式①（個別クリップ `loopUntilNextAP`）**：通し再生モードでのAP停止無視、およびリハーサルモードにおける任意の解除位相 20 パターン全点での **ワープゼロ連続性（$|P_{\text{after}} - P_{\text{before}}| < 10^{-6}\text{ px}$）** と 60fps 収束軌道の数学証明
     - **AP 待機ループ 方式②（タイムライン待機ループ区間 `loopRegion`）**：区間折り返しループ、**即時動的補間遷移（`immediateDynamic`）** での座標・ガラスブラー強度ワープゼロ連続性、および **サイクル完了後遷移（`completeCycle`）** でのループ終端到達後の次区間進行検証
     - フォルダ（グループ）トラック折りたたみ・ロック／表示状態の階層継承、タイムラインスナップ＆`Alt` 一時無効化、**APスナップ編集（`applyTransformAtPlayhead` による自動 `To` アニメーション生成・更新）** と1ステップ Undo 検証
     - WAV PCM バイナリデコード、波形ピーク抽出・`trimIn` 区間スライス、音量ゲイン＆フェードイン／フェードアウト包絡線計算、トラック Mute（`M`）／Solo（`S`）優先則検証

### 1.3 実アプリ起動・マルチウィンドウ・WebGL2・タイムライン・Web Audio E2E テスト（Playwright Electron）
- **実行コマンド**：`npm run test:e2e`
- **結果**：**6 E2E シナリオ 全件 PASS**
  - `tests/e2e/phase1WorkspaceAndWebGL.spec.ts`（3 E2E シナリオ PASS）
    - 5ペインUI・ダーク／ライト切替・折りたたみ・リサイズ・別ウィンドウ切り離し（フローティング）＆双方向同期＆Undo
    - WebGL2 多層 Liquid Glass ピクセル検証、プレビュー品質（`Full` / `1/2` / `1/4`）FBO スケーリング、エフェクトバイパス、ステンシル `Clip Content`、Media Offline 再リンク、`.slvz` 一方向保存制御
  - `tests/e2e/phase2TimelineAndAudio.spec.ts`（3 E2E シナリオ PASS）
    - 混在型トラック（オブジェクト／アニメーション To・By／カメラ／オーディオ混在）、フォルダトラック作成・所属割当・折りたたみ、秒⇔フレーム表記切替、詳細展開キーフレーム＆ベジェ曲線グラフエディタ（プリセット＆ハンドルドラッグ＋Undo）、オブジェクト⇔アニメーション相互ハイライト、および **To + By 重ね掛け＋Stagger アニメーションの WebGL2 実 GPU ピクセル描画検証**
    - **APスナップ編集**（APスナップ中の変形による `To` アニメーション自動生成）および **リハーサルモード AP 待機ループ（方式①・方式②）** からのライブ解除時ワープゼロ連続性検証
    - 実 WAV 音声ファイルのインポート、タイムライン上の SVG 波形＆フェード包絡線描画、左端ドラッグによるトリミング、インスペクタでのゲイン・フェード編集、および **Web Audio API リアルタイム再生同期とトラック Mute（M）／Solo（S）連動検証**

---

## 2. 作成・更新した主要ファイル・モジュールの役割とエントリーポイント

| パス | 役割・エントリーポイント |
|---|---|
| `src/shared/math/easing.ts` | 1次元3次ベジェ曲線ソルバー（`solveCubicBezier`）、`Spring` / `Bounce` 解析曲線、イージングプリセット定義、周期波形（`sine` / `cosine` / `triangle` / `sawtooth`）、16進カラー補間 |
| `src/renderer/engine/evaluator/TimelineEvaluator.ts` | **ハイブリッド補間＆AP待機ループ状態機械の中核**。23種のアニメート対象プロパティ定義、フォルダトラック階層解決、多対多＋`staggerSeconds` 展開、`To`（`fromCurrent` 対応）＋`By`（加算／乗算／周期波形）合成、方式①・方式②待機ループと解除時のワープゼロ動的収束（`DynamicReleaseSnapshot`） |
| `src/renderer/engine/evaluator/TimelineSnap.ts` | タイムライン上のスナップ候補収集（AP・待機ループ端・再生ヘッド・他クリップ始端/終端）と `Alt` 無効化対応スナップ計算、APスナップ編集判定（`findSnappedActionPoint`） |
| `src/renderer/engine/audio/AudioWaveform.ts` | 純 TypeScript RIFF/WAVE PCM & Float デコーダ、正規化波形ピーク抽出・トリム区間スライス、ゲイン＆フェードイン／アウト包絡線計算、階層対応 Mute / Solo 判定（`isTrackAudible`） |
| `src/renderer/engine/audio/WebAudioEngine.ts` | **Web Audio API 再生同期エンジン**（`sharedWebAudioEngine`）。音声アセットの非同期デコード＆波形キャッシュ、`AudioBufferSourceNode` + `GainNode` の再生ヘッド同期・ドリフト補正・Mute/Solo/Fade リアルタイム反映 |
| `src/renderer/engine/useMasterPlaybackLoop.ts` | メインウィンドウ駆動の Wall-Clock `requestAnimationFrame` 再生ループ。`stepPlaybackState` と `sharedWebAudioEngine.syncPlayback` を統合駆動 |
| `src/renderer/components/timeline/BezierGraphEditor.tsx` | インタラクティブ SVG ベジェ曲線グラフエディタ（`P1`/`P2` ハンドルドラッグ、6種プリセットボタン、`X1/Y1/X2/Y2` スクラブ数値入力、Undo トランザクション統合） |
| `src/renderer/components/timeline/TimelinePane.tsx` | **混在型汎用タイムラインUI**。4種クリップ混在描画、フォルダトラック折りたたみ、スナップガイド表示、音声波形＆フェード包絡線描画、リハーサルAP解除ボタン、下部展開式キーフレーム（◇）＆ベジェグラフエディタドロワー |
| `src/renderer/components/inspector/InspectorPane.tsx` | オブジェクト／アニメーションクリップ（To/By・周期波形・方式①・多対多ターゲット＆Stagger・イージング）／オーディオクリップ（Trim・Gain・Fade・早回し/逆再生音声ポリシー）／カメラクリップ／AP（方式②待機ループ区間・解除モード）統合インスペクタ |
| `src/renderer/components/viewport/ViewportPane.tsx` | 評価済みシーンスナップショットに基づくリアルタイム WebGL2 描画・ヒットテスト・ギズモ追従、選択アニメーション対象オブジェクトの相互ハイライト枠、APスナップ編集バッジ＆リハーサルAP解除オーバーレイ |
| `src/renderer/store/projectStore.ts` / `uiStore.ts` / `windowSync.ts` | フォルダトラック・全クリップ種別・キーフレーム・APスナップ編集（`applyTransformAtPlayhead`）・リハーサル待機状態のコマンド群およびマルチウィンドウ `BroadcastChannel` 同期 |

---

## 3. 実装上採用した重要な設計判断・制約・データ構造の注意点

1. **評価済みスナップショット（`EvaluatedSceneSnapshot`）とベースデータの分離**
   - `project.objects` には常に非破壊のベース状態（`t = 0` またはアニメーション未適用時の基準値）を保持し、描画・ヒットテスト・ギズモ表示・インスペクタ Transform 表示には `evaluateProjectAtState(project, playbackEvalState)` が返す解決済み `objects`（親子ローカル座標規約を維持したクローン）を使用する。
   - 再生ヘッドが AP（`t > 0.05s`）にスナップしており `apSnapAutoKeyframe === true` の状態でオブジェクトを移動・変形した場合は、`applyTransformAtPlayhead()` がベース座標を汚さずに当該 AP を終点とする `To` `AnimationClip` を自動生成・更新する（`SPEC.md` §5.3）。
2. **ワープゼロ動的解除（`DynamicReleaseSnapshot`）の数理設計**
   - 方式①（`loopUntilNextAP`）または方式②（`loopRegion` の `immediateDynamic` / `completeCycle`）の解除瞬間において、解除直前の全アニメート可能プロパティの実測値 $P_{\text{capture}}$ を取得する。
   - 解除時刻から始まる `fromCurrent: true` の `To` クリップには $P_{\text{capture}}$（同時作用中の `By` 成分を差し引いた基準値）を始点として注入し、明示的な後続 `To` クリップを持たないプロパティ（浮遊ウェーブ解除後の残留変位や色変化を含む）には残差 $R_0 = P_{\text{capture}} - P_{\text{post}}(t_{\text{exit}})$ に減衰エンベロープ $1 - \text{easeOutCubic}(\Delta t / d_{\text{converge}})$ を加算／色補間合成することで、いかなる位相でクリックされても $t_{\text{exit}} + 0$ での座標・質感ジャンプが厳密にゼロとなる。
3. **終了済み非ウェーブ `By` クリップの後続 `To` への吸収境界**
   - `By` クリップ終端時刻と後続 `To` クリップ始端時刻が一致する（例：`[0, 2.0]` の `By` の直後に `[2.0, 3.0]` の `To` をスナップ配置した）ケースで二重加算や欠落が起きないよう、`queryTime >= effectiveEnd - 1e-6` で非ループ `By` を完了扱いとして後続 `To` の `runningValue` に1回だけ確定吸収する設計とした。
4. **マルチウィンドウ時の再生ループ＆Web Audio 単一マスター原則**
   - タイムラインペインを別ウィンドウへ切り離した（フローティング化した）状態でも再生と音声が二重起動したり停止したりしないよう、`useMasterPlaybackLoop(isMainWindow)` を `App.tsx` に配置してメインウィンドウのみが RAF 時間進行と `WebAudioEngine` 出力を担い、`windowSync.ts`（`BroadcastChannel`）経由でフローティングタイムライン／インスペクタとリアルタイム同期する構成とした。

---

## 4. 未解決の課題・既知のバグ・次フェーズへの申し送り事項

- **既知のバグ・未解決エラー**：Phase 2 スコープにおいて未解決のバグ・型エラー・テスト失敗は **0件**。
- **Phase 3 への申し送り事項**：
  1. **3D透視投影カメラ・同一Z平面の裏面覗き込み自動反転・カメラトランジション本実装**：
     - 現在 `TimelineEvaluator.ts` はタイムライン上のアクティブな `CameraClip` から `activeCameraId` を解決しており、`InspectorPane.tsx` と `TimelinePane.tsx` では複数カメラノードの作成および `CameraClip`（全トランジション種別・イージング設定）の編集・タイムライン配置が既に動作している。
     - Phase 3 では `Compositor.ts` の2Dアフィン投影を 3D 透視投影行列（`CameraNode` の `x, y, z, rx, ry, rz, fov, near, far`）＋ HUD 直交投影パスへ拡張し、`SPEC.md` §4.2 の **同一Z平面における裏面回り込み時の描画順自動反転（`autoFlipCoplanarOrder`）** と `backfaceMode`（`mirror` / `cull`）、および **全7種カメラトランジション**（カット、3D空間補間移動、クロスフェード、スライド／プッシュ、ワイプ、ズームブラー、ブラックアウト／ホワイトアウト経由）を実装すること。
  2. **ビューポート3モード（カメラビュー／フリービュー／デュアル2画面）と3Dギズモ拡充**：
     - `SPEC.md` §4.5 に従い、フリービューでの自由オービット操作と各カメラの撮影枠（フラスタム）可視化、およびデュアルビュー（左右2画面または別ウィンドウ表示）を `ViewportPane` / `TopToolbar` に実装すること。

---

## 5. 次に着手すべきフェーズ（Phase 3）の開始手順

次チャットで Phase 3 を開始する際は、以下の手順で着手すること：

1. **仕様・進捗の確認**
   - `SPEC.md`（特に §4「3D空間・カメラ・HUD仕様」）、`IMPLEMENTATION_PLAN.md`（§2.2 深度＆同一平面ソート、および §5 Phase 3）、および本 `PROGRESS.md` を読み込む。
   - `git status` および `git tag` で `phase-2-done` セーブポイント上にいることを確認し、`npm run build && npm run test:unit` がクリーンに PASS することを確認する。
2. **Phase 3 実装タスク（`IMPLEMENTATION_PLAN.md` §5 Phase 3 準拠）**
   - 3D 変換行列・透視投影カメラ演算と同一平面表裏判定リゾルバ（`src/shared/math/` および `Compositor.ts`）：
     - Z距離深度ソート＋同一平面の極薄積層管理＋カメラ視線内積 $s = (\mathbf{p}_{\text{cam}} - \mathbf{p}_{\text{obj}}) \cdot \mathbf{n}_w < 0$ 時の描画順自動反転（`autoFlipCoplanarOrder` ON/OFF）および裏面鏡像／Backface Culling 制御
   - 複数カメラ管理UI・カメラプロパティインスペクタ・全カメラトランジション（カット、3D飛行補間、クロスフェード、スライド、プッシュ、ワイプ、ズームブラー、ブラックアウト／ホワイトアウト）のマルチパス FBO シェーダー実装
   - トラック単位（`spaceOverride`）およびオブジェクト単位（`space: 'world' | 'hud'`）の HUD スクリーン空間固定描画パス
   - ビューポート表示モード切替（カメラビュー／フリービュー＋フラスタム可視化／デュアルビュー）と 3D ギズモハンドル操作の完成
3. **Phase 3 完了ゲートの検証とセーブポイント作成**
   - 裏面回り込み時の描画順自動反転ピクセル検証、全カメラトランジション描画テスト、HUD固定検証の単体＆E2Eテスト全件 PASS を確認後、`PROGRESS.md` を更新し `git tag phase-3-done` を作成する。
