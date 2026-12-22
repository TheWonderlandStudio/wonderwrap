import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {
  exportOptionsPlist,
  generateIosProject,
  iosDriver,
  renderInfoPlist,
  renderPbxproj,
} from '../src/drivers/ios.js';
import { exists, makeConfig, makeDist, silentLogger, tempDir } from './helpers.js';

test('iOS driver is only supported on macOS hosts', () => {
  assert.deepEqual(iosDriver.support('darwin'), { supported: true });
  for (const host of ['win32', 'linux']) {
    const support = iosDriver.support(host);
    assert.equal(support.supported, false);
    assert.match(support.reason, /macOS/);
  }
  assert.deepEqual(iosDriver.tools(), [{ id: 'xcode' }]);
  assert.equal(iosDriver.id, 'ios');
  assert.equal(iosDriver.label, 'iOS');
});

test('generateIosProject writes a complete Xcode project for remote URLs', async (t) => {
  const dir = await tempDir(t);
  const config = makeConfig({ name: 'Demo & Co', author: 'Studio' }, dir);
  const project = await generateIosProject({ config, web: { mode: 'url', url: config.web.url, dir: null }, logger: silentLogger });

  const files = [
    'App/AppDelegate.swift',
    'App/WebViewController.swift',
    'App/Info.plist',
    'App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png',
    'App/Assets.xcassets/AppIcon.appiconset/Contents.json',
    'App/Assets.xcassets/LaunchLogo.imageset/LaunchLogo.png',
    'App/Assets.xcassets/LaunchLogo.imageset/LaunchLogo@2x.png',
    'App/Assets.xcassets/LaunchLogo.imageset/LaunchLogo@3x.png',
    'App/Assets.xcassets/LaunchBackground.colorset/Contents.json',
    'App/www',
    'App.xcodeproj/project.pbxproj',
    'App.xcodeproj/xcshareddata/xcschemes/App.xcscheme',
  ];
  for (const file of files) {
    assert.ok(await exists(path.join(project.projectDir, file)), `${file} should exist`);
  }

  const plist = await fs.readFile(path.join(project.appSrcDir, 'Info.plist'), 'utf8');
  assert.match(plist, /<key>CFBundleDisplayName<\/key>\s*<string>Demo &amp; Co<\/string>/);
  assert.match(plist, /<key>WWRemoteURL<\/key>\s*<string>https:\/\/example\.com\/<\/string>/);
  assert.match(plist, /<key>UILaunchScreen<\/key>/);
  assert.match(plist, /<string>LaunchLogo<\/string>/);
  assert.match(plist, /<string>LaunchBackground<\/string>/);
  assert.match(plist, /UIInterfaceOrientationPortraitUpsideDown/);
  assert.doesNotMatch(plist, /NSAppTransportSecurity/);
  assert.match(plist, /ITSAppUsesNonExemptEncryption/);

  const delegate = await fs.readFile(path.join(project.appSrcDir, 'AppDelegate.swift'), 'utf8');
  assert.match(delegate, /@main/);
  assert.match(delegate, /WebViewController\(\)/);
  const controller = await fs.readFile(path.join(project.appSrcDir, 'WebViewController.swift'), 'utf8');
  assert.match(controller, /WKURLSchemeHandler/);
  assert.match(controller, /setURLSchemeHandler\(handler, forURLScheme: "wonderwrap"\)/);
  assert.match(controller, /wonderwrap:\/\/app\/index\.html/);
  assert.match(controller, /WWRemoteURL/);
  assert.match(controller, /Access-Control-Allow-Origin/);
  assert.match(controller, /HTTPURLResponse/);

  const pbx = await fs.readFile(path.join(project.xcodeprojDir, 'project.pbxproj'), 'utf8');
  assert.match(pbx, /PRODUCT_BUNDLE_IDENTIFIER = com\.example\.demo;/);
  assert.match(pbx, /MARKETING_VERSION = 1\.0\.0;/);
  assert.match(pbx, /CURRENT_PROJECT_VERSION = 1;/);
  assert.match(pbx, /IPHONEOS_DEPLOYMENT_TARGET = 15\.0;/);
  assert.match(pbx, /INFOPLIST_FILE = App\/Info\.plist;/);
  assert.match(pbx, /AppDelegate\.swift in Sources/);
  assert.match(pbx, /WebViewController\.swift in Sources/);
  assert.match(pbx, /Assets\.xcassets in Resources/);
  assert.match(pbx, /www in Resources/);
  assert.doesNotMatch(pbx, /DEVELOPMENT_TEAM/);

  const scheme = await fs.readFile(path.join(project.xcodeprojDir, 'xcshareddata', 'xcschemes', 'App.xcscheme'), 'utf8');
  assert.match(scheme, /BlueprintIdentifier = "AA0000000000000000000002"/);
  assert.match(scheme, /ReferencedContainer = "container:App\.xcodeproj"/);
});

test('generateIosProject copies local web assets and signs when a team is configured', async (t) => {
  const dir = await tempDir(t);
  const dist = await makeDist(path.join(dir, 'dist'));
  const config = makeConfig({ web: { dist: './dist' }, ios: { teamId: 'ABCDE12345', exportMethod: 'app-store-connect', buildNumber: 12, deploymentTarget: '16.4' } }, dir);
  const project = await generateIosProject({ config, web: { mode: 'dist', dir: dist }, logger: silentLogger });
  assert.equal(await fs.readFile(path.join(project.wwwDir, 'index.html'), 'utf8'), await fs.readFile(path.join(dist, 'index.html'), 'utf8'));
  assert.ok(await exists(path.join(project.wwwDir, 'assets', 'app.js')));
  const plist = await fs.readFile(path.join(project.appSrcDir, 'Info.plist'), 'utf8');
  assert.match(plist, /<key>WWRemoteURL<\/key>\s*<string><\/string>/);
  const pbx = await fs.readFile(path.join(project.xcodeprojDir, 'project.pbxproj'), 'utf8');
  assert.match(pbx, /DEVELOPMENT_TEAM = ABCDE12345;/);
  assert.match(pbx, /CURRENT_PROJECT_VERSION = 12;/);
  assert.match(pbx, /IPHONEOS_DEPLOYMENT_TARGET = 16\.4;/);
});

test('renderInfoPlist adapts orientations, cleartext and escaping', () => {
  const dir = process.cwd();
  const portrait = renderInfoPlist(makeConfig({ orientation: 'portrait', name: "A & B's Co" }, dir), 'http://insecure.example');
  assert.match(portrait, /NSAppTransportSecurity/);
  assert.match(portrait, /<string>UIInterfaceOrientationPortrait<\/string>/);
  assert.doesNotMatch(portrait, /UIInterfaceOrientationLandscapeLeft/);
  assert.match(portrait, /A &amp; B&apos;s Co/);
  const landscape = renderInfoPlist(makeConfig({ orientation: 'landscape' }, dir), '');
  assert.match(landscape, /UIInterfaceOrientationLandscapeLeft/);
  assert.doesNotMatch(landscape, /UIInterfaceOrientationPortrait/);
  assert.doesNotMatch(landscape, /NSAppTransportSecurity/);
  assert.match(landscape, /<string>UIInterfaceOrientationLandscapeLeft<\/string>/);
});

test('renderPbxproj includes team and bundle settings', () => {
  const config = makeConfig({ ios: { teamId: 'TEAM123456' } });
  const pbx = renderPbxproj(config);
  assert.equal((pbx.match(/DEVELOPMENT_TEAM = TEAM123456;/g) || []).length, 2);
  assert.match(pbx, /objectVersion = 56;/);
  assert.match(pbx, /productType = "com\.apple\.product-type\.application";/);
});

test('exportOptionsPlist writes the export method and team', () => {
  const plist = exportOptionsPlist('ad-hoc', 'TEAM123456');
  assert.match(plist, /<key>method<\/key>\s*<string>ad-hoc<\/string>/);
  assert.match(plist, /<key>teamID<\/key>\s*<string>TEAM123456<\/string>/);
  assert.match(plist, /<key>signingStyle<\/key>\s*<string>automatic<\/string>/);
  assert.match(plist, /<key>stripSwiftSymbols<\/key>\s*<true\/>/);
});
