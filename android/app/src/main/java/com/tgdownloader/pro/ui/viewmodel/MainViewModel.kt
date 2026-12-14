package com.tgdownloader.pro.ui.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.tgdownloader.pro.data.model.ActiveDownloadUiState
import com.tgdownloader.pro.data.model.AppSettings
import com.tgdownloader.pro.data.model.HealthData
import com.tgdownloader.pro.data.model.LocalHistoryItem
import com.tgdownloader.pro.data.model.ResolveData
import com.tgdownloader.pro.data.model.TelegramStatusData
import com.tgdownloader.pro.data.repository.DownloadRepository
import com.tgdownloader.pro.data.repository.RepoResult
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.Instant

sealed class AppRoute(val route: String) {
    data object Splash : AppRoute("splash")
    data object Home : AppRoute("home")
    data object Analyzer : AppRoute("analyzer")
    data object Preview : AppRoute("preview")
    data object Progress : AppRoute("progress")
    data object History : AppRoute("history")
    data object Settings : AppRoute("settings")
    data object BotGuide : AppRoute("bot_guide")
    data object Help : AppRoute("help")
    data object Error : AppRoute("error")
}

data class ErrorUiState(
    val title: String,
    val code: String,
    val message: String,
    val guidance: List<String> = emptyList(),
    val showBotGuideCta: Boolean = false
)

class MainViewModel(application: Application) : AndroidViewModel(application) {

    private val repo = DownloadRepository(application)

    private val _currentRoute = MutableStateFlow(AppRoute.Splash.route)
    val currentRoute: StateFlow<String> = _currentRoute.asStateFlow()

    private val _linkInput = MutableStateFlow("")
    val linkInput: StateFlow<String> = _linkInput.asStateFlow()

    private val _settings = MutableStateFlow(repo.getSettings())
    val settings: StateFlow<AppSettings> = _settings.asStateFlow()

    private val _history = MutableStateFlow(repo.getHistory())
    val history: StateFlow<List<LocalHistoryItem>> = _history.asStateFlow()

    private val _resolvedPreview = MutableStateFlow<ResolveData?>(null)
    val resolvedPreview: StateFlow<ResolveData?> = _resolvedPreview.asStateFlow()

    private val _activeDownload = MutableStateFlow<ActiveDownloadUiState?>(null)
    val activeDownload: StateFlow<ActiveDownloadUiState?> = _activeDownload.asStateFlow()

    private val _telegramStatus = MutableStateFlow<TelegramStatusData?>(null)
    val telegramStatus: StateFlow<TelegramStatusData?> = _telegramStatus.asStateFlow()

    private val _serverHealth = MutableStateFlow<String>("Not checked yet")
    val serverHealth: StateFlow<String> = _serverHealth.asStateFlow()

    private val _errorState = MutableStateFlow<ErrorUiState?>(null)
    val errorState: StateFlow<ErrorUiState?> = _errorState.asStateFlow()

    private var pollJob: Job? = null
    private var lastAnalyzedInput: String = ""

    init {
        viewModelScope.launch {
            delay(500)
            if (_currentRoute.value == AppRoute.Splash.route) {
                _currentRoute.value = AppRoute.Home.route
            }
        }
        refreshTelegramStatus()
        checkServerHealth()
    }

    fun navigate(route: AppRoute) {
        _currentRoute.value = route.route
    }

    fun updateLinkInput(value: String) {
        _linkInput.value = value
    }

    fun receiveSharedText(shared: String?) {
        if (!shared.isNullOrBlank()) {
            _linkInput.value = shared.trim()
            if (_currentRoute.value == AppRoute.Splash.route) {
                _currentRoute.value = AppRoute.Home.route
            }
            analyzeLink(shared.trim())
        }
    }

    fun analyzeLink(rawInput: String = _linkInput.value, autoDownload: Boolean = false) {
        val target = rawInput.trim()
        if (target.isEmpty()) return
        lastAnalyzedInput = target
        _currentRoute.value = AppRoute.Analyzer.route

        viewModelScope.launch {
            when (val res = repo.resolveLink(target)) {
                is RepoResult.Failure -> {
                    _errorState.value = ErrorUiState(
                        title = "Link Analysis Failed",
                        code = res.code,
                        message = res.message,
                        guidance = res.guidance,
                        showBotGuideCta = res.code.contains("BOT")
                    )
                    _currentRoute.value = AppRoute.Error.route
                }
                is RepoResult.Success -> {
                    val data = res.data
                    if (!data.downloadable) {
                        _errorState.value = ErrorUiState(
                            title = if (data.reason == "BOT_FORWARD_REQUIRED") {
                                "Forward Post to Your Telegram Bot"
                            } else {
                                "Link Not Directly Downloadable"
                            },
                            code = data.reason ?: "UNSUPPORTED_LINK",
                            message = data.message ?: "This link cannot be downloaded directly.",
                            guidance = data.guidance ?: emptyList(),
                            showBotGuideCta = data.reason in listOf(
                                "BOT_FORWARD_REQUIRED",
                                "BOT_NOT_CONFIGURED",
                                "UNSUPPORTED_TELEGRAM_LINK"
                            )
                        )
                        _currentRoute.value = AppRoute.Error.route
                    } else {
                        _resolvedPreview.value = data
                        if (autoDownload) {
                            startDownload(data.fileName)
                        } else {
                            _currentRoute.value = AppRoute.Preview.route
                        }
                    }
                }
            }
        }
    }

    fun startDownload(customFileName: String? = null) {
        val preview = _resolvedPreview.value ?: return
        val inputTarget = preview.token ?: lastAnalyzedInput
        val finalName = customFileName?.trim()?.takeIf { it.isNotEmpty() } ?: preview.fileName

        viewModelScope.launch {
            when (val res = repo.startDownload(inputTarget, finalName)) {
                is RepoResult.Failure -> {
                    _errorState.value = ErrorUiState(
                        title = "Download Failed to Start",
                        code = res.code,
                        message = res.message,
                        guidance = res.guidance
                    )
                    _currentRoute.value = AppRoute.Error.route
                }
                is RepoResult.Success -> {
                    val (job, systemId) = res.data
                    _activeDownload.value = ActiveDownloadUiState(
                        job = job,
                        systemDownloadId = systemId,
                        totalBytes = job.totalBytes,
                        status = "downloading"
                    )
                    _currentRoute.value = AppRoute.Progress.route
                    startPollingProgress(job.id, systemId, inputTarget)
                }
            }
        }
    }

    private fun startPollingProgress(jobId: String, systemId: Long, sourceInput: String) {
        pollJob?.cancel()
        pollJob = viewModelScope.launch {
            var lastBytes = 0L
            var lastTimeMs = System.currentTimeMillis()

            while (isActive) {
                val sys = repo.querySystemDownload(systemId)
                val remote = repo.getRemoteJobStatus(jobId)

                val currentState = _activeDownload.value ?: break
                val downloaded = sys?.downloadedBytes ?: remote?.downloadedBytes ?: currentState.downloadedBytes
                val total = sys?.totalBytes ?: remote?.totalBytes ?: currentState.totalBytes
                val status = sys?.status ?: remote?.status ?: currentState.status

                val nowMs = System.currentTimeMillis()
                val elapsedMs = (nowMs - lastTimeMs).coerceAtLeast(1L)
                val deltaBytes = (downloaded - lastBytes).coerceAtLeast(0L)
                val speed = if (status == "downloading" && elapsedMs >= 400) {
                    ((deltaBytes * 1000L) / elapsedMs).also {
                        lastBytes = downloaded
                        lastTimeMs = nowMs
                    }
                } else {
                    remote?.speedBytesPerSec ?: currentState.speedBytesPerSec
                }

                val pct = if (total != null && total > 0L) {
                    ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                } else {
                    remote?.progressPercent
                }

                val eta = if (total != null && total > downloaded && speed > 0L) {
                    (total - downloaded) / speed
                } else {
                    null
                }

                _activeDownload.value = currentState.copy(
                    downloadedBytes = downloaded,
                    totalBytes = total,
                    progressPercent = pct,
                    speedBytesPerSec = speed,
                    etaSeconds = eta,
                    status = status,
                    localUri = sys?.localUri
                )

                if (status in listOf("completed", "failed", "canceled")) {
                    repo.saveHistoryItem(
                        LocalHistoryItem(
                            id = jobId,
                            fileName = currentState.job.fileName,
                            mimeType = currentState.job.mimeType,
                            category = currentState.job.category,
                            fileSize = total ?: downloaded,
                            status = status,
                            sourceInput = sourceInput,
                            dateIso = Instant.now().toString(),
                            systemDownloadId = systemId,
                            localUri = sys?.localUri
                        )
                    )
                    _history.value = repo.getHistory()
                    break
                }

                delay(500)
            }
        }
    }

    fun cancelActiveDownload() {
        val current = _activeDownload.value ?: return
        pollJob?.cancel()
        viewModelScope.launch {
            repo.cancelDownload(current.job.id, current.systemDownloadId)
            _activeDownload.value = current.copy(status = "canceled", speedBytesPerSec = 0L)
            repo.saveHistoryItem(
                LocalHistoryItem(
                    id = current.job.id,
                    fileName = current.job.fileName,
                    mimeType = current.job.mimeType,
                    category = current.job.category,
                    fileSize = current.totalBytes ?: current.downloadedBytes,
                    status = "canceled",
                    sourceInput = lastAnalyzedInput,
                    dateIso = Instant.now().toString(),
                    systemDownloadId = current.systemDownloadId
                )
            )
            _history.value = repo.getHistory()
        }
    }

    fun refreshTelegramStatus() {
        viewModelScope.launch {
            when (val res = repo.getTelegramStatus()) {
                is RepoResult.Success -> _telegramStatus.value = res.data
                is RepoResult.Failure -> _telegramStatus.value = null
            }
        }
    }

    fun checkServerHealth() {
        _serverHealth.value = "Checking connection..."
        viewModelScope.launch {
            when (val res = repo.checkHealth()) {
                is RepoResult.Success -> {
                    val h: HealthData = res.data
                    _serverHealth.value = "Connected · v${h.version} · Bot ${if (h.telegramBotConfigured) "Ready" else "Unconfigured"}"
                }
                is RepoResult.Failure -> {
                    _serverHealth.value = "Offline: ${res.message}"
                }
            }
        }
    }

    fun updateSettings(updated: AppSettings) {
        repo.saveSettings(updated)
        _settings.value = updated
    }

    fun deleteHistoryItem(id: String) {
        repo.deleteHistoryItem(id)
        _history.value = repo.getHistory()
    }

    fun clearAllHistory() {
        repo.clearHistory()
        _history.value = emptyList()
    }

    fun retryLastInput() {
        if (lastAnalyzedInput.isNotEmpty()) {
            analyzeLink(lastAnalyzedInput)
        } else {
            _currentRoute.value = AppRoute.Home.route
        }
    }
}
