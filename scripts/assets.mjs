import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { execFileSync } from "node:child_process";

// Sources and SHA-256 are fixed so subsequent builds reject changed downloads.
const assets = {
  model: [
    "public/mediapipe/pose_landmarker_lite.task",
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
    "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
  ],
  fixture: [
    "tests/fixtures/pose.jpg",
    "https://storage.googleapis.com/mediapipe-assets/pose.jpg",
    "c8a830ed683c0276d713dd5aeda28f415f10cd6291972084a40d0d8b934ed62b",
  ],
};
function acquire([path, url, expected]) {
  const temporary = path + ".download";
  const candidate = existsSync(path) ? path : temporary;
  try {
    if (candidate === temporary)
      execFileSync(
        "curl",
        [
          "--fail",
          "--silent",
          "--show-error",
          "--location",
          "--proto",
          "=https",
          "--proto-redir",
          "=https",
          "--tlsv1.2",
          "--connect-timeout",
          "20",
          "--max-time",
          "120",
          "--output",
          temporary,
          url,
        ],
        { stdio: "inherit" },
      );
    const hash = createHash("sha256")
      .update(readFileSync(candidate))
      .digest("hex");
    if (hash !== expected) throw Error("SHA-256 mismatch: " + path);
    if (candidate === temporary) renameSync(temporary, path);
    console.log("Verified " + path + " " + hash);
  } finally {
    rmSync(temporary, { force: true });
  }
}
mkdirSync("public/mediapipe/wasm", { recursive: true });
acquire(assets.model);
const pkg = "node_modules/@mediapipe/tasks-vision";
if (
  JSON.parse(readFileSync(pkg + "/package.json", "utf8")).version !==
  "0.10.22-rc.20250304"
)
  throw Error("Unexpected MediaPipe runtime version");
for (const suffix of [
  "internal.js",
  "internal.wasm",
  "nosimd_internal.js",
  "nosimd_internal.wasm",
]) {
  const name = "vision_wasm_" + suffix;
  copyFileSync(pkg + "/wasm/" + name, "public/mediapipe/wasm/" + name);
}
if (process.argv.includes("--fixture")) {
  mkdirSync("tests/fixtures", { recursive: true });
  acquire(assets.fixture);
  execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-loop",
      "1",
      "-i",
      assets.fixture[0],
      "-t",
      "1.2",
      "-r",
      "15",
      "-vf",
      "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      "-c:v",
      "libvpx-vp9",
      "-pix_fmt",
      "yuv420p",
      "tests/fixtures/pose.webm",
    ],
    { stdio: "inherit" },
  );
}
