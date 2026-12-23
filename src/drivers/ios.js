import path from 'node:path';
import { generateIosAssets } from '../assets.js';
import { BuildError } from '../errors.js';
import { createSilentLogger } from '../logger.js';
import { swiftUIColor } from '../util/color.js';
import { runCommand } from '../util/exec.js';
import {
  copyDir,
  emptyDir,
  ensureDir,
  escapeXml,
  pathExists,
  writeFileEnsure,
} from '../util/fs.js';
import {
  findArtifactsByExtension,
  publishArtifact,
  runHint,
  supportFor,
  writeBuildLog,
} from './shared.js';

const HOSTS = ['darwin'];

export const iosDriver = {
  id: 'ios',
  label: 'iOS',
  support(platform) {
    return supportFor(HOSTS, platform, 'iOS');
  },
  tools() {
    return [{ id: 'xcode' }];
  },
  async build(ctx) {
    return buildIos(ctx);
  },
};

const PBX = {
  project: 'AA0000000000000000000001',
  target: 'AA0000000000000000000002',
  productsGroup: 'AA0000000000000000000003',
  mainGroup: 'AA0000000000000000000004',
  appGroup: 'AA0000000000000000000005',
  productRef: 'AA0000000000000000000006',
  appDelegateRef: 'AA0000000000000000000007',
  webViewRef: 'AA0000000000000000000008',
  assetsRef: 'AA0000000000000000000009',
  infoRef: 'AA000000000000000000000A',
  wwwRef: 'AA000000000000000000000B',
  appDelegateBuild: 'AA000000000000000000000C',
  webViewBuild: 'AA000000000000000000000D',
  assetsBuild: 'AA000000000000000000000E',
  wwwBuild: 'AA000000000000000000000F',
  sourcesPhase: 'AA0000000000000000000010',
  frameworksPhase: 'AA0000000000000000000011',
  resourcesPhase: 'AA0000000000000000000012',
  projectConfigList: 'AA0000000000000000000013',
  targetConfigList: 'AA0000000000000000000014',
  projectDebug: 'AA0000000000000000000015',
  projectRelease: 'AA0000000000000000000016',
  targetDebug: 'AA0000000000000000000017',
  targetRelease: 'AA0000000000000000000018',
};

function orientationsFor(orientation) {
  if (orientation === 'portrait') return ['UIInterfaceOrientationPortrait'];
  if (orientation === 'landscape') return ['UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'];
  return [
    'UIInterfaceOrientationPortrait',
    'UIInterfaceOrientationPortraitUpsideDown',
    'UIInterfaceOrientationLandscapeLeft',
    'UIInterfaceOrientationLandscapeRight',
  ];
}

function renderInfoPlist(config, remoteUrl) {
  const orientations = orientationsFor(config.orientation)
    .map((value) => `        <string>${value}</string>`)
    .join('\n');
  const cleartext = remoteUrl.startsWith('http://')
    ? `    <key>NSAppTransportSecurity</key>
    <dict>
        <key>NSAllowsArbitraryLoads</key>
        <true/>
    </dict>
`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>en</string>
    <key>CFBundleDisplayName</key>
    <string>${escapeXml(config.name)}</string>
    <key>CFBundleExecutable</key>
    <string>$(EXECUTABLE_NAME)</string>
    <key>CFBundleIdentifier</key>
    <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>$(PRODUCT_NAME)</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>$(MARKETING_VERSION)</string>
    <key>CFBundleVersion</key>
    <string>$(CURRENT_PROJECT_VERSION)</string>
    <key>LSRequiresIPhoneOS</key>
    <true/>
    <key>UILaunchScreen</key>
    <dict>
        <key>UIImageName</key>
        <string>LaunchLogo</string>
        <key>UIColorName</key>
        <string>LaunchBackground</string>
    </dict>
    <key>UISupportedInterfaceOrientations</key>
    <array>
${orientations}
    </array>
    <key>UIApplicationSupportsIndirectInputEvents</key>
    <true/>
    <key>ITSAppUsesNonExemptEncryption</key>
    <false/>
    <key>WWRemoteURL</key>
    <string>${escapeXml(remoteUrl)}</string>
    <key>NSCameraUsageDescription</key>
    <string>This app uses the camera for web content that requests it.</string>
    <key>NSMicrophoneUsageDescription</key>
    <string>This app uses the microphone for web content that requests it.</string>
    <key>NSPhotoLibraryUsageDescription</key>
    <string>This app uses your photo library when you upload files from web content.</string>
${cleartext}</dict>
</plist>
`;
}

function renderAppDelegate(config) {
  return `import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.backgroundColor = ${swiftUIColor(config.theme.background)}
        window.rootViewController = WebViewController()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}
`;
}

function renderWebViewController(config) {
  return `import UIKit
import WebKit

final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    private let root: URL
    private let fallback: URL

    init(root: URL) {
        self.root = root.standardizedFileURL
        self.fallback = root.appendingPathComponent("index.html").standardizedFileURL
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else { return }
        var relative = url.path
        while relative.hasPrefix("/") { relative.removeFirst() }
        if relative.isEmpty { relative = "index.html" }

        let rootPrefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
        var candidate = root.appendingPathComponent(relative).standardizedFileURL
        var exists = candidate.path.hasPrefix(rootPrefix) && FileManager.default.fileExists(atPath: candidate.path)
        if exists && isDirectory(candidate) {
            candidate = candidate.appendingPathComponent("index.html")
            exists = FileManager.default.fileExists(atPath: candidate.path)
        }
        if !exists {
            let last = relative.split(separator: "/").last.map(String.init) ?? ""
            if !last.contains(".") && FileManager.default.fileExists(atPath: fallback.path) {
                candidate = fallback
                exists = true
            }
        }
        if urlSchemeTask.request.httpMethod == "OPTIONS" {
            respond(urlSchemeTask, url: url, data: Data(), mime: "text/plain", status: 204)
            return
        }
        guard exists, let data = try? Data(contentsOf: candidate) else {
            respond(urlSchemeTask, url: url, data: Data(), mime: "text/plain", status: 404)
            return
        }
        let mime = AppSchemeHandler.mimeType(for: candidate.pathExtension.lowercased())
        respond(urlSchemeTask, url: url, data: data, mime: mime, status: 200)
    }

    /// Return an HTTP response with permissive CORS headers. WebKit treats
    /// custom schemes as opaque origins, so fetch()/XHR need these headers.
    private func respond(_ task: WKURLSchemeTask, url: URL, data: Data, mime: String, status: Int) {
        let headers = [
            "Content-Type": mime,
            "Content-Length": "\\(data.count)",
            "Cache-Control": "no-cache",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
            "Access-Control-Allow-Headers": "*"
        ]
        guard let response = HTTPURLResponse(
            url: url,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) else {
            task.didFailWithError(
                NSError(domain: NSURLErrorDomain, code: NSURLErrorUnknown, userInfo: nil)
            )
            return
        }
        task.didReceive(response)
        if task.request.httpMethod != "HEAD" && !data.isEmpty {
            task.didReceive(data)
        }
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    private func isDirectory(_ url: URL) -> Bool {
        var directory: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &directory) && directory.boolValue
    }

    private static func mimeType(for ext: String) -> String {
        switch ext {
        case "html", "htm": return "text/html"
        case "js", "mjs": return "text/javascript"
        case "css": return "text/css"
        case "json", "map": return "application/json"
        case "webmanifest": return "application/manifest+json"
        case "svg": return "image/svg+xml"
        case "wasm": return "application/wasm"
        case "xml": return "application/xml"
        case "txt": return "text/plain"
        case "pdf": return "application/pdf"
        case "woff": return "font/woff"
        case "woff2": return "font/woff2"
        case "ttf": return "font/ttf"
        case "otf": return "font/otf"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "gif": return "image/gif"
        case "webp": return "image/webp"
        case "avif": return "image/avif"
        case "ico": return "image/x-icon"
        case "mp4": return "video/mp4"
        case "webm": return "video/webm"
        case "mp3": return "audio/mpeg"
        case "ogg": return "audio/ogg"
        case "wav": return "audio/wav"
        default: return "application/octet-stream"
        }
    }
}

final class WebViewController: UIViewController, WKNavigationDelegate {
    private var webView: WKWebView!
    private var schemeHandler: AppSchemeHandler?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = ${swiftUIColor(config.theme.background)}

        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.allowsInlineMediaPlayback = true

        let remote = (
            Bundle.main.object(forInfoDictionaryKey: "WWRemoteURL") as? String ?? ""
        ).trimmingCharacters(in: .whitespacesAndNewlines)

        if remote.isEmpty, let root = Bundle.main.resourceURL?.appendingPathComponent("www") {
            let handler = AppSchemeHandler(root: root)
            configuration.setURLSchemeHandler(handler, forURLScheme: "wonderwrap")
            schemeHandler = handler
        }

        webView = WKWebView(frame: .zero, configuration: configuration)
        // Google blocks sign-in inside embedded WebViews; a desktop Safari user
        // agent removes the WebView marker so membership sign-in works.
        webView.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15"
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        if remote.isEmpty, let url = URL(string: "wonderwrap://app/index.html") {
            webView.load(URLRequest(url: url))
        } else if let url = URL(string: remote) {
            webView.load(URLRequest(url: url))
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "http" || scheme == "https" || scheme == "wonderwrap" {
            if navigationAction.targetFrame == nil {
                if scheme == "wonderwrap" {
                    webView.load(navigationAction.request)
                } else if UIApplication.shared.canOpenURL(url) {
                    UIApplication.shared.open(url)
                }
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
            return
        }
        if UIApplication.shared.canOpenURL(url) {
            UIApplication.shared.open(url)
        }
        decisionHandler(.cancel)
    }
}
`;
}

function renderPbxproj(config) {
  const teamLine = config.ios.teamId ? `\n\t\t\t\tDEVELOPMENT_TEAM = ${config.ios.teamId};` : '';
  return `// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 56;
	objects = {

/* Begin PBXBuildFile section */
		${PBX.appDelegateBuild} /* AppDelegate.swift in Sources */ = {isa = PBXBuildFile; fileRef = ${PBX.appDelegateRef} /* AppDelegate.swift */; };
		${PBX.webViewBuild} /* WebViewController.swift in Sources */ = {isa = PBXBuildFile; fileRef = ${PBX.webViewRef} /* WebViewController.swift */; };
		${PBX.assetsBuild} /* Assets.xcassets in Resources */ = {isa = PBXBuildFile; fileRef = ${PBX.assetsRef} /* Assets.xcassets */; };
		${PBX.wwwBuild} /* www in Resources */ = {isa = PBXBuildFile; fileRef = ${PBX.wwwRef} /* www */; };
/* End PBXBuildFile section */

/* Begin PBXFileReference section */
		${PBX.productRef} /* App.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = App.app; sourceTree = BUILT_PRODUCTS_DIR; };
		${PBX.appDelegateRef} /* AppDelegate.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = AppDelegate.swift; sourceTree = "<group>"; };
		${PBX.webViewRef} /* WebViewController.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = WebViewController.swift; sourceTree = "<group>"; };
		${PBX.assetsRef} /* Assets.xcassets */ = {isa = PBXFileReference; lastKnownFileType = folder.assetcatalog; path = Assets.xcassets; sourceTree = "<group>"; };
		${PBX.infoRef} /* Info.plist */ = {isa = PBXFileReference; lastKnownFileType = text.plist.xml; path = Info.plist; sourceTree = "<group>"; };
		${PBX.wwwRef} /* www */ = {isa = PBXFileReference; lastKnownFileType = folder; path = www; sourceTree = "<group>"; };
/* End PBXFileReference section */

/* Begin PBXFrameworksBuildPhase section */
		${PBX.frameworksPhase} /* Frameworks */ = {
			isa = PBXFrameworksBuildPhase;
			buildActionMask = 2147483647;
			files = (
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXFrameworksBuildPhase section */

/* Begin PBXGroup section */
		${PBX.mainGroup} = {
			isa = PBXGroup;
			children = (
				${PBX.appGroup} /* App */,
				${PBX.productsGroup} /* Products */,
			);
			sourceTree = "<group>";
		};
		${PBX.appGroup} /* App */ = {
			isa = PBXGroup;
			children = (
				${PBX.appDelegateRef} /* AppDelegate.swift */,
				${PBX.webViewRef} /* WebViewController.swift */,
				${PBX.assetsRef} /* Assets.xcassets */,
				${PBX.infoRef} /* Info.plist */,
				${PBX.wwwRef} /* www */,
			);
			path = App;
			sourceTree = "<group>";
		};
		${PBX.productsGroup} /* Products */ = {
			isa = PBXGroup;
			children = (
				${PBX.productRef} /* App.app */,
			);
			name = Products;
			sourceTree = "<group>";
		};
/* End PBXGroup section */

/* Begin PBXNativeTarget section */
		${PBX.target} /* App */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = ${PBX.targetConfigList} /* Build configuration list for PBXNativeTarget "App" */;
			buildPhases = (
				${PBX.sourcesPhase} /* Sources */,
				${PBX.frameworksPhase} /* Frameworks */,
				${PBX.resourcesPhase} /* Resources */,
			);
			buildRules = (
			);
			dependencies = (
			);
			name = App;
			productName = App;
			productReference = ${PBX.productRef} /* App.app */;
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */

/* Begin PBXProject section */
		${PBX.project} /* Project object */ = {
			isa = PBXProject;
			attributes = {
				BuildIndependentTargetsInParallel = 1;
				LastSwiftUpdateCheck = 1500;
				LastUpgradeCheck = 1500;
				TargetAttributes = {
					${PBX.target} = {
						CreatedOnToolsVersion = 15.0;
					};
				};
			};
			buildConfigurationList = ${PBX.projectConfigList} /* Build configuration list for PBXProject "App" */;
			compatibilityVersion = "Xcode 14.0";
			developmentRegion = en;
			hasScannedForEncodings = 0;
			knownRegions = (
				en,
				Base,
			);
			mainGroup = ${PBX.mainGroup};
			productRefGroup = ${PBX.productsGroup} /* Products */;
			projectDirPath = "";
			projectRoot = "";
			targets = (
				${PBX.target} /* App */,
			);
		};
/* End PBXProject section */

/* Begin PBXResourcesBuildPhase section */
		${PBX.resourcesPhase} /* Resources */ = {
			isa = PBXResourcesBuildPhase;
			buildActionMask = 2147483647;
			files = (
				${PBX.assetsBuild} /* Assets.xcassets in Resources */,
				${PBX.wwwBuild} /* www in Resources */,
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXResourcesBuildPhase section */

/* Begin PBXSourcesBuildPhase section */
		${PBX.sourcesPhase} /* Sources */ = {
			isa = PBXSourcesBuildPhase;
			buildActionMask = 2147483647;
			files = (
				${PBX.appDelegateBuild} /* AppDelegate.swift in Sources */,
				${PBX.webViewBuild} /* WebViewController.swift in Sources */,
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXSourcesBuildPhase section */

/* Begin XCBuildConfiguration section */
		${PBX.projectDebug} /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				ALWAYS_SEARCH_USER_PATHS = NO;
				CLANG_ENABLE_MODULES = YES;
				CLANG_ENABLE_OBJC_ARC = YES;
				COPY_PHASE_STRIP = NO;
				DEBUG_INFORMATION_FORMAT = dwarf;
				ENABLE_TESTABILITY = YES;
				ENABLE_USER_SCRIPT_SANDBOXING = YES;
				GCC_C_LANGUAGE_STANDARD = gnu17;
				GCC_NO_COMMON_BLOCKS = YES;
				GCC_OPTIMIZATION_LEVEL = 0;
				GCC_PREPROCESSOR_DEFINITIONS = (
					"DEBUG=1",
					"$(inherited)",
				);
				IPHONEOS_DEPLOYMENT_TARGET = ${config.ios.deploymentTarget};
				ONLY_ACTIVE_ARCH = YES;
				SDKROOT = iphoneos;
				SWIFT_ACTIVE_COMPILATION_CONDITIONS = "DEBUG $(inherited)";
				SWIFT_OPTIMIZATION_LEVEL = "-Onone";
			};
			name = Debug;
		};
		${PBX.projectRelease} /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				ALWAYS_SEARCH_USER_PATHS = NO;
				CLANG_ENABLE_MODULES = YES;
				CLANG_ENABLE_OBJC_ARC = YES;
				COPY_PHASE_STRIP = NO;
				DEBUG_INFORMATION_FORMAT = "dwarf-with-dsym";
				ENABLE_NS_ASSERTIONS = NO;
				ENABLE_USER_SCRIPT_SANDBOXING = YES;
				GCC_C_LANGUAGE_STANDARD = gnu17;
				GCC_NO_COMMON_BLOCKS = YES;
				IPHONEOS_DEPLOYMENT_TARGET = ${config.ios.deploymentTarget};
				SDKROOT = iphoneos;
				SWIFT_COMPILATION_MODE = wholemodule;
				VALIDATE_PRODUCT = YES;
			};
			name = Release;
		};
		${PBX.targetDebug} /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;
				CODE_SIGN_STYLE = Automatic;
				CURRENT_PROJECT_VERSION = ${config.ios.buildNumber};${teamLine}
				GENERATE_INFOPLIST_FILE = NO;
				INFOPLIST_FILE = App/Info.plist;
				IPHONEOS_DEPLOYMENT_TARGET = ${config.ios.deploymentTarget};
				LD_RUNPATH_SEARCH_PATHS = (
					"$(inherited)",
					"@executable_path/Frameworks",
				);
				MARKETING_VERSION = ${config.version};
				PRODUCT_BUNDLE_IDENTIFIER = ${config.packageId};
				PRODUCT_NAME = "$(TARGET_NAME)";
				SWIFT_EMIT_LOC_STRINGS = YES;
				SWIFT_VERSION = 5.0;
				TARGETED_DEVICE_FAMILY = "1,2";
			};
			name = Debug;
		};
		${PBX.targetRelease} /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;
				CODE_SIGN_STYLE = Automatic;
				CURRENT_PROJECT_VERSION = ${config.ios.buildNumber};${teamLine}
				GENERATE_INFOPLIST_FILE = NO;
				INFOPLIST_FILE = App/Info.plist;
				IPHONEOS_DEPLOYMENT_TARGET = ${config.ios.deploymentTarget};
				LD_RUNPATH_SEARCH_PATHS = (
					"$(inherited)",
					"@executable_path/Frameworks",
				);
				MARKETING_VERSION = ${config.version};
				PRODUCT_BUNDLE_IDENTIFIER = ${config.packageId};
				PRODUCT_NAME = "$(TARGET_NAME)";
				SWIFT_EMIT_LOC_STRINGS = YES;
				SWIFT_VERSION = 5.0;
				TARGETED_DEVICE_FAMILY = "1,2";
			};
			name = Release;
		};
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
		${PBX.projectConfigList} /* Build configuration list for PBXProject "App" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				${PBX.projectDebug} /* Debug */,
				${PBX.projectRelease} /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
		${PBX.targetConfigList} /* Build configuration list for PBXNativeTarget "App" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				${PBX.targetDebug} /* Debug */,
				${PBX.targetRelease} /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
/* End XCConfigurationList section */
	};
	rootObject = ${PBX.project} /* Project object */;
}
`;
}

function renderScheme() {
  const ref = `<BuildableReference BuildableIdentifier = "primary" BlueprintIdentifier = "${PBX.target}" BuildableName = "App.app" BlueprintName = "App" ReferencedContainer = "container:App.xcodeproj"></BuildableReference>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion = "1500" version = "1.7">
   <BuildAction parallelizeBuildables = "YES" buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry buildForTesting = "YES" buildForRunning = "YES" buildForProfiling = "YES" buildForArchiving = "YES" buildForAnalyzing = "YES">
            ${ref}
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv = "YES"></TestAction>
   <LaunchAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle = "0" useCustomWorkingDirectory = "NO" ignoresPersistentStateOnLaunch = "NO" debugDocumentVersioning = "YES" debugServiceExtension = "internal" allowLocationSimulation = "YES">
      <BuildableProductRunnable runnableDebuggingMode = "0">
         ${ref}
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction buildConfiguration = "Release" shouldUseLaunchSchemeArgsEnv = "YES" savedToolIdentifier = "" useCustomWorkingDirectory = "NO" debugDocumentVersioning = "YES">
      <BuildableProductRunnable runnableDebuggingMode = "0">
         ${ref}
      </BuildableProductRunnable>
   </ProfileAction>
   <AnalyzeAction buildConfiguration = "Debug"></AnalyzeAction>
   <ArchiveAction buildConfiguration = "Release" revealArchiveInOrganizer = "YES"></ArchiveAction>
</Scheme>
`;
}

/** Generate the native Xcode project, Swift sources and asset catalogs. */
export async function generateIosProject({ config, web, logger = createSilentLogger() }) {
  const projectDir = path.join(config.workDir, 'ios');
  const appSrcDir = path.join(projectDir, 'App');
  const xcodeprojDir = path.join(projectDir, 'App.xcodeproj');
  const wwwDir = path.join(appSrcDir, 'www');

  await ensureDir(projectDir);
  await emptyDir(appSrcDir);

  const local = web.mode === 'dist';
  if (local) await copyDir(web.dir, wwwDir);
  else await ensureDir(wwwDir);

  const remoteUrl = local ? '' : config.web.url;

  await Promise.all([
    generateIosAssets(config, path.join(appSrcDir, 'Assets.xcassets')),
    writeFileEnsure(path.join(appSrcDir, 'AppDelegate.swift'), renderAppDelegate(config)),
    writeFileEnsure(path.join(appSrcDir, 'WebViewController.swift'), renderWebViewController(config)),
    writeFileEnsure(path.join(appSrcDir, 'Info.plist'), renderInfoPlist(config, remoteUrl)),
    writeFileEnsure(path.join(xcodeprojDir, 'project.pbxproj'), renderPbxproj(config)),
    writeFileEnsure(
      path.join(xcodeprojDir, 'xcshareddata', 'xcschemes', 'App.xcscheme'),
      renderScheme(),
    ),
  ]);

  return { projectDir, appSrcDir, xcodeprojDir, wwwDir };
}

function exportOptionsPlist(method, teamId) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>method</key>
    <string>${escapeXml(method)}</string>
    <key>signingStyle</key>
    <string>automatic</string>
    <key>teamID</key>
    <string>${escapeXml(teamId)}</string>
    <key>compileBitcode</key>
    <false/>
    <key>stripSwiftSymbols</key>
    <true/>
</dict>
</plist>
`;
}

/** Archive the Xcode project and produce an IPA (signed when ios.teamId is set). */
export async function buildIos(ctx) {
  const { config, formats, logger, toolchains } = ctx;
  void formats;
  const runner = ctx.runner || runCommand;
  await toolchains.ensure('xcode');
  const web = ctx.web || { mode: config.web.mode, url: config.web.url, dir: path.join(config.workDir, 'web') };
  const project = await generateIosProject({ config, web, logger });
  const buildDir = path.join(project.projectDir, 'build');
  await emptyDir(buildDir);
  const archivePath = path.join(buildDir, 'App.xcarchive');
  const derivedData = path.join(project.projectDir, 'DerivedData');

  const baseArgs = [
    '-project',
    project.xcodeprojDir,
    '-scheme',
    'App',
    '-configuration',
    'Release',
    '-destination',
    'generic/platform=iOS',
    '-derivedDataPath',
    derivedData,
  ];

  const teamId = config.ios.teamId;
  let ipaSource = null;
  let archiveLog = null;

  if (teamId) {
    logger.info('  Archiving iOS app with automatic signing...');
    const archive = await runner(
      'xcodebuild',
      [
        ...baseArgs,
        '-archivePath',
        archivePath,
        '-allowProvisioningUpdates',
        `DEVELOPMENT_TEAM=${teamId}`,
        'CODE_SIGN_STYLE=Automatic',
        'archive',
      ],
      { cwd: project.projectDir, env: toolchains.env, logger },
    );
    archiveLog = await writeBuildLog(config, 'ios-archive', archive);
    if (!archive.ok) {
      throw new BuildError(`Xcode archive failed (exit code ${archive.code}).`, {
        hint: runHint(archive, archiveLog),
      });
    }
    const exportDir = path.join(buildDir, 'export');
    const plistPath = path.join(buildDir, 'ExportOptions.plist');
    await writeFileEnsure(plistPath, exportOptionsPlist(config.ios.exportMethod, teamId));
    logger.info(`  Exporting IPA (${config.ios.exportMethod})...`);
    const exported = await runner(
      'xcodebuild',
      [
        '-exportArchive',
        '-archivePath',
        archivePath,
        '-exportPath',
        exportDir,
        '-exportOptionsPlist',
        plistPath,
        '-allowProvisioningUpdates',
      ],
      { cwd: project.projectDir, env: toolchains.env, logger },
    );
    const exportLog = await writeBuildLog(config, 'ios-export', exported);
    if (!exported.ok) {
      throw new BuildError(`Xcode could not export the IPA (exit code ${exported.code}).`, {
        hint: runHint(exported, exportLog),
      });
    }
    const candidates = await findArtifactsByExtension(exportDir, ['.ipa']);
    ipaSource = candidates[0] || null;
  } else {
    logger.info('  Archiving iOS app (unsigned IPA)...');
    const archive = await runner(
      'xcodebuild',
      [
        ...baseArgs,
        '-archivePath',
        archivePath,
        'CODE_SIGNING_ALLOWED=NO',
        'CODE_SIGNING_REQUIRED=NO',
        'CODE_SIGN_IDENTITY=',
        'archive',
      ],
      { cwd: project.projectDir, env: toolchains.env, logger },
    );
    archiveLog = await writeBuildLog(config, 'ios-archive', archive);
    if (!archive.ok) {
      throw new BuildError(`Xcode archive failed (exit code ${archive.code}).`, {
        hint: runHint(archive, archiveLog),
      });
    }
    const appPath = path.join(archivePath, 'Products', 'Applications', 'App.app');
    if (!(await pathExists(appPath))) {
      throw new BuildError('Xcode finished, but App.app was not found in the archive.', {
        hint: `Inspect the archive log: ${archiveLog}`,
      });
    }
    const payloadDir = path.join(buildDir, 'Payload');
    await copyDir(appPath, path.join(payloadDir, 'App.app'));
    const ipaPath = path.join(buildDir, 'App.ipa');
    const zip = await runner('ditto', ['-c', '-k', '--keepParent', 'Payload/App.app', ipaPath], {
      cwd: buildDir,
      env: toolchains.env,
      logger,
    });
    if (!zip.ok) {
      const log = await writeBuildLog(config, 'ios-package', zip);
      throw new BuildError('Could not package the unsigned IPA with ditto.', { hint: runHint(zip, log) });
    }
    ipaSource = ipaPath;
  }

  if (!ipaSource || !(await pathExists(ipaSource))) {
    throw new BuildError('The iOS build finished without producing an IPA file.', {
      hint: archiveLog ? `Inspect the archive log: ${archiveLog}` : undefined,
    });
  }
  return [await publishArtifact(ipaSource, config, 'ios', 'ipa', logger)];
}

export { renderInfoPlist, renderPbxproj, exportOptionsPlist };
