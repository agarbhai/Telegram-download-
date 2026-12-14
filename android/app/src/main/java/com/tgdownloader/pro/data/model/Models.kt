package com.tgdownloader.pro.data.model

import com.google.gson.annotations.SerializedName

data class ApiErrorPayload(
    val code: String? = null,
    val message: String? = null,
    val details: ResolveData? = null
)

data class ApiEnvelope<T>(
    val ok: Boolean = false,
    val data: T? = null,
    val error: ApiErrorPayload? = null
)

data class ResolveRequest(
    val url: String
)

data class StartRequest(
    val url: String,
    val fileName: String? = null
)

data class ResolveData(
    val downloadable: Boolean = false,
    val sourceMethod: String = "",
    val sourceLabel: String = "",
    val sourceUrl: String? = null,
    val token: String? = null,
    val fileName: String? = null,
    val fileSize: Long? = null,
    val mimeType: String? = null,
    val category: String? = null,
    val supportsRange: Boolean = false,
    val botConfigured: Boolean? = null,
    val botUsername: String? = null,
    val reason: String? = null,
    val message: String? = null,
    val guidance: List<String>? = null
)

data class DownloadJob(
    val id: String = "",
    val status: String = "ready",
    val sourceMethod: String = "",
    val sourceLabel: String = "",
    val fileName: String = "",
    val mimeType: String = "application/octet-stream",
    val category: String = "File",
    val totalBytes: Long? = null,
    val downloadedBytes: Long = 0L,
    val progressPercent: Int? = null,
    val speedBytesPerSec: Long = 0L,
    val etaSeconds: Long? = null,
    val supportsRange: Boolean = false,
    val streamUrl: String = "",
    val error: String? = null,
    val createdAt: String = "",
    val updatedAt: String = ""
)

data class HealthData(
    val ok: Boolean = false,
    val service: String = "",
    val version: String = "",
    val uptimeSeconds: Long = 0,
    val telegramBotConfigured: Boolean = false,
    val telegramWebhookSecretConfigured: Boolean = false,
    val tempRetentionMinutes: Int = 30
)

data class BotProfile(
    val username: String? = null,
    val firstName: String? = null
)

data class WebhookStatus(
    val isSet: Boolean = false,
    val pendingUpdateCount: Int = 0,
    val lastErrorMessage: String? = null
)

data class BotInboxItem(
    val token: String = "",
    val fileName: String = "",
    val fileSize: Long = 0L,
    val mimeType: String = "",
    val category: String = "",
    val sourceTitle: String = "",
    val withinBotLimit: Boolean = true,
    val receivedAt: String = ""
)

data class TelegramStatusData(
    val configured: Boolean = false,
    val webhookSecretConfigured: Boolean = false,
    val deliveryMode: String = "strict_webhook",
    val apiReachable: Boolean = false,
    val bot: BotProfile? = null,
    val webhook: WebhookStatus? = null,
    val totalWebhookUpdates: Int = 0,
    val maxBotFileBytes: Long = 20971520L,
    val recentFiles: List<BotInboxItem> = emptyList(),
    val error: String? = null
)

data class LocalHistoryItem(
    val id: String,
    val fileName: String,
    val mimeType: String,
    val category: String,
    val fileSize: Long?,
    val status: String,
    val sourceInput: String,
    val dateIso: String,
    val systemDownloadId: Long? = null,
    val localUri: String? = null
)

data class AppSettings(
    val backendUrl: String,
    val darkTheme: Boolean = true,
    val defaultLocation: String = "Downloads/TGDownloaderPro",
    val autoFilename: Boolean = true,
    val notificationsEnabled: Boolean = true
)

data class ActiveDownloadUiState(
    val job: DownloadJob,
    val systemDownloadId: Long? = null,
    val downloadedBytes: Long = 0L,
    val totalBytes: Long? = null,
    val progressPercent: Int? = null,
    val speedBytesPerSec: Long = 0L,
    val etaSeconds: Long? = null,
    val status: String = "downloading",
    val localUri: String? = null
)
