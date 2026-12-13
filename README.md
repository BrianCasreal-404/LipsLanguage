# Lipline

Lipline is an experimental accessibility app that estimates English captions from visible speech. It can help someone follow a short exchange or put a silently mouthed phrase into text. Record a phrase with your webcam or transcribe a short video, then review, edit, and copy the caption.

## Run locally

Use Node.js 22.12 or newer and an up-to-date Chrome or Edge browser.

```sh
npm ci
npm run setup
npm run dev
```

Open the localhost URL printed by Vite. Setup downloads about 203 MB of model weights. Once setup is complete, the app reads video frames and runs inference in the browser. It requests only camera access and ignores any audio track in an uploaded clip. Video and captions stay on the device. Captions are kept in the current page and are cleared when you reload.

- Choose **Start camera**, center the speaker’s face, then use **Record phrase** and **Finish phrase**. The recording stops automatically after about 12 seconds.
- Choose **Upload video** for a short clip that your browser can play. Use a roughly 1–12 second clip with one front-facing speaker. MP4 and WebM are good starting points.
- Review and edit the transcript before using **Copy**. Some speech sounds look alike, so captions can contain errors. Accuracy depends on lighting, angle, frame rate, and how clearly the speaker’s mouth is visible.

## Model and development

Lipline uses the [visual-only Auto-AVSR ONNX export](https://huggingface.co/eschmechel/auto-avsr-lrs3-vsr-int8-onnx) and [MediaPipe BlazeFace](https://developers.google.com/edge/mediapipe/solutions/vision/face_detector). Mouth crops follow the [Auto-AVSR preprocessing reference](https://github.com/mpc001/auto_avsr). The model card specifies research and non-commercial use for the pretrained weights.

Run `npm test` for preprocessing and decoder checks, or `npm run build` for a static production build. Serve the build over localhost or HTTPS for camera access. The local Vite server and preview set cross-origin isolation headers so the inference worker can use multiple CPU threads.

The standby photo in `public/preview.jpg` was created with built-in ImageGen.

> Use case: photorealistic-natural. Asset type: illustrative webcam standby photo for a visual speech accessibility app. Landscape 3:2 editorial photograph of one adult woman with dark hair loosely pulled back, medium brown skin and a charcoal crew-neck shirt, directly facing the camera at eye level with her lips naturally at rest. Frame a close head-and-shoulders view centered both horizontally and vertically with her eyes around 38% of the image height and mouth at 60%. Soft directional light from the left provides clear facial features. Desaturated neutral palette with a very dark warm-gray seamless studio backdrop and subtle film grain. Quiet, natural, real skin texture. No interface, graphics, writing, text or watermark.
