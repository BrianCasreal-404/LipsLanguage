import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, rename, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const engine = new URL("../public/engine/", import.meta.url);
const model = "https://huggingface.co/eschmechel/auto-avsr-lrs3-vsr-int8-onnx/resolve/9359b251b8d9b8e2d63bada99013bb92eee3b087/";
const files = [
  ["lipread_ctc.int8.onnx", model + "lipread_ctc.int8.onnx", "da02d72ee472eb3d7d50f7dd309bfe81973acb4cac8bb770dd86aa97872f195b"],
  ["tokens.json", model + "tokens.json", "97f0f20cfebadaf51f7cdb9e7a26835fa0fbd6a956701434e899a4f9934d979c"],
  ["blaze_face_short_range.tflite", "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite", "b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f"],
];

async function checksum(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function install([name, url, expectedHash]) {
  const target = new URL(name, engine);
  const existingHash = await checksum(target).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (existingHash === expectedHash) return;

  const temp = new URL(`${name}.${process.pid}.part`, engine);
  console.log(`Downloading ${name}${name.endsWith(".onnx") ? " (203 MB)" : ""}`);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temp));
    if (await checksum(temp) !== expectedHash) throw new Error("Checksum mismatch");
    await rename(temp, target);
  } catch (error) {
    throw new Error(`Could not install ${name}. ${error.message}`, { cause: error });
  } finally {
    await rm(temp, { force: true });
  }
}

async function copyRuntime(source, folder, names) {
  await mkdir(new URL(folder, engine), { recursive: true });
  for (const name of names) {
    await copyFile(new URL(`../node_modules/${source}${name}`, import.meta.url), new URL(folder + name, engine));
  }
}

await mkdir(engine, { recursive: true });
await Promise.all(files.map(install));
await Promise.all([
  copyRuntime("@mediapipe/tasks-vision/wasm/", "vision/", [
    "vision_wasm_internal.js", "vision_wasm_internal.wasm",
    "vision_wasm_nosimd_internal.js", "vision_wasm_nosimd_internal.wasm",
  ]),
  copyRuntime("onnxruntime-web/dist/", "ort/", [
    "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm",
  ]),
]);
console.log("Local lip-reading engine is ready.");
