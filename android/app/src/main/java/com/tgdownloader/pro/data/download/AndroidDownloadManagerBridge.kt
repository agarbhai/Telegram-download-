package com.tgdownloader.pro.data.download

import android.app.DownloadManager
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Environment
import com.tgdownloader.pro.data.model.DownloadJob
import java.io.File

data class SystemDownloadProgress(
    val status: String,
    val downloadedBytes: Long,
    val totalBytes: Long?,
    val localUri: String?
)

class AndroidDownloadManagerBridge(private val context: Context) {

    private val downloadManager =
        context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    fun enqueueDownload(
        backendUrl: String,
        job: DownloadJob,
        subfolder: String,
        showNotification: Boolean
    ): Long {
        val cleanBase = backendUrl.trim().trimEnd('/')
        val fullStreamUrl = "$cleanBase${job.streamUrl}"
        val cleanSubfolder = subfolder
            .removePrefix("Downloads/")
            .replace(Regex("[^A-Za-z0-9_\\-/]"), "_")
            .trim('/')
            .ifEmpty { "TGDownloaderPro" }

        val request = DownloadManager.Request(Uri.parse(fullStreamUrl)).apply {
            setTitle(job.fileName)
            setDescription("TG Downloader Pro · ${job.sourceLabel}")
            setMimeType(job.mimeType)
            setNotificationVisibility(
                if (showNotification) {
                    DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                } else {
                    DownloadManager.Request.VISIBILITY_HIDDEN
                }
            )
            setAllowedOverMetered(true)
            setAllowedOverRoaming(true)
            setDestinationInExternalPublicDir(
                Environment.DIRECTORY_DOWNLOADS,
                "$cleanSubfolder${File.separator}${job.fileName}"
            )
        }

        return downloadManager.enqueue(request)
    }

    fun queryProgress(systemDownloadId: Long): SystemDownloadProgress? {
        val query = DownloadManager.Query().setFilterById(systemDownloadId)
        var cursor: Cursor? = null
        return try {
            cursor = downloadManager.query(query)
            if (cursor != null && cursor.moveToFirst()) {
                val statusCol = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                val bytesCol = cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                val totalCol = cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
                val uriCol = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)

                val dmStatus = if (statusCol >= 0) cursor.getInt(statusCol) else DownloadManager.STATUS_PENDING
                val downloaded = if (bytesCol >= 0) cursor.getLong(bytesCol).coerceAtLeast(0L) else 0L
                val totalRaw = if (totalCol >= 0) cursor.getLong(totalCol) else -1L
                val total = if (totalRaw > 0L) totalRaw else null
                val localUri = if (uriCol >= 0) cursor.getString(uriCol) else null

                val mappedStatus = when (dmStatus) {
                    DownloadManager.STATUS_SUCCESSFUL -> "completed"
                    DownloadManager.STATUS_FAILED -> "failed"
                    DownloadManager.STATUS_PAUSED -> "paused"
                    DownloadManager.STATUS_RUNNING -> "downloading"
                    else -> "ready"
                }

                SystemDownloadProgress(
                    status = mappedStatus,
                    downloadedBytes = downloaded,
                    totalBytes = total,
                    localUri = localUri
                )
            } else {
                null
            }
        } finally {
            cursor?.close()
        }
    }

    fun cancelSystemDownload(systemDownloadId: Long) {
        downloadManager.remove(systemDownloadId)
    }
}
