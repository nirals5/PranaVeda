import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// The PranaVeda API the app talks to. The emulator reaches the Mac's dev
// server (npm run dev, port 3000) at 10.0.2.2. For a phone on the same Wi-Fi,
// put the Mac's network name in local.properties (not committed):
//   pv.apiBaseUrl=http://Your-Mac.local:3000
val localProperties = Properties().apply {
    rootProject.file("local.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
}
val apiBaseUrl: String = localProperties.getProperty("pv.apiBaseUrl") ?: "http://10.0.2.2:3000"

// Google sign-in. Android's Credential Manager issues ID tokens for the WEB
// OAuth client (the server accepts it as VITE_GOOGLE_CLIENT_ID), so that is the
// id the app asks for. Google recognises the app itself through the separate
// Android OAuth client (package com.pranaveda.app + the signing key's SHA-1),
// which is not referenced here. Client ids are public, not secrets.
val googleWebClientId: String = localProperties.getProperty("pv.googleWebClientId")
    ?: "163737232285-a82gbd3vfmlmles1v6cnlnn5ub21vld1.apps.googleusercontent.com"

// Push nudges from the server (KAN-31): the Firebase project's Android app,
// copied from its google-services.json into local.properties (not committed):
//   pv.fcmApiKey, pv.fcmAppId, pv.fcmProjectId, pv.fcmSenderId
// Without them the app builds as before and plans its own free-time reminders.
fun fcm(name: String) = localProperties.getProperty("pv.$name") ?: ""

// Release signing for Google Play: the upload key, kept outside the project,
// described by keystore.properties (not committed; see README "Release build").
// Without that file a release build is left unsigned and cannot be uploaded.
val keystoreProperties = Properties().apply {
    rootProject.file("keystore.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
}

// Each upload to Google Play needs a higher versionCode:
//   ./gradlew bundleRelease -Ppv.versionCode=2 -Ppv.versionName=0.1.1
val versionCodeOverride = (findProperty("pv.versionCode") as String?)?.toInt()
val versionNameOverride = findProperty("pv.versionName") as String?

android {
    namespace = "com.pranaveda.app"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "com.pranaveda.app"
        minSdk = 26
        targetSdk = 37
        versionCode = versionCodeOverride ?: 1
        versionName = versionNameOverride ?: "0.1.0"
        buildConfigField("String", "PV_API_BASE_URL", "\"$apiBaseUrl\"")
        buildConfigField("String", "PV_GOOGLE_WEB_CLIENT_ID", "\"$googleWebClientId\"")
        buildConfigField("String", "PV_FCM_API_KEY", "\"${fcm("fcmApiKey")}\"")
        buildConfigField("String", "PV_FCM_APP_ID", "\"${fcm("fcmAppId")}\"")
        buildConfigField("String", "PV_FCM_PROJECT_ID", "\"${fcm("fcmProjectId")}\"")
        buildConfigField("String", "PV_FCM_SENDER_ID", "\"${fcm("fcmSenderId")}\"")
    }

    signingConfigs {
        if (keystoreProperties.containsKey("storeFile")) {
            create("upload") {
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        // The store build: production, signed with the upload key. Google Play
        // re-signs it with the app signing key it keeps (Play App Signing).
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("upload")
            buildConfigField("String", "PV_API_BASE_URL", "\"https://pranaveda.app\"")
        }
        // The app on production, for your own phones: signed with the debug key
        // like a development build, so it installs over one and Google sign-in
        // recognises it. Not the store build, which needs its own key.
        create("production") {
            initWith(getByName("debug"))
            matchingFallbacks += "debug"
            buildConfigField("String", "PV_API_BASE_URL", "\"https://pranaveda.app\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    // JVM unit tests: Android framework calls return defaults instead of
    // throwing, so a stand-in Context can be passed where one is required.
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.foundation)
    implementation(libs.compose.material3)
    implementation(libs.compose.ui.tooling.preview)
    debugImplementation(libs.compose.ui.tooling)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    // Free-time reminders: a check every 15 minutes, with no server.
    implementation(libs.androidx.work.runtime)
    // Arrival reminders: geofences, so arrivals are noticed with the app closed.
    implementation(libs.play.services.location)
    implementation(libs.androidx.credentials)
    // Stripe's checkout page in a Custom Tab, where Google Pay works (KAN-57).
    implementation(libs.androidx.browser)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)
    // Home-screen widgets.
    implementation(libs.androidx.glance.appwidget)
    implementation(libs.androidx.glance.material3)
    // Recovery & Trends: sleep and heart readings from Health Connect, on the phone.
    implementation(libs.androidx.health.connect)
    // Free-time nudges sent by the server (KAN-31).
    implementation(libs.firebase.messaging)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}
