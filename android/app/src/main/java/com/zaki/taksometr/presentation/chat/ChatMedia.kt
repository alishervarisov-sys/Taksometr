package com.zaki.taksometr.presentation.chat

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.ExifInterface
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import java.io.ByteArrayOutputStream
import java.io.File

object ChatMedia {
    fun decodePhoto(bytes: ByteArray): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 1280) sample *= 2
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
    }
    /** Bound decoding memory, correct orientation and remove metadata/GPS. */
    fun compressPhoto(context: Context, uri: Uri): ByteArray {
        val source = File.createTempFile("chat-photo-", ".source", context.cacheDir)
        try {
            context.contentResolver.openInputStream(uri)?.use { input ->
                source.outputStream().use { output ->
                    val buffer = ByteArray(16384)
                    var total = 0
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        require(total <= 25 * 1024 * 1024) { "Выберите фото меньше 25 МБ" }
                        output.write(buffer, 0, count)
                    }
                }
            } ?: error("Не удалось открыть фото")
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(source.absolutePath, bounds)
            require(bounds.outWidth > 0 && bounds.outHeight > 0) { "Не удалось прочитать фото" }
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 1600) sample *= 2
            var bitmap = BitmapFactory.decodeFile(source.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
                ?: error("Не удалось прочитать фото")
            try {
                val orientation = runCatching { ExifInterface(source.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
                    .getOrDefault(ExifInterface.ORIENTATION_NORMAL)
                val matrix = Matrix().apply {
                    when (orientation) {
                        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> setScale(-1f, 1f)
                        ExifInterface.ORIENTATION_ROTATE_180 -> setRotate(180f)
                        ExifInterface.ORIENTATION_FLIP_VERTICAL -> setScale(1f, -1f)
                        ExifInterface.ORIENTATION_TRANSPOSE -> { setRotate(90f); postScale(-1f, 1f) }
                        ExifInterface.ORIENTATION_ROTATE_90 -> setRotate(90f)
                        ExifInterface.ORIENTATION_TRANSVERSE -> { setRotate(270f); postScale(-1f, 1f) }
                        ExifInterface.ORIENTATION_ROTATE_270 -> setRotate(270f)
                    }
                }
                val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
                if (rotated !== bitmap) { bitmap.recycle(); bitmap = rotated }
                if (maxOf(bitmap.width, bitmap.height) > 1280) {
                    val factor = 1280f / maxOf(bitmap.width, bitmap.height)
                    val scaled = Bitmap.createScaledBitmap(bitmap, (bitmap.width * factor).toInt().coerceAtLeast(1), (bitmap.height * factor).toInt().coerceAtLeast(1), true)
                    bitmap.recycle(); bitmap = scaled
                }
                repeat(4) {
                    for (quality in listOf(80, 65, 50, 40)) {
                        val bytes = ByteArrayOutputStream().use { out ->
                            check(bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)); out.toByteArray()
                        }
                        if (bytes.size <= 180 * 1024) return bytes
                    }
                    val scaled = Bitmap.createScaledBitmap(bitmap, (bitmap.width * .75f).toInt().coerceAtLeast(1), (bitmap.height * .75f).toInt().coerceAtLeast(1), true)
                    if (scaled !== bitmap) { bitmap.recycle(); bitmap = scaled }
                }
                error("Не удалось сжать фото. Выберите другое изображение")
            } finally { bitmap.recycle() }
        } finally { source.delete() }
    }
}

data class ChatVoiceDraft(val file: File, val durationMs: Long)

class ChatRecorder(private val context: Context) {
    private var recorder: MediaRecorder? = null
    private var file: File? = null
    var startedAt: Long = 0; private set

    @Suppress("DEPRECATION")
    fun start() {
        check(ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) { "Разрешите доступ к микрофону" }
        cancel()
        val output = File.createTempFile("chat-recording-", ".m4a", context.cacheDir)
        file = output
        try {
            val next = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()
            recorder = next
            next.setAudioSource(MediaRecorder.AudioSource.MIC)
            next.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            next.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            next.setAudioChannels(1)
            next.setAudioSamplingRate(44100)
            next.setAudioEncodingBitRate(32000)
            next.setMaxDuration(65000)
            next.setMaxFileSize(300 * 1024L)
            next.setOutputFile(output.absolutePath)
            next.prepare(); next.start()
            startedAt = SystemClock.elapsedRealtime()
        } catch (e: Exception) { cancel(); throw e }
    }

    fun finish(): ChatVoiceDraft {
        val output = file ?: error("Запись не началась")
        val duration = (SystemClock.elapsedRealtime() - startedAt).coerceAtMost(60000)
        try {
            recorder?.stop()
            require(duration >= 500 && output.length() in 16..300 * 1024L) { "Запишите сообщение длительностью от секунды до минуты" }
            file = null
            return ChatVoiceDraft(output, duration)
        } catch (e: Exception) { output.delete(); throw e }
        finally { recorder?.release(); recorder = null; startedAt = 0 }
    }

    fun cancel() {
        try { recorder?.reset() } catch (_: Exception) { }
        recorder?.release(); recorder = null
        file?.delete(); file = null; startedAt = 0
    }
}

class ChatVoicePlayer(context: Context, private val changed: (String?) -> Unit, private val error: (String) -> Unit) {
    var generation: Long = 0; private set
    private var recording = false
    private val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var player: MediaPlayer? = null
    private var current: String? = null
    private var temporary: File? = null
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(attributes)
        .setOnAudioFocusChangeListener { if (it < 0) release() }.build()

    fun toggle(id: String, file: File, deleteAfter: Boolean = false) {
        if (recording) { if (deleteAfter) file.delete(); error("Сначала завершите запись голосового сообщения"); return }
        if (current == id) { release(); if (deleteAfter) file.delete(); return }
        release()
        if (manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            if (deleteAfter) file.delete()
            error("Не удалось включить звук. Повторите попытку"); return
        }
        temporary = file.takeIf { deleteAfter }
        current = id; changed(id)
        try {
            val next = MediaPlayer()
            player = next
            next.setAudioAttributes(attributes)
            next.setDataSource(file.absolutePath)
            next.setOnPreparedListener { if (player === it) it.start() }
            next.setOnCompletionListener { release() }
            next.setOnErrorListener { _, _, _ -> release(); error("Не удалось воспроизвести запись"); true }
            next.prepareAsync()
        } catch (_: Exception) { release(); error("Не удалось воспроизвести запись") }
    }

    fun release() {
        generation++
        player?.release(); player = null; current = null
        temporary?.delete(); temporary = null
        manager.abandonAudioFocusRequest(focus); changed(null)
    }
    fun setRecording(value: Boolean) { if (value) release(); recording = value }
}
