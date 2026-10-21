package com.zaki.taksometr.presentation.chat

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.effect.Presentation
import androidx.media3.transformer.*
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeout
import java.io.File
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Private MP4 output bounded by the existing chat attachment contract. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
object ChatVideoCompressor {
    suspend fun compress(context: Context, uri: Uri): Pair<ByteArray, Long> {
        val duration = withContext(Dispatchers.IO) {
            val metadata = MediaMetadataRetriever()
            try {
                metadata.setDataSource(context, uri)
                (metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L)
                    .also { require(it in 500..30000) { "Выберите видео от 0,5 до 30 секунд" } }
            } finally { metadata.release() }
        }
        val output = File.createTempFile("chat-video-", ".mp4", context.cacheDir)
        var activeTransformer: Transformer? = null
        try {
            withTimeout(180000) {
                withContext(Dispatchers.Main.immediate) {
                    suspendCancellableCoroutine<Unit> { continuation ->
                        val bitrate = ((570 * 1024L * 8 * 1000 / duration) - 48000).toInt().coerceIn(80000, 900000)
                        val baseEncoder = DefaultEncoderFactory.Builder(context)
                            .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(bitrate).build())
                            .build()
                        val encoder = object : Codec.EncoderFactory by baseEncoder {
                            override fun audioNeedsEncoding() = true
                            override fun createForAudioEncoding(format: Format): Codec =
                                baseEncoder.createForAudioEncoding(format.buildUpon().setAverageBitrate(32000).build())
                        }
                        val transformer = Transformer.Builder(context).setEncoderFactory(encoder)
                            .setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC)
                            .addListener(object : Transformer.Listener {
                                override fun onCompleted(composition: Composition, result: ExportResult) {
                                    if (continuation.isActive) continuation.resume(Unit)
                                }
                                override fun onError(composition: Composition, result: ExportResult, exception: ExportException) {
                                    if (continuation.isActive) continuation.resumeWithException(IllegalArgumentException("Не удалось сжать видео. Выберите другой ролик", exception))
                                }
                            }).build()
                        activeTransformer = transformer
                        continuation.invokeOnCancellation {
                            android.os.Handler(android.os.Looper.getMainLooper()).post { transformer.cancel() }
                        }
                        try {
                            val item = EditedMediaItem.Builder(MediaItem.fromUri(uri)).setFrameRate(24)
                                .setEffects(Effects(emptyList(), listOf(Presentation.createForWidthAndHeight(
                                    480, 480, Presentation.LAYOUT_SCALE_TO_FIT)))).build()
                            transformer.start(item, output.absolutePath)
                        } catch (e: Exception) {
                            transformer.cancel()
                            if (continuation.isActive) continuation.resumeWithException(e)
                        }
                    }
                }
            }
            return withContext(Dispatchers.IO) {
                require(output.length() in 16..650 * 1024L) { "Видео не удалось сжать до 650 КБ. Выберите более короткий ролик" }
                output.readBytes() to duration
            }
        } catch (e: TimeoutCancellationException) {
            throw IllegalArgumentException("Сжатие заняло слишком много времени. Выберите более короткий ролик", e)
        } finally {
            withContext(NonCancellable + Dispatchers.Main.immediate) { activeTransformer?.cancel() }
            output.delete()
        }
    }
}
