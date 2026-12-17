import { Muxer, ArrayBufferTarget } from './mp4-muxer.mjs';
// mp4-muxer@5.1.3 hosted locally for offline WebView exports

const EXPORT_PRESETS = {
  '4k':    { width: 3840, height: 2160, bitrate: 20_000_000, codec: 'avc1.640033' },
  '1080p': { width: 1920, height: 1080, bitrate: 10_000_000, codec: 'avc1.4d002a' },
  '720p':  { width: 1280, height: 720,  bitrate: 5_000_000,  codec: 'avc1.42001f' }
};
const PRESET_ORDER = ['4k', '1080p', '720p'];

/**
 * Exports animation timeline to MP4 (H.264 + AAC, or Opus fallback).
 *
 * renderFrameToContext receives a project-sized ctx; the exporter then draws that
 * frame scaled and letterboxed onto the encoder canvas: (ctx, frameIndex, projectWidth, projectHeight).
 *
 * @param {Object} options
 * @param {'720p'|'1080p'|'4k'} options.quality
 * @param {number} options.fps
 * @param {number} options.totalFrames
 * @param {number} options.projectWidth
 * @param {number} options.projectHeight
 * @param {boolean} options.isPro
 * @param {Function} options.renderFrameToContext
 * @param {Array<{buffer: AudioBuffer, startTimeSec?: number, offsetSec?: number, durationSec?: number, volume?: number}>} [options.audioClips]
 * @param {Function} [options.onProgress] - (percent) => void
 * @param {Function} [options.onWarning] - (message) => void
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<{filename: string, quality: string, audioCodec: string|null}>}
 */
export async function exportAnimationMP4WithAudio({
  quality = '1080p',
  fps = 24,
  totalFrames,
  projectWidth,
  projectHeight,
  isPro = false,
  renderFrameToContext,
  audioClips = [],
  onProgress,
  onWarning,
  signal
}) {
  if (!('VideoEncoder' in window)) {
    throw new Error('WebCodecs is not supported in this browser/WebView.');
  }
  if (!projectWidth || !projectHeight) {
    throw new Error('projectWidth and projectHeight are required.');
  }

  const warn = (msg) => { console.warn(msg); if (onWarning) onWarning(msg); };
  const portrait = projectHeight > projectWidth;

  // ---- 1. Pick the best supported video preset (steps down 4k -> 1080p -> 720p) ----
  let requested = (!isPro && quality === '4k') ? '1080p' : quality;
  if (!PRESET_ORDER.includes(requested)) requested = '1080p';

  let key = null;
  let videoConfig = null;
  for (const k of PRESET_ORDER.slice(PRESET_ORDER.indexOf(requested))) {
    const p = EXPORT_PRESETS[k];
    const w = portrait ? p.height : p.width;
    const h = portrait ? p.width : p.height;
    const cfg = {
      codec: p.codec, width: w, height: h,
      bitrate: p.bitrate, framerate: fps,
      avc: { format: 'avc' }
    };
    if ((await VideoEncoder.isConfigSupported(cfg)).supported) {
      key = k;
      videoConfig = cfg;
      break;
    }
  }
  if (!videoConfig) throw new Error('No supported H.264 encoder on this device.');
  if (key !== requested) warn(`${requested} is not supported here, exported at ${key} instead.`);

  const { width, height } = videoConfig;
  const totalDurationSec = totalFrames / fps;

  // ---- 2. Pick audio codec (AAC preferred, Opus fallback) ----
  const sampleRate = 48000;
  const numberOfChannels = 2;
  let audioCodecConfig = null;
  let muxerAudioCodec = 'aac';

  if (audioClips.length > 0) {
    if (!('AudioEncoder' in window)) {
      warn('AudioEncoder is not supported here. Exporting without audio.');
    } else {
      const aacConfig = { codec: 'mp4a.40.2', sampleRate, numberOfChannels, bitrate: 192_000 };
      const opusConfig = { codec: 'opus', sampleRate, numberOfChannels, bitrate: 160_000 };

      if ((await AudioEncoder.isConfigSupported(aacConfig)).supported) {
        audioCodecConfig = aacConfig;
        muxerAudioCodec = 'aac';
      } else if ((await AudioEncoder.isConfigSupported(opusConfig)).supported) {
        audioCodecConfig = opusConfig;
        muxerAudioCodec = 'opus';
        warn('AAC unavailable, audio encoded as Opus. Some players may not play it.');
      } else {
        warn('No supported audio encoder. Exporting without audio.');
      }
    }
  }

  // ---- 3. Muxer ----
  const muxerOptions = {
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height },
    fastStart: 'in-memory'
  };
  if (audioCodecConfig) {
    muxerOptions.audio = { codec: muxerAudioCodec, numberOfChannels, sampleRate };
  }
  const muxer = new Muxer(muxerOptions);

  // ---- 4. Encoders ----
  let encodeError = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => { encodeError = err; }
  });
  let audioEncoder = null;

  try {
    videoEncoder.configure(videoConfig);

    // ---- 5. Video frames ----
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = width;
    exportCanvas.height = height;
    const ctx = exportCanvas.getContext('2d', { alpha: false });

    // Render each frame at project resolution, then draw it scaled onto the export canvas.
    const frameCanvas = document.createElement('canvas');
    frameCanvas.width = projectWidth;
    frameCanvas.height = projectHeight;
    const frameCtx = frameCanvas.getContext('2d', { alpha: false });

    // Uniform scale + letterbox so non-matching aspect ratios are never stretched
    const scale = Math.min(width / projectWidth, height / projectHeight);
    const dstW = Math.round(projectWidth * scale);
    const dstH = Math.round(projectHeight * scale);
    const offX = Math.round((width - dstW) / 2);
    const offY = Math.round((height - dstH) / 2);

    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      if (encodeError) throw encodeError;

      frameCtx.setTransform(1, 0, 0, 1, 0, 0);
      await renderFrameToContext(frameCtx, frameIndex, projectWidth, projectHeight);

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#ffffff'; // letterbox matches the project background
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(frameCanvas, 0, 0, frameCanvas.width, frameCanvas.height, offX, offY, dstW, dstH);

      if (!isPro) drawWatermark(ctx, width, height);

      // Exact timestamps from frame index, no accumulated rounding drift
      const timestamp = Math.round((frameIndex * 1_000_000) / fps);
      const nextTimestamp = Math.round(((frameIndex + 1) * 1_000_000) / fps);
      const videoFrame = new VideoFrame(exportCanvas, {
        timestamp,
        duration: nextTimestamp - timestamp
      });
      videoEncoder.encode(videoFrame, { keyFrame: frameIndex % (fps * 2) === 0 });
      videoFrame.close();

      await waitForQueue(videoEncoder, 8, () => encodeError);

      // Let the UI repaint the progress bar
      if (frameIndex % 4 === 0) await new Promise((r) => setTimeout(r));
      if (onProgress) {
        // Video is 0-90%, audio is 90-100%
        onProgress(Math.round(((frameIndex + 1) / totalFrames) * (audioCodecConfig ? 90 : 100)));
      }
    }

    await videoEncoder.flush();
    if (encodeError) throw encodeError;

    // ---- 6. Audio (after video so the file is better interleaved) ----
    if (audioCodecConfig) {
      const mixedAudioBuffer = await renderTimelineAudioMix(
        audioClips, totalDurationSec, sampleRate, numberOfChannels
      );

      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (err) => { encodeError = err; }
      });
      audioEncoder.configure(audioCodecConfig);

      await encodeAudioBuffer(audioEncoder, mixedAudioBuffer, () => encodeError, signal);
      await audioEncoder.flush();
      if (encodeError) throw encodeError;
      if (onProgress) onProgress(100);
    }

    muxer.finalize();
  } finally {
    // Always release encoders, even on error or cancel
    try { if (videoEncoder.state !== 'closed') videoEncoder.close(); } catch (_) {}
    try { if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close(); } catch (_) {}
  }

  const mp4Blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
  const filename = `animation_${key}_${fps}fps.mp4`;
  await saveMp4Blob(mp4Blob, filename);

  return { filename, quality: key, audioCodec: audioCodecConfig ? muxerAudioCodec : null };
}

/**
 * Backpressure: wait until the encoder queue drains instead of flushing.
 * The timeout guards against a hang if the encoder errors out.
 */
async function waitForQueue(encoder, maxQueue, getError) {
  while (encoder.encodeQueueSize > maxQueue) {
    if (getError()) throw getError();
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 250);
      encoder.addEventListener('dequeue', () => { clearTimeout(t); resolve(); }, { once: true });
    });
  }
}

/**
 * Mixes and resamples all timeline audio tracks to exact timeline length & sample rate.
 */
async function renderTimelineAudioMix(audioClips, totalDurationSec, sampleRate, numberOfChannels) {
  const totalSamples = Math.ceil(totalDurationSec * sampleRate);
  const offlineCtx = new OfflineAudioContext(numberOfChannels, totalSamples, sampleRate);

  for (const clip of audioClips) {
    if (!clip.buffer) continue;

    const source = offlineCtx.createBufferSource();
    source.buffer = clip.buffer;

    const gainNode = offlineCtx.createGain();
    gainNode.gain.value = clip.volume ?? 1.0;

    source.connect(gainNode);
    gainNode.connect(offlineCtx.destination);

    const startTime = clip.startTimeSec || 0;
    const offset = clip.offsetSec || 0;
    const duration = clip.durationSec ?? (clip.buffer.duration - offset);

    if (duration > 0 && startTime < totalDurationSec) {
      source.start(startTime, offset, Math.min(duration, totalDurationSec - startTime));
    }
  }

  return await offlineCtx.startRendering();
}

/**
 * Slices an AudioBuffer into planar f32 AudioData chunks and feeds them to AudioEncoder.
 */
async function encodeAudioBuffer(audioEncoder, audioBuffer, getError, signal) {
  const sampleRate = audioBuffer.sampleRate;
  const numberOfChannels = audioBuffer.numberOfChannels;
  const totalFrames = audioBuffer.length;
  const chunkSize = 4096;

  const left = audioBuffer.getChannelData(0);
  const right = numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;

  for (let offset = 0; offset < totalFrames; offset += chunkSize) {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    if (getError()) throw getError();

    const framesToCopy = Math.min(chunkSize, totalFrames - offset);
    const planar = new Float32Array(framesToCopy * numberOfChannels);

    // f32-planar: all left samples first, then all right samples
    planar.set(left.subarray(offset, offset + framesToCopy), 0);
    if (numberOfChannels > 1) {
      planar.set(right.subarray(offset, offset + framesToCopy), framesToCopy);
    }

    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: framesToCopy,
      numberOfChannels,
      timestamp: Math.round((offset / sampleRate) * 1_000_000),
      data: planar
    });
    audioEncoder.encode(audioData);
    audioData.close();

    await waitForQueue(audioEncoder, 16, getError);
  }
}

function drawWatermark(ctx, width, height) {
  const fontSize = Math.round(height * 0.022);
  const padding = Math.round(height * 0.025);
  ctx.save();
  ctx.font = `600 ${fontSize}px sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fillText('Made with RotoStudio', width - padding + 2, height - padding + 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillText('Made with RotoStudio', width - padding, height - padding);
  ctx.restore();
}

async function saveMp4Blob(blob, filename) {
  const Native = typeof window !== 'undefined' ? window.RotoNative : null;
  if (Native && typeof Native.beginSave === 'function' &&
      typeof Native.writeChunk === 'function' &&
      typeof Native.endSave === 'function') {
    const id = Native.beginSave(filename, blob.type || 'video/mp4');
    if (!id) throw new Error('the phone would not create the MP4 file');
    const chunk = 3 * 65536;
    try {
      for (let offset = 0; offset < blob.size; offset += chunk) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + chunk).arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 8192) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
        }
        if (!Native.writeChunk(id, btoa(bin))) throw new Error('could not write the MP4 file');
      }
      if (!Native.endSave(id)) throw new Error('could not finish the MP4 file');
    } catch (err) {
      try { if (typeof Native.cancelSave === 'function') Native.cancelSave(id); } catch (_) {}
      throw err;
    }
    return;
  }
  triggerDownload(blob, filename);
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
