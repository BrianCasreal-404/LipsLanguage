import assert from "node:assert/strict";
import test from "node:test";
import { CROP_SIZE, decodeCaption, mouthTensor } from "../src/speech.js";

test("CTC collapses adjacent repeats, preserves repeats separated by blanks, and removes special tokens", () => {
  const tokens = ["<blank>", "▁GO", "OD", "▁I", "<eos>"];
  const scores = [1, 1, 2, 0, 1, 3, 4].flatMap((winner) => tokens.map((_, i) => i === winner ? 0 : -9));
  assert.equal(decodeCaption(scores, tokens), "Good go I");
  assert.equal(decodeCaption([-1, -1, -1, -1, 0], tokens), "");
});

function fixture() {
  const width = 256;
  const height = 256;
  const pixels = new Uint8Array(width * height).fill(128);
  const landmarks = [[102.074, 94.272], [156.361, 93.578], [129.004, 135.903], [129.313, 157.823]];
  return Array.from({ length: 30 }, (_, index) => ({
    time: index * 40, width, height, pixels, landmarks,
  }));
}

test("mouth crops preserve uniform pixels after short face-detection gaps and normalization", () => {
  const frames = fixture();
  frames[10].landmarks = null;
  frames[11].landmarks = null;
  const { count, values } = mouthTensor(frames);
  assert.equal(count, frames.length);
  assert.equal(values.length, frames.length * CROP_SIZE * CROP_SIZE);
  assert.ok(values.every((value) => Math.abs(value - (128 / 255 - 0.421) / 0.165) < 1e-6));
});

test("clips with an absent face or too few frames report an actionable error", () => {
  const frames = fixture();
  assert.throws(() => mouthTensor(frames.slice(0, 8)), /one second/);
  frames.forEach((frame) => { frame.landmarks = null; });
  assert.throws(() => mouthTensor(frames), /one face/);
});

test("combined paths can beat the most likely individual frames", () => {
  const scores = [0.6, 0.4, 0.6, 0.4].map(Math.log);
  assert.equal(decodeCaption(scores, ["<blank>", "▁YES"]), "Yes");
});
