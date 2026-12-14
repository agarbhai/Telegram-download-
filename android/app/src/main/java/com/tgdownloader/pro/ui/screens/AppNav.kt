package com.tgdownloader.pro.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.SmartToy
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.tgdownloader.pro.ui.viewmodel.AppRoute
import com.tgdownloader.pro.ui.viewmodel.MainViewModel
import java.util.Locale

private fun formatBytes(bytes: Long?): String {
    if (bytes == null || bytes < 0L) return "Unknown size"
    if (bytes == 0L) return "0 B"
    val units = listOf("B", "KB", "MB", "GB", "TB")
    var value = bytes.toDouble()
    var index = 0
    while (value >= 1024.0 && index < units.lastIndex) {
        value /= 1024.0
        index++
    }
    return String.format(Locale.US, if (value >= 10 || index == 0) "%.0f %s" else "%.2f %s", value, units[index])
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TgDownloaderApp(viewModel: MainViewModel) {
    val currentRoute by viewModel.currentRoute.collectAsState()
    val settings by viewModel.settings.collectAsState()

    if (currentRoute == AppRoute.Splash.route) {
        SplashScreen()
        return
    }

    val topLevelRoutes = setOf(
        AppRoute.Home.route,
        AppRoute.History.route,
        AppRoute.BotGuide.route,
        AppRoute.Settings.route
    )

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = "TG Downloader Pro",
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                },
                actions = {
                    IconButton(onClick = { viewModel.navigate(AppRoute.Help) }) {
                        Icon(Icons.AutoMirrored.Filled.HelpOutline, contentDescription = "Help and FAQ")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.surface
                )
            )
        },
        bottomBar = {
            if (currentRoute in topLevelRoutes) {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                    NavigationBarItem(
                        selected = currentRoute == AppRoute.Home.route,
                        onClick = { viewModel.navigate(AppRoute.Home) },
                        icon = { Icon(Icons.Default.Home, contentDescription = null) },
                        label = { Text("Home") }
                    )
                    NavigationBarItem(
                        selected = currentRoute == AppRoute.History.route,
                        onClick = { viewModel.navigate(AppRoute.History) },
                        icon = { Icon(Icons.Default.History, contentDescription = null) },
                        label = { Text("History") }
                    )
                    NavigationBarItem(
                        selected = currentRoute == AppRoute.BotGuide.route,
                        onClick = { viewModel.navigate(AppRoute.BotGuide) },
                        icon = { Icon(Icons.Default.SmartToy, contentDescription = null) },
                        label = { Text("Bot") }
                    )
                    NavigationBarItem(
                        selected = currentRoute == AppRoute.Settings.route,
                        onClick = { viewModel.navigate(AppRoute.Settings) },
                        icon = { Icon(Icons.Default.Settings, contentDescription = null) },
                        label = { Text("Settings") }
                    )
                }
            }
        }
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            when (currentRoute) {
                AppRoute.Home.route -> HomeDashboardScreen(viewModel)
                AppRoute.Analyzer.route -> AnalyzerScreen(viewModel)
                AppRoute.Preview.route -> FilePreviewScreen(viewModel, autoFilename = settings.autoFilename)
                AppRoute.Progress.route -> DownloadProgressScreen(viewModel)
                AppRoute.History.route -> HistoryScreen(viewModel)
                AppRoute.Settings.route -> SettingsScreen(viewModel)
                AppRoute.BotGuide.route -> BotSetupGuideScreen(viewModel)
                AppRoute.Help.route -> HelpFaqScreen(viewModel)
                AppRoute.Error.route -> ErrorScreen(viewModel)
                else -> HomeDashboardScreen(viewModel)
            }
        }
    }
}

@Composable
private fun GlassCard(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
    ) {
        Column(modifier = Modifier.padding(18.dp)) {
            content()
        }
    }
}

@Composable
private fun SplashScreen() {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(
                imageVector = Icons.Default.Download,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary
            )
            Text("TG Downloader Pro", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text(
                "Direct HTTPS · Telegram Bot Stream",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun HomeDashboardScreen(viewModel: MainViewModel) {
    val input by viewModel.linkInput.collectAsState()
    val history by viewModel.history.collectAsState()
    val botStatus by viewModel.telegramStatus.collectAsState()
    val clipboard = LocalClipboardManager.current

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item {
            GlassCard {
                Text("Link Analyzer & Downloader", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Spacer(modifier = Modifier.height(10.dp))
                OutlinedTextField(
                    value = input,
                    onValueChange = { viewModel.updateLinkInput(it) },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text("Paste your Telegram file link here...") },
                    singleLine = true
                )
                Spacer(modifier = Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        clipboard.getText()?.text?.let { viewModel.updateLinkInput(it.trim()) }
                    }) {
                        Text("Paste")
                    }
                    TextButton(onClick = { viewModel.updateLinkInput("") }) {
                        Text("Clear")
                    }
                }
                Spacer(modifier = Modifier.height(10.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Button(
                        onClick = { viewModel.analyzeLink(input, autoDownload = false) },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Analyze Link")
                    }
                    OutlinedButton(
                        onClick = { viewModel.analyzeLink(input, autoDownload = true) },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Download")
                    }
                }
            }
        }

        item {
            GlassCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Telegram Bot Inbox", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    TextButton(onClick = { viewModel.refreshTelegramStatus() }) {
                        Text("Refresh")
                    }
                }
                val files = botStatus?.recentFiles.orEmpty()
                if (files.isEmpty()) {
                    Text(
                        text = if (botStatus?.configured == true) {
                            "Forward any file to your configured bot in Telegram, then tap Refresh."
                        } else {
                            "Configure your Telegram bot on the backend to receive forwarded files."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    files.take(5).forEachIndexed { index, item ->
                        if (index > 0) HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(item.fileName, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    "${item.category} · ${formatBytes(item.fileSize)} · ${item.token}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    fontFamily = FontFamily.Monospace
                                )
                            }
                            TextButton(onClick = {
                                viewModel.updateLinkInput(item.token)
                                viewModel.analyzeLink(item.token)
                            }) {
                                Text("Select")
                            }
                        }
                    }
                }
            }
        }

        item {
            GlassCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Recent Downloads", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    TextButton(onClick = { viewModel.navigate(AppRoute.History) }) {
                        Text("View All")
                    }
                }
                if (history.isEmpty()) {
                    Text(
                        "No downloads recorded yet.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    history.take(3).forEachIndexed { idx, item ->
                        if (idx > 0) HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
                        Column {
                            Text(item.fileName, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                "${item.category} · ${formatBytes(item.fileSize)} · ${item.status}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                fontFamily = FontFamily.Monospace
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AnalyzerScreen(viewModel: MainViewModel) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        CircularProgressIndicator()
        Spacer(modifier = Modifier.height(16.dp))
        Text("Analyzing Link...", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            "Checking URL safety, file metadata, and Telegram bot availability.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(modifier = Modifier.height(20.dp))
        OutlinedButton(onClick = { viewModel.navigate(AppRoute.Home) }) {
            Text("Cancel")
        }
    }
}

@Composable
private fun FilePreviewScreen(viewModel: MainViewModel, autoFilename: Boolean) {
    val preview by viewModel.resolvedPreview.collectAsState()
    val item = preview ?: return
    var fileNameState by remember(item.fileName) { mutableStateOf(item.fileName ?: "download.bin") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        GlassCard {
            Text("File Preview", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(modifier = Modifier.height(14.dp))
            OutlinedTextField(
                value = fileNameState,
                onValueChange = { if (!autoFilename) fileNameState = it },
                readOnly = autoFilename,
                label = { Text("File Name") },
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(modifier = Modifier.height(12.dp))
            Text("File Size: ${formatBytes(item.fileSize)}", fontFamily = FontFamily.Monospace)
            Text("File Type: ${item.mimeType ?: "unknown"} (${item.category ?: "File"})")
            Text("Source: ${item.sourceLabel}")
            Text("Availability: Ready to download", color = MaterialTheme.colorScheme.primary)
            Text("Range Resume: ${if (item.supportsRange) "Supported" else "Not advertised"}")
            Spacer(modifier = Modifier.height(18.dp))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedButton(
                    onClick = { viewModel.navigate(AppRoute.Home) },
                    modifier = Modifier.weight(1f)
                ) {
                    Text("Back")
                }
                Button(
                    onClick = { viewModel.startDownload(fileNameState) },
                    modifier = Modifier.weight(1f)
                ) {
                    Text("Download")
                }
            }
        }
    }
}

@Composable
private fun DownloadProgressScreen(viewModel: MainViewModel) {
    val active by viewModel.activeDownload.collectAsState()
    val state = active ?: return
    val isTerminal = state.status in listOf("completed", "canceled", "failed")

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        GlassCard {
            Text(
                text = when (state.status) {
                    "completed" -> "Download Complete"
                    "canceled" -> "Download Canceled"
                    "failed" -> "Download Failed"
                    else -> "Downloading File"
                },
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold
            )
            Spacer(modifier = Modifier.height(6.dp))
            Text(state.job.fileName, fontWeight = FontWeight.Medium)
            Spacer(modifier = Modifier.height(14.dp))

            if (state.progressPercent != null) {
                LinearProgressIndicator(
                    progress = { state.progressPercent / 100f },
                    modifier = Modifier.fillMaxWidth()
                )
            } else if (!isTerminal) {
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
            }

            Spacer(modifier = Modifier.height(12.dp))
            Text(
                text = "Progress: ${state.progressPercent?.let { "$it%" } ?: "Streaming"} · ${formatBytes(state.downloadedBytes)} / ${formatBytes(state.totalBytes)}",
                fontFamily = FontFamily.Monospace
            )
            Text(
                text = "Speed: ${if (state.speedBytesPerSec > 0) "${formatBytes(state.speedBytesPerSec)}/s" else "Measuring..."} · ETA: ${state.etaSeconds?.let { "${it}s" } ?: "—"}",
                fontFamily = FontFamily.Monospace,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(modifier = Modifier.height(16.dp))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (!isTerminal) {
                    Button(
                        onClick = { viewModel.cancelActiveDownload() },
                        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Cancel")
                    }
                } else {
                    Button(
                        onClick = { viewModel.navigate(AppRoute.History) },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("View History")
                    }
                    OutlinedButton(
                        onClick = { viewModel.navigate(AppRoute.Home) },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Dashboard")
                    }
                }
            }
        }
    }
}

@Composable
private fun HistoryScreen(viewModel: MainViewModel) {
    val history by viewModel.history.collectAsState()
    val context = LocalContext.current

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Text("Download History", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(
                "Stored locally on your device only.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        if (history.isEmpty()) {
            item {
                GlassCard {
                    Text("No downloads recorded yet.")
                }
            }
        } else {
            items(history, key = { it.id }) { entry ->
                GlassCard {
                    Text(entry.fileName, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        "${entry.category} · ${formatBytes(entry.fileSize)} · ${entry.status}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontFamily = FontFamily.Monospace
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (!entry.localUri.isNullOrBlank()) {
                            OutlinedButton(onClick = {
                                val intent = Intent(Intent.ACTION_VIEW).apply {
                                    setDataAndType(Uri.parse(entry.localUri), entry.mimeType)
                                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                }
                                runCatching { context.startActivity(intent) }
                            }) {
                                Text("Open")
                            }
                        }
                        TextButton(onClick = { viewModel.deleteHistoryItem(entry.id) }) {
                            Text("Delete")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsScreen(viewModel: MainViewModel) {
    val settings by viewModel.settings.collectAsState()
    val healthText by viewModel.serverHealth.collectAsState()
    var backendUrlInput by remember(settings.backendUrl) { mutableStateOf(settings.backendUrl) }
    var locationInput by remember(settings.defaultLocation) { mutableStateOf(settings.defaultLocation) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        GlassCard {
            Text("Settings", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(modifier = Modifier.height(12.dp))

            OutlinedTextField(
                value = backendUrlInput,
                onValueChange = { backendUrlInput = it },
                label = { Text("Backend URL") },
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(modifier = Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(onClick = {
                    viewModel.updateSettings(settings.copy(backendUrl = backendUrlInput.trim().trimEnd('/')))
                    viewModel.checkServerHealth()
                }) {
                    Text("Save URL")
                }
                OutlinedButton(onClick = { viewModel.checkServerHealth() }) {
                    Text("Test Connection")
                }
            }
            Spacer(modifier = Modifier.height(6.dp))
            Text(healthText, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.secondary)

            HorizontalDivider(modifier = Modifier.padding(vertical = 14.dp))

            OutlinedTextField(
                value = locationInput,
                onValueChange = {
                    locationInput = it
                    viewModel.updateSettings(settings.copy(defaultLocation = it))
                },
                label = { Text("Default Download Folder") },
                modifier = Modifier.fillMaxWidth()
            )

            Spacer(modifier = Modifier.height(12.dp))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Dark Theme")
                Switch(
                    checked = settings.darkTheme,
                    onCheckedChange = { viewModel.updateSettings(settings.copy(darkTheme = it)) }
                )
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Automatic Filename")
                Switch(
                    checked = settings.autoFilename,
                    onCheckedChange = { viewModel.updateSettings(settings.copy(autoFilename = it)) }
                )
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Download Notifications")
                Switch(
                    checked = settings.notificationsEnabled,
                    onCheckedChange = { viewModel.updateSettings(settings.copy(notificationsEnabled = it)) }
                )
            }

            HorizontalDivider(modifier = Modifier.padding(vertical = 14.dp))
            Button(
                onClick = { viewModel.clearAllHistory() },
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)
            ) {
                Text("Clear Download History")
            }
            Spacer(modifier = Modifier.height(8.dp))
            Text("App Version: v1.0.0", style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace)
        }
    }
}

@Composable
private fun BotSetupGuideScreen(viewModel: MainViewModel) {
    val botStatus by viewModel.telegramStatus.collectAsState()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        GlassCard {
            Text("Telegram Bot Setup Guide", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = if (botStatus?.configured == true) {
                    "Connected bot: @${botStatus?.bot?.username ?: "configured"} (Strict Webhook Mode)"
                } else {
                    "Backend Telegram bot is not configured yet."
                },
                color = MaterialTheme.colorScheme.secondary
            )
            Spacer(modifier = Modifier.height(12.dp))
            Text("1. Open @BotFather in Telegram and create a bot with /newbot.")
            Text("2. Configure TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET on your backend server.")
            Text("3. Register your HTTPS webhook endpoint at /api/telegram/webhook with secret_token.")
            Text("4. Forward any file (up to 20 MB) to your bot, then refresh the Bot Inbox on Home.")
            Spacer(modifier = Modifier.height(12.dp))
            OutlinedButton(onClick = { viewModel.refreshTelegramStatus() }) {
                Text("Recheck Bot Status")
            }
        }
    }
}

@Composable
private fun HelpFaqScreen(viewModel: MainViewModel) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        GlassCard {
            Text("Help & FAQ", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(modifier = Modifier.height(10.dp))
            Text("Direct HTTPS Downloads", fontWeight = FontWeight.SemiBold)
            Text("Paste any valid HTTPS file link to inspect size, type, and stream via Android DownloadManager.")
            Spacer(modifier = Modifier.height(10.dp))
            Text("Telegram Post Links (t.me)", fontWeight = FontWeight.SemiBold)
            Text("Bots cannot retrieve arbitrary channel posts by URL alone. Forward accessible posts to your configured bot first.")
            Spacer(modifier = Modifier.height(10.dp))
            Text("Share from Telegram", fontWeight = FontWeight.SemiBold)
            Text("Use Telegram’s Share menu and pick TG Downloader Pro to analyze links automatically.")
            Spacer(modifier = Modifier.height(12.dp))
            Button(onClick = { viewModel.navigate(AppRoute.Home) }) {
                Text("Back to Dashboard")
            }
        }
    }
}

@Composable
private fun ErrorScreen(viewModel: MainViewModel) {
    val err by viewModel.errorState.collectAsState()
    val state = err ?: return

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        GlassCard {
            Text(state.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(modifier = Modifier.height(4.dp))
            Text("Code: ${state.code}", fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
            Spacer(modifier = Modifier.height(12.dp))
            Text(state.message)
            Spacer(modifier = Modifier.height(10.dp))
            state.guidance.forEach { tip ->
                Text("• $tip", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(modifier = Modifier.height(18.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(onClick = { viewModel.navigate(AppRoute.Home) }) {
                    Text("Home")
                }
                if (state.showBotGuideCta) {
                    OutlinedButton(onClick = { viewModel.navigate(AppRoute.BotGuide) }) {
                        Text("Bot Setup")
                    }
                }
                Button(onClick = { viewModel.retryLastInput() }) {
                    Text("Retry")
                }
            }
        }
    }
}
