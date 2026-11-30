import { expect, test } from "vitest";
import {
  analyzeClip,
  angle,
  basis,
  csv,
  defaults,
  footIds,
  normalize,
  stats,
  unproject,
  type Clip,
  type Landmark,
} from "./metrics";
const lm = (x: number, y: number, visibility = 1): Landmark => ({
  x,
  y,
  z: 0,
  visibility,
});
const clip = (positions: number[]): Clip => ({
  id: "a",
  name: "a",
  label: "靴A",
  url: "",
  width: 640,
  height: 480,
  duration: 3,
  settings: { ...defaults, end: 3, fps: 1 },
  samples: positions.map((x, index) => {
    const image = Array.from({ length: 33 }, () => lm(x, 10));
    image[23] = image[24] = lm(x, 20);
    for (const id of footIds("right")) image[id] = lm(20, 40);
    return { index, time: index, timing: "decoded", image, world: [] };
  }),
});
test("signed image tilt and floor/vertical calibration", () => {
  expect(angle({ x: 1, y: -1 }, { x: 0, y: 0 }, { x: 0, y: -1 })).toBe(45);
  expect(angle({ x: -1, y: -1 }, { x: 0, y: 0 }, { x: 0, y: -1 })).toBe(-45);
  const s = {
    ...defaults,
    floor: [
      { x: 0, y: 0 },
      { x: 2, y: 2 },
    ] as NonNullable<typeof defaults.floor>,
  };
  expect(angle({ x: 1, y: -1 }, { x: 0, y: 0 }, basis(s))).toBeCloseTo(0);
  expect(angle({ x: 0, y: 0 }, { x: 0, y: 0 }, basis(s))).toBeNull();
});
test("population SD, RMS and trajectory length", () => {
  expect(stats([-3, 3])).toEqual({
    mean: 0,
    sd: 3,
    rms: 3,
    max: 3,
    meanAbs: 3,
  });
  const m = analyzeClip(clip([0, 3, 1])).motion.pelvis;
  expect(m.path).toBe(5);
  expect(m.rms).toBeCloseTo(Math.sqrt(10 / 3));
  expect(m.sd).toBeCloseTo(Math.sqrt(14 / 9));
});
test("manual feet are independent and automatic mode estimates the slower foot", () => {
  const c = clip([0, 3, 1]);
  expect(analyzeClip(c).motion.toe.path).toBe(5);
  c.settings.foot = "right";
  expect(analyzeClip(c).motion.toe.path).toBe(0);
  c.settings.foot = "auto";
  expect(analyzeClip(c).side).toBe("right");
});
test("ROI maps x/y back to the full image and z using crop width", () => {
  expect(
    unproject(
      { x: 0.5, y: 0.25, z: -0.2, visibility: 0.8 },
      { x: 15, y: 25, w: 100, h: 80 },
    ),
  ).toEqual({ x: 65, y: 45, z: -20, visibility: 0.8 });
});
test("missing and low-confidence samples remain gaps even with smoothing", () => {
  const c = clip([0, 3, 1]);
  c.samples[1].image[23].visibility = 0.1;
  c.settings.smooth = true;
  const a = analyzeClip(c);
  expect(a.frames[1].angle).toBeNull();
  expect(a.frames[1].quality).toBe("low_confidence");
  expect(a.motion.pelvis.path).toBeNull();
  c.samples[1].image = [];
  expect(analyzeClip(c).frames[1].quality).toBe("missing");
});
test("time normalization and changed interval aggregation", () => {
  expect(normalize(6, 4, 8)).toBe(50);
  expect(normalize(2, 2, 2)).toBeNull();
  const c = clip([0, 3, 1]);
  c.settings.start = 1;
  expect(analyzeClip(c).motion.pelvis.path).toBe(2);
});
test("CSV preserves zero, escapes labels and leaves missing cells empty", () => {
  expect(csv([['a,"b', null, NaN, 0, -3, "=SUM(A1)"]])).toBe(
    '\uFEFF"a,""b","","","0","-3","\'=SUM(A1)"\r\n',
  );
});

test("manual 2D points override low confidence for one sample without changing raw data", () => {
  const c = clip([0, 3, 1]);
  c.samples[1].image[31].visibility = 0.1;
  c.samples[1].image[31].presence = 0.2;
  c.samples[1].world = [lm(3, 4)];
  c.corrections = { 1: { 31: { x: 8, y: 10 } } };
  const a = analyzeClip(c);
  expect(a.motion.toe.path).toBe(15);
  expect(a.frames[1].sample.image[31]).toMatchObject({
    x: 8,
    manual: true,
    visibility: 0.1,
    presence: 0.2,
  });
  expect(a.frames[1].sample.world).toBe(c.samples[1].world);
  expect(c.samples[1].image[31].x).toBe(3);
  expect(a.frames[0].sample.image[31].manual).toBeUndefined();
});
