import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 푸시 알림(FCM): Firebase 콘솔에서 받은 app/google-services.json 이 있을 때만 켠다 (없으면 푸시 없이 빌드된다)
if (file("google-services.json").exists()) apply(plugin = "com.google.gms.google-services")

// 업로드 키 (aos/keystore.properties, 레포에 넣지 않는다). 없으면 release 는 서명 없이 만들어진다
val keystore = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

// 자리표시 값: 출시 전에 실제 도메인으로 바꾼다
val startUrl = "https://app.thebesir-lite.com"
val hosts = "app.thebesir-lite.com"
// 개발 빌드만: ./gradlew installDebug -PliteStartUrl=http://10.0.2.2:16000 (에뮬레이터에서 맥의 localhost)
val devStartUrl = providers.gradleProperty("liteStartUrl").orNull

android {
    namespace = "kr.thebesir.lite"
    compileSdk = 36

    defaultConfig {
        // 자리표시 값: 출시 전에 실제 applicationId 로 바꾼다 (Play 에 한 번 올리면 못 바꾼다)
        applicationId = "kr.thebesir.lite"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
        resValue("string", "app_name", "더비서 라이트")
        buildConfigField("String", "START_URL", "\"$startUrl\"")
        buildConfigField("String", "HOSTS", "\"$hosts\"")
    }

    signingConfigs {
        if (keystore.isNotEmpty()) {
            create("release") {
                storeFile = rootProject.file(keystore.getProperty("storeFile"))
                storePassword = keystore.getProperty("storePassword")
                keyAlias = keystore.getProperty("keyAlias")
                keyPassword = keystore.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            if (devStartUrl != null) buildConfigField("String", "START_URL", "\"$devStartUrl\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    // app-bridge/bridge.js 를 iOS 와 같이 쓴다
    sourceSets["main"].assets.srcDir("../../app-bridge")

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.11.0")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.browser:browser:1.9.0")
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging")
}
