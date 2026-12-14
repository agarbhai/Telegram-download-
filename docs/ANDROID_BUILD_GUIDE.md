# Android APK Build Instructions

The `android/` folder contains a complete native Kotlin + Jetpack Compose (Material 3) Android Studio project targeting **minSdk 26** (Android 8.0) and **compileSdk 35**.

## 1. Configure Default Backend URL
Open `android/app/build.gradle.kts` and update `DEFAULT_BACKEND_URL` to your deployed HTTPS backend URL:

```kotlin
buildConfigField("String", "DEFAULT_BACKEND_URL", "\"https://your-backend-domain.example.com\"")
```
Users can also change the Backend URL at runtime inside the app's **Settings** screen.

## 2. Open in Android Studio
1. Launch **Android Studio** (Ladybug 2024.2+ or newer).
2. Choose **File -> Open** and select the `android/` directory.
3. Let Gradle sync all Compose, Material 3, Retrofit, and OkHttp dependencies.

## 3. Build Debug APK
From Android Studio (**Build -> Build Bundle(s) / APK(s) -> Build APK(s)**) or via CLI inside `android/`:
```bash
./gradlew assembleDebug
```
Output location: `android/app/build/outputs/apk/debug/app-debug.apk`

## 4. Build Release APK
1. Generate a signing keystore if you do not have one:
   ```bash
   keytool -genkey -v -keystore tgdownloader-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias tgdownloader
   ```
2. Configure signing in **Build -> Generate Signed Bundle / APK** in Android Studio, or add a `signingConfigs` block to `android/app/build.gradle.kts` reading credentials from environment variables or `local.properties` (never commit keystores or passwords).
3. Run:
   ```bash
   ./gradlew assembleRelease
   ```
Output location: `android/app/build/outputs/apk/release/app-release.apk`
