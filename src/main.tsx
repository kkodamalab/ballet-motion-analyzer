import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowDown,
  Download,
  Film,
  Focus,
  Layers3,
  LockKeyhole,
  Play,
  UploadCloud,
  X,
} from "lucide-react";
import { Capture } from "./Capture";
import { Compare } from "./Compare";
import { download, tables } from "./exports";
import {
  analyzeClip,
  csv,
  defaults,
  type Clip,
  type Point,
  good,
  type Settings,
} from "./metrics";
import { infer, waitMedia } from "./pose";
import { initialStyle, RangeView } from "./Views";
import "./style.css";

const steps = [
  "動画入力",
  "解析範囲指定",
  "姿勢推定",
  "比較・可視化",
  "データ出力",
];
const icons = [Film, Focus, Activity, Layers3, Download];
const seconds = (n: number) => n.toFixed(3);
const bound = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));
function Section({
  index,
  kicker,
  children,
}: {
  index: number;
  kicker: string;
  children: ReactNode;
}) {
  const Icon = icons[index];
  return (
    <section
      className="section"
      id={"step-" + (index + 1)}
      aria-labelledby={"heading-" + index}
    >
      <div className="section-head">
        <div className="section-icon">
          <Icon size={21} />
        </div>
        <div>
          <div className="kicker">{kicker}</div>
          <h2 id={"heading-" + index}>{steps[index]}</h2>
        </div>
      </div>
      {children}
    </section>
  );
}
function App() {
  const [clips, setClips] = useState<Clip[]>([]);
  const clipsRef = useRef<Clip[]>([]);
  const pending = useRef(0);
  const [active, setActive] = useState("");
  const [step, setStep] = useState(0);
  const [time, setTime] = useState(0);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [normalization, setNormalization] = useState<"px" | "scale" | "body">(
    "scale",
  );
  const [style, setStyle] = useState(initialStyle);
  const [guide, setGuide] = useState(() => {
    try {
      return localStorage.getItem("bma-guide") !== "seen";
    } catch {
      return true;
    }
  });
  const controller = useRef<AbortController | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const clip = clips.find((c) => c.id === active);
  const s = clip?.settings;
  const entries = useMemo(
    () =>
      clips
        .filter((c) => c.samples.length > 0)
        .map((clip) => ({ clip, analysis: analyzeClip(clip, normalization) })),
    [clips, normalization],
  );
  const analysis = entries.find((e) => e.clip.id === active)?.analysis;
  const go = (i: number) => {
    setStep(i);
    document
      .getElementById("step-" + (i + 1))
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  useEffect(
    () => () => {
      controller.current?.abort();
      clipsRef.current.forEach((c) => URL.revokeObjectURL(c.url));
    },
    [],
  );
  function replace(next: Clip[]) {
    clipsRef.current = next;
    setClips(next);
  }
  function edit(id: string, patch: Partial<Clip>) {
    replace(
      clipsRef.current.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    );
  }
  function choose(id: string) {
    setActive(id);
    setTime(0);
    setError("");
    setStep(1);
  }
  async function add(files: File[]) {
    setError("");
    for (const file of files) {
      if (clipsRef.current.length + pending.current >= 4) {
        setError("動画は最大4本まで登録できます。");
        break;
      }
      pending.current++;
      const url = URL.createObjectURL(file);
      const probe = document.createElement("video");
      probe.preload = "metadata";
      probe.muted = true;
      try {
        const ready = waitMedia(probe, "loadedmetadata");
        probe.src = url;
        await ready;
        if (!Number.isFinite(probe.duration)) {
          const seeked = waitMedia(probe, "seeked");
          probe.currentTime = 1e10;
          await seeked;
        }
        const duration = probe.duration;
        if (
          !Number.isFinite(duration) ||
          duration <= 0 ||
          !probe.videoWidth ||
          !probe.videoHeight
        )
          throw Error(
            "動画の長さや画像サイズを取得できません。H.264 MP4 または WebM をお試しください。",
          );
        const id = crypto.randomUUID();
        const next = {
          id,
          url,
          name: file.name,
          label: "",
          width: probe.videoWidth,
          height: probe.videoHeight,
          duration,
          settings: { ...defaults, end: duration },
          samples: [],
        };
        replace([...clipsRef.current, next]);
        choose(id);
        setNotice("動画を読み込みました。");
      } catch (e) {
        URL.revokeObjectURL(url);
        setError(
          `${file.name} · ${e instanceof Error ? e.message : String(e)}`,
        );
      } finally {
        pending.current--;
        probe.removeAttribute("src");
        probe.load();
      }
    }
  }
  function remove(id: string) {
    const current = clipsRef.current.find((c) => c.id === id);
    if (!current) return;
    URL.revokeObjectURL(current.url);
    const next = clipsRef.current.filter((c) => c.id !== id);
    replace(next);
    if (active === id) {
      setActive(next[0]?.id ?? "");
      setTime(0);
      setStep(next.length ? 1 : 0);
    }
  }
  function update(patch: Partial<Settings>) {
    if (!clip || !s || progress) return;
    const invalidates =
      Object.hasOwn(patch, "roi") || ("fps" in patch && patch.fps !== s.fps);
    if (invalidates && clip.samples.length)
      setNotice(
        "ROI またはサンプリング設定を変更しました。姿勢推定を再実行してください。",
      );
    edit(clip.id, {
      settings: { ...s, ...patch },
      ...(invalidates
        ? {
            samples: [],
            result: undefined,
            coverage: undefined,
            inferenceId: undefined,
            corrections: undefined,
          }
        : {}),
    });
  }
  function correct(
    id: string,
    inferenceId: string | undefined,
    sample: number,
    landmark: number,
    point?: Point,
  ) {
    const current = clipsRef.current.find((c) => c.id === id);
    if (
      !current ||
      current.inferenceId !== inferenceId ||
      !current.samples.find((f) => f.index === sample)?.image[landmark]
    )
      return;
    const corrections = { ...current.corrections };
    const frame = { ...corrections[sample] };
    if (point) frame[landmark] = point;
    else delete frame[landmark];
    if (Object.keys(frame).length) corrections[sample] = frame;
    else delete corrections[sample];
    edit(id, { corrections });
  }
  function seek(t: number) {
    if (!clip || !video.current) return;
    const target = bound(t, 0, clip.duration);
    video.current.currentTime = target;
    setTime(target);
  }
  function range(key: "start" | "end", value: number) {
    if (!clip || !s || !Number.isFinite(value)) return;
    const target =
      key === "start"
        ? bound(value, 0, s.end)
        : bound(value, s.start, clip.duration);
    update({ [key]: target });
    seek(target);
  }
  function stepFrame(direction: number) {
    if (!clip || !s) return;
    const observed = clip.samples.filter((f) => f.timing === "decoded");
    const adjacent =
      direction > 0
        ? observed.find((f) => f.time > time + 0.001)
        : observed.findLast((f) => f.time < time - 0.001);
    seek(
      adjacent && Math.abs(adjacent.time - time) <= 2 / s.fps
        ? adjacent.time
        : time + direction / s.fps,
    );
  }
  async function start() {
    if (!clip || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setError("");
    setNotice("");
    setStep(2);
    setProgress({ done: 0, total: 0 });
    try {
      const { samples, delegate } = await infer(
        clip,
        abort.signal,
        (done, total) => setProgress({ done, total }),
      );
      edit(clip.id, {
        samples,
        result: delegate,
        inferenceId: crypto.randomUUID(),
        corrections: undefined,
        coverage: { start: clip.settings.start, end: clip.settings.end },
      });
      const valid = analyzeClip({
        ...clip,
        samples,
        corrections: undefined,
      }).frames.filter((f) => f.angle !== null).length;
      setNotice(
        `解析完了 · 有効な身体軸 ${valid} / ${samples.length} サンプル（${delegate}）`,
      );
      setStep(3);
    } catch (e) {
      if (abort.signal.aborted) setNotice("姿勢推定を停止しました。");
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(undefined);
      controller.current = null;
    }
  }
  function save(kind: "summary" | "frames" | "landmarks" | "json" | "graph") {
    setStep(4);
    if (kind === "json") {
      const data = {
        schemaVersion: 2,
        application: "Ballet Motion Analyzer",
        version: "0.1.0",
        model: "pose_landmarker_lite/float16/1",
        normalization,
        axisStyle: style,
        personId: "person-1",
        clips: clips.map(({ url, ...clip }) => {
          const analysis = analyzeClip({ ...clip, url }, normalization);
          return {
            ...clip,
            analysis,
            landmarkInputs: analysis.frames.map(({ sample }) => ({
              sample: sample.index,
              image: sample.image.map((point) =>
                good(point, clip.settings.confidence) ? point : null,
              ),
            })),
          };
        }),
      };
      download(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
        "bma-project.json",
      );
      return;
    }
    const value =
      kind === "graph"
        ? csv([
            [
              "condition",
              "video_id",
              "time_s",
              "interval_percent",
              "tilt_signed_deg",
              "pelvis_horizontal",
              "toe_horizontal",
              "distance_unit",
              "quality",
            ],
            ...entries.flatMap(({ clip, analysis: a }) =>
              a.frames.map((f, i) => [
                clip.label,
                clip.id,
                f.sample.time,
                ((f.sample.time - clip.settings.start) /
                  (clip.settings.end - clip.settings.start)) *
                  100,
                f.angle,
                a.motion.pelvis.perFrame[i]?.horizontal,
                a.motion.toe.perFrame[i]?.horizontal,
                a.unit,
                f.quality,
              ]),
            ),
          ])
        : tables(entries)[kind];
    download(
      new Blob([value], { type: "text/csv;charset=utf-8" }),
      `bma-${kind}.csv`,
    );
  }
  return (
    <>
      <header className="top">
        <div className="top-inner">
          <a href="#main" className="brand">
            <span>
              <Activity size={21} />
            </span>
            Ballet Motion Analyzer
          </a>
          <div className="privacy">
            <LockKeyhole size={15} /> 動画は端末内で処理
          </div>
        </div>
      </header>
      <main id="main">
        <div className="hero">
          <div className="hero-content">
            <div className="kicker">
              <span className="dot" /> バレエ動作の研究用ツール
            </div>
            <h1>回転動作の解析</h1>
            <p>
              動画から身体軸の傾きや支持足の移動を測定し、
              <br className="desktop-break" />
              シューズ条件ごとの回転動作を比較できます。
            </p>
            <a href="#step-1" className="primary hero-link">
              動画を入力する <ArrowDown size={17} />
            </a>
          </div>
          <div className="hero-visual" aria-hidden="true">
            <div className="orbit orbit-large" />
            <div className="orbit orbit-small" />
            <div className="orbit orbit-mid" />
            <div className="axis-visual" />
            <div className="axis-tilt" />
            <i className="orb-point p1" />
            <i className="orb-point p2" />
            <i className="orb-point p3" />
          </div>
        </div>
        <nav className="steps" aria-label="解析の進行状況">
          {steps.map((label, i) => (
            <button
              key={label}
              aria-current={step === i ? "step" : undefined}
              className={step === i ? "current" : ""}
              onClick={() => go(i)}
            >
              <span>STEP {i + 1}</span>
              <strong>{label}</strong>
            </button>
          ))}
        </nav>
        {guide && (
          <aside className="guide">
            <div>
              <strong>はじめての方へ</strong>
              <p>
                動画を追加し、回転を含む時間区間を選んで姿勢推定を開始します。解析結果はこのページで比較・保存できます。
              </p>
            </div>
            <button
              aria-label="操作ガイドを閉じる"
              onClick={() => {
                setGuide(false);
                try {
                  localStorage.setItem("bma-guide", "seen");
                } catch {
                  /* private browsing */
                }
              }}
            >
              <X size={18} />
            </button>
          </aside>
        )}
        {error && (
          <div className="notice error" role="alert">
            {error}
            <button aria-label="エラーを閉じる" onClick={() => setError("")}>
              <X size={17} />
            </button>
          </div>
        )}
        {notice && (
          <div className="notice" role="status">
            {notice}
          </div>
        )}
        <Section index={0} kicker="STEP 1">
          <div className="input-grid">
            <label
              className={`drop ${drag ? "drag" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                if (!progress) void add(Array.from(e.dataTransfer.files));
              }}
            >
              <UploadCloud size={29} />
              <strong>動画ファイルを選択</strong>
              <small>ここにドラッグ＆ドロップできます</small>
              <small>MP4・WebM など ／ 最大4本</small>
              <input
                type="file"
                aria-label="動画ファイルを選択"
                accept="video/*,.mov,.mp4,.webm"
                multiple
                disabled={!!progress}
                onChange={(e) => {
                  void add(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
            </label>
            <details className="capture-box">
              <summary>画面録画・YouTube から入力</summary>
              <Capture
                add={(file) => {
                  if (!progress) void add([file]);
                  else
                    setError("姿勢推定が終了してから録画を追加してください。");
                }}
              />
            </details>
          </div>
          {clips.length > 0 && (
            <div className="clip-list">
              {clips.map((c, i) => (
                <div
                  key={c.id}
                  className={`clip-row ${c.id === active ? "active-clip" : ""}`}
                >
                  <button
                    disabled={!!progress}
                    onClick={() => choose(c.id)}
                    aria-pressed={c.id === active}
                  >
                    <Film size={16} /> 動画 {i + 1} を選択
                  </button>
                  <label>
                    動画名
                    <input
                      aria-label={`動画 ${i + 1} の名前`}
                      value={c.name}
                      onChange={(e) => edit(c.id, { name: e.target.value })}
                    />
                  </label>
                  <label>
                    条件ラベル
                    <input
                      aria-label={`動画 ${i + 1} の条件ラベル`}
                      placeholder="例：シューズ A"
                      value={c.label}
                      onChange={(e) => edit(c.id, { label: e.target.value })}
                    />
                  </label>
                  <button
                    disabled={!!progress}
                    onClick={() => remove(c.id)}
                    aria-label={`動画 ${i + 1} を削除`}
                  >
                    <X size={17} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Section>
        <Section index={1} kicker="STEP 2">
          {!clip || !s ? (
            <p className="empty">動画を追加すると解析区間を指定できます。</p>
          ) : (
            <fieldset disabled={!!progress} className="range-layout">
              <div>
                <RangeView
                  key={clip.id}
                  {...{ clip, video, update }}
                  timeChange={setTime}
                />
                <p className="hint">
                  ROI
                  には解析中の頭から爪先までが収まるようにしてください。指定が空の場合は全画面を使用します。
                </p>
              </div>
              <div className="range-controls">
                <label>
                  現在位置 <output>{seconds(time)} 秒</output>
                  <input
                    type="range"
                    min="0"
                    max={clip.duration}
                    step=".001"
                    value={time}
                    onChange={(e) => seek(+e.target.value)}
                  />
                </label>
                <div className="row">
                  <button onClick={() => stepFrame(-1)}>前フレームへ</button>
                  <button onClick={() => stepFrame(1)}>次フレームへ</button>
                </div>
                <div className="timeline-labels">
                  <label htmlFor="range-start">開始ハンドル</label>
                  <label htmlFor="range-end">終了ハンドル</label>
                </div>
                <div
                  className="range-track"
                  style={{
                    background: `linear-gradient(to right,#e8e2ee ${(s.start / clip.duration) * 100}%,#b69be5 ${(s.start / clip.duration) * 100}% ${(s.end / clip.duration) * 100}%,#e8e2ee ${(s.end / clip.duration) * 100}%)`,
                  }}
                >
                  <input
                    id="range-start"
                    aria-label="解析開始ハンドル"
                    type="range"
                    min="0"
                    max={clip.duration}
                    step=".001"
                    value={s.start}
                    onChange={(e) => range("start", +e.target.value)}
                  />
                  <input
                    id="range-end"
                    aria-label="解析終了ハンドル"
                    type="range"
                    min="0"
                    max={clip.duration}
                    step=".001"
                    value={s.end}
                    onChange={(e) => range("end", +e.target.value)}
                  />
                </div>
                <div className="row">
                  <label>
                    開始（秒）
                    <input
                      aria-label="開始時刻"
                      type="number"
                      min="0"
                      max={s.end}
                      step=".001"
                      value={+seconds(s.start)}
                      onChange={(e) => range("start", +e.target.value)}
                    />
                  </label>
                  <label>
                    終了（秒）
                    <input
                      aria-label="終了時刻"
                      type="number"
                      min={s.start}
                      max={clip.duration}
                      step=".001"
                      value={+seconds(s.end)}
                      onChange={(e) => range("end", +e.target.value)}
                    />
                  </label>
                </div>
                <p className="hint">
                  名目サンプル位置 {Math.floor(s.start * s.fps) + 1}〜
                  {Math.max(1, Math.ceil(s.end * s.fps))}（{s.fps} Hz）。
                  {analysis?.frames.length
                    ? ` 範囲内の取得サンプル #${analysis.frames[0].sample.index + 1}〜#${analysis.frames.at(-1)!.sample.index + 1}。`
                    : ""}
                  フレーム移動には取得済みの動画時刻を優先し、それ以外は名目間隔を使います。
                </p>
                <details>
                  <summary>詳細設定 · 参照線と回転イベント</summary>
                  <p>
                    画像上の鉛直線を優先します。床面線のみを指定した場合は、画像内の床面線に直交する方向を仮の鉛直とします。距離換算は校正線と同程度の奥行きに限った近似です。
                  </p>
                  <label>
                    距離線の実距離（m）
                    <input
                      type="number"
                      min=".001"
                      step=".01"
                      value={s.meters}
                      onChange={(e) =>
                        update({ meters: Math.max(0, +e.target.value) })
                      }
                    />
                  </label>
                  <div className="row">
                    <button
                      onClick={() =>
                        update({
                          eventStart: time,
                          eventEnd:
                            s.eventEnd !== undefined && s.eventEnd < time
                              ? undefined
                              : s.eventEnd,
                        })
                      }
                    >
                      現在位置を回転開始に設定
                    </button>
                    <button
                      disabled={
                        s.eventStart !== undefined && time <= s.eventStart
                      }
                      onClick={() => update({ eventEnd: time })}
                    >
                      現在位置を回転終了に設定
                    </button>
                  </div>
                  <p>
                    開始 {s.eventStart?.toFixed(3) ?? "未指定"} ／ 終了{" "}
                    {s.eventEnd?.toFixed(3) ?? "未指定"} 秒
                  </p>
                  <button
                    onClick={() =>
                      update({ eventStart: undefined, eventEnd: undefined })
                    }
                  >
                    回転イベントを消去
                  </button>
                </details>
              </div>
            </fieldset>
          )}
        </Section>
        <Section index={2} kicker="STEP 3">
          <p>
            MediaPipe
            で1人の姿勢を推定します。画面に複数人がいる場合は、対象者の全身を
            ROI に収めてください。
          </p>
          {clip && s && (
            <details>
              <summary>詳細設定 · 推定と身体軸</summary>
              <fieldset className="settings" disabled={!!progress}>
                <label>
                  観測間隔（Hz）
                  <input
                    type="number"
                    min="1"
                    max="30"
                    value={s.fps}
                    onChange={(e) =>
                      update({ fps: bound(+e.target.value, 1, 30) })
                    }
                  />
                </label>
                <label>
                  品質しきい値
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step=".05"
                    value={s.confidence}
                    onChange={(e) =>
                      update({ confidence: bound(+e.target.value, 0, 1) })
                    }
                  />
                </label>
                <label>
                  身体軸
                  <select
                    value={s.axis}
                    onChange={(e) =>
                      update({ axis: e.target.value as Settings["axis"] })
                    }
                  >
                    <option value="shoulder">肩中心 − 骨盤中心</option>
                    <option value="head">頭部 − 骨盤中心</option>
                    <option value="foot">肩中心 − 支持足首</option>
                    <option value="custom">任意の2ランドマーク</option>
                  </select>
                </label>
                {s.axis === "custom" &&
                  (["top", "bottom"] as const).map((key, i) => (
                    <label key={key}>
                      {i ? "下端" : "上端"}ランドマーク ID
                      <input
                        type="number"
                        min="0"
                        max="32"
                        value={s[key]}
                        onChange={(e) =>
                          update({
                            [key]: Math.round(bound(+e.target.value, 0, 32)),
                          })
                        }
                      />
                    </label>
                  ))}
                <label>
                  支持足
                  <select
                    value={s.foot}
                    onChange={(e) =>
                      update({ foot: e.target.value as Settings["foot"] })
                    }
                  >
                    <option value="left">左</option>
                    <option value="right">右</option>
                    <option value="auto">自動（実験的指標）</option>
                  </select>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={s.smooth}
                    onChange={(e) => update({ smooth: e.target.checked })}
                  />
                  3サンプル平均で平滑化
                </label>
              </fieldset>
              <p className="hint">
                自動選択は爪先・踵・足首の画像上の移動速度を比較する近似です。左右の信頼度と映像を確認し、必要に応じて手動で指定してください。
              </p>
            </details>
          )}
          <div className="row action-row">
            <button
              className="primary"
              disabled={!clip || !!progress || s?.start === s?.end}
              onClick={() => void start()}
            >
              <Play size={17} />
              姿勢推定を開始
            </button>
            {progress && (
              <>
                <button onClick={() => controller.current?.abort()}>
                  推定を停止
                </button>
                <progress
                  aria-label="姿勢推定の進捗"
                  value={
                    progress.total ? progress.done / progress.total : undefined
                  }
                />
                <output>
                  {progress.total
                    ? `${Math.round((100 * progress.done) / progress.total)}% · ${progress.done} / ${progress.total} サンプル`
                    : "モデルを準備しています…"}
                </output>
              </>
            )}
          </div>
          {analysis && (
            <details>
              <summary>データ品質 · 欠損と異常ジャンプ</summary>
              {(s!.start < (clip!.coverage?.start ?? s!.start) - 0.001 ||
                s!.end > (clip!.coverage?.end ?? s!.end) + 0.001) && (
                <p className="warning">
                  解析区間の一部は未観測です。追加区間を集計するには姿勢推定を再実行してください。
                </p>
              )}
              <p>
                有効な身体軸{" "}
                {analysis.frames.filter((f) => f.angle !== null).length}件 ／
                取得サンプル {analysis.frames.length}件
              </p>
              <div className="quality-strip" aria-label="時系列の品質">
                {analysis.frames
                  .filter(
                    (_, i) =>
                      i %
                        Math.max(1, Math.ceil(analysis.frames.length / 350)) ===
                      0,
                  )
                  .map((f) => (
                    <span
                      key={f.sample.index}
                      data-quality={f.quality}
                      title={`${seconds(f.sample.time)}秒 · ${f.quality}`}
                    />
                  ))}
              </div>
              <p>緑：有効 ／ 灰：欠損 ／ 黄：低信頼度 ／ 赤：異常ジャンプ</p>
              {analysis.frames.flatMap((f, i) => {
                const previous = analysis.frames[i - 1],
                  messages: string[] = [];
                if (previous && f.sample.index > previous.sample.index + 1)
                  messages.push(
                    `${seconds(previous.sample.time)}〜${seconds(f.sample.time)} 秒 · サンプルの間に未観測枠`,
                  );
                if (f.quality !== "valid")
                  messages.push(
                    `${seconds(f.sample.time)} 秒 · ${{ missing: "人物未検出", low_confidence: "低信頼度または軸を計算できない", jump: "異常ジャンプ（要確認）" }[f.quality]}`,
                  );
                return messages.map((message) => (
                  <div key={message}>{message}</div>
                ));
              })}
            </details>
          )}
        </Section>
        <Section index={3} kicker="STEP 4">
          <p className="warning">
            画角や撮影距離が異なる動画の px
            値は直接比較できません。カメラ移動も見かけ上の変位を生みます。座標正規化と距離換算は実験的指標です。
          </p>
          {!!entries.length && (
            <details>
              <summary>詳細設定 · 表示と座標正規化</summary>
              <div className="settings">
                <label>
                  比較の距離単位
                  <select
                    value={normalization}
                    onChange={(e) =>
                      setNormalization(e.target.value as typeof normalization)
                    }
                  >
                    <option value="scale">校正距離（未設定の場合は px）</option>
                    <option value="px">画像座標 px</option>
                    <option value="body">平均胴体長で正規化</option>
                  </select>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={style.enabled}
                    onChange={(e) =>
                      setStyle({ ...style, enabled: e.target.checked })
                    }
                  />
                  身体軸を表示
                </label>
                <label>
                  身体軸の色
                  <input
                    type="color"
                    value={style.color}
                    onChange={(e) =>
                      setStyle({ ...style, color: e.target.value })
                    }
                  />
                </label>
                <label>
                  身体軸の太さ
                  <input
                    type="range"
                    min="1"
                    max="12"
                    step="1"
                    value={style.width}
                    onChange={(e) =>
                      setStyle({ ...style, width: +e.target.value })
                    }
                  />
                </label>
                <label>
                  身体軸の透明度
                  <input
                    type="range"
                    min=".05"
                    max="1"
                    step=".05"
                    value={style.opacity}
                    onChange={(e) =>
                      setStyle({ ...style, opacity: +e.target.value })
                    }
                  />
                </label>
              </div>
            </details>
          )}
          <Compare all={entries} style={style} onCorrection={correct} />
        </Section>
        <Section index={4} kicker="STEP 5">
          <p>
            動画と解析はこのページを開いている間、端末内に保持されます。CSV
            では欠損値を空欄にし、品質と時刻の出典を記録します。JSON
            には生ランドマーク、解析設定、参照線とイベントを保存します。
          </p>
          <div className="row exports">
            {(
              [
                ["landmarks", "ランドマーク CSV"],
                ["frames", "フレーム別 CSV"],
                ["summary", "条件別サマリー CSV"],
                ["graph", "比較グラフ CSV"],
                ["json", "解析プロジェクト JSON"],
              ] as const
            ).map(([kind, label]) => (
              <button
                key={kind}
                onClick={() => save(kind)}
                disabled={kind === "json" ? !clips.length : !entries.length}
              >
                <Download size={16} />
                {label}
              </button>
            ))}
          </div>
        </Section>
      </main>
      <footer>
        <strong>Ballet Motion Analyzer</strong>
        <span>v0.1.0 · ブラウザ内解析</span>
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
