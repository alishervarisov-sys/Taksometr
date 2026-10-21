export type PreparedChatMedia = {type: 'PHOTO' | 'VIDEO'; base64: string; mime?: string; durationMs?: number};
const abort = (signal: AbortSignal) => {if (signal.aborted) throw new DOMException('Отменено', 'AbortError');};
const blobBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(Error('Не удалось прочитать файл')); reader.readAsDataURL(blob);
});
export async function compressChatPhoto(file: File, signal: AbortSignal): Promise<PreparedChatMedia> {
  if (!file.type.startsWith('image/') || file.size > 30 * 1024 * 1024) throw Error('Выберите картинку до 30 МБ');
  abort(signal);
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d'); if (!context) throw Error('Сжатие картинок недоступно в этом браузере');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [.82, .65, .45, .25]) {
      abort(signal);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(Error('Не удалось сжать фото')), 'image/jpeg', quality));
      if (blob.size <= 200 * 1024) return {type: 'PHOTO', base64: await blobBase64(blob)};
      canvas.width = Math.max(1, Math.round(canvas.width * .8)); canvas.height = Math.max(1, Math.round(canvas.height * .8));
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    }
    throw Error('Не удалось уменьшить картинку до 200 КБ');
  } finally {bitmap.close();}
}

export async function compressChatVideo(file: File, signal: AbortSignal, progress: (value: number) => void): Promise<PreparedChatMedia> {
  if (!file.type.startsWith('video/') || file.size > 100 * 1024 * 1024) throw Error('Выберите видео до 100 МБ и 30 секунд');
  if (typeof MediaRecorder === 'undefined') throw Error('Сжатие видео недоступно. Откройте панель в современном Chrome или Edge.');
  const mimeType = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw Error('Этот браузер не поддерживает запись сжатого видео');
  abort(signal);
  const video = document.createElement('video'), url = URL.createObjectURL(file);
  const audio = new AudioContext();
  let stream: MediaStream | undefined, recorder: MediaRecorder | undefined, frame = 0;
  let cancelPlayback: (() => void) | undefined;
  const cancelled = () => {video.pause(); cancelPlayback?.();};
  signal.addEventListener('abort', cancelled, {once: true});
  try {
    await audio.resume();
    abort(signal);
    video.preload = 'metadata'; video.muted = false; video.playsInline = true;
    await new Promise<void>((resolve, reject) => {
      const cancelledMetadata = () => {cleanup(); reject(new DOMException('Отменено', 'AbortError'));};
      const cleanup = () => {clearTimeout(timer); signal.removeEventListener('abort', cancelledMetadata); video.onloadedmetadata = null; video.onerror = null;};
      const timer = window.setTimeout(() => {cleanup(); reject(Error('Не удалось прочитать видео'));}, 15000);
      video.onloadedmetadata = () => {cleanup(); resolve();}; video.onerror = () => {cleanup(); reject(Error('Формат видео не поддерживается браузером'));};
      signal.addEventListener('abort', cancelledMetadata, {once: true}); video.src = url;
    });
    abort(signal);
    if (!Number.isFinite(video.duration) || video.duration < .5 || video.duration > 30 || !video.videoWidth || !video.videoHeight) throw Error('Видео должно быть от 0,5 до 30 секунд');
    const canvas = document.createElement('canvas'), scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(2, Math.round(video.videoWidth * scale / 2) * 2); canvas.height = Math.max(2, Math.round(video.videoHeight * scale / 2) * 2);
    const context = canvas.getContext('2d'); if (!context || !canvas.captureStream) throw Error('Сжатие видео недоступно');
    stream = canvas.captureStream(20);
    // Route sound only into the recording, not to the speakers. Muting the element
    // would also silence its MediaElementAudioSourceNode in some browsers.
    const destination = audio.createMediaStreamDestination(); audio.createMediaElementSource(video).connect(destination);
    destination.stream.getAudioTracks().forEach(track => stream!.addTrack(track));
    const chunks: Blob[] = []; let bytes = 0;
    recorder = new MediaRecorder(stream, {mimeType, videoBitsPerSecond: 110000, audioBitsPerSecond: 24000});
    const recording = new Promise<Blob>((resolve, reject) => {
      let settled = false;
      const fail = (error: Error) => {clearTimeout(watchdog); if (!settled) {settled = true; reject(error);}};
      const watchdog = window.setTimeout(() => {video.pause(); if (recorder?.state !== "inactive") recorder?.stop(); fail(Error("Обработка видео заняла слишком долго. Повторите попытку."));}, 45000);
      cancelPlayback = () => {if (recorder?.state !== 'inactive') recorder?.stop(); fail(new DOMException('Отменено', 'AbortError'));};
      recorder!.ondataavailable = event => {if (event.data.size) {chunks.push(event.data); bytes += event.data.size;} if (bytes > 650 * 1024) {video.pause(); if (recorder?.state !== 'inactive') recorder?.stop(); fail(Error('Видео после сжатия больше 650 КБ. Выберите более короткий ролик.'));}};
      recorder!.onerror = () => fail(Error('Не удалось сжать видео'));
      recorder!.onstop = () => {clearTimeout(watchdog); if (!settled) {settled = true; resolve(new Blob(chunks, {type: mimeType.split(';')[0]}));}};
      video.onended = () => {if (recorder?.state !== 'inactive') recorder?.stop();};
      video.onerror = () => {if (recorder?.state !== 'inactive') recorder?.stop(); fail(Error('Не удалось прочитать видео'));};
      // Attach a rejection handler immediately, before awaiting playback startup.
      void Promise.resolve().then(async () => {
        try {
          const draw = () => {if (signal.aborted) return; context.drawImage(video, 0, 0, canvas.width, canvas.height); progress(Math.min(99, Math.round(video.currentTime / video.duration * 100))); frame = requestAnimationFrame(draw);};
          context.drawImage(video, 0, 0, canvas.width, canvas.height); recorder!.start(250); await video.play(); draw();
        } catch {fail(Error('Браузер не разрешил обработку видео. Повторите отправку.'));}
      });
    });
    const blob = await recording;
    abort(signal);
    if (blob.size < 16 || blob.size > 650 * 1024) throw Error('Не удалось сжать видео до 650 КБ');
    progress(100);
    return {type: 'VIDEO', base64: await blobBase64(blob), mime: blob.type, durationMs: Math.round(video.duration * 1000)};
  } finally {
    cancelAnimationFrame(frame); signal.removeEventListener('abort', cancelled); video.pause();
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); await audio.close().catch(() => {});
  }
}
