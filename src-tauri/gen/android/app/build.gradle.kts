import groovy.json.JsonSlurper
import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

// Direct Gradle builds can otherwise reuse a stale, untracked tauri.properties.
val tauriConfig = JsonSlurper().parse(rootProject.file("../../tauri.conf.json")) as Map<*, *>
val androidConfig = (tauriConfig["bundle"] as Map<*, *>)["android"] as Map<*, *>

val releaseKeystoreProperties = Properties().apply {
    val propFile = rootProject.file("keystore.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}
val releaseStoreFileProp = releaseKeystoreProperties.getProperty("storeFile")?.trim().orEmpty()
val releaseStorePasswordProp = releaseKeystoreProperties.getProperty("storePassword").orEmpty()
val releaseKeyAliasProp = releaseKeystoreProperties.getProperty("keyAlias")?.trim().orEmpty()
val releaseKeyPasswordProp = releaseKeystoreProperties.getProperty("keyPassword").orEmpty()
val hasCustomReleaseKeystore =
    releaseStoreFileProp.isNotEmpty() &&
        releaseStorePasswordProp.isNotEmpty() &&
        releaseKeyAliasProp.isNotEmpty() &&
        releaseKeyPasswordProp.isNotEmpty() &&
        rootProject.file(releaseStoreFileProp).isFile

android {
    compileSdk = 36
    namespace = "app.anesthesiastudyhub.rs"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "app.anesthesiastudyhub.rs"
        minSdk = 26
        targetSdk = 36
        versionCode = androidConfig["versionCode"] as Int
        versionName = tauriConfig["version"] as String
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            signingConfig = if (hasCustomReleaseKeystore) {
                signingConfigs.create("release") {
                    storeFile = rootProject.file(releaseStoreFileProp)
                    storePassword = releaseStorePasswordProp
                    keyAlias = releaseKeyAliasProp
                    keyPassword = releaseKeyPasswordProp
                }
            } else {
                signingConfigs.getByName("debug")
            }
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
