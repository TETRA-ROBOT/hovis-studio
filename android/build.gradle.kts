// AGP 9 compiles Kotlin itself (built-in Kotlin); the Kotlin plugins below pin the Kotlin version
// and add the Compose compiler (app) and plain-JVM Kotlin (protocol).
plugins {
    id("com.android.application") version "9.3.2" apply false
    id("org.jetbrains.kotlin.jvm") version "2.4.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.4.21" apply false
}
