import { useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import type { Clip, Point, Sample } from "./metrics";

const names = [
  "鼻",
  "左目の内側",
  "左目",
  "左目の外側",
  "右目の内側",
  "右目",
  "右目の外側",
  "左耳",
  "右耳",
  "口の左端",
  "口の右端",
  "左肩",
  "右肩",
  "左肘",
  "右肘",
  "左手首",
  "右手首",
  "左小指",
  "右小指",
  "左人差し指",
  "右人差し指",
  "左親指",
  "右親指",
  "左股関節",
  "右股関節",
  "左膝",
  "右膝",
  "左足首",
  "右足首",
  "左踵",
  "右踵",
  "左爪先",
  "右爪先",
];

export function LandmarkEditor({
  clip,
  sample,
  zoom,
  controls,
  onCorrection,
}: {
  clip: Clip;
  sample: Sample;
  zoom: number;
  controls: HTMLDivElement | null;
  onCorrection: (id: number, point?: Point) => void;
}) {
  const [selected, select] = useState<number>();
  const [draft, setDraft] = useState<Point>();
  const drag = useRef<
    { pointer: number; anchor: Point; start: Point; before?: Point } | undefined
  >(undefined);
  const corrected = clip.corrections?.[sample.index];
  const origin = selected === undefined ? undefined : corrected?.[selected];
  function position(e: PointerEvent<SVGSVGElement>): Point {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - box.left) * clip.width) / box.width,
      y: ((e.clientY - box.top) * clip.height) / box.height,
    };
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    if (drag.current?.pointer !== e.pointerId) return;
    const { start, anchor } = drag.current;
    const point = position(e);
    if (point.x === anchor.x && point.y === anchor.y) return;
    setDraft({
      x: Math.max(0, Math.min(clip.width, start.x + point.x - anchor.x)),
      y: Math.max(0, Math.min(clip.height, start.y + point.y - anchor.y)),
    });
  }
  function end(e: PointerEvent<SVGSVGElement>) {
    if (drag.current?.pointer !== e.pointerId) return;
    if (e.type !== "pointerup") setDraft(drag.current.before);
    else move(e);
    drag.current = undefined;
  }
  function nudge(dx: number, dy: number) {
    if (selected === undefined) return;
    const point = draft ?? origin ?? sample.image[selected];
    setDraft({
      x: Math.max(0, Math.min(clip.width, point.x + dx)),
      y: Math.max(0, Math.min(clip.height, point.y + dy)),
    });
  }
  const points = sample.image.flatMap((p, id) =>
    [p.x, p.y, p.z].every(Number.isFinite)
      ? [{ id, point: corrected?.[id] ?? p }]
      : [],
  );
  const ordered = [
    ...points.filter(({ id }) => id !== selected),
    ...points.filter(({ id }) => id === selected),
  ];
  return (
    <>
      <svg
        viewBox={`0 0 ${clip.width} ${clip.height}`}
        className="landmark-overlay"
        data-testid="landmark-overlay"
        aria-hidden="true"
        style={{ transform: `scale(${zoom})` }}
        onPointerDown={(e) => {
          if (drag.current || e.button !== 0) return;
          const id = Number(
            (e.target as Element).getAttribute("data-landmark"),
          );
          if (!(e.target as Element).hasAttribute("data-landmark")) return;
          const before = selected === id ? draft : undefined;
          const start = before ?? corrected?.[id] ?? sample.image[id];
          drag.current = {
            pointer: e.pointerId,
            anchor: position(e),
            start,
            before,
          };
          select(id);
          setDraft(before);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      >
        {ordered.map(({ id, point }) => {
          const active = id === selected;
          const p = active && draft ? draft : point;
          return (
            <g key={id}>
              <circle
                cx={p.x}
                cy={p.y}
                r={clip.width / 150 / zoom}
                fill={
                  active && draft
                    ? "#ff9174"
                    : corrected?.[id]
                      ? "#ffd168"
                      : "#f7fffc"
                }
                stroke={active ? "#a82c13" : "#241e36"}
                strokeWidth={active ? "3" : "1.5"}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
              <circle
                data-landmark={id}
                cx={p.x}
                cy={p.y}
                r={clip.width / 150 / zoom}
                fill="transparent"
                stroke="transparent"
                strokeWidth="18"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      </svg>
      {controls &&
        createPortal(
          <div className="landmark-controls">
            <label>
              関節
              <select
                aria-label="関節"
                value={selected ?? ""}
                onChange={(e) => {
                  select(
                    e.target.value === "" ? undefined : Number(e.target.value),
                  );
                  setDraft(undefined);
                }}
              >
                <option value="">関節を選択</option>
                {points.map(({ id }) => (
                  <option key={id} value={id}>
                    {names[id]}
                    {corrected?.[id] ? "（修正済み）" : ""}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {sample.time.toFixed(3)} 秒 · サンプル #{sample.index + 1}
              {sample.timing === "requested" ? "（シーク要求時刻）" : ""}
            </p>
            {selected !== undefined && (
              <div className="row" aria-label="関節の微調整">
                <button
                  onClick={() => nudge(-1, 0)}
                  aria-label="関節を左に1画素移動"
                >
                  ←
                </button>
                <button
                  onClick={() => nudge(0, -1)}
                  aria-label="関節を上に1画素移動"
                >
                  ↑
                </button>
                <button
                  onClick={() => nudge(0, 1)}
                  aria-label="関節を下に1画素移動"
                >
                  ↓
                </button>
                <button
                  onClick={() => nudge(1, 0)}
                  aria-label="関節を右に1画素移動"
                >
                  →
                </button>
              </div>
            )}
            <div className="row">
              <button
                className="primary"
                disabled={!draft}
                onClick={() => {
                  if (selected === undefined || !draft) return;
                  onCorrection(selected, draft);
                  setDraft(undefined);
                }}
              >
                修正を保存
              </button>
              <button disabled={!draft} onClick={() => setDraft(undefined)}>
                修正をキャンセル
              </button>
              <button
                disabled={!origin}
                onClick={() => {
                  if (selected === undefined) return;
                  onCorrection(selected);
                  setDraft(undefined);
                }}
              >
                推定位置に戻す
              </button>
            </div>
            <p className="hint">
              関節点をドラッグして移動します。保存した点は黄色で表示し、元の信頼度が低くても集計に使います。
            </p>
          </div>,
          controls,
        )}
    </>
  );
}
