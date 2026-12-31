plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// One version for the whole of HOVIS Studio: the "version" in ../package.json.
// versionCode has to grow with every release; the separate HOVIS app ended at 1.2.1 with code 5.
val studioVersion: String = Regex("\"version\"\\s*:\\s*\"(\\d+\\.\\d+\\.\\d+)\"")
    .find(rootDir.resolve("../package.json").readText())?.groupValues?.get(1)
    ?: error("No x.y.z version in package.json")
val studioVersionCode: Int = studioVersion.split('.').map(String::toInt).let { (major, minor, patch) ->
    major * 10_000 + minor * 100 + patch
}

// Release signing key, from the environment (CI sets these from repository secrets).
// Every release must use the same key, the one the HOVIS app was signed with since 1.2.1,
// or Android refuses to install the update over the old app.
val releaseKeystore: File? = System.getenv("HOVIS_KEYSTORE")?.let(::file)?.takeIf { it.isFile }

android {
    namespace = "io.github.tetrarobot.hovis"
    compileSdk = 37

    defaultConfig {
        // The id of the former HOVIS app, so this installs over it and keeps its settings and maps.
        applicationId = "io.github.tetrarobot.hovis"
        minSdk = 24
        targetSdk = 36
        versionCode = studioVersionCode
        versionName = studioVersion
    }

    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = releaseKeystore
                storePassword = System.getenv("HOVIS_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("HOVIS_KEY_ALIAS")
                keyPassword = System.getenv("HOVIS_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Without the release key (a local build) the APK is signed with the debug key so it still installs.
            signingConfig = signingConfigs.getByName(if (releaseKeystore != null) "release" else "debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
    }
}

/** Packs the desktop app's page and services (../../src) into the assets, see scripts/android-bundle.js. */
abstract class BundleStudio : DefaultTask() {
    @get:Inject abstract val processes: ExecOperations
    @get:Internal abstract val studio: DirectoryProperty
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) abstract val sources: ConfigurableFileCollection
    @get:OutputDirectory abstract val output: DirectoryProperty

    @TaskAction
    fun pack() {
        check(studio.file("node_modules/three").get().asFile.isDirectory) { "Run npm ci in the hovis-studio folder first" }
        val target = output.dir("studio").get().asFile
        processes.exec {
            workingDir = studio.get().asFile
            commandLine("node", "scripts/android-bundle.js", target.path)
        }
    }
}

val bundleStudio = tasks.register<BundleStudio>("bundleStudio") {
    val root = rootDir.resolve("..")
    studio.set(root)
    sources.from(root.resolve("src"), root.resolve("scripts/android-bundle.js"), root.resolve("package-lock.json"))
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(bundleStudio, BundleStudio::output)
    }
}

dependencies {
    implementation(project(":protocol"))

    implementation(platform("androidx.compose:compose-bom:2026.09.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
    implementation("androidx.core:core-ktx:1.19.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("com.github.mik3y:usb-serial-for-android:3.12.0")

    testImplementation("junit:junit:4.13.2")
}
