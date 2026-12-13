import { MAX_SECONDS } from "./speech.js";

const MAX_FRAME_DIMENSION = 480;

export async function createCapture(video, engine) {
  let detector;
  try {
    const { FaceDetector, FilesetResolver } = await import("@mediapipe/tasks-vision");
    const files = await FilesetResolver.forVisionTasks(new URL("vision/", engine).href);
    detector = await FaceDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: new URL("blaze_face_short_range.tflite", engine).href },
      runningMode: "VIDEO",
      minDetectionConfidence: 0.55,
    });
  } catch (error) {
    console.error(error);
    throw new Error("The face detector could not load. Check that the app’s model files are installed.");
  }

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });

  return (onUpdate, onEnd, onError) => {
    let callback;
    let cancelled = false;
    let firstTime;
    let currentTime = -Infinity;
    const frames = [];

    const finish = () => {
      if (cancelled) return;
      end();
      onEnd(frames);
    };
    const end = () => {
      cancelled = true;
      video.cancelVideoFrameCallback(callback);
      video.removeEventListener("ended", finish);
    };
    const readFrame = (now, { mediaTime }) => {
      if (cancelled) return;
      firstTime ??= mediaTime;
      const elapsed = (mediaTime - firstTime) * 1000;
      if (elapsed > MAX_SECONDS * 1000 + 10) {
        finish();
        return;
      }
      if (elapsed - currentTime >= 22) {
        currentTime = elapsed;
        try {
          const result = detector.detectForVideo(video, now);
          const points = result.detections.length === 1 ? result.detections[0].keypoints : null;
          const scale = Math.min(1, MAX_FRAME_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
          const width = Math.round(video.videoWidth * scale);
          const height = Math.round(video.videoHeight * scale);
          if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
          }
          context.drawImage(video, 0, 0, width, height);
          const { data } = context.getImageData(0, 0, width, height);
          const pixels = new Uint8Array(width * height);
          for (let i = 0, p = 0; i < data.length; i += 4, p++) {
            pixels[p] = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2] + 128) >> 8;
          }
          frames.push({
            time: elapsed, width, height, pixels,
            landmarks: points?.slice(0, 4).map(({ x, y }) => [x * width, y * height]) ?? null,
          });
          onUpdate(elapsed, Boolean(points));
        } catch (error) {
          end();
          onError(error);
          return;
        }
      }
      callback = video.requestVideoFrameCallback(readFrame);
    };

    video.addEventListener("ended", finish);
    callback = video.requestVideoFrameCallback(readFrame);
    return { finish, cancel: end };
  };
}
