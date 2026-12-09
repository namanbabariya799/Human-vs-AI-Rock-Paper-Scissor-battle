/*
 * vision.js — live webcam input: recognises the human's hand gesture (rock / paper / scissors).
 *
 * Uses MediaPipe Tasks Vision (GestureRecognizer), loaded lazily from a CDN the first time the
 * camera is switched on, so the rest of the app keeps working offline in button mode.
 * The built-in gestures Closed_Fist / Open_Palm / Victory map to R / P / S; when the model is
 * unsure, a finger-count rule on the 21 hand landmarks is used instead.
 */
(function (global) {
  'use strict';

  const VISION_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task';
  const CANNED = { Closed_Fist: 'R', Open_Palm: 'P', Victory: 'S' };

  let lib = null, recognizer = null, stream = null, video = null, canvas = null, drawer = null;
  let running = false, lastVideoTime = -1;
  let current = { move: null, score: 0, source: null };
  const listeners = new Set();

  async function load() {
    if (recognizer) return;
    lib = await import(`${VISION_URL}/vision_bundle.mjs`);
    const fileset = await lib.FilesetResolver.forVisionTasks(`${VISION_URL}/wasm`);
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO', numHands: 1,
    });
    try {
      recognizer = await lib.GestureRecognizer.createFromOptions(fileset, opts('GPU'));
    } catch (e) {
      recognizer = await lib.GestureRecognizer.createFromOptions(fileset, opts('CPU'));
    }
  }

  async function start(videoEl, canvasEl) {
    video = videoEl; canvas = canvasEl;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Camera API unavailable. Open the app via http://localhost (see README).');
    }
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false,
    });
    video.srcObject = stream;
    await video.play();
    await load();
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    drawer = new lib.DrawingUtils(canvas.getContext('2d'));
    running = true;
    requestAnimationFrame(loop);
    return { width: video.videoWidth, height: video.videoHeight };
  }

  function stop() {
    running = false;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    if (video) video.srcObject = null;
    if (canvas) canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    lastVideoTime = -1;
    current = { move: null, score: 0, source: null };
  }

  function loop() {
    if (!running) return;
    readFrame();
    requestAnimationFrame(loop);
  }

  function readFrame() {
    if (!running || video.readyState < 2) return null;
    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      const res = recognizer.recognizeForVideo(video, performance.now());
      current = classify(res);
      draw(res);
      listeners.forEach((fn) => fn(current));
    }
    return current;
  }

  function classify(res) {
    const lm = res.landmarks && res.landmarks[0];
    if (!lm) return { move: null, score: 0, source: null };
    const g = res.gestures && res.gestures[0] && res.gestures[0][0];
    if (g && CANNED[g.categoryName] && g.score >= 0.5) {
      return { move: CANNED[g.categoryName], score: g.score, source: 'gesture model' };
    }
    const move = fromLandmarks(lm);
    return { move, score: move ? 0.5 : 0, source: move ? 'finger count' : null };
  }

  // A finger is extended when its tip is clearly farther from the wrist than its middle joint.
  function fromLandmarks(lm) {
    const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    const ext = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([tip, pip]) => d(lm[0], lm[tip]) > d(lm[0], lm[pip]) * 1.15);
    const n = ext.filter(Boolean).length;
    if (n === 0) return 'R';
    if (ext[0] && ext[1] && !ext[2] && !ext[3]) return 'S';
    if (n >= 3) return 'P';
    return null;
  }

  function draw(res) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const lm of res.landmarks || []) {
      drawer.drawConnectors(lm, lib.GestureRecognizer.HAND_CONNECTIONS, { color: '#38bdf8', lineWidth: 4 });
      drawer.drawLandmarks(lm, { color: '#fb7185', lineWidth: 1, radius: 3 });
    }
  }

  function capture() {
    const seen = readFrame();
    return seen?.move ? { move: seen.move, confidence: seen.score } : null;
  }

  function captureNextFrame() {
    return new Promise((resolve) => {
      const finish = (seen) => {
        clearTimeout(timer);
        listeners.delete(finish);
        resolve(seen?.move ? { move: seen.move, confidence: seen.score } : null);
      };
      const timer = setTimeout(finish, 500);
      listeners.add(finish);
    });
  }

  global.RPSVision = {
    start, stop, capture, captureNextFrame,
    onFrame: (fn) => listeners.add(fn),
    get active() { return running; },
    get current() { return current; },
  };
})(window);
