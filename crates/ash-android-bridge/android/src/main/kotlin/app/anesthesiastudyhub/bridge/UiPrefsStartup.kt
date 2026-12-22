package app.anesthesiastudyhub.bridge

import android.app.UiModeManager
import java.io.File
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets

private const val MAX_UI_PREFS_BYTES: Long = 2L * 1024L * 1024L
private const val MAX_SAFE_INTEGER: Long = 9_007_199_254_740_991L
private const val MAX_U32: Long = 4_294_967_295L
private const val MAX_JSON_DEPTH: Int = 64

private val PRESET_ALLOWED_KEYS = setOf(
    "id",
    "category",
    "name",
    "subtitle",
    "badge",
    "mode",
    "pool",
    "moduleExternalIds",
    "lessonExternalIds",
    "difficulties",
    "questionLimit",
    "examMinutes",
    "keepCaseOrder",
    "shuffle",
)

private val PRESET_VALID_POOLS = setOf(
    "all",
    "unanswered",
    "dueSrs",
    "incorrect",
    "flagged",
    "mastered",
)

fun applicationNightModeForTheme(theme: String?): Int =
    if (theme == "light") UiModeManager.MODE_NIGHT_NO else UiModeManager.MODE_NIGHT_YES

fun readStartupThemeFromPrefsFile(file: File): String {
    if (!file.isFile) return "dark"
    return try {
        val length = file.length()
        if (length <= 0L || length > MAX_UI_PREFS_BYTES) return "dark"
        val bytes = file.readBytes()
        if (bytes.size.toLong() > MAX_UI_PREFS_BYTES) return "dark"
        val decoder = StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
        val raw = decoder.decode(ByteBuffer.wrap(bytes)).toString()
        parseStartupThemeFromPrefsJson(raw)
    } catch (_: CharacterCodingException) {
        "dark"
    } catch (_: Exception) {
        "dark"
    }
}

/**
 * Phản ánh đúng bộ kiểm tra `ui_prefs.rs::read` trên Android để cả Rust và Kotlin
 * luôn rơi về cùng một giá trị (`"dark"`) khi `ui-prefs.json` thiếu hoặc hỏng.
 */
fun parseStartupThemeFromPrefsJson(raw: String): String {
    val parsed = try {
        StrictJsonParser(raw).parseRoot()
    } catch (_: JsonParseException) {
        return "dark"
    }
    val obj = parsed as? JsonValue.Obj ?: return "dark"
    val entries = obj.entries

    val version = (entries["version"] as? JsonValue.IntNum)?.value ?: return "dark"
    if (version != 1L) return "dark"

    var colorScheme: String? = null
    if (entries.containsKey("colorScheme")) {
        val value = (entries["colorScheme"] as? JsonValue.Str)?.value ?: return "dark"
        if (value != "light" && value != "dark") return "dark"
        colorScheme = value
    }
    if (entries.containsKey("surfaceMode")) {
        val value = (entries["surfaceMode"] as? JsonValue.Str)?.value ?: return "dark"
        if (value != "hybrid" && value != "uniform") return "dark"
    }
    if (entries.containsKey("readingSerif") && entries["readingSerif"] !is JsonValue.Bool) {
        return "dark"
    }
    if (entries.containsKey("singleKeyShortcuts") && entries["singleKeyShortcuts"] !is JsonValue.Bool) {
        return "dark"
    }
    if (entries.containsKey("dailyReviewGoal")) {
        val goal = (entries["dailyReviewGoal"] as? JsonValue.IntNum)?.value ?: return "dark"
        if (goal !in 1L..MAX_SAFE_INTEGER) return "dark"
    }
    if (entries.containsKey("pdfReadingTone")) {
        val value = (entries["pdfReadingTone"] as? JsonValue.Str)?.value ?: return "dark"
        if (value != "original" && value != "sepia" && value != "night") return "dark"
    }
    if (entries.containsKey("osceViewMode")) {
        val value = (entries["osceViewMode"] as? JsonValue.Str)?.value ?: return "dark"
        if (value != "flow" && value != "rubric") return "dark"
    }
    if (entries.containsKey("customStudyPresets")) {
        val list = (entries["customStudyPresets"] as? JsonValue.Arr)?.items ?: return "dark"
        if (!list.all(::isValidCustomStudyPreset)) return "dark"
    }

    return if (colorScheme == "light") "light" else "dark"
}

private fun isValidCustomStudyPreset(node: JsonValue): Boolean {
    val obj = node as? JsonValue.Obj ?: return false
    val entries = obj.entries
    if (!entries.keys.all { it in PRESET_ALLOWED_KEYS }) return false

    val id = (entries["id"] as? JsonValue.Str)?.value ?: return false
    val category = (entries["category"] as? JsonValue.Str)?.value ?: return false
    val name = (entries["name"] as? JsonValue.Str)?.value ?: return false
    if (entries["subtitle"] !is JsonValue.Str) return false
    if (entries["badge"] !is JsonValue.Str) return false
    val mode = (entries["mode"] as? JsonValue.Str)?.value ?: return false
    val pool = (entries["pool"] as? JsonValue.Str)?.value ?: return false
    val moduleIds = (entries["moduleExternalIds"] as? JsonValue.Arr)?.items ?: return false
    if (!moduleIds.all { it is JsonValue.Str }) return false

    if (entries.containsKey("lessonExternalIds")) {
        val lessons = entries["lessonExternalIds"]
        if (lessons !is JsonValue.Null) {
            val arr = (lessons as? JsonValue.Arr)?.items ?: return false
            if (!arr.all { it is JsonValue.Str }) return false
        }
    }

    val diffs = (entries["difficulties"] as? JsonValue.Arr)?.items ?: return false
    for (item in diffs) {
        val num = (item as? JsonValue.IntNum)?.value ?: return false
        if (num !in 1L..5L) return false
    }

    if (entries.containsKey("questionLimit")) {
        val limit = entries["questionLimit"]
        if (limit !is JsonValue.Null) {
            val num = (limit as? JsonValue.IntNum)?.value ?: return false
            if (num !in 1L..MAX_U32) return false
        }
    }

    val examMinutes = (entries["examMinutes"] as? JsonValue.IntNum)?.value ?: return false
    if (entries["keepCaseOrder"] !is JsonValue.Bool) return false
    if (entries["shuffle"] !is JsonValue.Bool) return false

    return category == "custom" &&
        id.trim().isNotEmpty() &&
        name.trim().isNotEmpty() &&
        (mode == "tutor" || mode == "exam") &&
        pool in PRESET_VALID_POOLS &&
        examMinutes in 1L..240L
}

private class JsonParseException : Exception()

private sealed class JsonValue {
    data class Obj(val entries: Map<String, JsonValue>) : JsonValue()
    data class Arr(val items: List<JsonValue>) : JsonValue()
    data class Str(val value: String) : JsonValue()
    data class Bool(val value: Boolean) : JsonValue()
    data class IntNum(val value: Long) : JsonValue()
    data object NonIntNum : JsonValue()
    data object Null : JsonValue()
}

private class StrictJsonParser(private val src: String) {
    private var pos = 0

    fun parseRoot(): JsonValue {
        skipWs()
        val value = parseValue(0)
        skipWs()
        if (pos != src.length) throw JsonParseException()
        return value
    }

    private fun parseValue(depth: Int): JsonValue {
        if (depth > MAX_JSON_DEPTH) throw JsonParseException()
        if (pos >= src.length) throw JsonParseException()
        return when (src[pos]) {
            '{' -> parseObject(depth + 1)
            '[' -> parseArray(depth + 1)
            '"' -> JsonValue.Str(parseString())
            't' -> {
                expectLiteral("true")
                JsonValue.Bool(true)
            }
            'f' -> {
                expectLiteral("false")
                JsonValue.Bool(false)
            }
            'n' -> {
                expectLiteral("null")
                JsonValue.Null
            }
            '-', in '0'..'9' -> parseNumber()
            else -> throw JsonParseException()
        }
    }

    private fun parseObject(depth: Int): JsonValue.Obj {
        pos++ // '{'
        skipWs()
        val map = LinkedHashMap<String, JsonValue>()
        if (pos < src.length && src[pos] == '}') {
            pos++
            return JsonValue.Obj(map)
        }
        while (true) {
            if (pos >= src.length || src[pos] != '"') throw JsonParseException()
            val key = parseString()
            if (map.containsKey(key)) throw JsonParseException()
            skipWs()
            if (pos >= src.length || src[pos] != ':') throw JsonParseException()
            pos++
            skipWs()
            map[key] = parseValue(depth)
            skipWs()
            if (pos >= src.length) throw JsonParseException()
            when (src[pos]) {
                ',' -> {
                    pos++
                    skipWs()
                }
                '}' -> {
                    pos++
                    return JsonValue.Obj(map)
                }
                else -> throw JsonParseException()
            }
        }
    }

    private fun parseArray(depth: Int): JsonValue.Arr {
        pos++ // '['
        skipWs()
        val list = ArrayList<JsonValue>()
        if (pos < src.length && src[pos] == ']') {
            pos++
            return JsonValue.Arr(list)
        }
        while (true) {
            list.add(parseValue(depth))
            skipWs()
            if (pos >= src.length) throw JsonParseException()
            when (src[pos]) {
                ',' -> {
                    pos++
                    skipWs()
                }
                ']' -> {
                    pos++
                    return JsonValue.Arr(list)
                }
                else -> throw JsonParseException()
            }
        }
    }

    private fun parseString(): String {
        pos++ // '"'
        val out = StringBuilder()
        while (pos < src.length) {
            val ch = src[pos++]
            when {
                ch == '"' -> return out.toString()
                ch == '\\' -> {
                    if (pos >= src.length) throw JsonParseException()
                    when (val esc = src[pos++]) {
                        '"' -> out.append('"')
                        '\\' -> out.append('\\')
                        '/' -> out.append('/')
                        'b' -> out.append('\b')
                        'f' -> out.append('\u000C')
                        'n' -> out.append('\n')
                        'r' -> out.append('\r')
                        't' -> out.append('\t')
                        'u' -> out.append(parseHex4())
                        else -> throw JsonParseException()
                    }
                }
                ch.code < 0x20 -> throw JsonParseException()
                else -> out.append(ch)
            }
        }
        throw JsonParseException()
    }

    private fun parseHex4(): Char {
        if (pos + 4 > src.length) throw JsonParseException()
        var code = 0
        for (i in 0 until 4) {
            val digit = when (val c = src[pos++]) {
                in '0'..'9' -> c.code - '0'.code
                in 'a'..'f' -> c.code - 'a'.code + 10
                in 'A'..'F' -> c.code - 'A'.code + 10
                else -> throw JsonParseException()
            }
            code = (code shl 4) or digit
        }
        return code.toChar()
    }

    private fun parseNumber(): JsonValue {
        val start = pos
        if (src[pos] == '-') pos++
        if (pos >= src.length) throw JsonParseException()
        if (src[pos] == '0') {
            pos++
        } else if (src[pos] in '1'..'9') {
            while (pos < src.length && src[pos] in '0'..'9') pos++
        } else {
            throw JsonParseException()
        }
        var isInt = true
        if (pos < src.length && src[pos] == '.') {
            isInt = false
            pos++
            if (pos >= src.length || src[pos] !in '0'..'9') throw JsonParseException()
            while (pos < src.length && src[pos] in '0'..'9') pos++
        }
        if (pos < src.length && (src[pos] == 'e' || src[pos] == 'E')) {
            isInt = false
            pos++
            if (pos < src.length && (src[pos] == '+' || src[pos] == '-')) pos++
            if (pos >= src.length || src[pos] !in '0'..'9') throw JsonParseException()
            while (pos < src.length && src[pos] in '0'..'9') pos++
        }
        val token = src.substring(start, pos)
        if (!isInt) return JsonValue.NonIntNum
        val parsed = token.toLongOrNull() ?: return JsonValue.NonIntNum
        return JsonValue.IntNum(parsed)
    }

    private fun expectLiteral(lit: String) {
        if (!src.startsWith(lit, pos)) throw JsonParseException()
        pos += lit.length
    }

    private fun skipWs() {
        while (pos < src.length) {
            when (src[pos]) {
                ' ', '\t', '\n', '\r' -> pos++
                else -> return
            }
        }
    }
}
