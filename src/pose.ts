import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { unproject, type Clip, type Landmark, type Sample } from "./metrics";

export function waitMedia(
  video: HTMLVideoElement,
  event: string,
  signal?: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const done = (error?: Error) => {
      clearTimeout(timer);
      video.removeEventListener(event, success);
      video.removeEventListener("error", failure);
      signal?.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    };
    const success = () => done();
    const failure = () =>
      done(
        Error(
          "動画を読み込めません。ブラウザで再生できる H.264 MP4 または WebM を選んでください。",
        ),
      );
    const abort = () => done(new DOMException("停止しました", "AbortError"));
    const timer = setTimeout(
      () => done(Error("動画の読み込みまたはシークがタイムアウトしました。")),
      10000,
    );
    video.addEventListener(event, success, { once: true });
    video.addEventListener("error", failure, { once: true });
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}

async function loadPose() {
  const root = new URL(import.meta.env.BASE_URL + "mediapipe/", location.origin)
    .href;
  const wasm = await FilesetResolver.forVisionTasks(root + "wasm");
  for (const delegate of ["GPU", "CPU"] as const) {
    try {
      const model = await PoseLandmarker.createFromOptions(wasm, {
        baseOptions: {
          modelAssetPath: root + "pose_landmarker_lite.task",
          delegate,
        },
        runningMode: "VIDEO",
        numPoses: 1,
      });
      return { model, delegate };
    } catch (error) {
      if (delegate === "CPU") throw error;
    }
  }
  throw Error("モデルを初期化できませんでした。");
}

async function seek(
  video: HTMLVideoElement,
  time: number,
  signal: AbortSignal,
) {
  let mediaTime: number | undefined;
  const callback = video.requestVideoFrameCallback?.((_, frame) => {
    mediaTime = frame.mediaTime;
  });
  try {
    if (Math.abs(video.currentTime - time) > 1e-6 || video.readyState < 2) {
      const ready = waitMedia(video, "seeked", signal);
      video.currentTime = time;
      await ready;
    }
    if (video.readyState < 2) await waitMedia(video, "loadeddata", signal);
    await new Promise((resolve) => setTimeout(resolve, 25));
    signal.throwIfAborted();
    return {
      time: mediaTime ?? time,
      timing: mediaTime === undefined ? "requested" : "decoded",
    } as const;
  } finally {
    if (callback !== undefined) video.cancelVideoFrameCallback(callback);
  }
}

export async function infer(
  clip: Clip,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
) {
  const s = clip.settings;
  if (s.end <= s.start)
    throw Error("終了時刻を開始時刻より後に設定してください。");
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  // A displayed, offscreen video lets Chromium deliver decoded frame metadata.
  Object.assign(video.style, {
    position: "fixed",
    left: "-4px",
    bottom: "0",
    width: "3px",
    height: "3px",
    pointerEvents: "none",
  });
  document.body.append(video);
  let loaded: Awaited<ReturnType<typeof loadPose>> | undefined;
  try {
    const ready = waitMedia(video, "loadeddata", signal);
    video.src = clip.url;
    await ready;
    try {
      loaded = await loadPose();
    } catch (error) {
      throw Error(
        "MediaPipe モデルまたは WASM を読み込めません。再試行してください。 " +
          String(error),
      );
    }
    signal.throwIfAborted();
    const roi = s.roi ?? { x: 0, y: 0, w: clip.width, h: clip.height };
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(roi.w));
    canvas.height = Math.max(1, Math.round(roi.h));
    const ctx = canvas.getContext("2d")!;
    const total = Math.max(1, Math.ceil((s.end - s.start) * s.fps));
    const samples: Sample[] = [];
    let lastDecoded = -Infinity,
      lastModelTime = -1;
    for (let i = 0; i < total; i++) {
      signal.throwIfAborted();
      const nominal = s.start + i / s.fps;
      // Seek just inside the requested frame to account for millisecond container timestamps.
      const timing = await seek(
        video,
        Math.min(nominal + 0.001, (nominal + s.end) / 2),
        signal,
      );
      if (timing.timing === "decoded" && timing.time <= lastDecoded + 1e-6) {
        progress(i + 1, total);
        continue;
      }
      if (timing.timing === "decoded") lastDecoded = timing.time;
      if (
        timing.timing === "decoded" &&
        (timing.time < s.start - 1e-6 || timing.time > s.end + 1e-6)
      ) {
        progress(i + 1, total);
        continue;
      }
      ctx.drawImage(
        video,
        roi.x,
        roi.y,
        roi.w,
        roi.h,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      lastModelTime = Math.max(lastModelTime + 1, timing.time * 1000);
      const result = loaded.model.detectForVideo(canvas, lastModelTime);
      const points = (result.landmarks[0] ?? []) as Landmark[];
      samples.push({
        index: i,
        ...timing,
        image: points.map((p) => unproject(p, roi)),
        world: result.worldLandmarks[0] ?? [],
      });
      progress(i + 1, total);
    }
    if (!samples.some((f) => f.image.length === 33))
      throw Error(
        "設定区間で人物を検出できませんでした。ROI に全身が入ることを確認してください。",
      );
    return { samples, delegate: loaded.delegate };
  } finally {
    loaded?.model.close();
    video.removeAttribute("src");
    video.load();
    video.remove();
  }
}
