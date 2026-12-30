import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// One Kotlin Multiplatform module for both apps:
// - src/commonMain: the whole app (screens, content, progress, audio logic);
// - src/androidMain: the Android app (MainActivity, Application, audio, storage), manifest and res;
// - src/wasmJsMain: the web app (Kotlin/Wasm), with resources/index.html;
// - src/main/assets: the bundled content, used by both (the web build copies it);
// - src/androidUnitTest: the JVM unit tests (testDebugUnitTest).
plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

kotlin {
    androidTarget {
        compilerOptions {
            jvmTarget.set(JvmTarget.JVM_17)
        }
    }

    @OptIn(ExperimentalWasmDsl::class)
    wasmJs {
        browser {
            commonWebpackConfig {
                outputFileName = "composeApp.js"
            }
        }
        binaries.executable()
    }

    sourceSets {
        commonMain.dependencies {
            implementation(libs.compose.runtime)
            implementation(libs.compose.foundation)
            implementation(libs.compose.ui)
            implementation(libs.compose.material3)
            implementation(libs.compose.material.icons.core)
            implementation(libs.lifecycle.viewmodel.compose)
            implementation(libs.navigation.compose)
            implementation(libs.savedstate)
            implementation(libs.kotlinx.serialization.json)
            implementation(libs.kotlinx.coroutines.core)
        }
        androidMain.dependencies {
            implementation(libs.androidx.core.ktx)
            implementation(libs.androidx.activity.compose)
            implementation(libs.androidx.lifecycle.runtime.ktx)
            implementation(libs.androidx.datastore.preferences)
            implementation(libs.kotlinx.coroutines.android)
        }
        androidUnitTest.dependencies {
            implementation(libs.junit)
        }
    }
}

// Release signing comes from GitHub Actions secrets (see README). Without them the release
// build is signed with the debug key so it still installs (but cannot update a properly signed one).
val keystoreFile: String? = System.getenv("KEYSTORE_FILE")

android {
    namespace = "io.github.jmazyar.learnchinese"
    compileSdk = 35

    // The Android parts live in src/androidMain; the bundled content stays in src/main/assets,
    // where tools/build_content.py, the tests and the workflow expect it.
    sourceSets["main"].apply {
        manifest.srcFile("src/androidMain/AndroidManifest.xml")
        res.setSrcDirs(listOf("src/androidMain/res"))
        assets.setSrcDirs(listOf("src/main/assets"))
    }

    defaultConfig {
        applicationId = "io.github.jmazyar.learnchinese"
        minSdk = 26
        targetSdk = 35
        // There is one version of the app, always updated in place: no version numbers.
        // The code stays fixed at 1000 because old releases used the run number (up to ~25) and
        // Android refuses to install a lower version code over an installed app.
        versionCode = 1000
        versionName = "1"

        ndk {
            abiFilters += "arm64-v8a"
        }
    }

    signingConfigs {
        if (keystoreFile != null) {
            create("release") {
                storeFile = file(keystoreFile)
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                keyAlias = System.getenv("KEY_ALIAS")
                keyPassword = System.getenv("KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName(if (keystoreFile != null) "release" else "debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = false
    }

    androidResources {
        // Audio is played straight from the APK with openFd(), which needs it uncompressed.
        noCompress += listOf("opus", "ogg", "mp3")
        // generated/fonts/ holds the fonts of the web app (build_content.py --web-fonts, ~10 MB);
        // the Android app uses the system fonts, so keep them out of the APK. aapt's default
        // patterns are repeated because setting any pattern replaces them.
        ignoreAssetsPatterns += listOf(
            "!.svn", "!.git", "!.ds_store", "!*.scc", ".*", "<dir>_*", "!CVS", "!thumbs.db", "!picasa.ini", "!*~",
            "<dir>fonts",
        )
    }

    packaging {
        resources {
            // Licence texts and tooling metadata of libraries; nothing reads them at runtime.
            excludes += listOf("/META-INF/{AL2.0,LGPL2.1}", "DebugProbesKt.bin", "kotlin-tooling-metadata.json")
        }
    }

    // The APK is published on GitHub, not Google Play: skip the encrypted dependency report
    // that only Play can read.
    dependenciesInfo {
        includeInApk = false
    }

    lint {
        abortOnError = true
        // Lint runs in the test job (lintDebug); the release job does not repeat it.
        checkReleaseBuilds = false
        // Dependency upgrades are done by hand (no Dependabot), so skip the "newer version" nags.
        disable += listOf("GradleDependency", "AndroidGradlePluginVersion", "NewerVersionAvailable")
        // Compose's produceState check can miss `value = ...` (false positives with K2 lint, here in
        // shared commonMain code); every produceState block in the app assigns its value.
        disable += "ProduceStateDoesNotAssignValue"
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    debugImplementation(libs.androidx.compose.ui.tooling)
}
