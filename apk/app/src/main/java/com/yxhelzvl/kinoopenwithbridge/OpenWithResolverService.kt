package com.yxhelzvl.kinoopenwithbridge

import android.app.Service
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.IBinder
import android.os.RemoteException
import com.arkiv.player.resolver.contract.IExternalResolver
import com.arkiv.player.resolver.contract.IExternalResolverCallback
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Kino external-resolve bridge.
 *
 * It does not try to make Kino play anything. It opens Android's "Abrir con…"
 * chooser for a playable address and then closes its Kino resolver call with
 * `onError("cancelled", ...)`, because Kino itself has no `handledExternally`.
 */
class OpenWithResolverService : Service() {

    private val binder = object : IExternalResolver.Stub() {
        override fun resolve(protocol: String?, ref: String?, callback: IExternalResolverCallback?) {
            if (callback == null) return

            val answered = AtomicBoolean(false)

            fun sendProgress(percent: Int, message: String) {
                try {
                    callback.onProgress(percent, message)
                } catch (_: RemoteException) {
                    // Kino can cancel or disconnect while we are answering.
                }
            }

            fun sendError(code: String, message: String) {
                if (!answered.compareAndSet(false, true)) return
                try {
                    callback.onError(code, message.take(120).ifBlank { code })
                } catch (_: RemoteException) {
                    // Kino can cancel or disconnect while we are answering.
                }
            }

            sendProgress(0, "Abriendo reproductores…")

            val rawRef = ref?.trim().orEmpty()
            if (rawRef.isEmpty()) {
                sendError("unsupported", "No llegó ninguna dirección para abrir.")
                return
            }

            val uri = try {
                Uri.parse(rawRef)
            } catch (_: Exception) {
                sendError("unsupported", "La dirección no es válida.")
                return
            }

            val scheme = uri.scheme?.lowercase().orEmpty()
            if (scheme !in SUPPORTED_SCHEMES) {
                sendError("unsupported", "Esta dirección no se puede abrir.")
                return
            }

            val mimeType = when (scheme) {
                ContentResolver.SCHEME_CONTENT -> contentResolver.getType(uri)
                else -> null
            }?.takeIf { it.isNotBlank() } ?: "video/*"

            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mimeType)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }

            val chooser = Intent.createChooser(viewIntent, "Abrir con…").apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }

            try {
                startActivity(chooser)
            } catch (_: ActivityNotFoundException) {
                sendError("unsupported", "No hay reproductores compatibles.")
                return
            } catch (_: SecurityException) {
                sendError("unsupported", "No hay permiso para abrir esta dirección.")
                return
            } catch (_: Exception) {
                sendError("unavailable", "No se pudo abrir el selector.")
                return
            }

            // Kino's externalResolve needs onResult(valid Stream) or onError.
            // There is no `handledExternally`; do not return empty `onResult`.
            sendError("cancelled", "Contenido enviado a reproductores externos.")
        }

        override fun cancel() {
            // This bridge has no conversion in progress. The chooser remains
            // open if Android already launched it; Kino ignores late callbacks.
        }
    }

    override fun onBind(intent: Intent?): IBinder = binder

    private companion object {
        val SUPPORTED_SCHEMES = setOf(
            ContentResolver.SCHEME_CONTENT,
            ContentResolver.SCHEME_FILE,
            "http",
            "https",
        )
    }
}
