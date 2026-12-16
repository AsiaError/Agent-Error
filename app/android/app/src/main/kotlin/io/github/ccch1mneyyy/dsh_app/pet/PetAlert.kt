package io.github.ccch1mneyyy.dsh_app.pet

import android.app.NotificationManager
import io.github.ccch1mneyyy.dsh_app.notify.ChatNotifier
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.SoundPool
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import java.io.File
import java.util.concurrent.Executor

/**
 * 「做完了」「出错了」 out of the app, while the floating pet says them: the chat notification is
 * quiet then ([ResultSilence]), so her bubble brings its done or error sound. The ringer, Do Not
 * Disturb and the results channel's own settings still hold it as they hold that notification.
 *
 * The sounds are the app's (assets/sounds/), copied out of the APK once: SoundPool reads a file.
 */
internal class PetAlert(
    private val app: Context,
    private val assetPath: (String) -> String,
    private val worker: Executor,
) {
    private val main = Handler(Looper.getMainLooper())
    private var pool: SoundPool? = null
    private val ids = HashMap<String, Int>()
    private val ready = HashSet<Int>()

    /** A sound asked for before it could play, and when (uptime ms). */
    private var wanted: Pair<String, Long>? = null

    /** Gets the sounds ready, so the first result rings on time. */
    fun prepare() {
        if (pool != null) return
        val created = SoundPool.Builder().setMaxStreams(2).setAudioAttributes(SOUND).build()
        pool = created
        created.setOnLoadCompleteListener { p, id, status ->
            if (status != 0) return@setOnLoadCompleteListener
            ready += id
            val want = wanted ?: return@setOnLoadCompleteListener
            if (ids[want.first] != id) return@setOnLoadCompleteListener
            wanted = null
            if (SystemClock.uptimeMillis() - want.second <= LATE_MS) p.play(id, 1f, 1f, 1, 0, 1f)
        }
        for (name in CUES) {
            val file = File(app.cacheDir, "pet_alert/$name.wav")
            worker.execute {
                try {
                    if (!file.exists()) {
                        file.parentFile?.mkdirs()
                        val part = File(file.parentFile, "$name.part")
                        app.assets.open(assetPath("assets/sounds/$name.wav")).use { input ->
                            part.outputStream().use { output -> input.copyTo(output) }
                        }
                        part.renameTo(file)
                    }
                    main.post { if (pool === created) ids[name] = created.load(file.path, 1) }
                } catch (e: Exception) {
                    Log.w("DshPet", "alert sound $name unavailable", e)
                }
            }
        }
    }

    /** Gone from the screen: a sound still loading doesn't start after her. */
    fun cancel() {
        wanted = null
    }

    fun ring(kind: String, sound: Boolean) {
        val ringer = app.getSystemService(AudioManager::class.java)?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL
        val nm = app.getSystemService(NotificationManager::class.java) ?: return
        // Do Not Disturb in any form (priority, alarms, none): the filters after ALL.
        if (nm.currentInterruptionFilter > NotificationManager.INTERRUPTION_FILTER_ALL) return
        // What the person set for the results' channel (off, or silent) holds for what stands in for it.
        val channel = nm.getNotificationChannel(ChatNotifier.CHANNEL_DONE)
        val groupBlocked = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
            channel?.group?.let(nm::getNotificationChannelGroup)?.isBlocked == true
        if (!nm.areNotificationsEnabled() || groupBlocked ||
            (channel != null && channel.importance < NotificationManager.IMPORTANCE_DEFAULT)) return
        val failed = kind == "failed"
        if (sound && channel?.sound != null && ringer == AudioManager.RINGER_MODE_NORMAL) play(if (failed) "error" else "done")
    }

    private fun play(cue: String) {
        prepare()
        val id = ids[cue]
        if (id != null && id in ready) pool?.play(id, 1f, 1f, 1, 0, 1f) else wanted = cue to SystemClock.uptimeMillis()
    }

    private companion object {
        val CUES = listOf("done", "error")

        /** How late a sound asked for before it could play may still start, ms. */
        const val LATE_MS = 1_500L

        /** A notification's: the notification volume, and what silences notifications silences it. */
        val SOUND: AudioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
    }
}
