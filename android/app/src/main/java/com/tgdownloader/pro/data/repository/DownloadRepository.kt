package com.tgdownloader.pro.data.repository

import android.content.Context
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.tgdownloader.pro.BuildConfig
import com.tgdownloader.pro.data.download.AndroidDownloadManagerBridge
import com.tgdownloader.pro.data.download.SystemDownloadProgress
import com.tgdownloader.pro.data.model.ApiErrorPayload
import com.tgdownloader.pro.data.model.AppSettings
import com.tgdownloader.pro.data.model.DownloadJob
import com.tgdownloader.pro.data.model.HealthData
import com.tgdownloader.pro.data.model.LocalHistoryItem
import com.tgdownloader.pro.data.model.ResolveData
import com.tgdownloader.pro.data.model.ResolveRequest
import com.tgdownloader.pro.data.model.StartRequest
import com.tgdownloader.pro.data.model.TelegramStatusData
import com.tgdownloader.pro.data.remote.ApiClientFactory
import com.tgdownloader.pro.data.remote.TgDownloaderApi
import retrofit2.Response
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

sealed class RepoResult<out T> {
    data class Success<T>(val data: T) : RepoResult<T>()
    data class Failure(
        val code: String,
        val message: String,
        val guidance: List<String> = emptyList()
    ) : RepoResult<Nothing>()
}

class DownloadRepository(context: Context) {

    private val prefs = context.getSharedPreferences("tgdp_local_store", Context.MODE_PRIVATE)
    private val gson = Gson()
    private val dmBridge = AndroidDownloadManagerBridge(context.applicationContext)

    private var cachedApiUrl: String? = null
    private var cachedApi: TgDownloaderApi? = null

    private fun getApi(): TgDownloaderApi {
        val url = getSettings().backendUrl
        if (cachedApi == null || cachedApiUrl != url) {
            cachedApiUrl = url
            cachedApi = ApiClientFactory.create(url)
        }
        return cachedApi!!
    }

    fun getSettings(): AppSettings {
        val raw = prefs.getString("settings_json", null)
        if (raw != null) {
            return runCatching { gson.fromJson(raw, AppSettings::class.java) }
                .getOrElse { AppSettings(backendUrl = BuildConfig.DEFAULT_BACKEND_URL) }
        }
        return AppSettings(backendUrl = BuildConfig.DEFAULT_BACKEND_URL)
    }

    fun saveSettings(settings: AppSettings) {
        prefs.edit().putString("settings_json", gson.toJson(settings)).apply()
        cachedApi = null
    }

    fun getHistory(): List<LocalHistoryItem> {
        val raw = prefs.getString("history_json", null) ?: return emptyList()
        val type = object : TypeToken<List<LocalHistoryItem>>() {}.type
        return runCatching { gson.fromJson<List<LocalHistoryItem>>(raw, type) }
            .getOrElse { emptyList() }
    }

    fun saveHistoryItem(item: LocalHistoryItem) {
        val current = getHistory().filterNot { it.id == item.id }
        val updated = (listOf(item) + current).take(100)
        prefs.edit().putString("history_json", gson.toJson(updated)).apply()
    }

    fun deleteHistoryItem(id: String) {
        val updated = getHistory().filterNot { it.id == id }
        prefs.edit().putString("history_json", gson.toJson(updated)).apply()
    }

    fun clearHistory() {
        prefs.edit().remove("history_json").apply()
    }

    private fun <T> parseErrorResponse(response: Response<T>): RepoResult.Failure {
        val errText = response.errorBody()?.string()
        if (!errText.isNullOrBlank()) {
            val parsed = runCatching {
                val map = gson.fromJson(errText, Map::class.java)
                val errObj = map["error"]
                gson.fromJson(gson.toJson(errObj), ApiErrorPayload::class.java)
            }.getOrNull()

            if (parsed != null) {
                return RepoResult.Failure(
                    code = parsed.code ?: "HTTP_${response.code()}",
                    message = parsed.message ?: "Request failed (HTTP ${response.code()}).",
                    guidance = parsed.details?.guidance ?: emptyList()
                )
            }
        }
        return RepoResult.Failure(
            code = "HTTP_${response.code()}",
            message = "Server returned HTTP ${response.code()}."
        )
    }

    private fun mapNetworkException(e: Exception): RepoResult.Failure {
        return when (e) {
            is UnknownHostException -> RepoResult.Failure(
                code = "BACKEND_UNREACHABLE",
                message = "Cannot reach backend host. Check your Backend URL in Settings.",
                guidance = listOf("Verify your internet connection and backend domain.")
            )
            is SocketTimeoutException -> RepoResult.Failure(
                code = "NETWORK_TIMEOUT",
                message = "Connection timed out while contacting the backend server.",
                guidance = listOf("Retry in a few seconds or verify server health.")
            )
            is IOException -> RepoResult.Failure(
                code = "NETWORK_ERROR",
                message = e.message ?: "Network failure occurred.",
                guidance = listOf("Ensure your device has an active network connection.")
            )
            else -> RepoResult.Failure(
                code = "UNEXPECTED_ERROR",
                message = e.message ?: "An unexpected error occurred."
            )
        }
    }

    suspend fun checkHealth(): RepoResult<HealthData> {
        return try {
            val res = getApi().getHealth()
            if (res.isSuccessful && res.body()?.ok == true) {
                RepoResult.Success(res.body()!!)
            } else {
                parseErrorResponse(res)
            }
        } catch (e: Exception) {
            mapNetworkException(e)
        }
    }

    suspend fun resolveLink(input: String): RepoResult<ResolveData> {
        return try {
            val res = getApi().resolveLink(ResolveRequest(input.trim()))
            val body = res.body()
            if (res.isSuccessful && body?.ok == true && body.data != null) {
                RepoResult.Success(body.data)
            } else {
                parseErrorResponse(res)
            }
        } catch (e: Exception) {
            mapNetworkException(e)
        }
    }

    suspend fun startDownload(input: String, customFileName: String?): RepoResult<Pair<DownloadJob, Long>> {
        return try {
            val res = getApi().startDownload(StartRequest(url = input.trim(), fileName = customFileName))
            val body = res.body()
            if (res.isSuccessful && body?.ok == true && body.data != null) {
                val job = body.data
                val settings = getSettings()
                val systemId = dmBridge.enqueueDownload(
                    backendUrl = settings.backendUrl,
                    job = job,
                    subfolder = settings.defaultLocation,
                    showNotification = settings.notificationsEnabled
                )
                RepoResult.Success(job to systemId)
            } else {
                parseErrorResponse(res)
            }
        } catch (e: Exception) {
            mapNetworkException(e)
        }
    }

    suspend fun getRemoteJobStatus(jobId: String): DownloadJob? {
        return runCatching {
            val res = getApi().getDownloadStatus(jobId)
            if (res.isSuccessful && res.body()?.ok == true) res.body()?.data else null
        }.getOrNull()
    }

    fun querySystemDownload(systemDownloadId: Long): SystemDownloadProgress? {
        return dmBridge.queryProgress(systemDownloadId)
    }

    suspend fun cancelDownload(jobId: String, systemDownloadId: Long?) {
        if (systemDownloadId != null) {
            dmBridge.cancelSystemDownload(systemDownloadId)
        }
        runCatching { getApi().cancelDownload(jobId) }
    }

    suspend fun getTelegramStatus(): RepoResult<TelegramStatusData> {
        return try {
            val res = getApi().getTelegramStatus()
            val body = res.body()
            if (res.isSuccessful && body?.ok == true && body.data != null) {
                RepoResult.Success(body.data)
            } else {
                parseErrorResponse(res)
            }
        } catch (e: Exception) {
            mapNetworkException(e)
        }
    }
}
