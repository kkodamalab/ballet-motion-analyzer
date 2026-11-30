export type Point = { x: number; y: number };
export type Segment = [Point, Point];
export type Rect = Point & { w: number; h: number };
export type Landmark = Point & {
  z: number;
  visibility?: number;
  presence?: number;
  manual?: true;
};
export type Sample = {
  index: number;
  time: number;
  timing: "decoded" | "requested";
  image: Landmark[];
  world: Landmark[];
};
export type Settings = {
  start: number;
  end: number;
  roi?: Rect;
  floor?: Segment;
  vertical?: Segment;
  scale?: Segment;
  meters: number;
  axis: "shoulder" | "head" | "foot" | "custom";
  top: number;
  bottom: number;
  foot: "left" | "right" | "auto";
  confidence: number;
  fps: number;
  smooth: boolean;
  eventStart?: number;
  eventEnd?: number;
};
export type Clip = {
  id: string;
  name: string;
  label: string;
  url: string;
  width: number;
  height: number;
  duration: number;
  settings: Settings;
  samples: Sample[];
  result?: string;
  inferenceId?: string;
  corrections?: Record<number, Record<number, Point>>;
  coverage?: { start: number; end: number };
};
export const defaults: Settings = {
  start: 0,
  end: 0,
  meters: 1,
  axis: "shoulder",
  top: 11,
  bottom: 23,
  foot: "left",
  confidence: 0.5,
  fps: 15,
  smooth: false,
};
export const pointNames = [
  "head",
  "shoulder",
  "pelvis",
  "toe",
  "heel",
  "ankle",
] as const;
type PointName = (typeof pointNames)[number];
export const distance = (a: Point, b: Point) =>
  Math.hypot(a.x - b.x, a.y - b.y);
export function unproject(l: Landmark, roi: Rect): Landmark {
  return {
    ...l,
    x: roi.x + l.x * roi.w,
    y: roi.y + l.y * roi.h,
    z: l.z * roi.w,
  };
}
export function normalize(t: number, start: number, end: number) {
  return end > start ? ((t - start) / (end - start)) * 100 : null;
}
export function basis(s: Settings): Point {
  const line = s.vertical ?? s.floor;
  if (!line) return { x: 0, y: -1 };
  let x = line[1].x - line[0].x,
    y = line[1].y - line[0].y;
  if (!s.vertical) [x, y] = [y, -x];
  if (y > 0 || (y === 0 && x < 0)) [x, y] = [-x, -y];
  const length = Math.hypot(x, y);
  return length ? { x: x / length, y: y / length } : { x: 0, y: -1 };
}
export function angle(top: Point, bottom: Point, up: Point) {
  if (distance(top, bottom) === 0) return null;
  const x = top.x - bottom.x,
    y = top.y - bottom.y;
  return (Math.atan2(up.x * y - up.y * x, up.x * x + up.y * y) * 180) / Math.PI;
}
export function stats(values: number[]) {
  if (!values.length)
    return { mean: null, sd: null, rms: null, max: null, meanAbs: null };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return {
    mean,
    sd: Math.sqrt(
      values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length,
    ),
    rms: Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length),
    max: values.reduce((max, v) => Math.max(max, Math.abs(v)), 0),
    meanAbs: values.reduce((sum, v) => sum + Math.abs(v), 0) / values.length,
  };
}
export function good(
  l: Landmark | undefined,
  confidence: number,
): l is Landmark {
  return (
    !!l &&
    [l.x, l.y, l.z].every(Number.isFinite) &&
    (l.manual ||
      ((l.visibility ?? 0) >= confidence && (l.presence ?? 1) >= confidence))
  );
}
export function effectiveSample(clip: Clip, sample: Sample): Sample {
  const corrections = clip.corrections?.[sample.index];
  if (!corrections) return sample;
  return {
    ...sample,
    image: sample.image.map((point, id) =>
      corrections[id] ? { ...point, ...corrections[id], manual: true } : point,
    ),
  };
}
const midpoint = (a?: Point, b?: Point) =>
  a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : undefined;
export function footIds(side: "left" | "right") {
  return side === "left" ? [31, 29, 27] : [32, 30, 28];
}
function chooseFoot(samples: Sample[], s: Settings) {
  if (s.foot !== "auto") return s.foot;
  const scores = (["left", "right"] as const).map((side) => {
    const [toe, heel, ankle] = footIds(side);
    const speeds: number[] = [];
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1],
        b = samples[i],
        dt = b.time - a.time;
      if (dt <= 0 || dt > 2 / s.fps) continue;
      const steps = [toe, heel, ankle].flatMap((id) =>
        good(a.image[id], s.confidence) && good(b.image[id], s.confidence)
          ? [distance(a.image[id], b.image[id]) / dt]
          : [],
      );
      if (steps.length === 3)
        speeds.push(steps.reduce((sum, v) => sum + v, 0) / 3);
    }
    return {
      side,
      count: speeds.length,
      score: stats(speeds).mean ?? Infinity,
    };
  });
  if (scores.some((score) => score.count < 2)) return undefined;
  return scores[0].score <= scores[1].score ? "left" : "right";
}
export function analyzeClip(
  clip: Clip,
  normalization: "px" | "scale" | "body" = "scale",
) {
  const s = clip.settings,
    up = basis(s);
  const samples = clip.samples.filter(
    (f) => f.time >= s.start - 1e-6 && f.time <= s.end + 1e-6,
  );
  const effective = samples.map((sample) => effectiveSample(clip, sample));
  const side = chooseFoot(effective, s);
  const raw = effective.map((sample) => {
    const at = (id: number) =>
      good(sample.image[id], s.confidence) ? sample.image[id] : undefined;
    const [toe, heel, ankle] = side ? footIds(side) : [];
    return {
      sample,
      points: {
        head: at(0),
        shoulder: midpoint(at(11), at(12)),
        pelvis: midpoint(at(23), at(24)),
        toe: at(toe),
        heel: at(heel),
        ankle: at(ankle),
      } as Record<PointName, Point | undefined>,
    };
  });
  const torso = stats(
    raw.flatMap(({ points: p }) =>
      p.shoulder && p.pelvis ? [distance(p.shoulder, p.pelvis)] : [],
    ),
  ).mean;
  const span = s.scale ? distance(...s.scale) : 0;
  const factor =
    normalization === "body"
      ? torso
        ? 1 / torso
        : null
      : normalization === "scale" && span > 0 && s.meters > 0
        ? s.meters / span
        : 1;
  const unit =
    normalization === "body"
      ? "torso"
      : normalization === "scale" && span > 0 && s.meters > 0
        ? "m"
        : "px";
  const contiguous = (a: Sample, b: Sample) =>
    b.index === a.index + 1 && b.time > a.time && b.time - a.time <= 2 / s.fps;
  const smooth = (
    current: Point | undefined,
    before: Point | undefined,
    after: Point | undefined,
  ) =>
    current && before && after && s.smooth
      ? {
          x: (current.x + before.x + after.x) / 3,
          y: (current.y + before.y + after.y) / 3,
        }
      : current;
  const frames = raw.map(({ sample, points }, i) => {
    const before = raw[i - 1],
      after = raw[i + 1];
    const hasBefore = before && contiguous(before.sample, sample),
      hasAfter = after && contiguous(sample, after.sample);
    const jump =
      !!hasBefore &&
      pointNames.some((k) => {
        const a = before.points[k],
          b = points[k];
        return (
          a && b && distance(a, b) > Math.hypot(clip.width, clip.height) * 0.12
        );
      });
    const filtered = { ...points };
    for (const k of pointNames)
      filtered[k] = smooth(
        points[k],
        hasBefore ? before.points[k] : undefined,
        hasAfter ? after.points[k] : undefined,
      );
    const custom = (id: number) => {
      const at = (sample?: Sample) =>
        good(sample?.image[id], s.confidence) ? sample.image[id] : undefined;
      return smooth(
        at(sample),
        at(hasBefore ? before.sample : undefined),
        at(hasAfter ? after.sample : undefined),
      );
    };
    const top =
      s.axis === "head"
        ? filtered.head
        : s.axis === "custom"
          ? custom(s.top)
          : filtered.shoulder;
    const bottom =
      s.axis === "foot"
        ? filtered.ankle
        : s.axis === "custom"
          ? custom(s.bottom)
          : filtered.pelvis;
    const tilt = top && bottom ? angle(top, bottom, up) : null;
    const quality = jump
      ? "jump"
      : sample.image.length !== 33
        ? "missing"
        : tilt === null
          ? "low_confidence"
          : "valid";
    return { sample, points: filtered, top, bottom, angle: tilt, quality };
  });
  const angleStats = stats(
    frames.flatMap((f) => (f.angle !== null ? [f.angle] : [])),
  );
  const motion = Object.fromEntries(
    pointNames.map((k) => {
      const first = frames.find((f) => f.points[k])?.points[k];
      let path = 0,
        segments = 0;
      const deviations: number[] = [],
        xs: number[] = [],
        ys: number[] = [];
      const perFrame = frames.map((frame, i) => {
        const p = frame.points[k];
        if (!first || !p || factor === null) return null;
        const dx = p.x - first.x,
          dy = p.y - first.y;
        const horizontal = (dx * -up.y + dy * up.x) * factor;
        const displacement = distance(p, first) * factor;
        const previous = frames[i - 1]?.points[k];
        const step =
          previous && contiguous(frames[i - 1].sample, frame.sample)
            ? distance(p, previous) * factor
            : null;
        if (step !== null) {
          path += step;
          segments++;
        }
        deviations.push(displacement);
        xs.push(dx * factor);
        ys.push(dy * factor);
        return { horizontal, displacement, step, path: segments ? path : null };
      });
      const xSD = stats(xs).sd,
        ySD = stats(ys).sd;
      return [
        k,
        {
          perFrame,
          path: segments ? path : null,
          sd: xSD === null || ySD === null ? null : Math.hypot(xSD, ySD),
          rms: stats(deviations).rms,
          max: stats(deviations).max,
          horizontal: perFrame.findLast((r) => r !== null)?.horizontal ?? null,
        },
      ];
    }),
  ) as Record<
    PointName,
    {
      perFrame: ({
        horizontal: number;
        displacement: number;
        step: number | null;
        path: number | null;
      } | null)[];
      path: number | null;
      sd: number | null;
      rms: number | null;
      max: number | null;
      horizontal: number | null;
    }
  >;
  const duration =
    s.eventStart !== undefined &&
    s.eventEnd !== undefined &&
    s.eventEnd > s.eventStart
      ? s.eventEnd - s.eventStart
      : null;
  return { frames, motion, angleStats, side, unit, duration };
}
export type Analysis = ReturnType<typeof analyzeClip>;
export function csv(rows: unknown[][]) {
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        row
          .map((value) => {
            const text =
              value == null ||
              (typeof value === "number" && !Number.isFinite(value))
                ? ""
                : String(value);
            const safe =
              typeof value === "string" &&
              /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text)
                ? "'" + text
                : text;
            return '"' + safe.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n") +
    "\r\n"
  );
}
