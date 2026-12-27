plugins {
    id("com.android.application") version "8.13.2"
    id("org.jetbrains.kotlin.android") version "2.3.10"
    id("org.jetbrains.kotlin.plugin.compose") version "2.3.10"
    id("org.jetbrains.kotlin.plugin.serialization") version "2.3.10"
}

android {
    namespace = "dev.wengu"
    compileSdk = 36
    defaultConfig {
        applicationId = "dev.wengu.android"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    buildTypes {
        debug { applicationIdSuffix = ".debug" }
    }
    buildFeatures { compose = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { jvmToolchain(17) }

dependencies {
    val compose = platform("androidx.compose:compose-bom:2025.04.01")
    implementation(compose)
    implementation("io.github.dokar3:quickjs-kt:1.0.3")
    implementation("androidx.sqlite:sqlite-bundled:2.5.2")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.8.1")

    testImplementation("junit:junit:4.13.2")
    androidTestImplementation(compose)
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
}

val mobileAssets = layout.buildDirectory.dir("generated/mobileAssets")
val bundleEngine by tasks.registering(Exec::class) {
    val root = rootProject.projectDir.resolve("../..")
    workingDir(root)
    inputs.files(fileTree(root.resolve("apps/web/src")), fileTree(root.resolve("packages/runtime/src")),
        fileTree(root.resolve("packages/core/src")), fileTree(root.resolve("packages/anki/src")),
        root.resolve("packages/core/scripts/mobile.mjs"), root.resolve("pnpm-lock.yaml"))
    outputs.dir(mobileAssets)
    commandLine("node", "packages/core/scripts/mobile.mjs", mobileAssets.get().asFile.absolutePath)
}
android.sourceSets.getByName("main").assets.srcDir(mobileAssets)
tasks.named("preBuild").configure { dependsOn(bundleEngine) }

// Exercise the same package shipped by Web, only in the instrumentation APK.
val artifactFixtures by tasks.registering(Sync::class) {
    from(rootProject.file("../web/public/starter-10.wgpkg"))
    into(layout.buildDirectory.dir("generated/artifactFixtures"))
}
android.sourceSets.getByName("androidTest").assets.srcDir(layout.buildDirectory.dir("generated/artifactFixtures"))
tasks.matching { it.name == "mergeDebugAndroidTestAssets" }.configureEach { dependsOn(artifactFixtures) }
