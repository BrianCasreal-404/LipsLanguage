import "./style.css";
import { createCapture } from "./capture.js";
import { MAX_SECONDS, MIN_SECONDS } from "./speech.js";

const find = (id) => document.getElementById(id);
const video = find("video");
const mainAction = find("main-action");
const otherAction = find("other-action");
const fileInput = find("file-input");
const transcript = find("transcript");
const copy = find("copy");
const clear = find("clear");
const engine = new URL(import.meta.env.BASE_URL + "engine/", location.href);

let state = "idle";
let captureFactory;
let captureLoading;
let capture;
let stream;
let fileUrl;
let worker;
let operation = 0;
let elapsedLabel = "";

const states = {
  idle: ["Camera off", "ILLUSTRATION", "video", "Start camera", "upload", "Upload video"],
  opening: ["Starting", "CAMERA", "video", "Starting camera…", "x", "Cancel"],
  camera: ["Camera on", "CAMERA", "record", "Record phrase", "x", "Stop camera"],
  recording: ["Recording", "REC", "stop", "Finish phrase", "x", "Stop camera"],
  fileLoading: ["Opening clip", "VIDEO CLIP", "file", "Opening video…", "x", "Close video"],
  file: ["Clip ready", "VIDEO CLIP", "arrow", "Transcribe video", "x", "Close video"],
  scanning: ["Reading video", "VIDEO CLIP", "arrow", "Reading video…", "x", "Cancel"],
  reading: ["Processing", "PROCESSING", "arrow", "Transcribing…", "x", "Cancel"],
};

function setButton(button, icon, label, disabled = false) {
  button.querySelector("use").setAttribute("href", `#i-${icon}`);
  button.querySelector("span").textContent = label;
  button.disabled = disabled;
}

function render(nextState) {
  state = nextState;
  const [status, viewLabel, mainIcon, mainLabel, otherIcon, otherLabel] = states[state];
  find("source-label").textContent = status;
  find("view-label").textContent = state === "recording" ? `REC ${elapsedLabel}` : viewLabel;
  find("viewfinder").dataset.view = stream ? "camera" : fileUrl ? "file" : "idle";
  find("source-state").dataset.state = state === "recording" ? "recording"
    : ["camera", "file"].includes(state) ? "ready"
    : state === "idle" ? "off" : "working";
  setButton(mainAction, mainIcon, mainLabel, ["opening", "fileLoading", "scanning", "reading"].includes(state));
  setButton(otherAction, otherIcon, otherLabel);
}

function report(message, isError = false) {
  const status = find("input-status");
  status.textContent = message;
  status.dataset.error = isError;
}

function setEmpty(title, detail) {
  find("caption-state").textContent = title;
  find("caption-detail").textContent = detail;
}

function setCaptionActions() {
  const hasText = Boolean(transcript.value.trim());
  copy.disabled = !hasText;
  clear.disabled = !hasText;
}

function resetSource(message = "Use a short clip with one English speaker.") {
  operation++;
  capture?.cancel();
  capture = undefined;
  if (state === "reading") {
    worker?.terminate();
    worker = undefined;
  }
  for (const track of stream?.getTracks() ?? []) track.stop();
  stream = undefined;
  video.pause();
  video.hidden = true;
  video.srcObject = null;
  video.removeAttribute("src");
  video.load();
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = undefined;
  find("video-center").hidden = true;
  render("idle");
  report(message);
  setEmpty("Your captions will appear here", "Record a phrase or upload a clip to begin.");
}

function checkFrameSupport() {
  if (!video.requestVideoFrameCallback) {
    throw new Error("This browser can’t read video frames. Open Lipline in an up-to-date browser.");
  }
}

async function getCapture() {
  if (captureFactory) return captureFactory;
  captureLoading ??= createCapture(video, engine).finally(() => {
    captureLoading = undefined;
  });
  captureFactory = await captureLoading;
  return captureFactory;
}

async function startCamera() {
  const current = ++operation;
  render("opening");
  report("Allow camera access when your browser asks.");
  try {
    checkFrameSupport();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera access requires localhost or HTTPS. You can also upload a clip.");
    }
    const camera = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: "user" },
      audio: false,
    });
    if (current !== operation) {
      camera.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = camera;
    video.srcObject = stream;
    video.hidden = false;
    render("opening");
    await video.play();
    if (current !== operation) return;
    for (const track of stream.getVideoTracks()) {
      track.addEventListener("ended", () => {
        if (current === operation) resetSource("The camera disconnected. Start it again or upload a clip.");
      });
    }
    report("Preparing the face detector…");
    await getCapture();
    if (current !== operation) return;
    render("camera");
    report("Center one face, then select Record phrase.");
  } catch (error) {
    if (current !== operation) return;
    resetSource();
    const message = {
      NotAllowedError: "Camera access was denied. Allow it in your browser or upload a clip.",
      NotFoundError: "No camera was found. Connect one or upload a clip.",
      NotReadableError: "Your camera is unavailable. Close other camera apps or upload a clip.",
    }[error.name] ?? error.message;
    report(message, true);
  }
}

function loadVideo() {
  return new Promise((resolve, reject) => {
    function cleanup() {
      video.removeEventListener("loadeddata", loaded);
      video.removeEventListener("error", failed);
      video.removeEventListener("abort", failed);
    }
    function loaded() {
      cleanup();
      resolve();
    }
    function failed() {
      cleanup();
      reject(new Error("This video couldn’t be opened. Try an MP4 or WebM clip."));
    }
    video.addEventListener("loadeddata", loaded);
    video.addEventListener("error", failed);
    video.addEventListener("abort", failed);
  });
}

async function openFile(file) {
  resetSource();
  const current = operation;
  try {
    checkFrameSupport();
    if (file.size > 100 * 1024 * 1024) throw new Error("Choose a clip smaller than 100 MB.");
    fileUrl = URL.createObjectURL(file);
    find("filename").textContent = file.name;
    find("video-center").hidden = false;
    render("fileLoading");
    report("Opening your video…");
    const ready = loadVideo();
    video.preload = "auto";
    video.src = fileUrl;
    await ready;
    if (current !== operation) return;
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error("No playable video track was found. Try an H.264 MP4 or WebM clip.");
    }
    if (!Number.isFinite(video.duration) || video.duration < MIN_SECONDS || video.duration > MAX_SECONDS + 0.05) {
      throw new Error(`Choose a video between 1 and ${MAX_SECONDS} seconds long.`);
    }
    video.hidden = false;
    find("video-center").hidden = true;
    render("file");
    report("Select Transcribe video to read this clip.");
  } catch (error) {
    if (current !== operation) return;
    resetSource();
    report(error.message, true);
  }
}

function finishWithError(message) {
  capture?.cancel();
  capture = undefined;
  if (fileUrl) video.pause();
  render(stream ? "camera" : "file");
  setEmpty("Your captions will appear here", "Try another short phrase or clip.");
  report(message, true);
}

function readFrames(frames) {
  capture = undefined;
  render("reading");
  report("Aligning the speaker’s mouth…");
  setEmpty("Reading lip movements", "This can take a few seconds.");
  if (!worker) {
    worker = new Worker(new URL("./reader.worker.js", import.meta.url), { type: "module" });
    worker.onerror = (event) => {
      console.error(event.message);
      worker?.terminate();
      worker = undefined;
      finishWithError("The lip-reading engine stopped. Try again in an up-to-date browser.");
    };
  }
  worker.onmessage = ({ data }) => {
    if (data.stage) {
      report(data.stage === "loading" ? "Loading the local model. The first run may take a little longer." : "Reading lip movements…");
      return;
    }
    if (data.error) {
      finishWithError(data.error);
      return;
    }
    render(stream ? "camera" : "file");
    if (data.text) {
      const previous = transcript.value.trim();
      transcript.value = previous ? `${previous}\n${data.text}` : data.text;
      transcript.hidden = false;
      find("empty").hidden = true;
      transcript.scrollTop = transcript.scrollHeight;
      setCaptionActions();
      report(`Caption added. ${data.text}`);
    } else {
      setEmpty("No words detected", "Try a clearly mouthed phrase with your face in view.");
      report("No words detected. Try another short phrase.");
    }
  };
  worker.postMessage({ frames, engine: engine.href }, frames.map(({ pixels }) => pixels.buffer));
}

function recordPhrase() {
  elapsedLabel = "0:00";
  render("recording");
  report("Mouth one phrase, then select Finish phrase.");
  let lastVisible;
  capture = captureFactory((elapsed, visible) => {
    const formatted = `0:${String(Math.floor(elapsed / 1000)).padStart(2, "0")}`;
    if (formatted !== elapsedLabel) {
      elapsedLabel = formatted;
      find("view-label").textContent = `REC ${formatted}`;
    }
    if (lastVisible !== visible) {
      report(visible ? "Mouth one phrase, then select Finish phrase." : "Center one face and keep your mouth visible.");
      lastVisible = visible;
    }
  }, readFrames, () => finishWithError("Camera frames couldn’t be read. Please try again."));
}

async function scanFile() {
  const current = operation;
  render("scanning");
  report("Preparing the face detector…");
  try {
    const create = await getCapture();
    if (current !== operation) return;
    video.currentTime = 0;
    video.playbackRate = 0.75;
    capture = create(() => {}, readFrames, () => finishWithError("The video couldn’t be read. Try another clip."));
    video.addEventListener("error", filePlaybackFailed, { once: true });
    report("Reading video frames…");
    await video.play();
  } catch (error) {
    if (current === operation) finishWithError(error.message);
  }
}

function filePlaybackFailed() {
  if (state === "scanning") finishWithError("The video stopped before it could be read. Try another clip.");
}

mainAction.addEventListener("click", () => {
  if (state === "idle") startCamera();
  else if (state === "camera") recordPhrase();
  else if (state === "recording") capture?.finish();
  else if (state === "file") scanFile();
});

otherAction.addEventListener("click", () => {
  if (state === "idle") fileInput.click();
  else resetSource();
});

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  fileInput.value = "";
  if (file) openFile(file);
});

transcript.addEventListener("input", () => {
  setCaptionActions();
});

copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(transcript.value);
    report("Transcript copied.");
  } catch {
    transcript.focus();
    transcript.select();
    report("The text is selected. Use your device’s copy command.");
  }
});

clear.addEventListener("click", () => {
  transcript.value = "";
  transcript.hidden = true;
  find("empty").hidden = false;
  setEmpty("Your captions will appear here", "Record a phrase or upload a clip to begin.");
  setCaptionActions();
  mainAction.focus();
  report("Transcript cleared.");
});

window.addEventListener("pagehide", () => {
  resetSource();
  worker?.terminate();
  worker = undefined;
});
