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

// 사장님 웹 주소 (Vercel the-besir-lite-app)
val startUrl = "https://lite.the-besir.com"
val hosts = "lite.the-besir.com"
// 개발 빌드만: ./gradlew installDebug -PliteStartUrl=http://10.0.2.2:16000 (에뮬레이터에서 맥의 localhost)
val devStartUrl = providers.gradleProperty("liteStartUrl").orNull
// 카카오 디벨로퍼스 › 앱 키 › 네이티브 앱 키 (비밀이 아니다. 앱에 들어간다). 비어 있으면 카카오 로그인은 웹 화면으로 한다
val kakaoKey = "3e2efbe6ab750035e00ac5cbdbd99021"

android {
    namespace = "kr.thebesir.lite"
    compileSdk = 36

    defaultConfig {
        // Play 에 한 번 올리면 못 바꾼다
        applicationId = "kr.thebesir.lite"
        minSdk = 26
        targetSdk = 36
        versionCode = 3
        versionName = "1.0.2"
        resValue("string", "app_name", "더비서 라이트")
        buildConfigField("String", "START_URL", "\"$startUrl\"")
        buildConfigField("String", "HOSTS", "\"$hosts\"")
        buildConfigField("String", "KAKAO_KEY", "\"$kakaoKey\"")
        // 카카오톡 로그인에서 돌아오는 주소 kakao{키}://oauth (키가 없으면 쓰이지 않는 이름)
        manifestPlaceholders["kakaoScheme"] = if (kakaoKey.isEmpty()) "kakao-none" else "kakao$kakaoKey"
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
    implementation("com.kakao.sdk:v2-user:2.26.0")
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging")
}
