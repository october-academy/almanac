// SPDX-License-Identifier: MIT
plugins {
    id("com.android.library") version "8.5.0"
    id("org.jetbrains.kotlin.android") version "2.0.0"
}

android {
    namespace = "com.octoberacademy.almanac"
    compileSdk = 34

    defaultConfig {
        minSdk = 21
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // Play Install Referrer — carries click_id/UTM into the app on Play installs.
    implementation("com.android.installreferrer:installreferrer:2.2")
    // posthog-android (MIT) — identity + analytics backbone Almanac wraps.
    implementation("com.posthog:posthog-android:3.+")

    testImplementation("junit:junit:4.13.2")
    // Real org.json on the unit-test classpath (Android's bundled one is a stub).
    testImplementation("org.json:json:20240303")
}

// The pure logic (ClickId, InstallReferrerParser, IdentifyEvent, Almanac facade) is
// unit-tested on the JVM; Install Referrer / SharedPreferences / HTTP / posthog
// plumbing requires the Android toolchain.

