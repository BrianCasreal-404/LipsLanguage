export const CROP_SIZE = 88;
export const FRAME_MS = 40;
export const MAX_SECONDS = 12;
export const MIN_SECONDS = 1;

// Auto-AVSR's 20words_mean_face.npy, averaged over the four BlazeFace landmarks
// (image-left eye, image-right eye, nose, and mouth), in 256×256 reference pixels.
const REFERENCE = [[102.074, 94.272], [156.361, 93.578], [129.004, 135.903], [129.313, 157.823]];

function mixLandmarks(a, b, amount) {
  return a.map(([x, y], i) => [x + (b[i][0] - x) * amount, y + (b[i][1] - y) * amount]);
}

function resample(frames) {
  const start = frames[0].time;
  const end = frames.at(-1).time;
  const result = [];
  let right = 0;
  for (let time = start; time <= end + 4; time += FRAME_MS) {
    while (right + 1 < frames.length && frames[right].time < time) right++;
    const previous = frames[Math.max(0, right - 1)];
    const next = frames[right];
    result.push(time - previous.time <= next.time - time ? previous : next);
  }
  return result;
}

function fillLandmarks(frames) {
  const observed = frames.map((frame, i) => frame.landmarks ? i : -1).filter((i) => i >= 0);
  if (observed.length / frames.length < 0.75) {
    throw new Error("Keep one face clearly visible for the whole phrase, then try again.");
  }
  let right = 0;
  return frames.map((frame, index) => {
    if (frame.landmarks) return frame.landmarks;
    while (right + 1 < observed.length && observed[right] < index) right++;
    const next = observed[right];
    const prev = observed[Math.max(0, right - 1)];
    if (Math.min(Math.abs(index - prev), Math.abs(next - index)) > 5) {
      throw new Error("The face moved out of view. Try again with the speaker facing the camera.");
    }
    const weight = next === prev ? 0 : Math.min(1, Math.max(0, (index - prev) / (next - prev)));
    return mixLandmarks(frames[prev].landmarks, frames[next].landmarks, weight);
  });
}

function meanPoint(points) {
  return points.reduce(([x, y], point) => [x + point[0] / points.length, y + point[1] / points.length], [0, 0]);
}

// Smooth head angle and scale over ±6 frames while preserving the current head position.
function smoothLandmarks(landmarks, index) {
  const margin = Math.min(6, index, landmarks.length - index - 1);
  const window = landmarks.slice(index - margin, index + margin + 1);
  const smoothed = REFERENCE.map((_, pointIndex) => meanPoint(window.map((frame) => frame[pointIndex])));
  const [smoothX, smoothY] = meanPoint(smoothed);
  const [currentX, currentY] = meanPoint(landmarks[index]);
  return smoothed.map(([x, y]) => [x + currentX - smoothX, y + currentY - smoothY]);
}

function similarity(landmarks) {
  const [centerX, centerY] = meanPoint(landmarks);
  const [targetX, targetY] = meanPoint(REFERENCE);
  let dot = 0;
  let cross = 0;
  let magnitude = 0;
  for (let i = 0; i < landmarks.length; i++) {
    const x = landmarks[i][0] - centerX;
    const y = landmarks[i][1] - centerY;
    const u = REFERENCE[i][0] - targetX;
    const v = REFERENCE[i][1] - targetY;
    dot += x * u + y * v;
    cross += x * v - y * u;
    magnitude += x * x + y * y;
  }
  if (magnitude < 1) throw new Error("Move closer so the camera can see the speaker’s face clearly.");
  const a = dot / magnitude;
  const b = cross / magnitude;
  const determinant = a * a + b * b;
  if (determinant < 1e-6) throw new Error("Face the camera directly and try again.");
  return [a / determinant, b / determinant];
}

function samplePixel(frame, x, y) {
  if (x < 0 || y < 0 || x > frame.width - 1 || y > frame.height - 1) return 0;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const offset = y0 * frame.width + x0;
  const right = x0 < frame.width - 1 ? 1 : 0;
  const below = y0 < frame.height - 1 ? frame.width : 0;
  const fx = x - x0;
  const fy = y - y0;
  const top = frame.pixels[offset] * (1 - fx) + frame.pixels[offset + right] * fx;
  const bottom = frame.pixels[offset + below] * (1 - fx) + frame.pixels[offset + below + right] * fx;
  return top * (1 - fy) + bottom * fy;
}

export function mouthTensor(frames) {
  const duration = frames.length ? frames.at(-1).time - frames[0].time : 0;
  if (duration + FRAME_MS < MIN_SECONDS * 1000) {
    throw new Error("Use a clip at least one second long.");
  }
  if (frames.length < duration / 1000 * 14) {
    throw new Error("Too few video frames were available. Try a clip recorded at 25 or 30 frames per second.");
  }

  const sampled = resample(frames);
  const landmarks = fillLandmarks(sampled);
  const values = new Float32Array(sampled.length * CROP_SIZE * CROP_SIZE);

  for (let i = 0, offset = 0; i < sampled.length; i++) {
    const smoothed = smoothLandmarks(landmarks, i);
    const [mouthX, mouthY] = smoothed[3];
    const [a, b] = similarity(smoothed);
    for (let row = -CROP_SIZE / 2; row < CROP_SIZE / 2; row++) {
      for (let col = -CROP_SIZE / 2; col < CROP_SIZE / 2; col++) {
        const value = samplePixel(sampled[i], mouthX + a * col + b * row, mouthY - b * col + a * row);
        values[offset++] = (value / 255 - 0.421) / 0.165;
      }
    }
  }
  return { values, count: sampled.length };
}

export function decodeCaption(probabilities, tokens) {
  if (!tokens.length || probabilities.length % tokens.length !== 0) {
    throw new Error("The lip-reading model returned an unexpected result.");
  }
  // Keep separate probabilities for paths ending in a blank or a token.
  // A repeated token extends the phrase only after a blank.
  let beam = [{ ids: [], blank: 1, spoken: 0 }];
  for (let offset = 0; offset < probabilities.length; offset += tokens.length) {
    const candidates = [];
    const blank = Math.exp(probabilities[offset]);
    for (let id = 1; id < tokens.length; id++) {
      const probability = Math.exp(probabilities[offset + id]);
      if (probability > 0.0001) candidates.push({ id, probability });
    }
    candidates.sort((a, b) => b.probability - a.probability);
    const next = new Map();
    function entry(ids) {
      const key = ids.join(",");
      if (!next.has(key)) next.set(key, { ids, blank: 0, spoken: 0 });
      return next.get(key);
    }
    for (const path of beam) {
      const total = path.blank + path.spoken;
      const same = entry(path.ids);
      same.blank += total * blank;
      for (const { id, probability } of candidates.slice(0, 16)) {
        const repeated = path.ids.at(-1) === id;
        if (repeated) same.spoken += path.spoken * probability;
        entry([...path.ids, id]).spoken += (repeated ? path.blank : total) * probability;
      }
    }
    const mass = (path) => path.blank + path.spoken;
    beam = [...next.values()].sort((a, b) => mass(b) - mass(a)).slice(0, 12);
    const scale = mass(beam[0]);
    for (const path of beam) {
      path.blank /= scale;
      path.spoken /= scale;
    }
  }
  const pieces = beam[0].ids.map((id) => tokens[id]).filter((piece) => !/^<.*>$/.test(piece));
  const raw = pieces.join("").replaceAll("▁", " ").trim();
  const lower = raw.toLowerCase().replace(/\bi\b/g, "I");
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}
