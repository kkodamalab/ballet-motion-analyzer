import { expect, test, type Download } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Analysis, Clip } from "../src/metrics";
test.use({ hasTouch: true });

const fixture = "tests/fixtures/pose.webm";
async function content(download: Download) {
  return readFile((await download.path())!, "utf8");
}

test("real human MediaPipe inference, ROI, two-video comparison, exports", async ({
  page,
}, info) => {
  const foreign: string[] = [],
    assets: string[] = [];
  const origin = new URL(String(info.project.use.baseURL)).origin;
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (/^https?:$/.test(url.protocol) && url.origin !== origin) {
      foreign.push(url.origin);
      return route.abort();
    }
    if (url.pathname.includes("/mediapipe/")) assets.push(url.pathname);
    return route.continue();
  });
  await page.goto("./");
  await expect(
    page.getByRole("heading", { name: "回転動作の解析" }),
  ).toBeVisible();
  const picker = page.getByLabel("動画ファイルを選択", { exact: true });
  await picker.setInputFiles([fixture, fixture]);
  await expect(page.getByLabel("動画 2 の名前")).toHaveValue("pose.webm");
  await page.getByLabel("動画 2 の条件ラベル").fill("シューズB");
  const svg = page.getByTestId("geometry");
  await svg.scrollIntoViewIfNeeded();
  const box = (await svg.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.03, box.y + box.height * 0.03);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.97, box.y + box.height * 0.97, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(page.getByTestId("roi")).toBeVisible();
  await page.getByLabel("開始時刻", { exact: true }).fill("0.1");
  await page.getByLabel("終了時刻", { exact: true }).fill("0.9");
  for (const [label, x1, y1, x2, y2] of [
    ["床面線を描画", 0.15, 0.82, 0.85, 0.77],
    ["鉛直線を描画", 0.62, 0.2, 0.55, 0.8],
  ] as const) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await svg.scrollIntoViewIfNeeded();
    const b = (await svg.boundingBox())!;
    await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * x2, b.y + b.height * y2, {
      steps: 5,
    });
    await page.mouse.up();
  }
  await expect(svg.locator("line")).toHaveCount(2);
  await page
    .getByRole("button", { name: "姿勢推定を開始", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "解析完了" }),
  ).toContainText(/有効な身体軸 [1-9]/, { timeout: 45000 });
  await page.getByRole("button", { name: "動画 1 を選択" }).click();
  await page.getByLabel("動画 1 の条件ラベル").fill("シューズA");
  await page
    .getByRole("button", { name: "姿勢推定を開始", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "解析完了" }),
  ).toContainText(/有効な身体軸 [1-9]/, { timeout: 45000 });
  await expect(page.getByTestId("result-canvas")).toHaveCount(2);
  await expect(page.getByRole("table")).toContainText("シューズA");
  await expect(page.getByRole("table")).toContainText("シューズB");
  const jsonEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "解析プロジェクト JSON" }).click();
  const data: { clips: (Clip & { analysis: Analysis })[] } = JSON.parse(
    await content(await jsonEvent),
  );
  expect(data.clips).toHaveLength(2);
  const calibrated = data.clips.find((c) => c.label === "シューズB")!;
  expect(calibrated.settings.floor).toHaveLength(2);
  expect(calibrated.settings.vertical).toHaveLength(2);
  expect(calibrated.settings.start).toBe(0.1);
  expect(calibrated.settings.end).toBe(0.9);
  expect(calibrated.settings.roi?.w).toBeGreaterThan(0);
  for (const point of ["toe", "heel", "ankle"] as const) {
    const metrics = calibrated.analysis.motion[point];
    expect(metrics.rms).toEqual(expect.any(Number));
    expect(metrics.sd).toEqual(expect.any(Number));
    expect(metrics.path).toEqual(expect.any(Number));
  }
  const report = data.clips.map((clip) => {
    const detected = clip.samples.filter(
      (f) => f.image.length === 33 && f.world.length === 33,
    );
    const validAngles = clip.analysis.frames.filter(
      (f) => f.angle !== null,
    ).length;
    expect(detected.length).toBeGreaterThan(0);
    expect(validAngles).toBeGreaterThan(0);
    return {
      delegate: clip.result,
      samples: clip.samples.length,
      detected: detected.length,
      decoded: clip.samples.filter((f) => f.timing === "decoded").length,
      validAngles,
    };
  });
  console.log("MediaPipe:", JSON.stringify(report));
  await page.getByLabel("再生方式").selectOption("percent");
  await page.getByLabel("同期位置").fill("0.5");
  await expect
    .poll(() =>
      page
        .locator(".result-video")
        .first()
        .evaluate((v) => (v as HTMLVideoElement).currentTime),
    )
    .toBeCloseTo(0.6, 1);
  await page.getByLabel("表示モード").selectOption("axis");
  await expect
    .poll(async () =>
      page
        .getByTestId("result-canvas")
        .first()
        .evaluate((node) => {
          const canvas = node as HTMLCanvasElement;
          const bytes = canvas
            .getContext("2d")!
            .getImageData(0, 0, canvas.width, canvas.height).data;
          for (let i = 0; i < bytes.length; i += 4)
            if (
              bytes[i] > 150 &&
              bytes[i + 1] > 50 &&
              bytes[i + 1] < 140 &&
              bytes[i + 2] < 110
            )
              return true;
          return false;
        }),
    )
    .toBe(true);
  await page.getByLabel("表示モード").selectOption("skeleton");
  await expect
    .poll(() =>
      page
        .getByTestId("result-canvas")
        .first()
        .evaluate((node) => {
          const canvas = node as HTMLCanvasElement;
          const rgba = canvas
            .getContext("2d")!
            .getImageData(0, 0, canvas.width, canvas.height).data;
          for (let i = 0; i < rgba.length; i += 4)
            if (rgba[i] < 150 && rgba[i + 1] > 180 && rgba[i + 2] > 150)
              return true;
          return false;
        }),
    )
    .toBe(true);
  const desktop = await page
    .locator(".result-tile")
    .evaluateAll((tiles) =>
      tiles.map((tile) => tile.getBoundingClientRect().top),
    );
  expect(desktop[0]).toBe(desktop[1]);
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await page
    .locator(".result-tile")
    .evaluateAll((tiles) =>
      tiles.map((tile) => tile.getBoundingClientRect().top),
    );
  expect(mobile[1]).toBeGreaterThan(mobile[0]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 720 });
  const videos = page.locator(".result-video");
  await page.getByLabel("同期位置").fill("0");
  await page.getByRole("button", { name: "同期再生を開始" }).click();
  await expect
    .poll(() =>
      videos.evaluateAll((nodes) =>
        nodes
          .map((v) => (v as HTMLVideoElement).currentTime)
          .every((t) => t > 0.15),
      ),
    )
    .toBe(true);
  console.log(
    "Additional checks: floor and vertical lines, support foot metrics, skeleton pixels, synchronized playback and desktop/mobile tile layout passed",
  );
  const csvEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "フレーム別 CSV" }).click();
  const csv = await content(await csvEvent);
  expect(csv).toContain("angle_signed_deg");
  expect(csv).toContain("シューズB");
  expect(assets.some((a) => a.endsWith(".task"))).toBeTruthy();
  expect(assets.some((a) => a.endsWith(".wasm"))).toBeTruthy();
  expect(foreign).toEqual([]);
  for (const label of [
    "比較グラフ PNG",
    "比較表 PNG",
    "骨格 PNG",
    "映像＋骨格 PNG",
  ]) {
    const event = page.waitForEvent("download");
    await page
      .getByRole("button", { name: label, exact: true })
      .first()
      .click();
    const file = await event;
    expect(file.suggestedFilename()).toMatch(/\.png$/);
    const bytes = await readFile((await file.path())!);
    expect(bytes.subarray(0, 8)).toEqual(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );
  }

  // Use the ROI clip so the drag is checked against original image coordinates.
  await page.getByLabel("再生方式").selectOption("individual");
  const tile = page
    .locator(".result-tile")
    .filter({ has: page.getByRole("heading", { name: "シューズB" }) });
  const clipVideo = tile.locator("video");
  const seek = tile.getByLabel("再生位置");
  await tile.getByRole("button", { name: "区間の先頭へ" }).click();
  await expect
    .poll(() => clipVideo.evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBeCloseTo(0.1, 3);
  await tile.getByRole("button", { name: "再生", exact: true }).click();
  await tile.getByRole("button", { name: "一時停止", exact: true }).click();
  await expect
    .poll(() => clipVideo.evaluate((v) => (v as HTMLVideoElement).paused))
    .toBe(true);
  await seek.fill("0.66");
  await tile.getByRole("button", { name: "再生", exact: true }).click();
  await expect
    .poll(() => clipVideo.evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBeCloseTo(0.9, 3);
  await expect
    .poll(() => clipVideo.evaluate((v) => (v as HTMLVideoElement).paused))
    .toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.addStyleTag({
    content: "html { scroll-behavior: auto !important; }",
  });
  await seek.fill("0.65");
  await tile.getByRole("button", { name: "再生", exact: true }).tap();
  await expect
    .poll(() => clipVideo.evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBeCloseTo(0.9, 3);
  await page.setViewportSize({ width: 1280, height: 720 });

  const sample = calibrated.samples.find((f) => f.time >= 0.45 && f.image[31])!;
  await seek.fill(String(sample.time));
  await tile.getByRole("button", { name: "関節位置を修正" }).click();
  await expect(
    tile.getByText(`サンプル #${sample.index + 1}`, { exact: false }),
  ).toBeVisible();
  const toe = tile.locator('[data-landmark="31"]');
  await tile.getByLabel("関節", { exact: true }).selectOption("31");
  await toe.scrollIntoViewIfNeeded();
  const toeBox = (await toe.boundingBox())!;
  const originalX = sample.image[31].x;
  const canvasBox = (await tile.getByTestId("result-canvas").boundingBox())!;
  const dx = 15;
  await page.mouse.move(
    toeBox.x + toeBox.width / 2,
    toeBox.y + toeBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    toeBox.x + toeBox.width / 2 + dx,
    toeBox.y + toeBox.height / 2,
    {
      steps: 4,
    },
  );
  await page.mouse.up();
  await tile.getByRole("button", { name: "修正を保存" }).click();
  await expect(toe).not.toHaveAttribute("cx", String(originalX));
  const downloadText = async (name: string) => {
    const event = page.waitForEvent("download");
    await page.getByRole("button", { name, exact: true }).click();
    return content(await event);
  };
  const edited = JSON.parse(
    await downloadText("解析プロジェクト JSON"),
  ).clips.find((c: Clip) => c.id === calibrated.id);
  expect(edited.samples).toEqual(calibrated.samples);
  const manual = edited.corrections[sample.index][31];
  expect(manual.x).toBeCloseTo(
    originalX + (dx * calibrated.width) / canvasBox.width,
    0,
  );
  expect(
    edited.landmarkInputs.find(
      (f: { sample: number }) => f.sample === sample.index,
    ).image[31],
  ).toMatchObject({ ...manual, manual: true });
  await expect
    .poll(() =>
      tile.getByTestId("result-canvas").evaluate((node, point) => {
        const canvas = node as HTMLCanvasElement;
        return [
          ...canvas
            .getContext("2d")!
            .getImageData(Math.round(point.x), Math.round(point.y), 1, 1).data,
        ];
      }, manual),
    )
    .toEqual([255, 209, 104, 255]);
  expect(edited.analysis.motion.toe.path).not.toBe(
    calibrated.analysis.motion.toe.path,
  );
  const rows = (await downloadText("ランドマーク CSV"))
    .trim()
    .split(/\r?\n/)
    .map((row) => row.slice(1, -1).split('","'));
  const header = rows[0];
  const row = rows.find(
    (row) =>
      row[0] === calibrated.id && +row[3] === sample.index && +row[6] === 31,
  )!;
  expect(+row[header.indexOf("x_px")]).toBe(originalX);
  expect(+row[header.indexOf("manual_x_px")]).toBe(manual.x);
  expect(+row[header.indexOf("used_x_px")]).toBe(manual.x);
  expect(row[header.indexOf("used_source")]).toBe("manual");
  await tile.getByRole("button", { name: "推定位置に戻す" }).click();
  await expect(toe).toHaveAttribute("cx", String(originalX));

  await page.setViewportSize({ width: 390, height: 844 });
  await toe.scrollIntoViewIfNeeded();
  const mobileToe = (await toe.boundingBox())!;
  const touchscreen = await page.context().newCDPSession(page);
  const x = mobileToe.x + mobileToe.width / 2;
  const y = mobileToe.y + mobileToe.height / 2;
  await touchscreen.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  await touchscreen.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: x + 24, y }],
  });
  await touchscreen.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect(tile.getByRole("button", { name: "修正を保存" })).toBeEnabled();
  await tile.getByRole("button", { name: "修正をキャンセル" }).click();
  await expect(toe).toHaveAttribute("cx", String(originalX));
  await tile.getByRole("button", { name: "関節編集を終了" }).click();
  await expect(
    tile.getByRole("button", { name: "再生", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await touchscreen.detach();
  await page.setViewportSize({ width: 1280, height: 720 });
  console.log(
    "Playback and landmark checks: interval controls, mouse and touch editing, recalculation, raw-data preservation and restore passed",
  );

  await page.screenshot({
    path: "test-results/real-inference.png",
    fullPage: true,
  });
  await info.attach("real-inference", {
    body: JSON.stringify({ report, assets, foreign }),
    contentType: "application/json",
  });
});

test("capture requires a separate recording command and adds actual MediaRecorder output", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
      value: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 240;
        const ctx = canvas.getContext("2d")!;
        let frame = 0;
        const stream = canvas.captureStream(15);
        const timer = setInterval(() => {
          ctx.fillStyle = frame++ % 2 ? "#a87" : "#28b";
          ctx.fillRect(0, 0, 320, 240);
        }, 50);
        const track = stream.getVideoTracks()[0],
          stop = track.stop.bind(track);
        track.stop = () => {
          clearInterval(timer);
          stop();
        };
        return stream;
      },
    });
  });
  await page.goto("./");
  await page.getByText("画面録画・YouTube から入力").click();
  await page.getByRole("button", { name: "共有対象を選択" }).click();
  await expect(page.locator("video.preview")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "録画停止", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "録画開始", exact: true }).click();
  await expect(page.getByLabel("録画時間")).toContainText(/0\.[2-9] 秒/);
  await page.getByRole("button", { name: "録画停止", exact: true }).click();
  await page.getByRole("button", { name: "録画を解析対象に追加" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "動画を読み込みました" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "共有終了" }).click();
});
test("mobile layout, YouTube link and corrupt video error", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.getByText("画面録画・YouTube から入力").click();
  await page.getByRole("button", { name: "YouTube URL", exact: true }).click();
  await page
    .getByLabel("YouTube 動画の URL")
    .fill("https://youtu.be/JsyJXA1SGaQ");
  await expect(
    page.getByRole("link", { name: "YouTube を別タブで開く" }),
  ).toHaveAttribute("href", "https://www.youtube.com/watch?v=JsyJXA1SGaQ");
  await page.getByLabel("動画ファイルを選択", { exact: true }).setInputFiles({
    name: "invalid.mov",
    mimeType: "video/quicktime",
    buffer: Buffer.from("not a video"),
  });
  await expect(page.getByRole("alert")).toContainText("H.264 MP4 または WebM");
});

test("four clips can be registered and a fifth is rejected", async ({
  page,
}) => {
  await page.goto("./");
  const picker = page.getByLabel("動画ファイルを選択", { exact: true });
  await picker.setInputFiles([fixture, fixture, fixture, fixture, fixture]);
  await expect(page.locator(".clip-row")).toHaveCount(4);
  await expect(page.getByRole("alert")).toContainText("最大4本");
  await page.getByRole("button", { name: "動画 4 を削除" }).click();
  await expect(page.locator(".clip-row")).toHaveCount(3);
});
