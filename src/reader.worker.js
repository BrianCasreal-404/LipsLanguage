import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import { CROP_SIZE, decodeCaption, mouthTensor } from "./speech.js";

let reader;

async function loadReader(engine) {
  const assets = new URL("ort/", engine);
  env.wasm.wasmPaths = {
    mjs: new URL("ort-wasm-simd-threaded.mjs", assets).href,
    wasm: new URL("ort-wasm-simd-threaded.wasm", assets).href,
  };
  env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

  const response = await fetch(new URL("tokens.json", engine));
  if (!response.ok) throw new Error(`Vocabulary HTTP ${response.status}`);
  const tokens = await response.json();
  if (!Array.isArray(tokens) || tokens.length !== 5049) throw new Error("Invalid vocabulary.");
  const session = await InferenceSession.create(new URL("lipread_ctc.int8.onnx", engine).href, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  return { tokens, session };
}

self.onmessage = async ({ data: { frames, engine } }) => {
  try {
    const { values, count } = mouthTensor(frames);
    if (!reader) {
      self.postMessage({ stage: "loading" });
      try {
        reader = await loadReader(engine);
      } catch (error) {
        console.error(error);
        throw new Error("The lip-reading model could not load. Check the app setup and try again.");
      }
    }
    self.postMessage({ stage: "reading" });
    const input = new Tensor("float32", values, [1, 1, count, CROP_SIZE, CROP_SIZE]);
    const { log_probs: scores } = await reader.session.run({ video: input });
    const text = decodeCaption(scores.data, reader.tokens);
    scores.dispose();
    input.dispose();
    self.postMessage({ text });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
