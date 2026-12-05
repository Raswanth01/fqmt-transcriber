import { Mp3Encoder } from '@breezystack/lamejs';

export async function extractCompressedMp3(file: File): Promise<File> {
  // Skip compression if it is already a small audio file under 15 MB
  if (file.type.startsWith('audio/') && file.size < 15 * 1024 * 1024) {
    return file;
  }

  const arrayBuffer = await file.arrayBuffer();
  const audioCtx = new AudioContext();
  const decoded = await audioCtx.decodeAudioData(arrayBuffer);

  // Resample to 16kHz mono using OfflineAudioContext for fast, tiny speech MP3s
  const targetSampleRate = 16000;
  const offlineCtx = new OfflineAudioContext(
    1,
    Math.ceil(decoded.duration * targetSampleRate),
    targetSampleRate
  );
  const source = offlineCtx.createBufferSource();
  source.buffer = decoded;
  source.connect(offlineCtx.destination);
  source.start(0);

  const rendered = await offlineCtx.startRendering();
  await audioCtx.close();
  const floatSamples = rendered.getChannelData(0);

  // Convert Float32 PCM (-1.0 to 1.0) to Int16 PCM for lamejs
  const int16Samples = new Int16Array(floatSamples.length);
  for (let i = 0; i < floatSamples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, floatSamples[i]));
    int16Samples[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  const encoder = new Mp3Encoder(1, targetSampleRate, 48); // Mono, 16kHz, 48kbps
  const mp3Chunks: BlobPart[] = [];
  const blockSize = 1152;

  for (let i = 0; i < int16Samples.length; i += blockSize) {
    const chunk = int16Samples.subarray(i, i + blockSize);
    const mp3buf = encoder.encodeBuffer(chunk);
    if (mp3buf.length > 0) {
      mp3Chunks.push(new Uint8Array(mp3buf));
    }
  }

  const finalBuf = encoder.flush();
  if (finalBuf.length > 0) {
    mp3Chunks.push(new Uint8Array(finalBuf));
  }

  const mp3Blob = new Blob(mp3Chunks, { type: 'audio/mp3' });
  const cleanName = file.name.replace(/\.[^/.]+$/, '') + '.mp3';
  return new File([mp3Blob], cleanName, { type: 'audio/mp3' });
}