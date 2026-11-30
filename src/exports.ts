import {
  csv,
  effectiveSample,
  good,
  pointNames,
  type Analysis,
  type Clip,
} from "./metrics";

const summaryMetrics = ["horizontal", "path", "sd", "rms", "max"] as const;

export type Entry = { clip: Clip; analysis: Analysis };
export function tables(entries: Entry[]) {
  const summary = [
    [
      "video_id",
      "name",
      "condition",
      "angle_mean_signed_deg",
      "angle_mean_absolute_deg",
      "angle_sd_deg",
      "angle_rms_deg",
      "angle_max_absolute_deg",
      "support_side",
      "distance_unit",
      "event_duration_s",
      ...pointNames.flatMap((k) => summaryMetrics.map((m) => k + "_" + m)),
    ],
  ] as unknown[][];
  const frames = [
    [
      "video_id",
      "condition",
      "sample",
      "time_s",
      "timestamp_source",
      "quality",
      "support_side",
      "angle_signed_deg",
      "angle_absolute_deg",
      "distance_unit",
      ...pointNames.flatMap((k) =>
        ["x_px", "y_px", "horizontal", "displacement", "step", "path"].map(
          (m) => k + "_" + m,
        ),
      ),
    ],
  ] as unknown[][];
  const landmarks = [
    [
      "video_id",
      "condition",
      "person_id",
      "sample",
      "time_s",
      "timestamp_source",
      "landmark_id",
      "status",
      "x_px",
      "y_px",
      "relative_z_image_scale",
      "visibility",
      "presence",
      "world_x_m_estimate",
      "world_y_m_estimate",
      "world_z_m_estimate",
      "inference_id",
      "manual_x_px",
      "manual_y_px",
      "used_x_px",
      "used_y_px",
      "used_source",
    ],
  ] as unknown[][];
  for (const { clip, analysis: a } of entries) {
    const t = a.angleStats;
    summary.push([
      clip.id,
      clip.name,
      clip.label,
      t.mean,
      t.meanAbs,
      t.sd,
      t.rms,
      t.max,
      a.side,
      a.unit,
      a.duration,
      ...pointNames.flatMap((k) => summaryMetrics.map((m) => a.motion[k][m])),
    ]);
    a.frames.forEach((f, i) =>
      frames.push([
        clip.id,
        clip.label,
        f.sample.index,
        f.sample.time,
        f.sample.timing,
        f.quality,
        a.side,
        f.angle,
        f.angle === null ? null : Math.abs(f.angle),
        a.unit,
        ...pointNames.flatMap((k) => {
          const p = f.points[k],
            m = a.motion[k].perFrame[i];
          return [p?.x, p?.y, m?.horizontal, m?.displacement, m?.step, m?.path];
        }),
      ]),
    );
    const inRange = new Set(a.frames.map((frame) => frame.sample.index));
    for (const f of clip.samples) {
      const effective = effectiveSample(clip, f);
      for (let i = 0; i < 33; i++) {
        const p = f.image[i],
          w = f.world[i];
        const corrected = clip.corrections?.[f.index]?.[i];
        const input = effective.image[i];
        const used =
          inRange.has(f.index) && good(input, clip.settings.confidence)
            ? input
            : undefined;
        landmarks.push([
          clip.id,
          clip.label,
          "person-1",
          f.index,
          f.time,
          f.timing,
          i,
          !p
            ? "missing"
            : good(p, clip.settings.confidence)
              ? "valid"
              : "low_confidence",
          p?.x,
          p?.y,
          p?.z,
          p?.visibility,
          p?.presence,
          w?.x,
          w?.y,
          w?.z,
          clip.inferenceId,
          corrected?.x,
          corrected?.y,
          used?.x,
          used?.y,
          used ? (used.manual ? "manual" : "mediapipe") : undefined,
        ]);
      }
    }
  }
  return {
    summary: csv(summary),
    frames: csv(frames),
    landmarks: csv(landmarks),
  };
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function png(canvas: HTMLCanvasElement, name: string) {
  canvas.toBlob((blob) => {
    if (blob) download(blob, name);
  }, "image/png");
}
export async function svgPng(svg: SVGSVGElement, name: string) {
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(svg)], {
      type: "image/svg+xml",
    }),
  );
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width * 2;
    canvas.height = image.height * 2;
    canvas
      .getContext("2d")!
      .drawImage(image, 0, 0, canvas.width, canvas.height);
    png(canvas, name);
  } finally {
    URL.revokeObjectURL(url);
  }
}
