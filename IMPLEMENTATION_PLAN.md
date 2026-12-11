# Slivie 内部設計・実装計画書（IMPLEMENTATION_PLAN.md）

本書は `SPEC.md`（Slivie 外部設計仕様書）に基づき、Windows向け完全オフライン動作のアクション送り対応モーショングラフィックス＆プレゼンテーション制作ソフト **Slivie** を高品質・モックゼロで設計・実装・検証するための内部設計およびフェーズ別実装計画を定義する。

---

## 1. 技術スタック選定と選定理由

本開発環境（Windows / Node.js v24 / 完全オフライン動作要件）および `SPEC.md` の全機能要件（多層 Liquid Glass 屈折描画、3D空間・裏面自動反転、混在型タイムライン、デュアルモニター発表者ツール、`.pptx` 双方向変換、MP4/PDF出力）を確実に満たすため、以下の技術スタックを採用する。

| レイヤー | 採用技術 | 選定理由 |
|---|---|---|
| **デスクトップ基盤** | **Electron + TypeScript (Strict)** | ・Windows上で完全オフライン動作し、OS固有のMica/Acrylic等に依存しない独自クリエイティブUIを構築可能（将来のmacOS/Linux展開も容易）。<br>・`screen.getAllDisplays()` と複数 `BrowserWindow` 制御により、**ペインの別ウィンドウ切り離し（フローティング）** と **プレゼン本番のデュアルモニター出力（投影画面＋発表者ツール）** をネイティブ制御可能。<br>・Playwright (`_electron`) による実アプリ起動・複数解像度スクリーンショット撮影・マルチウィンドウE2E自動検証が可能。 |
| **UI / 状態管理** | **React 19 + Vite + Zustand + Immer** | ・タイムライン60fps再生時の高頻度更新とインスペクタ編集を分離購読でき、UI応答性を維持可能。<br>・Immer のパッチ記録（`produceWithPatches`）を用いた **Command / Patch ベース Undo・Redo 基盤** により、全オブジェクト作成・変形・キーフレーム・マテリアル・スクリプトパラメータ編集に対して漏れのない `Ctrl+Z` / `Ctrl+Y` を実現。 |
| **リアルタイムGPU描画エンジン** | **WebGL2 カスタムマルチパス合成エンジン（Three.js コア + 独自 GLSL 300 es シェーダー）** | ・CSS `backdrop-filter` では不可能な **多層 Liquid Glass（法線ベベル屈折・色収差・彩度/輝度/コントラスト背景補正・エッジスペキュラ反射・フロストグレイン）** を、Ping-Pong FBO（フレームバッファ）＋Dual-Kawase ミップブラーで正確にリアルタイム合成可能。<br>・3D座標・カメラ透視投影・`.glb`/`.gltf` 3Dモデル・同一Z平面の裏面覗き込み描画順自動反転・ステンシルバッファによる任意形状 **Clip Content（入れ子マスク）**・HUD直交投影を単一パイプラインに統合可能。<br>・プレビュー品質（`Full` / `1/2` / `1/4`）の内部解像度スケーリングおよび **エフェクトバイパス** をシェーダーパス単位で即座に切替可能。<br>・リアルタイム表示とオフライン動画／PNG／PDF／`.pptx` ぼかし焼き込み書き出しで **完全に同一の描画関数** を共有でき、見た目の一致を100%保証。 |
| **ベクター演算・数式・コード・グラフ** | **Paper.js (ヘッドレス幾何演算) + MathJax (`tex-svg` 完全オフライン) + Prism/Shiki (ローカルバンドル) + 自前SVG/Canvasベクターチャートエンジン** | ・**図形**：ベジェ頂点・ハンドル編集、図形の結合全5種（**合体・型抜き・重なり抽出・単純型抜き・切り出し**）、線トリミング、弧長再サンプリング＋巡回頂点アライメントによる **頂点パスモーフィング** を正確かつ高速に実行。<br>・**数式**：外部Webフォント通信に一切依存せず、LaTeX記法を純粋なベクターSVGパスへオフライン変換し拡大時も劣化ゼロ。<br>・**コードブロック**：主要言語のシンタックスハイライト・行番号・複数テーマ・特定行以外の減光／ぼかしアニメーションに対応。<br>・**グラフ**：仕様全9種（縦棒・横棒・積み上げ棒・100%積み上げ棒・折れ線・円・帯・箱ひげ図・散布図）を要素単位（各棒・扇形・折れ線区間・箱ひげ要素）で個別アニメーション制御可能。 |
| **オーディオエンジン** | **Web Audio API + オフラインPCMミキサー** | ・編集／本番再生時は `AudioContext` による波形デコード、サンプル精度のシーク、トリミング、ゲイン、フェードイン／アウト、トラック Mute/Solo、早回し時音声あり／逆再生時無音制御を実現。<br>・MP4/WebM 書き出し時は `OfflineAudioContext`（または決定論的PCM合成）でAP待機秒数・ループ回数を反映した音声トラックを生成。 |
| **入出力・パッケージング** | **JSZip / fflate + fast-xml-parser + pdf-lib + ffmpeg-static / ffprobe-static** | ・`.slvz`（ZIPコンテナ）の高速パッケージ保存・読み込み。<br>・`.pptx`（OOXML ZIP）のスライド・Morph（`<p159:morph>` / `!!` 命名 / `a16:creationId`）・SmartArt（`ppt/diagrams/`）・SVG/PNG/WDP画像・埋め込み音声・`<p:timing>` アニメーションの双方向解析・生成。<br>・環境に外部FFmpegが未インストールでも単体動作するよう静的バイナリ（`ffmpeg-static` / `ffprobe-static`）を同梱し、MP4/WebMエンコードおよび自動テストでの `ffprobe` 検証を完全自己完結で実行。 |
| **テスト基盤** | **Vitest + Playwright (`_electron`)** | ・単体／結合テスト（データスキーマ、Undo/Redo、アニメーション補間、AP動的遷移、OOXML入出力）を Vitest で高速実行。<br>・実アプリ起動、複数解像度UI検証、GPUレンダリング出力ピクセル検証、プレゼン操作、高負荷FPS/メモリ計測を Playwright Electron で自動実行。 |

---

## 2. システムアーキテクチャ設計

### 2.1 プロセス構成（Electron Main / Preload / Multi-Window Renderer）

```mermaid
flowchart TB
  subgraph Main["Electron Main Process (Node.js)"]
    IPC["型安全 IPC Router"]
    FS["Project I/O (.slv / .slvz / Relink Watcher)"]
    PPTX["OOXML Engine (.pptx Import / Mode A & B Export)"]
    MEDIA["Media Pipeline (ffmpeg-static / ffprobe / PDF / PNG Sequence)"]
    WIN["Window & Display Manager (Main / Floating Panes / Audience Fullscreen / Presenter Tool)"]
  end

  subgraph RendererMain["Main Workspace Window (React + WebGL2)"]
    STORE["Project & Playback Store (Zustand + Immer Undo/Redo)"]
    EVAL["Timeline & AP Hybrid Evaluator (To / By / Dynamic Capture / Scripts)"]
    COMP["WebGL2 Multi-Pass Compositor (Liquid Glass / 3D / Coplanar Flip / HUD)"]
    AUDIO["Web Audio Controller (Waveform / Trim / Fade / Mute & Solo / Speed Policy)"]
    UI["5-Pane Creative UI (Toolbar / Outliner / Viewport / Inspector / Timeline)"]
  end

  subgraph SubWindows["Detached / Presentation Windows"]
    FLOAT["Floating Tear-Off Panes (Outliner / Inspector / Timeline / Second Viewport)"]
    AUD["Audience Fullscreen Window (WebGL2 Output + Blackout + Laser Pointer)"]
    PRES["Presenter Tool Window (Current View / Next AP Preview / Timer / Seek Bar)"]
  end

  UI --> STORE
  STORE --> EVAL
  EVAL --> COMP
  EVAL --> AUDIO
  IPC <--> STORE
  WIN --> FLOAT
  WIN --> AUD
  WIN --> PRES
  STORE <-.BroadcastChannel / IPC State Sync.-> FLOAT
  STORE <-.Frame & Transport Sync.-> AUD
  STORE <-.Transport & Next-AP Snapshot.-> PRES
  IPC --> FS
  IPC --> PPTX
  IPC --> MEDIA
```

### 2.2 多層 Liquid Glass ＆ WebGL2 マルチパス描画パイプライン

すべてのオブジェクト（図形・テキスト背景・コンテナ・グラフ背景・コードブロック背景等）で多層ブラー・屈折を実現するため、以下の順序でフレームを描画する。

1. **深度＆同一平面ソート（Depth & Coplanar Layer Resolver）**
   - **ワールド空間パス** と **HUD空間パス（直交投影・最後に合成）** に分離する。
   - ワールド空間オブジェクトについてカメラ空間距離を計算する。
   - **同一平面判定と裏面自動反転（`SPEC.md` §4.2）**：
     - 同一平面（法線 $\mathbf{n}_w$ と平面オフセットが許容誤差 $\varepsilon = 10^{-4}$ 以内）にあるオブジェクト群は、タイムライントラック順 `trackIndex`（上位トラックほど小）を $+\mathbf{n}_w$ 方向の極薄積層として扱う。
     - カメラ視線判定値 $s = (\mathbf{p}_{\text{cam}} - \mathbf{p}_{\text{obj}}) \cdot \mathbf{n}_w$ を算出する。
     - `autoFlipCoplanarOrder === true`（既定）のとき、$s \ge 0$（表面側）なら下位トラック→上位トラックの順に描画（上位が手前）、**$s < 0$（裏面側からの覗き込み）なら描画順を自動反転**し上位トラック→下位トラックの順に描画（下位が手前）する。`false` のときは常にトラック順固定とする。
     - `backfaceMode === 'cull'` かつ $s < 0$ のオブジェクトはカリング（非表示）し、`mirror`（既定）は裏面を鏡像描画する。
2. **コンテナ入れ子とステンシルクリッピング（`SPEC.md` §6.1）**
   - 親子関係（`parentId`）に従いワールド変換行列 $\mathbf{M}_{\text{world}} = \mathbf{M}_{\text{parent}} \cdot \mathbf{M}_{\text{local}}$ を伝播する。
   - `clipContent === true` のコンテナ描画時は WebGL Stencil Buffer のネストレベルを `+1` インクリメントしてコンテナ形状マスクを書き込み、子孫オブジェクトをステンシルテスト下で描画した後、デクリメント解除する（入れ子コンテナの多段クリッピングに完全対応）。
3. **多層 Backdrop Blur & Liquid Glass シェーダー合成（`SPEC.md` §3.1, §3.2）**
   - 累積描画用 FBO (`accumFBO`) に対して背面オブジェクトから順に描画する。
   - `effectBypass === false` かつ対象オブジェクトが `backdropBlur > 0` または `refractionStrength > 0` を持つ場合：
     1. 現在の `accumFBO`（下層のガラスオブジェクトの屈折結果を含む）をオブジェクトのスクリーンAABB周辺マージン付きで `backdropSnapshotFBO` へコピーし、プレビュー品質係数 $q \in \{1.0, 0.5, 0.25\}$ に応じた Dual-Kawase ブラーパスを実行して `blurredBackdropFBO` を生成する。
     2. **Liquid Glass Fragment Shader** を実行：
        - オブジェクト形状の Signed Distance / アルファ勾配から縁の3Dベベル法線 $\mathbf{N}_{\text{bevel}}$（`bevelWidth`）とレンズ曲率を算出。
        - 屈折オフセット（`refractionStrength`）および R/G/B 波長別オフセット（`chromaticAberration`）で `blurredBackdropFBO` をUVサンプリング。
        - 透過背景に対し `backdropSaturation`・`backdropBrightness`・`backdropContrast` 補正を適用。
        - ベース塗り（単色／線形・放射グラデーション × 不透明度）をブレンド。
        - 光源角度 `specularAngle`・リム幅 `specularWidth`・強度 `specularIntensity` に基づく輪郭エッジハイライト（フレネル風リム反射）と、微細フロストノイズ `grainIntensity` を加算して `accumFBO` に書き戻す。
   - `effectBypass === true` の場合は FBO コピー＆ブラーパスを完全スキップし、単一パスの軽量半透明シェーダーで高速描画する。

### 2.3 ハイブリッド補間（To / By）＆ AP待機ループ動的遷移エンジン

フレームレートが変動しても音声・アニメーション同期が破綻しないよう、**実経過時間（Wall-Clock $\Delta t$）駆動のタイムベース状態機械** として設計する。

1. **多対多バインディングと Stagger（`SPEC.md` §5.2）**
   - `AnimationClip` は `targetObjectIds: string[]` と `staggerSeconds: number` を持つ。
   - $i$ 番目のターゲットオブジェクトに対するクリップ実効ローカル時刻は $t_{\text{local}, i} = t - (t_{\text{clipStart}} + i \cdot \text{staggerSeconds})$ として評価される。
2. **絶対指定（`To`）と相対指定（`By`）の合成則（`SPEC.md` §5.4）**
   - 各プロパティのベース値 $P_0$ に対し、有効な `To` クリップ群を時刻順に評価して基準値 $P_{\text{abs}}(t)$ を決定する。
   - `To` クリップの始点モードが `fromMode: 'current'` の場合、クリップ開始直前の解決値（またはAP解除時の動的キャプチャ値）を始点として目標値 `toValue` へイージング補間する。
   - 続いて有効な全 `By` クリップ（加算オフセット / 乗算スケール / 周期関数 `sin`, `cos`, `triangle`, `wiggle`）を合成する：
     $$P_{\text{resolved}}(t) = P_{\text{abs}}(t) + \sum_{k \in \text{By}_{\text{add}}} \Delta P_k(t)$$
   - 最後に外部拡張スクリプト（`SPEC.md` §6.3）の変換フックを決定論的に適用する。
3. **AP停止・待機ループ（方式① / 方式②）とワープゼロ解除（`SPEC.md` §5.5）**
   - **通し再生モード**：APの停止・待機ループを無視し、タイムライン時刻 $t$ を単調進行させる。
   - **リハーサルモード ／ プレゼン実行モード**：
     - 再生ヘッドが $AP_m$（時刻 $t_{AP}$）に到達すると `WAITING_AT_AP` 状態へ遷移する。
     - **方式①（個別アニメーションのAP待機ループ）**：`loopUntilNextAP: true` を持つアニメーションクリップは、待機経過時間 $\tau$ に応じて周期ループ評価を継続する。
     - **方式②（タイムライン待機ループ区間）**：$AP_m$ に `loopRegion`（`[loopStart, loopEnd]`）が設定されている場合、再生ヘッドを `[loopStart, loopEnd]` 内で同期ループさせる。
     - **アクション入力（解除）時の動的補間**：
       - 方式②かつ `releaseMode === 'completeCycle'` の場合：現ループ終端 `loopEnd` まで再生しきってから次区間へ遷移する。
       - 方式①、または方式②かつ `releaseMode === 'immediateDynamic'` の場合：
         1. アクション入力瞬間の全オブジェクト描画プロパティ実測値 $P_{\text{capture}}$ をスナップショット取得する。
         2. 再生ヘッドを $t_{AP}$ 直後の進行フェーズへ移行する。
         3. $t_{AP}$ から開始する `fromMode: 'current'` の `To` クリップは始点として $P_{\text{capture}}$ を採用する。同時に、`To` クリップが明示されていない残留オフセット成分 $(P_{\text{capture}} - P_{\text{track}}(t_{AP}))$ に対しても動的収束エンベロープ $(1 - \text{easeOut}(\frac{t - t_{AP}}{d_{\text{converge}}}))$ を適用し、**いかなる位相でクリックされても座標・角度・質感が1ピクセルもワープせず滑らかに次状態へ収束** させる。

### 2.4 実装品質保証（モック・未実装ハンドラ根絶ルール）

- **UIアクション完全結線原則**：ツールバー・右クリックメニュー・インスペクタ・タイムラインに配置する全コントロールは、対応する Store Command と単体テストを同一フェーズ内で実装する。
- **静的検査ゲート**：各フェーズのテストスクリプトに `TODO` / `FIXME` / 空ハンドラ（`() => {}` 等のダミー実装）検出チェックを組み込み、検出時はビルド失敗とする。

---

## 3. ディレクトリ構成

```text
Slivie/
├── SPEC.md                          # 外部設計仕様書
├── IMPLEMENTATION_PLAN.md           # 本内部設計・実装計画書
├── PROGRESS.md                      # フェーズ進捗・引き継ぎ記録（Phase 1完了時より作成・更新）
├── TEST_REPORT.md                   # 最終総合テスト＆ベンチマーク結果レポート（Phase 7で出力）
├── package.json
├── tsconfig.json
├── electron.vite.config.ts          # Electron (Main / Preload / Renderer) ビルド設定
├── vitest.config.ts                 # 単体・結合テスト設定
├── playwright.config.ts             # Electron 実アプリE2E・UI検証設定
├── resources/
│   ├── presets/                     # 標準内蔵プリセット（Frosted / Liquid / Dark Glass, イージング等）
│   └── sample_scripts/              # 標準同梱の外部拡張サンプルスクリプト（.slv.js）
├── test_assets/                     # 検証用アセット（既存 test1.pptx, test2.pptx + 自動生成検証素材）
├── src/
│   ├── shared/                      # Main / Renderer 共通型定義・スキーマ・純粋ロジック
│   │   ├── schema/                  # .slv / .slvz データスキーマ定義＆バリデータ（Zod / TypeScript）
│   │   ├── ipc/                     # 型安全IPCチャンネル・ペイロード定義
│   │   ├── math/                    # ベジェ曲線・イージング・3D行列・同一平面表裏ソート演算
│   │   └── script/                  # 外部拡張スクリプトのメタデータパーサ＆サンドボックス実行器
│   ├── main/                        # Electron Main Process
│   │   ├── index.ts                 # アプリ起動・ウィンドウライフサイクル管理
│   │   ├── windowManager.ts         # メイン・フローティング切り離しペイン・プレゼン投影・発表者ツール管理
│   │   ├── projectIO.ts             # .slv 読み書き・.slvz ZIPパッケージ保存/展開・素材存在確認＆再リンク
│   │   ├── pptx/
│   │   │   ├── pptxImporter.ts      # .pptx 解析（スライド/Morph統合/SmartArt分解/音声/アニメーション変換）
│   │   │   ├── pptxExporterModeA.ts # モードA出力（AP単位スライド・Morph付与・カメラ逆変換・ぼかし焼き込み/半透明）
│   │   │   └── pptxExporterModeB.ts # モードB出力（AP区間MP4レンダリング＆自動再生スライド埋め込み）
│   │   └── export/
│   │       ├── videoExporter.ts     # ffmpeg-static 連携 MP4 / WebM エンコーダ＆ffprobe検証ユーティリティ
│   │       └── documentExporter.ts  # pdf-lib PDF書き出し・PNG連番書き出し
│   ├── preload/
│   │   └── index.ts                 # contextBridge 経由のセキュアAPI公開
│   └── renderer/
│       ├── index.html
│       ├── main.tsx                 # ウィンドウ種別（workspace / floatingPane / audience / presenter）ルーティング
│       ├── theme/                   # ライト／ダーク両対応デザイントークン＆レスポンシブCSS
│       ├── store/                   # Zustand + Immer (ProjectStore, CommandHistory, SelectionStore, PlaybackStore, UIStore)
│       ├── engine/
│       │   ├── evaluator/           # タイムライン評価器（多対多+Stagger, To/By合成, AP待機方式①②, 動的補間）
│       │   ├── webgl/               # WebGL2 マルチパスコンポジタ
│       │   │   ├── Compositor.ts    # FBO Ping-Pong・Dual-Kawase Blur・ステンシルClip・プレビュー品質・バイパス制御
│       │   │   ├── shaders/         # LiquidGlassShader, ImageGradeShader, CameraTransitionShaders 等
│       │   │   └── renderers/       # 図形・テキスト・LaTeX数式・コード・グラフ9種・画像・動画・GLTF 3Dモデル描画器
│       │   ├── vector/              # ベジェ頂点編集・図形の結合5種・線トリミング・パスモーフィング演算
│       │   └── audio/               # WebAudio再生同期・波形ピーク抽出・オフラインPCMミックス
│       └── components/
│           ├── toolbar/             # 上部ツールバー（ツール・3Dギズモ・ビュー・品質・バイパス・再生モード・プレゼン開始）
│           ├── left-pane/           # アセット管理（Media Offlineバッジ/再リンク）・プリセット/スクリプト・階層アウトライナー
│           ├── viewport/            # カメラビュー・フリービュー（カメラフラスタム可視化）・デュアルビュー・2D/3Dギズモ・頂点編集オーバーレイ
│           ├── inspector/           # 対象別インスペクタ・スクラブ数値入力・ミニ表エディタ・スクリプト自動生成UI
│           ├── timeline/            # 混在型トラック・APルーラー・クリップ伸縮・音声波形・ベジェグラフエディタ
│           ├── dialogs/             # プロジェクト設定・素材再リンク・PPTX変換レポート・各種エクスポートダイアログ
│           ├── floating/            # ペイン切り離し／ドッキング復帰ラッパー
│           └── presentation/        # 投影フルスクリーン画面（ブラックアウト・レーザーポインター）＆発表者ツールUI
└── tests/
    ├── unit/                        # スキーマ・Undo/Redo・To/By補間・AP動的遷移・図形結合・モーフィング・PPTX単体テスト
    └── e2e/                         # Playwright Electron 起動・多解像度UI・実践シナリオ・入出力・高負荷耐久テスト
```

---

## 4. データスキーマ仕様（`.slv` / `.slvz` / 拡張スクリプト）

### 4.1 `.slv`（外部参照型 JSON スキーマ）

`.slv` は UTF-8 整形済み JSON ファイルとし、プロジェクトディレクトリからの相対パスと絶対パスの双方を `AssetRecord` に保持することで、フォルダ移動時の自動解決と参照切れ時の「Media Offline」検出・一括再リンクを実現する。

```typescript
export interface SlivieProject {
  schemaVersion: '1.0.0';
  meta: {
    id: string;
    name: string;
    createdAt: string;
    updatedAt: string;
  };
  settings: {
    width: number;               // 既定: 1920
    height: number;              // 既定: 1080
    fps: number;                 // 既定: 60
    duration: number;            // タイムライン総尺（秒）
    background: FillSpec;        // キャンバス背景書式（単色 / グラデーション）
    showRulers: boolean;
    showGrid: boolean;
    gridSize: number;
    showGuides: boolean;
    guides: Array<{ id: string; orientation: 'horizontal' | 'vertical'; position: number }>;
    timeDisplayFormat: 'seconds' | 'frames'; // 00:01.50 ⇔ 00:01:30
    fastForwardMultiplier: number;           // 既定: 4.0
  };
  assets: Record<string, AssetRecord>;
  materialPresets: MaterialPreset[];         // プロジェクト内保存プリセット（グローバルマイプリセットとも同期可能）
  scripts: ScriptRegistration[];             // 読み込み済み外部拡張スクリプト定義
  cameras: Record<string, CameraNode>;
  objects: Record<string, SceneObject>;
  tracks: TimelineTrack[];
  clips: Record<string, TimelineClip>;
  actionPoints: ActionPoint[];
  sectionMarkers: Array<{ id: string; time: number; name: string; color: string }>;
}

export interface AssetRecord {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio' | 'model3d' | 'script';
  relativePath: string;          // .slv からの相対パス
  absolutePath: string;          // 最終確認時の絶対パス
  packagedEntry?: string;        // .slvz パッケージ内エントリ名（assets/<id>_<filename>）
  mimeType: string;
  byteSize?: number;
  width?: number;
  height?: number;
  duration?: number;
}
```

#### マテリアル・3D空間・共通オブジェクト構造

```typescript
export interface MaterialSpec {
  fill: FillSpec;                // 単色 / 線形・放射グラデーション / なし
  opacity: number;               // 0.0 - 1.0
  stroke: {
    enabled: boolean;
    color: string;
    width: number;
    dashArray?: number[];
    trimStart: number;           // 0.0 - 1.0（線トリミング開始）
    trimEnd: number;             // 0.0 - 1.0（線トリミング終了）
    trimOffset: number;          // 回転オフセット
  };
  glass: {
    enabled: boolean;
    backdropBlur: number;        // 背景ブラー半径 (px)
    backdropSaturation: number;  // 彩度補正 (0.0 - 3.0, 既定 1.0)
    backdropBrightness: number;  // 輝度補正 (-1.0 - 1.0, 既定 0.0)
    backdropContrast: number;    // コントラスト補正 (0.0 - 3.0, 既定 1.0)
    refractionStrength: number;  // Liquid Glass レンズ歪み強度
    bevelWidth: number;          // 縁の屈折厚み (px)
    chromaticAberration: number; // 色収差オフセット
    specularIntensity: number;   // エッジハイライト強度
    specularAngle: number;       // 光源角度 (deg)
    specularWidth: number;       // リム幅 (px)
    grainIntensity: number;      // フロストガラス微細ノイズ強度
  };
}

export interface Transform3D {
  x: number; y: number; z: number;          // 新規作成時既定 z = 0
  rx: number; ry: number; rz: number;       // 度数法 (deg)
  scaleX: number; scaleY: number; scaleZ: number;
  anchorX: number; anchorY: number;         // 0.5, 0.5 中心基準
  width: number; height: number;
}

export interface BaseSceneObject {
  id: string;
  name: string;
  type: 'shape' | 'text' | 'math' | 'code' | 'chart' | 'image' | 'video' | 'model3d' | 'container';
  parentId: string | null;                  // コンテナ入れ子または独立オブジェクト親子リンク
  space: 'world' | 'hud';                   // ワールド空間 / HUD固定（トラック設定の上書き可）
  visible: boolean;
  locked: boolean;
  clipContent: boolean;                     // 親形状で子オブジェクトをマスク切り抜き
  render3d: {
    backfaceMode: 'mirror' | 'cull';        // 裏面鏡像表示 / カリング非表示
    autoFlipCoplanarOrder: boolean;         // 同一Z平面の裏面覗き込み時描画順自動反転（既定 true）
  };
  transform: Transform3D;
  material: MaterialSpec;
  scriptEffects: AppliedScriptEffect[];     // 外部スクリプトエフェクト適用リスト
}
```

#### オブジェクト種別ごとの固有データ構造

- **`ShapeObject` (`type: 'shape'`)**：`primitive`（`rect` / `roundedRect` / `ellipse` / `polygon` / `star` / `arrow` / `line` / `custom`）、`cornerRadius`、`bezierPath: BezierPathData`（頂点・イン／アウトハンドル配列）、`morphTargetPath?: BezierPathData`、`morphProgress: number`（0〜1で頂点パスモーフィング）。
- **`TextObject` (`type: 'text'`)**：`content`、`fontFamily`、`fontSize`、`fontWeight`、`color`、`letterSpacing`、`lineHeight`、`textAlign`、文字アニメーション設定（`charAnimProgress`, `charStagger`, `charOffset`, `charScale`, `charRotate`, `charOpacity`, `typewriterProgress`）、数値カウントアップ設定（`countUpEnabled`, `countFrom`, `countTo`, `countProgress`, `decimals`, `prefix`, `suffix`）、特定行ハイライト設定（`highlightLines: string`, `dimOpacity: number`, `dimBlur: number`）。
- **`MathObject` (`type: 'math'`)**：`latex: string`、`color: string`、`fontSize: number`、`displayMode: boolean`。
- **`CodeObject` (`type: 'code'`)**：`code: string`、`language: string`、`theme: 'dark-plus' | 'github-light' | 'monokai' | 'nord' | 'dracula'`、`showLineNumbers: boolean`、`fontSize: number`、特定行ハイライト（`highlightLines: string`, `dimOpacity: number`, `dimBlur: number`）。
- **`ChartObject` (`type: 'chart'`)**：`chartType: 'bar_vertical' | 'bar_horizontal' | 'bar_stacked' | 'bar_stacked_100' | 'line' | 'pie' | 'band' | 'boxplot' | 'scatter'`、`tableData: (string | number)[][]`、`palette: string[]`、`showLegend: boolean`、`showGrid: boolean`、要素別アニメーション（`revealProgress: number`, `elementStagger: number`, `revealStyle: 'grow' | 'fade' | 'sweep'`）。
- **`ImageObject` (`type: 'image'`)**：`assetId: string`、`crop: { top: number; right: number; bottom: number; left: number }`、`cornerRadius: number`、`grading: { brightness: number; contrast: number; saturation: number; hue: number; grayscale: number }`、`chromaKey: { enabled: boolean; color: string; tolerance: number }`。
- **`VideoObject` (`type: 'video'`)**：`assetId: string`、`trimIn: number`、`trimOut: number`、`loop: boolean`、`muted: boolean`、`playbackRate: number`、`volume: number`、`cornerRadius: number`。
- **`Model3DObject` (`type: 'model3d'`)**：`assetId: string`、`lighting: { ambientColor: string; ambientIntensity: number; directionalColor: string; directionalIntensity: number; lightAzimuth: number; lightElevation: number }`。
- **`ContainerObject` (`type: 'container'`)**：任意のマスク形状（`shapePath` / `cornerRadius`）＋背景 Liquid Glass マテリアル＋`clipContent` 制御。

#### 混在型タイムライン・クリップ・アクションポイント構造

```typescript
export interface TimelineTrack {
  id: string;
  name: string;
  parentTrackId: string | null;  // フォルダ／グループトラック階層
  isGroup: boolean;
  collapsed: boolean;
  locked: boolean;
  visible: boolean;
  muted: boolean;
  solo: boolean;
  colorLabel: string;
  spaceOverride: 'inherit' | 'world' | 'hud';
}

export type TimelineClip = ObjectClip | AnimationClip | CameraClip | AudioClip;

export interface ObjectClip {
  id: string;
  kind: 'object';
  trackId: string;
  objectId: string;
  startTime: number;
  duration: number;
}

export interface AnimationClip {
  id: string;
  kind: 'animation';
  name: string;
  trackId: string;
  targetObjectIds: string[];     // 多対多バインディング対応
  staggerSeconds: number;        // 複数ターゲット間の開始遅延間隔
  startTime: number;
  duration: number;
  interpolationMode: 'to' | 'by';// 絶対指定（To） / 相対指定（By）
  loopUntilNextAP: boolean;      // 方式①：次のAP解除まで待機ループ
  byWave?: {                     // 相対指定の周期ループオプション
    enabled: boolean;
    waveform: 'sine' | 'cosine' | 'triangle' | 'sawtooth';
    frequencyHz: number;
  };
  channels: PropertyChannel[];   // プロパティ別キーフレーム＆ベジェハンドル配列
}

export interface CameraClip {
  id: string;
  kind: 'camera';
  trackId: string;
  cameraId: string;
  startTime: number;
  duration: number;
  transitionIn: {
    type: 'cut' | 'spatial3d' | 'crossfade' | 'slide' | 'push' | 'wipe' | 'zoomBlur' | 'dipToBlack' | 'dipToWhite';
    duration: number;
    direction?: 'left' | 'right' | 'up' | 'down';
    easing: BezierEasingSpec;
  };
}

export interface AudioClip {
  id: string;
  kind: 'audio';
  trackId: string;
  assetId: string;
  startTime: number;
  duration: number;
  trimIn: number;
  gain: number;                  // 音量倍率 (0.0 - 4.0)
  fadeInDuration: number;
  fadeOutDuration: number;
  playOnFastForward: 'inherit' | 'on' | 'off'; // 既定 inherit -> ON
  playOnReverse: 'inherit' | 'on' | 'off';     // 既定 inherit -> OFF
}

export interface ActionPoint {
  id: string;
  name: string;
  time: number;
  loopRegion?: {                 // 方式②：タイムライン待機ループ区間
    enabled: boolean;
    startTime: number;
    endTime: number;
    releaseMode: 'completeCycle' | 'immediateDynamic';
  };
  audioPolicy?: {
    fastForwardAudio?: boolean;
    reverseAudio?: boolean;
  };
  exportHoldSeconds: number;     // 動画書き出し時の停止秒数（既定 1.5s）
  exportLoopCycles: number;      // 待機ループ設定時の動画書き出しループ回数（既定 1回）
}
```

### 4.2 `.slvz`（パッケージ埋め込み型 ZIP コンテナ仕様）

`.slvz` は単一 ZIP コンテナ内に以下を格納する。「パッケージとして保存」により `.slv` から `.slvz` への一方向変換を生成し、`.slvz` を開いた際は「外部参照型（`.slv`）への展開保存」メニューを無効化して仕様（`SPEC.md` §1.3）を厳守する。

```text
example_project.slvz (ZIP Archive)
├── manifest.json                # format: "slivie-package", version: "1.0.0", packagedAt
├── project.slv.json             # 全 AssetRecord の packagedEntry が紐づけられたプロジェクト定義
├── assets/
│   ├── ast_01_hero.png
│   ├── ast_02_demo.mp4
│   ├── ast_03_narration.wav
│   └── ast_04_product.glb
└── scripts/
    └── scr_01_wave_text.slv.js  # 使用中の外部拡張スクリプト同梱コピー
```

### 4.3 外部スクリプト拡張仕様（`SPEC.md` §6.3 レベル2対応）

スクリプト先頭のメタデータコメントブロックを自動解析してインスペクタUIを生成し、決定論的サンドボックス関数として毎フレーム評価する。

```javascript
/* @slivie-script
 * @name フローティング発光ウェーブ
 * @target object, text
 * @param amplitude slider "振幅 (px)" min=0 max=200 step=1 default=24
 * @param frequency number "周波数 (Hz)" min=0.1 max=10 step=0.1 default=1.5
 * @param enableGlow checkbox "ガラス反射強調" default=true
 * @param tintColor color "アクセント色" default="#4fd1c5"
 * @param axis select "振動軸" options="Y軸:y,X軸:x,Z軸:z" default="y"
 */
export function evaluate(ctx, params) {
  const wave = Math.sin(ctx.time * Math.PI * 2 * params.frequency + ctx.index * 0.4) * params.amplitude;
  ctx.transform[params.axis] += wave;
  if (params.enableGlow) {
    ctx.material.glass.specularIntensity += 0.35 * (0.5 + 0.5 * Math.sin(ctx.time * 4));
  }
}
```

---

## 5. 実装フェーズ分割と進行・品質ゲート計画

コンテキスト劣化防止ルールに従い、**1チャットにつき1フェーズずつ** 実装・ビルド・自動テスト・`PROGRESS.md` 更新・Gitコミット＆タグ付け（`phase-X-done`）を行う。

### Phase 1：アプリ基盤・5ペインUIワークスペース・リアルタイムGPU描画エンジン（Liquid Glass）
- **実装内容**：
  - Electron + Vite + React + TypeScript プロジェクト構築、Vitest / Playwright テストハーネス整備。
  - データスキーマ（`.slv` / `.slvz`）、Zustand + Immer コマンド履歴（Undo/Redo）、プロジェクト新規作成／開く／保存／パッケージとして保存（`.slvz`）、参照切れ「Media Offline」表示＆「素材の再リンク」ダイアログ実装。
  - ライト／ダーク両テーマ対応の5ペインUI（上部ツールバー、左ペイン、中央ビューポート、右インスペクタ、下部タイムライン骨格）、ペイン境界ドラッグリサイズ、折りたたみ、**別ウィンドウへの切り離し（フローティング）＆再ドッキング**。
  - DaVinci Resolve方式の数値ボックス左右ドラッグスクラブ、`Ctrl+ホイール` ズーム、`Shift+ホイール` 水平スクロール、`Alt` スナップ一時無効化、ルーラー・グリッド・スマートガイド・キャンバス背景書式右クリック設定。
  - WebGL2 マルチパス描画エンジン：多層 Backdrop Blur + Liquid Glass シェーダー（全パラメータ＋内蔵プリセット＋マイプリセット保存/再利用）、プレビュー品質切替（`Full` / `1/2` / `1/4`）、エフェクトバイパスボタン、コンテナ入れ子（親子追従＋ステンシル `Clip Content` ON/OFF）、基本図形・画像オブジェクト描画。
- **完了ゲート**：型チェック・ビルド成功、スキーマ／Undo・Redo／`.slv`・`.slvz`／Media Offline再リンク／Liquid Glass シェーダー描画テスト全件PASS、`PROGRESS.md` 更新、`git tag phase-1-done`。

### Phase 2：混在型タイムライン・アクションポイント（AP）・ハイブリッドアニメーション＆音声基盤
- **実装内容**：
  - 混在型汎用タイムラインUI（オブジェクト／アニメーション／カメラ／オーディオ混在配置、フォルダトラック折りたたみ、ロック、表示切替、ミュートM／ソロS、色ラベル、秒⇔フレーム表記切替）。
  - 多対多バインディング（1対0、1対多、多対1＋Stagger遅延、相互ハイライト）。
  - クリップ端ドラッグ伸縮・移動、各種スナップ、詳細展開キーフレーム（◇）編集、**ベジェ曲線グラフエディタ**（Linear / Ease In-Out / Spring / Bounce プリセット＋自由ハンドル操作）。
  - AP配置・編集、**APスナップ編集**（AP上でキャンバス変形時に絶対指定アニメーション自動生成・更新）。
  - 絶対指定（`To`・現在値動的キャプチャ始点）＋相対指定（`By` 加算・乗算・周期関数）のハイブリッド補間評価器。
  - AP待機ループ **方式①（個別クリップ待機ループ）** および **方式②（タイムライン待機ループ区間：サイクル完了後遷移／即時動的補間遷移）** のワープゼロ動的収束エンジン。
  - **通し再生モード** ⇔ **リハーサルモード** 切替、オーディオクリップ編集（波形描画・トリミング・音量ゲイン・フェードイン／アウト・Web Audio 再生同期）。
- **完了ゲート**：To/By重ね掛け補間・Stagger・AP解除時の連続性（ワープゼロ数学検証）・タイムラインUI操作・音声同期テスト全件PASS、`PROGRESS.md` 更新、`git tag phase-2-done`。

### Phase 3：3D空間・複数カメラ＆全トランジション・裏面覗き込み制御・HUD
- **実装内容**：
  - 全オブジェクトの3D座標（`X, Y, Z`）・3軸回転（`Rx, Ry, Rz`）・スケール制御、通常2D時の `Z=0` XY平面移動ロック、**3Dギズモモード**（3軸移動・回転リング・スケールハンドル）。
  - Z距離深度ソート＋**同一Z平面の仮想極薄積層と裏面覗き込み時の描画順自動反転**（`autoFlipCoplanarOrder` ON/OFF）＋裏面表示オプション（鏡像表示／Backface Culling）。
  - 複数カメラ作成・管理、タイムライン上のカメラクリップ、**全7種カメラトランジション**（瞬時カット、3D空間飛行補間、クロスフェード、スライド／プッシュ、ワイプ、ズームブラー、ブラックアウト／ホワイトアウト経由）。
  - トラック／オブジェクト単位の **HUD空間（画面固定）** 切替。
  - ビューポート表示モード：**カメラビュー**、**フリービュー**（自由周回＆カメラフラスタム撮影枠可視化）、**デュアルビュー**（2画面左右分割または別ウィンドウ同時表示）。
- **完了ゲート**：裏面回り込み時の描画順自動反転ピクセル検証、全7種カメラトランジション描画テスト、HUD固定検証全件PASS、`PROGRESS.md` 更新、`git tag phase-3-done`。

### Phase 4：全オブジェクト種別本実装・JSONプリセット共有・外部スクリプト拡張（レベル2）
- **実装内容**：
  - **図形（ベクター）**：頂点・ベジェハンドル編集ツール、**図形の結合全5種（合体・型抜き・重なり抽出・単純型抜き・切り出し）**、線描画トリミングアニメーション、**頂点パスモーフィング**。
  - **テキスト**：フォント・字間・行間、**1文字単位アニメーション**、タイピング風表示、**数値カウントアップ／テキスト補間**、**特定行ハイライト（他行の減光・ぼかしアニメーション）**。
  - **数式**：LaTeX記法入力によるオフラインベクター数式レンダリング。
  - **コードブロック**：言語別シンタックスハイライト、行番号ON/OFF、カラーテーマ切替、**特定行ハイライト（他行の減光・ぼかしアニメーション）**。
  - **グラフ**：仕様全9種（縦棒、横棒、積み上げ棒、100%積み上げ棒、折れ線、円、帯、箱ひげ図、散布図）、ミニ表エディタ（Excel TSV / CSVコピペ対応）、グラフ要素別個別アニメーション。
  - **画像・動画・3Dモデル**：画像（トリミング・角丸・色調補正・特定色透過）、動画（MP4/WebMインポート・トリミング・ループ・ミュート・速度変更）、3Dモデル（`.glb` / `.gltf` 読み込み・3D変形・簡易ライティングキーフレーム制御）。
  - **拡張機能（レベル2）**：イージング／Liquid Glass／アニメーション構成の JSON プリセット入出力、外部 JavaScript スクリプト読み込み＋メタデータ宣言からの **インスペクタ専用UI自動生成**＋サンプルスクリプト同梱。
- **完了ゲート**：全オブジェクト種別の作成・キーフレーム・Undo/Redo・`.slv`/`.slvz` ラウンドトリップ単体テスト＆外部スクリプト自動UI生成テスト全件PASS、`PROGRESS.md` 更新、`git tag phase-4-done`。

### Phase 5：プレゼン実行モード（デュアルモニター出力・発表者ツール・本番インタラクション）
- **実装内容**：
  - プレゼン開始時のマルチモニター自動検出、発表用モニターへのフルスクリーン投影出力＋操作用モニターへの **発表者ツール** 表示（シングルモニター時はフルスクリーン単独実行＋検証用発表者ツール切替サポート）。
  - **発表者ツール**：現在投影リアルタイムプレビュー、**次のAP到達状態プレビュー**、経過タイマー（ON/OFF・リセット）、発表中タイムラインシークバー（任意ジャンプ・巻き戻し）。
  - 本番入力ステートマシン：
    - 次へ（左クリック / `→` / `Enter`）：待機中→AP解除通常再生、再生中1回目→**早回し再生（4倍速）**、早回し中2回目→**次AP到達状態へ瞬間スキップ**。
    - 戻る（`←` / `Backspace`）：前AP到達状態まで **早回し逆再生**（連打でさらに前APへスキップ）。
    - `Space` 一時停止／再開、`B` ブラックアウト切替、発光 **レーザーポインター** 表示。
    - 早回し時＝音声あり（既定）／逆再生時＝無音（既定）およびオーディオトラック・クリップ・AP単位の個別ON/OFFオーバーライド。
- **完了ゲート**：本番ステートマシン全遷移（1x→4x→瞬間スキップ、連打逆再生、音声ポリシー切替、ブラックアウト、レーザーポインター、発表者ツールシーク）E2Eテスト全件PASS、`PROGRESS.md` 更新、`git tag phase-5-done`。

### Phase 6：インポート／エクスポート（`.pptx` 双方向・MP4/WebM動画・PDF・PNG連番）
- **実装内容**：
  - **`.pptx` インポート**：スライド→AP区間（`advClick="0"` 音声連動スライドはAP停止なし自動進行区間として展開）、連続スライド間の **変形（`<p159:morph>`）検出による同一オブジェクト統合＆絶対指定アニメーション自動変換**、**SmartArt 分解**（図形・テキスト群・頂点データ化）、画像（SVG/PNG/WDP）・埋め込み音声（WAV/MP3）・標準アニメーションマッピング＋変換レポート表示。`test_assets/test1.pptx`（85スライド・Morph・音声付き）および `test_assets/test2.pptx`（72スライド・Morph）での実ファイル検証。
  - **`.pptx` エクスポート**：
    - **モードA（構造維持・近似変換）**：各AP到達状態のみ1スライド出力、AP間に `<p159:morph>`＋`!!` ペアリング自動設定、カメラ移動／ズームの逆変換配置、Liquid Glass の **①ぼかし背景焼き込みPNG埋め込み**／**②シンプル半透明変換** 選択出力。
    - **モードB（ビジュアル完全再現）**：各AP区間をGPUレンダリングしたMP4動画を生成し、スライド全面に自動再生配置。
  - **動画・PDF・静止画連番書き出し**：
    - `ffmpeg-static` を用いた **MP4 / WebM 書き出し**（解像度FHD/4K等、30/60fps、AP別／一括の停止秒数・待機ループ回数反映、オフライン合成音声付き）。
    - **PDF / PNG連番書き出し**（各AP到達状態を1ページ／1枚として出力）。
- **完了ゲート**：`test1.pptx` / `test2.pptx` / SmartArt `.pptx` インポート検証、モードA（両方式）・モードB `.pptx` 出力＆OOXML整合性・再インポート検証、MP4の `ffprobe` メタデータ（解像度・FPS・尺・音声ストリーム）検証、PDF/PNG枚数・非白紙ピクセル検証全件PASS、`PROGRESS.md` 更新、`git tag phase-6-done`。

### Phase 7：総合テスト・高負荷耐久検証・品質仕上げ・`TEST_REPORT.md` 完成
- **実装内容**：
  - 必須テスト計画（1）〜（5）を網羅する自動E2E＆ベンチマークスイートの完全実行と不具合ゼロ化：
    1. **起動・複数解像度UI検証**：`1280×720`、`1920×1080`、`2560×1440` × ライト／ダーク × デュアルビュー × ペイン折りたたみ／フローティング分離状態の全パターンでスクリーンショット撮影＋DOMバウンディングボックス自動検査（文字切れ・ボタン重なり・はみ出しゼロ確認）。
    2. **全オブジェクト・機能網羅マトリクス検証**：全要素の作成・変更・キーフレーム・Undo/Redo・`.slv`/`.slvz` 往復テスト。
    3. **実践シナリオE2Eテスト**：To+By重ね掛け・多対多+Stagger・カメラワーク・HUD・音声・方式①②待機ループを含む総合プロジェクトを構築し、通し再生・リハーサル・プレゼン実行全モードを実アプリ検証。
    4. **全入出力＆参照切れリカバリ最終検証**。
    5. **高負荷・低スペック耐久テスト**：4K〜8K画像＋多層Liquid Glass＋100個超オブジェクト＋`.glb` 3Dモデル同時配置プロジェクトにて、`Full` / `1/2` / `1/4` / `エフェクトバイパスON` それぞれの実測FPS・フレームタイム比較、ソフトウェアレンダリング（GPU制限相当）環境でのUI応答性＆タイムベース同期確認、反復再生・編集ループでのヒープ／GPUメモリリーク検証を実施。
  - 全エビデンス（実測値テーブル・スクリーンショット・検証ログ）をまとめた `TEST_REPORT.md` を作成。
- **完了ゲート**：全テストスイート100% PASS、`TEST_REPORT.md`・`PROGRESS.md` 完成、`git tag phase-7-done`。
