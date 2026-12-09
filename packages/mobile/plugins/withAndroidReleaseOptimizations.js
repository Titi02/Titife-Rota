/**
 * Android Release & Preview Size Optimisation Config Plugin (BUG-040 / INT-7).
 *
 * Applies safe, PRD-compliant Android release optimisations with zero extra npm dependencies:
 * 1. Restricts native ABIs to physical ARM devices (`arm64-v8a,armeabi-v7a`), excluding
 *    emulator-only `x86` and `x86_64` libraries.
 * 2. Enables R8 code minification (`android.enableMinifyInReleaseBuilds=true`),
 *    resource shrinking (`android.enableShrinkResourcesInReleaseBuilds=true`),
 *    and AAPT2 PNG crunching (`android.enablePngCrunchInReleaseBuilds=true`).
 * 3. Enables compressed native library packaging (`expo.useLegacyPackaging=true`)
 *    for significantly smaller standalone APK downloads.
 * 4. Appends verified ProGuard/R8 keep rules for `react-native-nitro-modules`,
 *    `react-native-nitro-google-signin`, Android Credential Manager JNI bindings, and
 *    Expo autolinking / deep-link lifecycle listeners (`ExpoModulesPackageList`,
 *    `expo.modules.linking.**`, `ReactActivityLifecycleListener`).
 */

const fs = require('node:fs');
const path = require('node:path');

const ANDROID_RELEASE_GRADLE_PROPERTIES = {
  reactNativeArchitectures: 'arm64-v8a,armeabi-v7a',
  'android.enableMinifyInReleaseBuilds': 'true',
  'android.enableShrinkResourcesInReleaseBuilds': 'true',
  'android.enablePngCrunchInReleaseBuilds': 'true',
  'expo.useLegacyPackaging': 'true',
};

const PROGUARD_MARKER = '# Rota R8/ProGuard keep rules (Nitro Modules & Credential Manager)';

const ROTA_PROGUARD_RULES = [
  '',
  PROGUARD_MARKER,
  '-keep class com.margelo.nitro.** { *; }',
  '-keep class com.nitrogooglesignin.** { *; }',
  '-keep class * extends com.margelo.nitro.core.HybridObject { *; }',
  '-keep class * implements com.margelo.nitro.HybridObject { *; }',
  '-keep class com.facebook.jni.** { *; }',
  '-keep class com.google.android.libraries.identity.googleid.** { *; }',
  '-keep class androidx.credentials.** { *; }',
  '-keep class expo.modules.ExpoModulesPackageList { *; }',
  '-keep class expo.modules.linking.** { *; }',
  '-keep class * implements expo.modules.core.interfaces.ReactActivityLifecycleListener { *; }',
  '-dontwarn com.margelo.nitro.**',
  '',
].join('\n');

function upsertGradleProperty(properties, key, value) {
  const existing = properties.find((item) => item.type === 'property' && item.key === key);
  if (existing) {
    existing.value = value;
  } else {
    properties.push({ type: 'property', key, value });
  }
}

function appendProguardRulesIdempotent(existingContent) {
  if (existingContent.includes(PROGUARD_MARKER)) {
    return existingContent;
  }
  const normalized = existingContent.endsWith('\n') ? existingContent : `${existingContent}\n`;
  return `${normalized}${ROTA_PROGUARD_RULES}`;
}

function withAndroidReleaseOptimizations(config) {
  const { withGradleProperties, withDangerousMod } = require('expo/config-plugins');

  config = withGradleProperties(config, (modConfig) => {
    for (const [key, value] of Object.entries(ANDROID_RELEASE_GRADLE_PROPERTIES)) {
      upsertGradleProperty(modConfig.modResults, key, value);
    }
    return modConfig;
  });

  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const proguardPath = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'proguard-rules.pro'
      );
      const existing = fs.existsSync(proguardPath)
        ? fs.readFileSync(proguardPath, 'utf8')
        : '';
      const updated = appendProguardRulesIdempotent(existing);
      if (updated !== existing) {
        fs.mkdirSync(path.dirname(proguardPath), { recursive: true });
        fs.writeFileSync(proguardPath, updated, 'utf8');
      }
      return modConfig;
    },
  ]);

  return config;
}

withAndroidReleaseOptimizations.ANDROID_RELEASE_GRADLE_PROPERTIES = ANDROID_RELEASE_GRADLE_PROPERTIES;
withAndroidReleaseOptimizations.ROTA_PROGUARD_RULES = ROTA_PROGUARD_RULES;
withAndroidReleaseOptimizations.appendProguardRulesIdempotent = appendProguardRulesIdempotent;
withAndroidReleaseOptimizations.upsertGradleProperty = upsertGradleProperty;

module.exports = withAndroidReleaseOptimizations;
