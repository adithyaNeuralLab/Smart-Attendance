// On-Device Privacy-Preserving Face Biometric & Liveness Engine
// Powered by @vladmandic/face-api loaded via cdn.jsdelivr.net (strict CSP compliant).
// Embeddings and liveness signals are computed strictly in browser memory;
// raw camera frames are NEVER uploaded, serialized to network, or persisted.

(function () {
  const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
  let modelsLoaded = false;
  let activeStream = null;

  async function ensureModelsLoaded(onProgress) {
    if (modelsLoaded) return true;
    if (typeof window.faceapi === 'undefined') {
      throw new Error(
        'On-device face library not available (offline or CDN blocked). Use QR/RFID fallback.'
      );
    }
    if (typeof onProgress === 'function') onProgress('Loading on-device face models...');
    await Promise.all([
      window.faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
      window.faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL),
      window.faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
      window.faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL)
    ]);
    modelsLoaded = true;
    return true;
  }

  async function startCamera(videoEl) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Camera access is unavailable in this browser. Switch to QR/RFID fallback.');
    }
    stopCamera();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false
    });
    activeStream = stream;
    videoEl.srcObject = stream;
    await videoEl.play();
    return stream;
  }

  function stopCamera(videoEl) {
    if (activeStream) {
      activeStream.getTracks().forEach((t) => t.stop());
      activeStream = null;
    }
    if (videoEl) {
      videoEl.srcObject = null;
    }
  }

  /**
   * Computes lighting brightness (0-100) and edge sharpness (0-100) in memory.
   * The temporary canvas is never exported or transmitted.
   */
  function assessFrameQuality(videoEl) {
    const w = 160;
    const h = 120;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx || !videoEl || videoEl.readyState < 2) {
      return { brightness: 0, sharpness: 0, ok: false };
    }
    ctx.drawImage(videoEl, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    let lumaSum = 0;
    let edgeSum = 0;
    let prevLuma = 0;
    const pixels = w * h;

    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      lumaSum += luma;
      edgeSum += Math.abs(luma - prevLuma);
      prevLuma = luma;
    }

    const avgLuma = lumaSum / pixels;
    const brightness = Math.round(Math.min(100, (avgLuma / 200) * 100));
    const sharpness = Math.round(Math.min(100, (edgeSum / pixels) * 3.5));

    // Zero canvas buffer before GC
    ctx.clearRect(0, 0, w, h);
    return { brightness, sharpness, ok: brightness >= 30 && sharpness >= 10 };
  }

  function dist2D(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function eyeAspectRatio(eyePts) {
    if (!eyePts || eyePts.length < 6) return 0.3;
    const v1 = dist2D(eyePts[1], eyePts[5]);
    const v2 = dist2D(eyePts[2], eyePts[4]);
    const h = dist2D(eyePts[0], eyePts[3]) || 1;
    return (v1 + v2) / (2 * h);
  }

  /**
   * Evaluates facial landmarks + expressions for blink / turn_left / turn_right / smile.
   */
  function checkLivenessFrame(detection, challengeType) {
    if (!detection || !detection.landmarks) return false;
    const lm = detection.landmarks;

    if (challengeType === 'blink') {
      const leftEar = eyeAspectRatio(lm.getLeftEye());
      const rightEar = eyeAspectRatio(lm.getRightEye());
      const avgEar = (leftEar + rightEar) / 2;
      return avgEar < 0.23;
    }

    if (challengeType === 'smile') {
      const happyProb = detection.expressions ? detection.expressions.happy || 0 : 0;
      return happyProb >= 0.55;
    }

    if (challengeType === 'turn_left' || challengeType === 'turn_right') {
      const nose = lm.getNose();
      const jaw = lm.getJawOutline();
      if (!nose.length || jaw.length < 17) return false;
      const noseTip = nose[3] || nose[0];
      const leftDist = Math.abs(noseTip.x - jaw[0].x);
      const rightDist = Math.abs(jaw[16].x - noseTip.x);
      const ratio = leftDist / Math.max(1, rightDist);
      if (challengeType === 'turn_left') return ratio < 0.65 || ratio > 1.55;
      return ratio > 1.45 || ratio < 0.7;
    }

    return false;
  }

  /**
   * Extracts a single 128-D float embedding on-device from the live video element.
   */
  async function extractSingleEmbedding(videoEl) {
    await ensureModelsLoaded();
    const opts = new window.faceapi.TinyFaceDetectorOptions({
      inputSize: 320,
      scoreThreshold: 0.5
    });
    const det = await window.faceapi
      .detectSingleFace(videoEl, opts)
      .withFaceLandmarks(true)
      .withFaceExpressions()
      .withFaceDescriptor();

    if (!det || !det.descriptor) {
      return null;
    }
    return {
      embedding: Array.from(det.descriptor).map((v) => Number(v.toFixed(6))),
      detection: det
    };
  }

  /**
   * Runs a real-time liveness challenge (blink / turn_left / turn_right / smile)
   * over up to timeoutMs and returns { passed, challengeType, embedding, quality }.
   */
  async function runLivenessAndCapture(videoEl, challengeType, { timeoutMs = 10000, onTick } = {}) {
    await ensureModelsLoaded();
    const deadline = Date.now() + timeoutMs;
    let passed = false;
    let latestEmbedding = null;
    let latestQuality = assessFrameQuality(videoEl);

    while (Date.now() < deadline) {
      latestQuality = assessFrameQuality(videoEl);
      const res = await extractSingleEmbedding(videoEl);
      if (res) {
        latestEmbedding = res.embedding;
        if (checkLivenessFrame(res.detection, challengeType)) {
          passed = true;
          break;
        }
      }
      if (typeof onTick === 'function') {
        onTick({
          remainingSec: Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
          quality: latestQuality,
          faceDetected: Boolean(res)
        });
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    return {
      passed,
      challengeType,
      embedding: latestEmbedding,
      quality: latestQuality
    };
  }

  /**
   * Captures 3-5 consistent on-device embeddings for enrollment.
   */
  async function captureEnrollmentFrames(videoEl, targetFrames = 4, { onFrame } = {}) {
    await ensureModelsLoaded();
    const count = Math.min(5, Math.max(3, Number(targetFrames) || 4));
    const embeddings = [];
    let brightnessSum = 0;
    let sharpnessSum = 0;

    let attempts = 0;
    while (embeddings.length < count && attempts < count * 5) {
      attempts++;
      const q = assessFrameQuality(videoEl);
      if (q.brightness < 30) {
        if (typeof onFrame === 'function')
          onFrame({
            captured: embeddings.length,
            total: count,
            quality: q,
            message: 'Improve lighting...'
          });
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }

      const res = await extractSingleEmbedding(videoEl);
      if (res && res.embedding) {
        embeddings.push(res.embedding);
        brightnessSum += q.brightness;
        sharpnessSum += q.sharpness;
        if (typeof onFrame === 'function') {
          onFrame({
            captured: embeddings.length,
            total: count,
            quality: q,
            message: `Captured frame ${embeddings.length}/${count}`
          });
        }
      }
      await new Promise((r) => setTimeout(r, 400));
    }

    if (embeddings.length < 3) {
      throw new Error(
        'Could not capture 3 clear face frames. Check lighting and camera alignment.'
      );
    }

    return {
      embeddings,
      qualityMetrics: {
        avgBrightness: Math.round(brightnessSum / embeddings.length),
        avgSharpness: Math.round(sharpnessSum / embeddings.length)
      }
    };
  }

  window.OnDeviceFaceEngine = {
    ensureModelsLoaded,
    startCamera,
    stopCamera,
    assessFrameQuality,
    extractSingleEmbedding,
    runLivenessAndCapture,
    captureEnrollmentFrames
  };
})();
