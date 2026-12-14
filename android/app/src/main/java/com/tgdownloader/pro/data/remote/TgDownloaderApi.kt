package com.tgdownloader.pro.data.remote

import com.tgdownloader.pro.data.model.ApiEnvelope
import com.tgdownloader.pro.data.model.DownloadJob
import com.tgdownloader.pro.data.model.HealthData
import com.tgdownloader.pro.data.model.ResolveData
import com.tgdownloader.pro.data.model.ResolveRequest
import com.tgdownloader.pro.data.model.StartRequest
import com.tgdownloader.pro.data.model.TelegramStatusData
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import java.util.concurrent.TimeUnit

interface TgDownloaderApi {
    @GET("api/health")
    suspend fun getHealth(): Response<HealthData>

    @POST("api/download/resolve")
    suspend fun resolveLink(@Body body: ResolveRequest): Response<ApiEnvelope<ResolveData>>

    @POST("api/download/start")
    suspend fun startDownload(@Body body: StartRequest): Response<ApiEnvelope<DownloadJob>>

    @GET("api/download/{id}")
    suspend fun getDownloadStatus(@Path("id") id: String): Response<ApiEnvelope<DownloadJob>>

    @DELETE("api/download/{id}")
    suspend fun cancelDownload(@Path("id") id: String): Response<ApiEnvelope<DownloadJob>>

    @GET("api/telegram/status")
    suspend fun getTelegramStatus(): Response<ApiEnvelope<TelegramStatusData>>
}

object ApiClientFactory {
    fun create(baseUrl: String): TgDownloaderApi {
        val normalized = baseUrl.trim().trimEnd('/') + "/"
        val logging = HttpLoggingInterceptor().apply {
            level = HttpLoggingInterceptor.Level.BASIC
        }
        val client = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .addInterceptor(logging)
            .build()

        return Retrofit.Builder()
            .baseUrl(normalized)
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(TgDownloaderApi::class.java)
    }
}
