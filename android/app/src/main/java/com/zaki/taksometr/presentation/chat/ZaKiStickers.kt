package com.zaki.taksometr.presentation.chat

import android.graphics.Paint
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

data class ZaKiSticker(val id: String, val label: String)
val zaKiStickers = listOf(
    ZaKiSticker("ZAKI_ON_WAY", "Еду!"), ZaKiSticker("ZAKI_ARRIVED", "На месте"),
    ZaKiSticker("ZAKI_DELIVERED", "Доставлено!"), ZaKiSticker("ZAKI_THANKS", "Спасибо!"),
    ZaKiSticker("ZAKI_HELP", "Нужна помощь"), ZaKiSticker("ZAKI_READY", "На связи")
)

// Native vector mascot: expressive courier helmet, parcel and the ZaKi wordmark.
val zaKiAdminStickers = listOf(
    ZaKiSticker("ZAKI_ADMIN_ACCEPTED", "Принято!"), ZaKiSticker("ZAKI_ADMIN_CHECKING", "Проверяю"),
    ZaKiSticker("ZAKI_ADMIN_WAIT", "Ожидайте"), ZaKiSticker("ZAKI_ADMIN_CONTACT", "Свяжитесь со мной"),
    ZaKiSticker("ZAKI_ADMIN_THANKS", "Спасибо за работу!"), ZaKiSticker("ZAKI_ADMIN_SHIFT", "Удачной смены!")
)

// A single blue/green palette stays recognizable in both the picker and messages.
@Composable
fun ZaKiStickerView(id: String, modifier: Modifier = Modifier) {
    val sticker = (zaKiStickers + zaKiAdminStickers).find { it.id == id } ?: return
    val administrator = zaKiAdminStickers.any { it.id == id }
    val blue = Color(0xFF075BA9)
    val green = Color(0xFF15966D)
    val ink = Color(0xFF14354C)
    Column(modifier.width(132.dp).semantics { contentDescription = "Смайлик ZaKi: ${sticker.label}" }, horizontalAlignment = Alignment.CenterHorizontally) {
        Canvas(Modifier.size(100.dp)) {
            val u = size.width / 100
            fun point(x: Float, y: Float) = Offset(x * u, y * u)
            drawOval(Color(0x22075BA9), point(10f, 86f), Size(80 * u, 10 * u))
            drawRoundRect(green, point(22f, 67f), Size(52 * u, 24 * u), androidx.compose.ui.geometry.CornerRadius(10 * u))
            drawCircle(Color(0xFFFFD5AD), 28 * u, point(48f, 44f))
            if (administrator) {
                drawArc(ink, 180f, 180f, false, point(17f, 10f), Size(62 * u, 65 * u), style = Stroke(6 * u))
                drawRoundRect(green, point(15f, 34f), Size(9 * u, 25 * u), androidx.compose.ui.geometry.CornerRadius(4 * u))
                drawRoundRect(green, point(73f, 34f), Size(9 * u, 25 * u), androidx.compose.ui.geometry.CornerRadius(4 * u))
                drawLine(ink, point(77f, 57f), point(62f, 68f), 3 * u)
                drawCircle(ink, 3 * u, point(62f, 68f))
            } else {
            drawArc(blue, 180f, 180f, true, point(17f, 10f), Size(62 * u, 65 * u))
            drawLine(blue, point(17f, 42f), point(80f, 42f), 7 * u, androidx.compose.ui.graphics.StrokeCap.Round)
            drawLine(Color(0xFF74BDE9), point(45f, 12f), point(45f, 19f), 5 * u)
            drawIntoCanvas { canvas ->
                canvas.nativeCanvas.drawText("ZaKi", 48 * u, 35 * u, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = android.graphics.Color.WHITE; textAlign = Paint.Align.CENTER; textSize = 13 * u; isFakeBoldText = true
                })
            }
            }
            if (id == "ZAKI_THANKS" || id == "ZAKI_DELIVERED") {
                drawArc(ink, 190f, 160f, false, point(31f, 47f), Size(12 * u, 8 * u), style = Stroke(2.7f * u))
                drawArc(ink, 190f, 160f, false, point(52f, 47f), Size(12 * u, 8 * u), style = Stroke(2.7f * u))
            } else {
                drawCircle(ink, 2.5f * u, point(36f, 50f)); drawCircle(ink, 2.5f * u, point(58f, 50f))
            }
            if (id == "ZAKI_HELP") {
                drawCircle(ink, 4 * u, point(47f, 63f), style = Stroke(2 * u))
                drawLine(ink, point(31f, 44f), point(40f, 47f), 2 * u)
                drawLine(ink, point(54f, 47f), point(63f, 44f), 2 * u)
            } else drawArc(ink, 10f, 160f, false, point(37f, 55f), Size(21 * u, 14 * u), style = Stroke(2.7f * u))
            if (administrator) {
                drawRoundRect(blue, point(22f, 76f), Size(52 * u, 18 * u), androidx.compose.ui.geometry.CornerRadius(6 * u))
                drawIntoCanvas { canvas ->
                    val badge = mapOf("ZAKI_ADMIN_ACCEPTED" to "✓", "ZAKI_ADMIN_CHECKING" to "?", "ZAKI_ADMIN_WAIT" to "…", "ZAKI_ADMIN_CONTACT" to "☎", "ZAKI_ADMIN_THANKS" to "♥", "ZAKI_ADMIN_SHIFT" to "★")[id].orEmpty()
                    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.WHITE; textAlign = Paint.Align.CENTER; textSize = 12 * u; isFakeBoldText = true }
                    canvas.nativeCanvas.drawText("ZaKi", 48 * u, 89 * u, paint)
                    drawCircle(green, 12 * u, point(85f, 20f))
                    paint.textSize = 17 * u
                    canvas.nativeCanvas.drawText(badge, 85 * u, 26 * u, paint)
                }
            } else {
            drawRoundRect(Color(0xFFEEBC6E), point(58f, 67f), Size(29 * u, 24 * u), androidx.compose.ui.geometry.CornerRadius(3 * u))
            drawLine(Color(0xFFB97E35), point(72f, 68f), point(72f, 89f), 5 * u)
            }
            if (id == "ZAKI_DELIVERED" || id == "ZAKI_ARRIVED") {
                drawCircle(green, 10 * u, point(82f, 58f))
                drawLine(Color.White, point(77f, 58f), point(81f, 62f), 2.5f * u)
                drawLine(Color.White, point(81f, 62f), point(88f, 54f), 2.5f * u)
            }
            if (id == "ZAKI_ON_WAY") {
                for (y in listOf(53f, 63f, 73f)) drawLine(blue, point(4f, y), point(17f, y), 3 * u, androidx.compose.ui.graphics.StrokeCap.Round)
            }
            if (id == "ZAKI_READY" || id == "ZAKI_THANKS") {
                drawCircle(Color(0xFFFFD5AD), 8 * u, point(13f, 68f))
                drawLine(green, point(18f, 76f), point(24f, 81f), 8 * u)
                drawLine(blue, point(4f, 51f), point(2f, 57f), 2 * u)
                drawLine(blue, point(15f, 48f), point(18f, 54f), 2 * u)
            }
        }
        Text(sticker.label, color = blue, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge)
        if (administrator) Text("ZaKi · Админ", color = green, style = MaterialTheme.typography.labelSmall)
    }
}
