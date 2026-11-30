import { useRef, useState, type PointerEvent, type RefObject } from "react";
import { DrawingUtils, PoseLandmarker } from "@mediapipe/tasks-vision";
import {
  good,
  normalize,
  pointNames,
  type Analysis,
  type Clip,
  type Point,
  type Rect,
  type Segment,
} from "./metrics";
import { png, svgPng, type Entry } from "./exports";

type Geometry = "roi" | "floor" | "vertical" | "scale";
type Tool = Geometry | "move" | "resize";
export type Display = "video" | "overlay" | "skeleton" | "axis" | "trail";
export type AxisStyle = {
  color: string;
  width: number;
  opacity: number;
  enabled: boolean;
};
export const initialStyle: AxisStyle = {
  color: "#e26f52",
  width: 3,
  opacity: 1,
  enabled: true,
};
const line = (a: Point, b: Point) => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
export function nearest(clip: Clip, analysis: Analysis, time: number) {
  const closest = analysis.frames.reduce<
    Analysis["frames"][number] | undefined
  >(
    (best, f) =>
      !best ||
      Math.abs(f.sample.time - time) < Math.abs(best.sample.time - time)
        ? f
        : best,
    undefined,
  );
  return closest &&
    Math.abs(closest.sample.time - time) <= 0.75 / clip.settings.fps
    ? closest
    : undefined;
}
export function RangeView({
  clip,
  video,
  update,
  timeChange,
}: {
  clip: Clip;
  video: RefObject<HTMLVideoElement | null>;
  update: (patch: Partial<Clip["settings"]>) => void;
  timeChange: (time: number) => void;
}) {
  const [tool, setTool] = useState<Tool>("roi");
  const [draft, setDraft] = useState<Segment>();
  const anchor = useRef<{ start: Point; roi?: Rect; tool: Tool } | null>(null);
  const s = clip.settings;
  if (!clip.width) return null;
  const pos = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: clamp(((e.clientX - box.left) / box.width) * clip.width, clip.width),
      y: clamp(((e.clientY - box.top) / box.height) * clip.height, clip.height),
    };
  };
  const rectangle = ([a, b]: Segment): Rect => ({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  });
  let roi = s.roi;
  if (draft && anchor.current) {
    const [a, b] = draft,
      r = anchor.current.roi;
    if (anchor.current.tool === "roi") roi = rectangle(draft);
    if (r && anchor.current.tool === "move")
      roi = {
        ...r,
        x: clamp(r.x + b.x - a.x, clip.width - r.w),
        y: clamp(r.y + b.y - a.y, clip.height - r.h),
      };
    if (r && anchor.current.tool === "resize")
      roi = { ...r, w: Math.max(1, b.x - r.x), h: Math.max(1, b.y - r.y) };
  }
  const labels = {
    roi: "ROI を描画",
    move: "ROI を移動",
    resize: "ROI の右下を調整",
    floor: "床面線を描画",
    vertical: "鉛直線を描画",
    scale: "距離線を描画",
  };
  return (
    <>
      <div
        className="video-shell range-video"
        style={{ aspectRatio: clip.width + "/" + clip.height }}
      >
        <video
          key={clip.id}
          ref={video}
          src={clip.url}
          muted
          playsInline
          onTimeUpdate={(e) => timeChange(e.currentTarget.currentTime)}
          onSeeked={(e) => timeChange(e.currentTarget.currentTime)}
        />
        <svg
          data-testid="geometry"
          viewBox={`0 0 ${clip.width} ${clip.height}`}
          preserveAspectRatio="none"
          aria-label="動画上の解析範囲と参照線"
          onPointerDown={(e) => {
            const p = pos(e);
            e.currentTarget.setPointerCapture(e.pointerId);
            anchor.current = { start: p, tool, roi: s.roi };
            setDraft([p, p]);
          }}
          onPointerMove={(e) => {
            if (anchor.current) setDraft([anchor.current.start, pos(e)]);
          }}
          onPointerCancel={() => {
            anchor.current = null;
            setDraft(undefined);
          }}
          onPointerUp={(e) => {
            const drag = anchor.current;
            if (!drag) return;
            const end = pos(e);
            if (tool === "roi") {
              const r = rectangle([drag.start, end]);
              if (r.w >= 2 && r.h >= 2) update({ roi: r });
            } else if (tool === "move" && drag.roi) {
              const r = drag.roi;
              update({
                roi: {
                  ...r,
                  x: clamp(r.x + end.x - drag.start.x, clip.width - r.w),
                  y: clamp(r.y + end.y - drag.start.y, clip.height - r.h),
                },
              });
            } else if (tool === "resize" && drag.roi) {
              const r = drag.roi;
              update({
                roi: {
                  ...r,
                  w: Math.max(1, end.x - r.x),
                  h: Math.max(1, end.y - r.y),
                },
              });
            } else if (
              tool !== "move" &&
              tool !== "resize" &&
              Math.hypot(end.x - drag.start.x, end.y - drag.start.y) >= 2
            )
              update({ [tool]: [drag.start, end] });
            anchor.current = null;
            setDraft(undefined);
          }}
        >
          {roi && (
            <rect
              data-testid="roi"
              x={roi.x}
              y={roi.y}
              width={roi.w}
              height={roi.h}
              fill="#baadf126"
              stroke="#c2afff"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {(["floor", "vertical", "scale"] as const).map((key, i) => {
            const segment = (tool === key && draft) || s[key];
            return (
              segment && (
                <line
                  key={key}
                  {...line(...segment)}
                  stroke={["#f4b060", "#81efce", "#df8fff"][i]}
                  strokeWidth="3"
                  vectorEffect="non-scaling-stroke"
                />
              )
            );
          })}
        </svg>
      </div>
      <div className="row geometry-tools">
        {(Object.keys(labels) as Tool[]).map((key) => (
          <button
            key={key}
            aria-pressed={tool === key}
            disabled={(key === "move" || key === "resize") && !s.roi}
            className={tool === key ? "selected" : ""}
            onClick={() => setTool(key)}
          >
            {labels[key]}
          </button>
        ))}
      </div>
      <div className="row">
        {(["roi", "floor", "vertical", "scale"] as Geometry[])
          .filter((key) => s[key])
          .map((key) => (
            <button key={key} onClick={() => update({ [key]: undefined })}>
              {
                {
                  roi: "ROI",
                  floor: "床面線",
                  vertical: "鉛直線",
                  scale: "距離線",
                }[key]
              }
              を削除
            </button>
          ))}
      </div>
    </>
  );
}
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  analysis: Analysis,
  time: number,
  video: HTMLVideoElement,
  mode: Display,
  style: AxisStyle,
  sampleIndex?: number,
) {
  ctx.clearRect(0, 0, clip.width, clip.height);
  const background = mode === "video" || mode === "overlay" || mode === "trail";
  if (background && video.readyState >= 2)
    ctx.drawImage(video, 0, 0, clip.width, clip.height);
  else {
    ctx.fillStyle = "#191827";
    ctx.fillRect(0, 0, clip.width, clip.height);
  }
  const frame =
    sampleIndex === undefined
      ? nearest(clip, analysis, time)
      : analysis.frames.find((f) => f.sample.index === sampleIndex);
  const stroke = (a: Point, b: Point, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  };
  if (frame && (mode === "overlay" || mode === "skeleton")) {
    for (const { start, end } of PoseLandmarker.POSE_CONNECTIONS) {
      const a = frame.sample.image[start],
        b = frame.sample.image[end];
      if (
        good(a, clip.settings.confidence) &&
        good(b, clip.settings.confidence)
      )
        stroke(a, b, "#82e1cb", Math.max(2, clip.width / 360));
    }
    const drawing = new DrawingUtils(ctx);
    drawing.drawLandmarks(
      frame.sample.image
        .map((p) => ({
          x: p.x / clip.width,
          y: p.y / clip.height,
          z: 0,
          visibility: 1,
        }))
        .filter((_, i) =>
          good(frame.sample.image[i], clip.settings.confidence),
        ),
      { color: "#fff", radius: Math.max(2, clip.width / 350), lineWidth: 1 },
    );
  }
  if (frame && (mode === "overlay" || mode === "skeleton")) {
    for (const point of frame.sample.image) {
      if (!point.manual) continue;
      ctx.fillStyle = "#ffd168";
      ctx.beginPath();
      ctx.arc(point.x, point.y, Math.max(4, clip.width / 200), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (frame?.top && frame.bottom && mode !== "video" && style.enabled) {
    ctx.save();
    ctx.globalAlpha = style.opacity;
    stroke(
      frame.top,
      frame.bottom,
      style.color,
      (style.width * clip.width) / 640,
    );
    ctx.restore();
  }
  if (mode === "trail")
    for (const [i, k] of pointNames.entries())
      for (let n = 1; n < analysis.frames.length; n++) {
        const prev = analysis.frames[n - 1],
          next = analysis.frames[n];
        if (next.sample.time > time) break;
        if (
          next.sample.index !== prev.sample.index + 1 ||
          next.sample.time - prev.sample.time > 2 / clip.settings.fps
        )
          continue;
        const a = prev.points[k],
          b = next.points[k];
        if (a && b) stroke(a, b, colors[i], Math.max(2, clip.width / 320));
      }
}
export const colors = [
  "#7753c5",
  "#ce6049",
  "#218e76",
  "#306ab6",
  "#b08532",
  "#88636d",
];
const fmt = (v: number | null) => (v === null ? "—" : v.toFixed(2));
export function Graph({ entries }: { entries: Entry[] }) {
  const graph = useRef<SVGSVGElement>(null);
  const [domain, setDomain] = useState<"percent" | "time">("percent");
  const [measure, setMeasure] = useState<"angle" | "pelvis" | "toe">("angle");
  const maxTime = Math.max(
    0.01,
    ...entries.map((e) => e.clip.settings.end - e.clip.settings.start),
  );
  const data = entries.map(({ clip, analysis }) =>
    analysis.frames.map((f, i) => ({
      f,
      v:
        measure === "angle"
          ? f.angle
          : (analysis.motion[measure].perFrame[i]?.horizontal ?? null),
      t:
        domain === "percent"
          ? (normalize(f.sample.time, clip.settings.start, clip.settings.end) ??
              0) / 100
          : (f.sample.time - clip.settings.start) / maxTime,
    })),
  );
  const max = data.reduce(
    (bound, series) =>
      series.reduce((m, p) => Math.max(m, Math.abs(p.v ?? 0)), bound),
    1,
  );
  const position = (t: number, v: number) => [
    65 + 690 * t,
    130 - (v / max) * 95,
  ];
  return (
    <>
      <div className="row">
        <label>
          横軸
          <select
            value={domain}
            onChange={(e) => setDomain(e.target.value as typeof domain)}
          >
            <option value="percent">解析区間 0〜100%</option>
            <option value="time">区間開始からの秒数</option>
          </select>
        </label>
        <label>
          指標
          <select
            value={measure}
            onChange={(e) => setMeasure(e.target.value as typeof measure)}
          >
            <option value="angle">符号付き傾斜角</option>
            <option value="pelvis">骨盤の水平変位</option>
            <option value="toe">爪先の水平変位</option>
          </select>
        </label>
        <button
          disabled={!entries.length}
          onClick={() => {
            if (graph.current) void svgPng(graph.current, "比較グラフ.png");
          }}
        >
          比較グラフ PNG
        </button>
      </div>
      {measure !== "angle" &&
      new Set(entries.map((x) => x.analysis.unit)).size > 1 ? (
        <p>距離単位を揃えるとグラフで比較できます。</p>
      ) : (
        <svg
          ref={graph}
          className="graph"
          width="790"
          height={290 + entries.length * 21}
          viewBox={`0 0 790 ${290 + entries.length * 21}`}
          role="img"
          aria-label="条件別時系列グラフ"
        >
          <rect width="100%" height="100%" fill="#fff" />
          <g fontFamily="sans-serif" fontSize="12" fill="#352b4a">
            <text x="65" y="20">
              {measure === "angle"
                ? "傾斜角 (degree)"
                : `水平変位 (${entries[0]?.analysis.unit ?? "px"})`}
            </text>
            {[-1, -0.5, 0, 0.5, 1].map((f) => {
              const y = position(0, f * max)[1];
              return (
                <g key={f}>
                  <line x1="65" x2="755" y1={y} y2={y} stroke="#e7e2ed" />
                  <text textAnchor="end" x="57" y={y + 4}>
                    {(f * max).toFixed(1)}
                  </text>
                </g>
              );
            })}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => (
              <text key={f} textAnchor="middle" x={position(f, 0)[0]} y="246">
                {domain === "percent"
                  ? `${f * 100}%`
                  : `${(f * maxTime).toFixed(2)} 秒`}
              </text>
            ))}
            {data.map((series, i) => (
              <g key={entries[i].clip.id} stroke={colors[i]} fill={colors[i]}>
                <path
                  fill="none"
                  strokeWidth="2.5"
                  d={series
                    .map((p, j) => {
                      const previous = series[j - 1];
                      return p.v === null
                        ? ""
                        : (previous?.v != null &&
                          p.f.sample.index === previous.f.sample.index + 1 &&
                          p.f.sample.time - previous.f.sample.time <=
                            2 / entries[i].clip.settings.fps
                            ? "L"
                            : "M") + position(p.t, p.v).join(" ");
                    })
                    .join(" ")}
                />
                {series
                  .filter((p) => p.v !== null)
                  .map((p) => {
                    const [x, y] = position(p.t, p.v!);
                    return (
                      <circle key={p.f.sample.index} cx={x} cy={y} r="2.5" />
                    );
                  })}
                <text x="65" y={279 + i * 21} stroke="none">
                  {entries[i].clip.label || entries[i].clip.name}
                </text>
              </g>
            ))}
          </g>
        </svg>
      )}
    </>
  );
}
export function Summary({ entries }: { entries: Entry[] }) {
  const ref = useRef<HTMLTableElement>(null);
  return (
    <>
      <button
        disabled={!entries.length}
        onClick={() => {
          const rows = Array.from(ref.current?.rows ?? []);
          const canvas = document.createElement("canvas");
          canvas.width = 1440;
          canvas.height = 50 + rows.length * 46;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.font = "17px sans-serif";
          ctx.fillStyle = "#191827";
          rows.forEach((row, y) =>
            Array.from(row.cells).forEach((cell, x) =>
              ctx.fillText(
                cell.textContent ?? "",
                24 + x * 202,
                38 + y * 46,
                190,
              ),
            ),
          );
          png(canvas, "比較表.png");
        }}
      >
        比較表 PNG
      </button>
      <div className="table-scroll">
        <table ref={ref}>
          <thead>
            <tr>
              {[
                "条件",
                "平均絶対傾斜角",
                "傾斜角 SD",
                "傾斜角 RMS",
                "爪先の軌跡長",
                "爪先の位置 SD",
                "骨盤の位置 RMS",
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map(({ clip, analysis: a }, i) => (
              <tr key={clip.id}>
                <th style={{ color: colors[i] }}>{clip.label || clip.name}</th>
                {[a.angleStats.meanAbs, a.angleStats.sd, a.angleStats.rms].map(
                  (v, j) => (
                    <td key={j}>
                      {fmt(v)}
                      {v !== null ? "°" : ""}
                    </td>
                  ),
                )}
                {[a.motion.toe.path, a.motion.toe.sd, a.motion.pelvis.rms].map(
                  (v, j) => (
                    <td key={j}>
                      {fmt(v)}
                      {v !== null ? " " + a.unit : ""}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
