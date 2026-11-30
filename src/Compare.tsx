import { useEffect, useRef, useState } from "react";
import { Play, Pause } from "lucide-react";
import {
  drawFrame,
  Graph,
  Summary,
  type AxisStyle,
  type Display,
} from "./Views";
import { png, type Entry } from "./exports";

const modes = {
  video: "元映像のみ",
  overlay: "元映像＋スケルトン",
  skeleton: "スケルトンのみ",
  axis: "身体軸のみ",
  trail: "軌跡表示",
};
type Sync = "individual" | "clock" | "event" | "percent";
export function Compare({ all, style }: { all: Entry[]; style: AxisStyle }) {
  const [mode, setMode] = useState<Display>("overlay");
  const [sync, setSync] = useState<Sync>("individual");
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const entries = all.filter((e) => !selected.includes(e.clip.id));
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const effectiveSync =
    sync === "event" &&
    entries.some(
      (e) =>
        e.clip.settings.eventStart === undefined ||
        e.clip.settings.eventStart < e.clip.settings.start ||
        e.clip.settings.eventStart >= e.clip.settings.end,
    )
      ? "individual"
      : sync;
  const origin = (entry: Entry) =>
    effectiveSync === "event"
      ? entry.clip.settings.eventStart!
      : entry.clip.settings.start;
  const duration = (entry: Entry) =>
    Math.max(0, entry.clip.settings.end - origin(entry));
  const limit = Math.max(0.001, ...entries.map(duration));
  const time = (entry: Entry, p: number) =>
    origin(entry) +
    Math.min(
      duration(entry),
      effectiveSync === "percent" ? p * duration(entry) : p * limit,
    );
  function seek(p: number) {
    setPosition(p);
    for (const entry of entries) {
      const video = videos.current.get(entry.clip.id);
      if (video && video.readyState >= 1) video.currentTime = time(entry, p);
    }
  }
  useEffect(() => {
    if (!playing || effectiveSync === "individual") return;
    const start = performance.now(),
      initial = position;
    let handle: number;
    function tick(now: number) {
      const p = Math.min(1, initial + (now - start) / 1000 / limit);
      setPosition(p);
      for (const entry of entries) {
        const video = videos.current.get(entry.clip.id);
        if (!video || video.readyState < 1) continue;
        const target = time(entry, p);
        if (target >= entry.clip.settings.end - 0.015) video.pause();
        if (Math.abs(video.currentTime - target) > 0.15)
          video.currentTime = target;
      }
      if (p >= 1) {
        for (const entry of entries) {
          const v = videos.current.get(entry.clip.id);
          v?.pause();
          if (v && v.readyState >= 1) v.currentTime = time(entry, 1);
        }
        setPlaying(false);
      } else handle = requestAnimationFrame(tick);
    }
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
    // The play command initializes a fixed synchronization clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, effectiveSync, limit, all]);
  function pause() {
    videos.current.forEach((video) => video.pause());
    setPlaying(false);
  }
  async function play() {
    setError("");
    const start = position >= 1 ? 0 : position;
    seek(start);
    try {
      await Promise.all(
        entries.map(async (entry) => {
          const video = videos.current.get(entry.clip.id);
          if (!video || time(entry, start) >= entry.clip.settings.end) return;
          video.playbackRate =
            effectiveSync === "percent"
              ? Math.min(4, Math.max(0.25, duration(entry) / limit))
              : 1;
          await video.play();
        }),
      );
      setPlaying(true);
    } catch {
      pause();
      setError(
        "同期再生を開始できませんでした。動画の読み込みを確認してください。",
      );
    }
  }
  if (!all.length)
    return (
      <p className="empty">
        姿勢推定が完了すると、ここに映像・グラフ・比較表が表示されます。
      </p>
    );
  return (
    <>
      <fieldset className="condition-options">
        <legend>比較に含める動画</legend>
        {all.map((e) => (
          <label key={e.clip.id}>
            <input
              type="checkbox"
              checked={!selected.includes(e.clip.id)}
              onChange={(event) => {
                pause();
                setSelected((old) =>
                  event.target.checked
                    ? old.filter((id) => id !== e.clip.id)
                    : [...old, e.clip.id],
                );
              }}
            />
            {e.clip.label || e.clip.name}
          </label>
        ))}
      </fieldset>
      <div className="row">
        <label>
          表示モード
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as Display)}
          >
            {Object.entries(modes).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          再生方式
          <select
            value={sync}
            onChange={(e) => {
              pause();
              setPosition(0);
              setSync(e.target.value as Sync);
              videos.current.forEach((v) => (v.playbackRate = 1));
            }}
          >
            <option value="individual">個別再生</option>
            <option value="clock">同時再生</option>
            <option value="event">回転開始イベント同期</option>
            <option value="percent">解析区間 0〜100% 同期</option>
          </select>
        </label>
        {effectiveSync !== "individual" && entries.length > 0 && (
          <>
            <button onClick={playing ? pause : () => void play()}>
              {playing ? <Pause size={16} /> : <Play size={16} />}{" "}
              {playing ? "同期再生を停止" : "同期再生を開始"}
            </button>
            <label>
              同期位置
              <input
                aria-label="同期位置"
                type="range"
                min="0"
                max="1"
                step=".001"
                value={position}
                onChange={(e) => {
                  pause();
                  seek(+e.target.value);
                }}
              />
            </label>
          </>
        )}
      </div>
      {sync === "event" && effectiveSync === "individual" && (
        <p role="status">
          比較する全動画の解析区間内に回転開始イベントを設定してください。
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="compare-grid">
        {entries.map((entry, i) => (
          <Tile
            key={entry.clip.id}
            {...{ entry, mode, style }}
            index={i}
            individual={effectiveSync === "individual"}
            register={(id, video) => {
              if (video) videos.current.set(id, video);
              else videos.current.delete(id);
            }}
          />
        ))}
      </div>
      {entries.length > 0 && (
        <>
          <h3>条件別時系列</h3>
          <Graph entries={entries} />
          <h3>比較表</h3>
          <Summary entries={entries} />
        </>
      )}
    </>
  );
}
function Tile({
  entry,
  mode,
  style,
  index,
  individual,
  register,
}: {
  entry: Entry;
  mode: Display;
  style: AxisStyle;
  index: number;
  individual: boolean;
  register: (id: string, v: HTMLVideoElement | null) => void;
}) {
  const { clip, analysis } = entry;
  const [zoom, setZoom] = useState(1);
  const video = useRef<HTMLVideoElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    register(clip.id, video.current);
    return () => register(clip.id, null);
  }, [clip.id]);
  useEffect(() => {
    const v = video.current,
      ctx = canvas.current?.getContext("2d");
    if (!v || !ctx) return;
    let handle: number;
    function draw() {
      drawFrame(ctx!, clip, analysis, v!.currentTime, v!, mode, style);
    }
    function animate() {
      draw();
      if (!v!.paused) handle = requestAnimationFrame(animate);
    }
    const events = ["loadeddata", "seeked", "pause", "timeupdate"];
    events.forEach((event) => v.addEventListener(event, draw));
    v.addEventListener("play", animate);
    if (v.paused) draw();
    else animate();
    return () => {
      cancelAnimationFrame(handle);
      events.forEach((event) => v.removeEventListener(event, draw));
      v.removeEventListener("play", animate);
    };
  }, [clip, analysis, mode, style]);
  function snapshot(display: Display) {
    if (!video.current) return;
    const image = document.createElement("canvas");
    image.width = clip.width;
    image.height = clip.height;
    drawFrame(
      image.getContext("2d")!,
      clip,
      analysis,
      video.current.currentTime,
      video.current,
      display,
      style,
    );
    png(image, `BMA-${index + 1}-${display}.png`);
  }
  return (
    <article className="result-tile">
      <h3>{clip.label || clip.name}</h3>
      <div
        className="video-shell"
        style={{ aspectRatio: clip.width + "/" + clip.height }}
      >
        <canvas
          ref={canvas}
          width={clip.width}
          height={clip.height}
          data-testid="result-canvas"
          style={{ transform: `scale(${zoom})` }}
        />
      </div>
      <video
        ref={video}
        className={individual ? "result-video" : "result-video sync-hidden"}
        src={clip.url}
        muted
        playsInline
        controls={individual}
        preload="auto"
        onLoadedMetadata={(e) => {
          e.currentTarget.currentTime = clip.settings.start;
        }}
      />
      <label>
        表示倍率{" "}
        <input
          type="range"
          min="1"
          max="2.5"
          step=".1"
          value={zoom}
          onChange={(e) => setZoom(+e.target.value)}
        />
        {zoom.toFixed(1)}×
      </label>
      <p>
        支持足{" "}
        {analysis.side === "left"
          ? "左"
          : analysis.side === "right"
            ? "右"
            : "判定保留"}
        {clip.settings.foot === "auto" ? "（実験的推定）" : ""}
        {analysis.duration !== null
          ? ` · 回転イベント間 ${analysis.duration.toFixed(3)} 秒`
          : ""}
      </p>
      <div className="row">
        <button onClick={() => snapshot("overlay")}>映像＋骨格 PNG</button>
        <button onClick={() => snapshot("skeleton")}>骨格 PNG</button>
      </div>
    </article>
  );
}
