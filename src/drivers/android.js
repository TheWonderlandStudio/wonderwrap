import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { generateAndroidIcons } from '../assets.js';
import { TOOL_VERSIONS } from '../constants.js';
import { BuildError } from '../errors.js';
import { createSilentLogger } from '../logger.js';
import { isLight } from '../util/color.js';
import { runCommand, tail } from '../util/exec.js';
import {
  copyDir,
  emptyDir,
  ensureDir,
  escapeGradle,
  escapeProperties,
  escapeXml,
  pathExists,
  toPosix,
  writeFileEnsure,
} from '../util/fs.js';
import {
  findArtifactsByExtension,
  publishArtifact,
  runHint,
  supportFor,
  writeBuildLog,
} from './shared.js';

const HOSTS = ['win32', 'darwin', 'linux'];

export const androidDriver = {
  id: 'android',
  label: 'Android',
  support(platform) {
    return supportFor(HOSTS, platform, 'Android');
  },
  tools({ config }) {
    return [
      { id: 'jdk' },
      {
        id: 'android-sdk',
        options: { compileSdk: config.android.compileSdk, buildToolsVersion: config.android.buildToolsVersion },
      },
      { id: 'gradle' },
    ];
  },
  async build(ctx) {
    return buildAndroid(ctx);
  },
};

function sanitizeDname(value) {
  return String(value || 'WonderWrap').replace(/[,="\\<>#;+]/g, ' ').replace(/\s+/g, ' ').trim() || 'WonderWrap';
}

/** Write keystore.properties, generating a local upload key on first use if needed. */
export async function prepareAndroidSigning({
  config,
  projectDir,
  jdkHome,
  env = process.env,
  runner = runCommand,
  logger = createSilentLogger(),
  platform = process.platform,
}) {
  const propertiesFile = path.join(projectDir, 'keystore.properties');
  const signing = config.android.signing;
  let values;

  if (signing) {
    if (!(await pathExists(signing.keystore))) {
      throw new BuildError(`Android signing keystore was not found: ${signing.keystore}`, {
        hint: 'Check "android.signing.keystore" in your WonderWrap config.',
      });
    }
    const storePassword = signing.storePassword ?? env[signing.storePasswordEnv];
    if (!storePassword) {
      throw new BuildError('The Android keystore password is missing.', {
        hint: `Set the ${signing.storePasswordEnv} environment variable (or use android.signing.storePassword).`,
      });
    }
    const keyPassword =
      signing.keyPassword ?? (signing.keyPasswordEnv ? env[signing.keyPasswordEnv] : storePassword);
    if (!keyPassword) {
      throw new BuildError('The Android key password is missing.', {
        hint: `Set the ${signing.keyPasswordEnv} environment variable (or use android.signing.keyPassword).`,
      });
    }
    values = {
      storeFile: toPosix(signing.keystore),
      storePassword,
      keyAlias: signing.keyAlias,
      keyPassword,
    };
  } else {
    const keysDir = path.join(config.workDir, 'keys');
    const keystoreFile = path.join(keysDir, 'android-release.jks');
    const passwordFile = path.join(keysDir, 'android-release.password');
    await ensureDir(keysDir);

    if (!(await pathExists(keystoreFile))) {
      if (!jdkHome) throw new BuildError('A JDK is required to create the local Android signing key.');
      const keytool = path.join(jdkHome, 'bin', platform === 'win32' ? 'keytool.exe' : 'keytool');
      const password = crypto.randomBytes(24).toString('base64url');
      const dname = `CN=${sanitizeDname(config.name)}, OU=WonderWrap, O=${sanitizeDname(config.author)}, C=US`;
      const result = await runner(
        keytool,
        [
          '-genkeypair',
          '-v',
          '-keystore',
          keystoreFile,
          '-storepass',
          password,
          '-keypass',
          password,
          '-alias',
          'wonderwrap',
          '-keyalg',
          'RSA',
          '-keysize',
          '2048',
          '-validity',
          '10000',
          '-dname',
          dname,
        ],
        { env, logger },
      );
      if (!result.ok) {
        throw new BuildError('Could not create a local Android signing key with keytool.', {
          hint: tail(`${result.stderr}\n${result.stdout}`, 15) || 'Make sure a full JDK 17+ is installed.',
        });
      }
      await fsp.writeFile(passwordFile, password, { mode: 0o600 });
      await fsp.chmod(passwordFile, 0o600).catch(() => {});
      logger.info('  Created local Android signing key (.wonderwrap/keys/android-release.jks).');
    }

    if (!(await pathExists(passwordFile))) {
      throw new BuildError('Found .wonderwrap/keys/android-release.jks but its password file is missing.', {
        hint: 'Restore android-release.password, delete the keystore to generate a new one, or configure android.signing.',
      });
    }
    const password = (await fsp.readFile(passwordFile, 'utf8')).trim();
    values = {
      storeFile: '../keys/android-release.jks',
      storePassword: password,
      keyAlias: 'wonderwrap',
      keyPassword: password,
    };
  }

  const body = [
    `storeFile=${escapeProperties(values.storeFile)}`,
    `storePassword=${escapeProperties(values.storePassword)}`,
    `keyAlias=${escapeProperties(values.keyAlias)}`,
    `keyPassword=${escapeProperties(values.keyPassword)}`,
    '',
  ].join('\n');
  await writeFileEnsure(propertiesFile, body);
  await fsp.chmod(propertiesFile, 0o600).catch(() => {});
  return propertiesFile;
}

/** Generate the complete native Android Gradle project and web assets. */
export async function generateAndroidProject({
  config,
  formats,
  web,
  jdkHome = null,
  env = process.env,
  logger = createSilentLogger(),
  runner = runCommand,
  configureSigning = true,
  platform = process.platform,
}) {
  const projectDir = path.join(config.workDir, 'android');
  const appDir = path.join(projectDir, 'app');
  const mainDir = path.join(appDir, 'src', 'main');
  const resDir = path.join(mainDir, 'res');
  const javaDir = path.join(mainDir, 'java');
  const assetsWww = path.join(mainDir, 'assets', 'www');

  await ensureDir(projectDir);
  await emptyDir(resDir);
  await emptyDir(javaDir);
  await emptyDir(assetsWww);

  const local = web.mode === 'dist';
  if (local) await copyDir(web.dir, assetsWww);

  const a = config.android;
  const packagePath = config.packageId.split('.');
  const javaPackage = packagePath.join('.');
  const javaFile = path.join(javaDir, ...packagePath, 'MainActivity.java');
  const remoteUrl = local ? '' : config.web.url;
  const cleartext = !local && config.web.url.startsWith('http://');
  const orientationAttr =
    config.orientation === 'portrait'
      ? '\n            android:screenOrientation="portrait"'
      : config.orientation === 'landscape'
        ? '\n            android:screenOrientation="landscape"'
        : '';
  const permissionsXml = a.permissions
    .map((permission) => `    <uses-permission android:name="${escapeXml(permission)}"/>`)
    .join('\n');
  const statusBarLight = isLight(config.theme.primary) ? 'true' : 'false';
  const splashLight = isLight(config.splash.backgroundColor) ? 'true' : 'false';
  const primary = config.theme.primary;
  const background = config.theme.background;
  const splashBackground = config.splash.backgroundColor;

  const writes = [];

  writes.push(
    writeFileEnsure(
      path.join(projectDir, 'settings.gradle'),
      `import org.gradle.api.initialization.resolve.RepositoriesMode

pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = 'wonderwrap-app'
include ':app'
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(projectDir, 'build.gradle'),
      `plugins {
    id 'com.android.application' version '${TOOL_VERSIONS.agp}' apply false
}
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(projectDir, 'gradle.properties'),
      `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
org.gradle.parallel=true
org.gradle.caching=true
android.useAndroidX=false
android.nonTransitiveRClass=true
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(appDir, 'proguard-rules.pro'),
      `# Keep source information readable in crash reports while shrinking code size.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(appDir, 'build.gradle'),
      `plugins {
    id 'com.android.application'
}

def keystoreProperties = new Properties()
def keystorePropertiesFile = rootProject.file('keystore.properties')
if (keystorePropertiesFile.exists()) {
    keystorePropertiesFile.withInputStream { keystoreProperties.load(it) }
}

android {
    namespace '${escapeGradle(config.packageId)}'
    compileSdk ${a.compileSdk}

    defaultConfig {
        applicationId '${escapeGradle(config.packageId)}'
        minSdk ${a.minSdk}
        targetSdk ${a.targetSdk}
        versionCode ${a.versionCode}
        versionName '${escapeGradle(config.version)}'
    }

    signingConfigs {
        release {
            if (keystorePropertiesFile.exists()) {
                storeFile rootProject.file(keystoreProperties['storeFile'])
                storePassword keystoreProperties['storePassword']
                keyAlias keystoreProperties['keyAlias']
                keyPassword keystoreProperties['keyPassword']
            }
        }
    }

    buildTypes {
        release {
            minifyEnabled true
            shrinkResources true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
            if (keystorePropertiesFile.exists()) {
                signingConfig signingConfigs.release
            }
        }
    }

    compileOptions {
        sourceCompatibility JavaVersion.VERSION_17
        targetCompatibility JavaVersion.VERSION_17
    }

    lint {
        abortOnError false
        checkReleaseBuilds false
    }
}
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(mainDir, 'AndroidManifest.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
${permissionsXml}

    <application
        android:allowBackup="true"
        android:hardwareAccelerated="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:roundIcon="@mipmap/ic_launcher"
        android:supportsRtl="true"
        android:theme="@style/AppTheme"${cleartext ? '\n        android:usesCleartextTraffic="true"' : ''}>
        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden|uiMode"
            android:exported="true"${orientationAttr}
            android:theme="@style/LaunchTheme"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN"/>
                <category android:name="android.intent.category.LAUNCHER"/>
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(resDir, 'values', 'strings.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${escapeXml(config.name)}</string>
    <string name="app_url" translatable="false">${escapeXml(remoteUrl)}</string>
</resources>
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(resDir, 'values', 'colors.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="theme_background">${background}</color>
    <color name="theme_primary">${primary}</color>
    <color name="splash_background">${splashBackground}</color>
    <color name="ic_launcher_background">${primary}</color>
</resources>
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(resDir, 'values', 'styles.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="android:Theme.Material.Light.NoActionBar">
        <item name="android:windowBackground">@color/theme_background</item>
        <item name="android:colorAccent">@color/theme_primary</item>
        <item name="android:statusBarColor">@color/theme_primary</item>
        <item name="android:navigationBarColor">@color/theme_background</item>
        <item name="android:windowLightStatusBar">${statusBarLight}</item>
    </style>

    <style name="LaunchTheme" parent="android:Theme.Material.Light.NoActionBar">
        <item name="android:windowBackground">@drawable/splash_screen</item>
        <item name="android:statusBarColor">@color/splash_background</item>
        <item name="android:navigationBarColor">@color/splash_background</item>
        <item name="android:windowLightStatusBar">${splashLight}</item>
    </style>
</resources>
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(resDir, 'values-v31', 'styles.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="LaunchTheme" parent="android:Theme.Material.Light.NoActionBar">
        <item name="android:windowSplashScreenBackground">@color/splash_background</item>
        <item name="android:windowSplashScreenAnimatedIcon">@drawable/splash_logo</item>
        <item name="android:windowBackground">@drawable/splash_screen</item>
        <item name="android:statusBarColor">@color/splash_background</item>
        <item name="android:navigationBarColor">@color/splash_background</item>
        <item name="android:windowLightStatusBar">${splashLight}</item>
    </style>
</resources>
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(resDir, 'drawable', 'splash_screen.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/splash_background"/>
    <item
        android:width="160dp"
        android:height="160dp"
        android:gravity="center"
        android:drawable="@drawable/splash_logo"/>
</layer-list>
`,
    ),
  );

  writes.push(
    writeFileEnsure(
      path.join(javaDir, ...packagePath, 'MainActivity.java'),
      renderMainActivity({ javaPackage }),
    ),
  );

  writes.push(generateAndroidIcons(config, resDir));

  if (configureSigning) {
    await prepareAndroidSigning({ config, projectDir, jdkHome, env, logger, runner, platform });
  }

  await Promise.all(writes);
  return { projectDir, appDir, resDir, assetsWww };
}

function renderMainActivity({ javaPackage }) {
  return `package ${javaPackage};

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;

public class MainActivity extends Activity {
  private static final String LOCAL_HOST = "appassets.androidplatform.net";
  private static final String LOCAL_START = "https://appassets.androidplatform.net/index.html";
  private static final int FILE_CHOOSER_REQUEST = 4107;

  private WebView webView;
  private ValueCallback<Uri[]> filePathCallback;

  @SuppressLint("SetJavaScriptEnabled")
  @Override
  protected void onCreate(Bundle savedInstanceState) {
    setTheme(R.style.AppTheme);
    super.onCreate(savedInstanceState);

    webView = new WebView(this);
    webView.setBackgroundColor(getColor(R.color.theme_background));

    WebSettings settings = webView.getSettings();
    settings.setJavaScriptEnabled(true);
    // Google blocks sign-in inside embedded WebViews. A desktop Chrome user agent
    // removes the WebView marker so membership sign-in works in the wrapped app.
    settings.setUserAgentString("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36");
    settings.setDomStorageEnabled(true);
    settings.setDatabaseEnabled(true);
    settings.setAllowContentAccess(true);
    settings.setAllowFileAccess(true);
    settings.setLoadWithOverviewMode(true);
    settings.setUseWideViewPort(true);
    settings.setSupportMultipleWindows(false);
    settings.setJavaScriptCanOpenWindowsAutomatically(true);
    settings.setMediaPlaybackRequiresUserGesture(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      getWindow().setDecorFitsSystemWindows(false);
      webView.setOnApplyWindowInsetsListener((view, insets) -> {
        Insets bars = insets.getInsets(
            WindowInsets.Type.systemBars()
                | WindowInsets.Type.displayCutout()
                | WindowInsets.Type.ime());
        view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
        return insets;
      });
    }

    webView.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        String scheme = uri.getScheme();
        if ("http".equals(scheme) || "https".equals(scheme)) {
          if (LOCAL_HOST.equals(uri.getHost())) {
            return false;
          }
          if (getString(R.string.app_url).isEmpty()) {
            openExternal(uri);
            return true;
          }
          return false;
        }
        openExternal(uri);
        return true;
      }

      @Override
      public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (LOCAL_HOST.equals(uri.getHost())) {
          return serveAsset(uri);
        }
        return null;
      }
    });

    webView.setWebChromeClient(new WebChromeClient() {
      @Override
      public boolean onShowFileChooser(
          WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (filePathCallback != null) {
          filePathCallback.onReceiveValue(null);
        }
        filePathCallback = callback;
        try {
          startActivityForResult(params.createIntent(), FILE_CHOOSER_REQUEST);
          return true;
        } catch (ActivityNotFoundException error) {
          filePathCallback = null;
          return false;
        }
      }
    });

    setContentView(webView);
    if (savedInstanceState != null) {
      webView.restoreState(savedInstanceState);
    } else {
      String url = getString(R.string.app_url);
      webView.loadUrl(url.isEmpty() ? LOCAL_START : url);
    }
  }

  private WebResourceResponse serveAsset(Uri uri) {
    String requestPath = uri.getPath();
    if (requestPath == null || requestPath.isEmpty() || "/".equals(requestPath)) {
      requestPath = "/index.html";
    }
    String relative = requestPath.startsWith("/") ? requestPath.substring(1) : requestPath;
    if (relative.contains("..")) {
      return notFound();
    }

    String resolved = relative;
    InputStream stream = null;
    try {
      stream = getAssets().open("www/" + relative);
    } catch (IOException ignored) {
      // Fall through to SPA fallback for extensionless routes.
    }
    if (stream == null) {
      String last = relative.substring(relative.lastIndexOf('/') + 1);
      if (!last.contains(".")) {
        try {
          stream = getAssets().open("www/index.html");
          resolved = "index.html";
        } catch (IOException ignored) {
          // Default 404 response below.
        }
      }
    }
    if (stream == null) {
      return notFound();
    }
    String mime = mimeType(resolved);
    return new WebResourceResponse(mime, isText(mime) ? "utf-8" : null, stream);
  }

  private static WebResourceResponse notFound() {
    return new WebResourceResponse(
        "text/plain", "utf-8", 404, "Not Found", new HashMap<String, String>(),
        new ByteArrayInputStream(new byte[0]));
  }

  private static boolean isText(String mime) {
    return mime.startsWith("text/")
        || "application/json".equals(mime)
        || "application/manifest+json".equals(mime)
        || "application/xml".equals(mime)
        || "image/svg+xml".equals(mime);
  }

  private static String mimeType(String filePath) {
    int dot = filePath.lastIndexOf('.');
    if (dot < 0) {
      return "application/octet-stream";
    }
    String extension = filePath.substring(dot + 1).toLowerCase(Locale.US);
    switch (extension) {
      case "html":
      case "htm":
        return "text/html";
      case "js":
      case "mjs":
        return "text/javascript";
      case "css":
        return "text/css";
      case "json":
      case "map":
        return "application/json";
      case "webmanifest":
        return "application/manifest+json";
      case "svg":
        return "image/svg+xml";
      case "wasm":
        return "application/wasm";
      case "xml":
        return "application/xml";
      case "txt":
        return "text/plain";
      case "pdf":
        return "application/pdf";
      case "woff":
        return "font/woff";
      case "woff2":
        return "font/woff2";
      case "ttf":
        return "font/ttf";
      case "otf":
        return "font/otf";
      case "png":
        return "image/png";
      case "jpg":
      case "jpeg":
        return "image/jpeg";
      case "gif":
        return "image/gif";
      case "webp":
        return "image/webp";
      case "avif":
        return "image/avif";
      case "ico":
        return "image/x-icon";
      case "mp4":
        return "video/mp4";
      case "webm":
        return "video/webm";
      case "mp3":
        return "audio/mpeg";
      case "ogg":
        return "audio/ogg";
      case "wav":
        return "audio/wav";
      default:
        String fromSystem = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
        return fromSystem != null ? fromSystem : "application/octet-stream";
    }
  }

  private void openExternal(Uri uri) {
    try {
      startActivity(new Intent(Intent.ACTION_VIEW, uri));
    } catch (ActivityNotFoundException ignored) {
      // No handler for this link type; ignore instead of crashing.
    }
  }

  @Override
  protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    if (requestCode == FILE_CHOOSER_REQUEST && filePathCallback != null) {
      Uri[] results = null;
      if (resultCode == RESULT_OK && data != null) {
        if (data.getClipData() != null) {
          int count = data.getClipData().getItemCount();
          results = new Uri[count];
          for (int i = 0; i < count; i++) {
            results[i] = data.getClipData().getItemAt(i).getUri();
          }
        } else if (data.getData() != null) {
          results = new Uri[] {data.getData()};
        }
      }
      filePathCallback.onReceiveValue(results);
      filePathCallback = null;
      return;
    }
    super.onActivityResult(requestCode, resultCode, data);
  }

  @Override
  @SuppressWarnings("deprecation")
  public void onBackPressed() {
    if (webView != null && webView.canGoBack()) {
      webView.goBack();
    } else {
      super.onBackPressed();
    }
  }

  @Override
  protected void onSaveInstanceState(Bundle outState) {
    super.onSaveInstanceState(outState);
    if (webView != null) {
      webView.saveState(outState);
    }
  }

  @Override
  protected void onDestroy() {
    if (webView != null) {
      webView.loadUrl("about:blank");
      webView.destroy();
      webView = null;
    }
    super.onDestroy();
  }
}
`;
}

/** Ensure toolchains, build with Gradle and publish requested Android formats. */
export async function buildAndroid(ctx) {
  const { config, formats, logger, toolchains } = ctx;
  const web = ctx.web || { mode: config.web.mode, url: config.web.url, dir: path.join(config.workDir, 'web') };
  const runner = ctx.runner || runCommand;

  const jdk = await toolchains.ensure('jdk');
  const project = await generateAndroidProject({
    config,
    formats,
    web,
    jdkHome: jdk.home,
    env: toolchains.env,
    logger,
    runner,
    platform: ctx.platform || process.platform,
  });

  await toolchains.ensure('android-sdk', {
    compileSdk: config.android.compileSdk,
    buildToolsVersion: config.android.buildToolsVersion,
  });
  const gradle = await toolchains.ensure('gradle');

  const tasks = [];
  if (formats.includes('apk')) tasks.push('assembleRelease');
  if (formats.includes('aab')) tasks.push('bundleRelease');
  if (tasks.length === 0) return [];

  logger.info(`  Compiling Android project (${tasks.join(', ')})...`);
  const result = await runner(gradle.command, ['--console=plain', ...tasks], {
    cwd: project.projectDir,
    env: toolchains.env,
    logger,
  });
  const logFile = await writeBuildLog(config, 'android', result);
  if (!result.ok) {
    throw new BuildError(`Android build failed (Gradle exited with code ${result.code}).`, {
      hint: runHint(result, logFile),
    });
  }

  const artifacts = [];
  for (const format of formats) {
    const relative =
      format === 'apk'
        ? path.join('app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
        : path.join('app', 'build', 'outputs', 'bundle', 'release', 'app-release.aab');
    let source = path.join(project.projectDir, relative);
    if (!(await pathExists(source))) {
      const candidates = await findArtifactsByExtension(
        path.join(project.projectDir, 'app', 'build', 'outputs', format === 'apk' ? 'apk' : 'bundle'),
        [`.${format}`],
      );
      source = candidates.find((candidate) => !candidate.includes('unaligned')) || candidates[0];
    }
    if (!source) {
      throw new BuildError(`Gradle finished but no ${format.toUpperCase()} artifact was found.`, {
        hint: `Inspect the build output in ${logFile}.`,
      });
    }
    artifacts.push(await publishArtifact(source, config, 'android', format, logger));
  }
  return artifacts;
}
