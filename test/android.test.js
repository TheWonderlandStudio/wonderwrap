import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { buildAndroid, generateAndroidProject, prepareAndroidSigning } from '../src/drivers/android.js';
import { BuildError } from '../src/errors.js';
import { exists, makeConfig, makeDist, silentLogger, tempDir, writeFile } from './helpers.js';

const REMOTE_WEB = { mode: 'url', url: 'https://example.com/', dir: null };

test('generateAndroidProject writes a complete Gradle project for remote URLs', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({}, dir);
  const formats = ['apk'];
  const project = await generateAndroidProject({ config, formats, web: REMOTE_WEB, configureSigning: false, logger: silentLogger });

  const files = [
    'settings.gradle',
    'build.gradle',
    'gradle.properties',
    'app/build.gradle',
    'app/proguard-rules.pro',
    'app/src/main/AndroidManifest.xml',
    'app/src/main/java/com/example/demo/MainActivity.java',
    'app/src/main/res/values/strings.xml',
    'app/src/main/res/values/colors.xml',
    'app/src/main/res/values/styles.xml',
    'app/src/main/res/values-v31/styles.xml',
    'app/src/main/res/drawable/splash_screen.xml',
    'app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
    'app/src/main/res/mipmap-xxxhdpi/ic_launcher.png',
    'app/src/main/res/drawable-nodpi/splash_logo.png',
  ];
  for (const file of files) {
    assert.ok(await exists(path.join(project.projectDir, file)), `${file} should exist`);
  }

  const appGradle = await fs.readFile(path.join(project.projectDir, 'app/build.gradle'), 'utf8');
  assert.match(appGradle, /namespace 'com\.example\.demo'/);
  assert.match(appGradle, /applicationId 'com\.example\.demo'/);
  assert.match(appGradle, /compileSdk 36/);
  assert.match(appGradle, /minSdk 24/);
  assert.match(appGradle, /targetSdk 36/);
  assert.match(appGradle, /versionCode 10000/);
  assert.match(appGradle, /versionName '1\.0\.0'/);
  assert.match(appGradle, /minifyEnabled true/);
  assert.match(appGradle, /shrinkResources true/);
  assert.match(appGradle, /signingConfig signingConfigs\.release/);
  assert.match(appGradle, /JavaVersion\.VERSION_17/);
  const rootGradle = await fs.readFile(path.join(project.projectDir, 'build.gradle'), 'utf8');
  assert.match(rootGradle, /com\.android\.application' version '8\.13\.2'/);

  const manifest = await fs.readFile(path.join(project.projectDir, 'app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /<uses-permission android:name="android\.permission\.INTERNET"\/>/);
  assert.doesNotMatch(manifest, /usesCleartextTraffic/);
  assert.match(manifest, /android:name="\.MainActivity"/);
  assert.doesNotMatch(manifest, /screenOrientation/);

  const strings = await fs.readFile(path.join(project.projectDir, 'app/src/main/res/values/strings.xml'), 'utf8');
  assert.match(strings, /<string name="app_name">Demo App<\/string>/);
  assert.match(strings, /<string name="app_url" translatable="false">https:\/\/example\.com\/<\/string>/);

  const java = await fs.readFile(path.join(project.projectDir, 'app/src/main/java/com/example/demo/MainActivity.java'), 'utf8');
  assert.match(java, /^package com\.example\.demo;/m);
  assert.match(java, /LOCAL_START = "https:\/\/appassets\.androidplatform\.net\/index\.html"/);
  assert.match(java, /setJavaScriptEnabled\(true\)/);
  assert.match(java, /setDomStorageEnabled\(true\)/);
  assert.match(java, /shouldInterceptRequest/);
  assert.match(java, /www\/index\.html/);
  assert.match(java, /onShowFileChooser/);
  assert.match(java, /onBackPressed/);
  assert.match(java, /openExternal\(uri\)/);

  // Signing was disabled for this call, so no keystore properties should exist.
  assert.equal(await exists(path.join(project.projectDir, 'keystore.properties')), false);
  assert.equal(await exists(path.join(config.workDir, 'keys', 'android-release.jks')), false);
});

test('generateAndroidProject handles local builds, http URLs, orientation and permissions', async (t) => {
  const dir = await tempDir(t);
  const dist = await makeDist(path.join(dir, 'dist'));
  const config = makeConfig(
    {
      name: 'Local & Web App',
      web: { dist: './dist' },
      orientation: 'portrait',
      android: { permissions: ['CAMERA', 'android.permission.RECORD_AUDIO'] },
      version: '2.5.1',
    },
    dir,
  );
  const project = await generateAndroidProject({
    config,
    formats: ['apk', 'aab'],
    web: { mode: 'dist', dir: dist },
    configureSigning: false,
    logger: silentLogger,
  });
  assert.equal(await fs.readFile(path.join(project.assetsWww, 'index.html'), 'utf8'), await fs.readFile(path.join(dist, 'index.html'), 'utf8'));
  assert.ok(await exists(path.join(project.assetsWww, 'assets', 'app.js')));
  const strings = await fs.readFile(path.join(project.resDir, 'values', 'strings.xml'), 'utf8');
  assert.match(strings, /<string name="app_name">Local &amp; Web App<\/string>/);
  assert.match(strings, /<string name="app_url" translatable="false"><\/string>/);
  const manifest = await fs.readFile(path.join(project.projectDir, 'app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:screenOrientation="portrait"/);
  assert.match(manifest, /android\.permission\.CAMERA/);
  assert.match(manifest, /android\.permission\.RECORD_AUDIO/);
  const gradle = await fs.readFile(path.join(project.projectDir, 'app/build.gradle'), 'utf8');
  assert.match(gradle, /versionCode 20501/);
  assert.match(gradle, /versionName '2\.5\.1'/);

  // An http:// remote URL enables cleartext traffic.
  const httpConfig = makeConfig({ web: { url: 'http://intranet.example' } }, dir);
  const httpProject = await generateAndroidProject({
    config: httpConfig,
    formats: ['apk'],
    web: { mode: 'url', url: httpConfig.web.url, dir: null },
    configureSigning: false,
    logger: silentLogger,
  });
  const httpManifest = await fs.readFile(path.join(httpProject.projectDir, 'app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(httpManifest, /android:usesCleartextTraffic="true"/);
});

test('prepareAndroidSigning generates a local keystore once and reuses it', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({}, dir);
  const projectDir = path.join(config.workDir, 'android');
  const jdkHome = path.join(dir, 'jdk');
  const calls = [];
  const runner = async (command, args) => {
    calls.push({ command, args });
    const keystore = args[args.indexOf('-keystore') + 1];
    await writeFile(keystore, 'fake-keystore');
    return { ok: true, code: 0, stdout: 'Generating 2,048 bit RSA key pair', stderr: '' };
  };
  const platform = process.platform;

  const propertiesFile = await prepareAndroidSigning({ config, projectDir, jdkHome, runner, logger: silentLogger, platform });
  assert.equal(calls.length, 1);
  assert.match(calls[0].command, /keytool(\.exe)?$/);
  assert.ok(calls[0].args.includes('-genkeypair'));
  assert.ok(calls[0].args.includes('CN=Demo App, OU=WonderWrap, O=TheWonderlandStudio, C=US'));
  const keytoolArgs = calls[0].args;

  const properties = await fs.readFile(propertiesFile, 'utf8');
  const passwordFile = path.join(config.workDir, 'keys', 'android-release.password');
  const password = (await fs.readFile(passwordFile, 'utf8')).trim();
  assert.ok(password.length >= 20);
  assert.equal(keytoolArgs[keytoolArgs.indexOf('-storepass') + 1], password);
  assert.match(properties, /^storeFile=\.\.\/keys\/android-release\.jks$/m);
  assert.match(properties, /^keyAlias=wonderwrap$/m);
  assert.ok(properties.includes(`storePassword=${password.replace(/([=:#! ])/g, '\\$1')}`));
  assert.ok(await exists(path.join(config.workDir, 'keys', 'android-release.jks')));

  // Second run must reuse the existing key without invoking keytool again.
  await prepareAndroidSigning({ config, projectDir, jdkHome, runner, logger: silentLogger, platform });
  assert.equal(calls.length, 1);
  assert.match(await fs.readFile(propertiesFile, 'utf8'), /^keyAlias=wonderwrap$/m);
});

test('prepareAndroidSigning handles custom keystores, env passwords and missing files', async (t) => {
  const dir = await tempDir(t);
  const keystore = path.join(dir, 'release.jks');
  await writeFile(keystore, 'fake');
  const config = makeConfig(
    {
      android: {
        signing: {
          keystore: './release.jks',
          keyAlias: 'upload',
          storePasswordEnv: 'MY_STORE_PASSWORD',
          keyPasswordEnv: 'MY_KEY_PASSWORD',
        },
      },
    },
    dir,
  );
  const projectDir = path.join(config.workDir, 'android');
  const propertiesFile = await prepareAndroidSigning({
    config,
    projectDir,
    jdkHome: null,
    env: { MY_STORE_PASSWORD: 'store secret', MY_KEY_PASSWORD: 'key secret' },
    runner: async () => ({ ok: true, code: 0, stdout: '', stderr: '' }),
    logger: silentLogger,
  });
  const properties = await fs.readFile(propertiesFile, 'utf8');
  assert.match(properties, /^storeFile=/m);
  assert.ok(properties.includes(keystore.replace(/\\/g, '/').replace(/([=:#! ])/g, '\\$1')));
  assert.ok(properties.includes('storePassword=store\\ secret'));
  assert.ok(properties.includes('keyPassword=key\\ secret'));
  assert.match(properties, /^keyAlias=upload$/m);

  // Missing password env var is a clear build error.
  await assert.rejects(
    () => prepareAndroidSigning({ config, projectDir, jdkHome: null, env: {}, runner: async () => ({ ok: true, code: 0, stdout: '', stderr: '' }), logger: silentLogger }),
    (error) => error instanceof BuildError && /keystore password is missing/.test(error.message),
  );

  // Missing keystore file is reported before invoking any tool.
  const missing = makeConfig({ android: { signing: { keystore: './nope.jks', keyAlias: 'x', storePassword: 'p' } } }, dir);
  await assert.rejects(
    () => prepareAndroidSigning({ config: missing, projectDir, jdkHome: null, env: {}, logger: silentLogger }),
    (error) => error instanceof BuildError && /keystore was not found/.test(error.message),
  );

  // keyPassword falls back to storePassword when only the store password is set.
  const simple = makeConfig({ android: { signing: { keystore: './release.jks', keyAlias: 'x', storePassword: 'only-store' } } }, dir);
  const simpleFile = await prepareAndroidSigning({ config: simple, projectDir, jdkHome: null, env: {}, logger: silentLogger });
  const simpleProps = await fs.readFile(simpleFile, 'utf8');
  assert.ok(simpleProps.includes('keyPassword=only-store'));
});

test('buildAndroid compiles with Gradle, signs and publishes requested formats', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({ web: { url: 'https://example.com' } }, dir);
  const jdkHome = path.join(dir, 'jdk');
  const events = [];
  const runner = async (command, args, options = {}) => {
    events.push({ command, args, cwd: options.cwd });
    if (args.includes('-genkeypair')) {
      await writeFile(args[args.indexOf('-keystore') + 1], 'fake-keystore');
      return { ok: true, code: 0, stdout: '', stderr: '' };
    }
    assert.ok(options.cwd.endsWith(path.join('.wonderwrap', 'android')));
    const projectDir = options.cwd;
    if (args.includes('assembleRelease')) {
      await fs.mkdir(path.join(projectDir, 'app/build/outputs/apk/release'), { recursive: true });
      await fs.writeFile(path.join(projectDir, 'app/build/outputs/apk/release/app-release.apk'), 'fake-apk-content');
    }
    if (args.includes('bundleRelease')) {
      await fs.mkdir(path.join(projectDir, 'app/build/outputs/bundle/release'), { recursive: true });
      await fs.writeFile(path.join(projectDir, 'app/build/outputs/bundle/release/app-release.aab'), 'fake-aab-content');
    }
    return { ok: true, code: 0, stdout: 'BUILD SUCCESSFUL', stderr: '' };
  };
  const toolchains = {
    env: { JAVA_HOME: jdkHome },
    ensure: async (id) => {
      assert.ok(['jdk', 'android-sdk', 'gradle'].includes(id));
      return { ok: true, id, home: jdkHome, command: 'gradle.bat', version: '8.13' };
    },
  };

  const artifacts = await buildAndroid({
    config,
    formats: ['apk', 'aab'],
    web: REMOTE_WEB,
    toolchains,
    logger: silentLogger,
    runner,
    platform: process.platform,
  });

  assert.equal(events.length, 2);
  const gradleCall = events[1];
  assert.deepEqual(gradleCall.args, ['--console=plain', 'assembleRelease', 'bundleRelease']);
  assert.equal(artifacts.length, 2);
  assert.deepEqual(artifacts.map((artifact) => artifact.name), ['demo-app-1.0.0.apk', 'demo-app-1.0.0.aab']);
  assert.deepEqual(artifacts.map((artifact) => artifact.format), ['apk', 'aab']);
  assert.equal(artifacts[0].target, 'android');
  assert.equal(await fs.readFile(path.join(config.outputDir, 'demo-app-1.0.0.apk'), 'utf8'), 'fake-apk-content');
  assert.equal(await fs.readFile(path.join(config.outputDir, 'demo-app-1.0.0.aab'), 'utf8'), 'fake-aab-content');
  assert.equal(artifacts[0].size, 'fake-apk-content'.length);
  assert.ok(await exists(path.join(config.workDir, 'logs', 'android.log')));
});

test('buildAndroid reports Gradle failures with the log file path', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({}, dir);
  const jdkHome = path.join(dir, 'jdk');
  const runner = async (command, args) => {
    if (args.includes('-genkeypair')) {
      await writeFile(args[args.indexOf('-keystore') + 1], 'fake-keystore');
      return { ok: true, code: 0, stdout: '', stderr: '' };
    }
    return { ok: false, code: 1, stdout: '', stderr: 'FAILURE: Build failed with an exception.\n> SDK location not found.' };
  };
  const toolchains = {
    env: {},
    ensure: async (id) => ({ ok: true, id, home: jdkHome, command: 'gradle.bat' }),
  };
  await assert.rejects(
    () => buildAndroid({ config, formats: ['apk'], web: REMOTE_WEB, toolchains, logger: silentLogger, runner }),
    (error) => {
      assert.ok(error instanceof BuildError);
      assert.match(error.message, /Gradle exited with code 1/);
      assert.match(error.hint, /SDK location not found/);
      assert.match(error.hint, /android\.log/);
      return true;
    },
  );
  const log = await fs.readFile(path.join(config.workDir, 'logs', 'android.log'), 'utf8');
  assert.match(log, /SDK location not found/);
});
