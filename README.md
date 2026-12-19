# ⚡ Bolt Browser
[Download Android APK](https://github.com/niklas-h1y/Bolt-Browser/releases/download/v0.1-debug/Bolt_Browser.apk)
Bolt Browser has a desktop Electron browser, an Android browser, and a lightweight hosted start page.

- **Desktop:** Electron + Chromium, tabs, downloads, workspaces, Split View, ephemeral tabs, per-site Auto-Shred, reader mode, browsing history, privacy tools, Manifest V3 extension loading, and **Bolt Search**. Search queries from the address bar and new-tab page open a native Bolt-branded results page at `bolt://search`; live results are currently retrieved through DuckDuckGo's HTML search endpoint. Bolt owns the results UI and navigation, while the provider remains replaceable. Built-in pages include `bolt://search`, `bolt://history`, `bolt://privacy`, `bolt://help` and `bolt://quit`.
- **Android:** native browser chrome powered by Mozilla GeckoView (the Firefox engine), with tabs, isolated private-mode ephemeral tabs, navigation, bookmarks, history and GeckoView WebExtensions.
- **Hosted start page:** lightweight PWA in `mobile/`.

## Android browser

The native Android project is in `app/`. It uses Mozilla's stable GeckoView Maven artifact rather than Android System WebView. GeckoView is a browser engine intended for embedding in Android browsers.

Open the repository in Android Studio and build **Build → Build Bundle(s) / APK(s) → Build APK(s)**. The debug APK is at `app/build/outputs/apk/debug/app-debug.apk`. GitHub Actions also builds it on Android project changes.

The Android browser keeps its own top address bar, tab strip and bottom navigation controls. GeckoView renders website content underneath those controls.

## Android extensions

Open the menu → **Install extension (.xpi)** to choose a Mozilla-signed WebExtension package. Open **Extensions** to see installed add-ons and uninstall them. GeckoView validates the XPI signature and Bolt asks before granting the extension's requested permissions.

Important compatibility notes:
- GeckoView supports Firefox WebExtensions, not every Chrome-only extension API.
- The Android installer accepts Mozilla-signed `.xpi` packages. Unpacked extension folders and unsigned ZIP files are not installable through GeckoView's normal add-on installation API.
- The existing `extensions/` sample is a Chromium Manifest V3 desktop example; it may need changes and Mozilla signing before it can run on Android.
- Extensions installed through GeckoView persist across app restarts.

## Desktop

**Windows (zero-setup AI):** Download `Bolt-Browser-Setup-*.exe` from the latest successful [Windows installer workflow](https://github.com/niklas-h1y/Bolt-Browser/actions/workflows/windows.yml) and open it. Bolt Browser installs with desktop and Start Menu shortcuts; no separate Node.js, Ollama, terminal commands, or manual model setup is required. On first launch, BoltAI automatically downloads the compatible Ollama runtime and the default `qwen2.5:1.5b` model into the user's app-data folder, verifies the runtime archive checksum, starts the local AI service, and shows setup progress in the BoltAI panel. The first launch requires an internet connection and can take time: the runtime archive is large and the model download is additional. AI chat becomes available automatically when setup completes. Browser use remains available while AI prepares. New pushes to `main` and published releases build a fresh setup file automatically. The installer keeps browser data when the app is uninstalled. Automatic runtime bootstrap currently targets Windows x64 and ARM64; other desktop platforms still require a separately installed Ollama runtime.

**Automatic updates:** Windows desktop builds check GitHub Releases in the background, download published updates automatically, and show a **Restart & install** button in **Menu → About** when an update is ready. Install the latest updater-enabled setup once from the Windows installer workflow; older installations do not contain the updater and need this one-time reinstall. Future versions are delivered without rerunning the setup file. To publish an update, increment `version` in `package.json`, push a matching version tag such as `v1.0.2`, and the tagged-release workflow builds and publishes the installer plus `latest.yml` update metadata. Updates are currently enabled for packaged Windows builds (NSIS); development builds and macOS/Linux are not auto-updated.

For development, install Node.js 20+, then run `npm install` and `npm start`. See `extensions/README.md` for desktop extension instructions.

## Split View and temporary browsing

**Desktop Split View:** Right-click a tab and choose **Open in Split View**, or use the toolbar's **Split** button to pair the active tab with another tab in the current workspace. Drag the vertical divider to resize the panes. Clicking either pane makes it active for the address bar, navigation controls and keyboard shortcuts. Use **Swap** or **Exit split** in the toolbar to change the layout.

**Ephemeral tabs:** Choose **New ephemeral tab** from the desktop menu. It uses a unique, non-persistent Electron session partition; its cookies, local storage, IndexedDB and cache are not written to a persistent browser profile. The tab is excluded from history, session restoration and browser backups, and its temporary session data is cleared when it closes. Android offers **New ephemeral tab** in the menu using GeckoView private mode; closing that session discards its private browsing state.

**Auto-Shred on Close:** On desktop, open the Privacy dashboard or `bolt://privacy` while viewing a website and enable **Auto-Shred on Close** for that origin. Bolt clears that origin's stored site data after its last open tab closes. The preference is kept locally; the site's cookies and storage are not. This is origin-scoped cleanup, not a secure-erasure guarantee for every copy held by the operating system, the website, or remote services.

## Hosted start page

The `mobile/` directory is a lightweight PWA, not the Android browser itself. See [MOBILE.md](MOBILE.md).

**Important:** GitHub Pages hosts only static files; it does not run the native Android or desktop browser app.

## Google Play Store Android App Bundle

GitHub Actions builds the debug APK and a separate release Android App Bundle (AAB). Download the `bolt-browser-playstore-aab` artifact from the Android workflow run. The release bundle is signed when all four repository secrets below are configured; without them, the workflow still produces an unsigned AAB for testing. The existing `bolt-browser-android-debug` APK artifact remains available.

To enable release signing, create an upload keystore and add these under **Repository → Settings → Secrets and variables → Actions → New repository secret**:

- `ANDROID_KEYSTORE_BASE64` — the keystore file encoded as a single base64 string.
- `ANDROID_KEYSTORE_PASSWORD` — the keystore password.
- `ANDROID_KEY_ALIAS` — the key alias.
- `ANDROID_KEY_PASSWORD` — the key password.

Generate a keystore and its base64 value in one line (replace the sample alias and use a strong password):

```sh
keytool -genkeypair -v -keystore release.keystore -alias bolt-upload -keyalg RSA -keysize 2048 -validity 10000 && base64 -w 0 release.keystore
```

Copy the base64 output into `ANDROID_KEYSTORE_BASE64`, and save the exact keystore password, alias, and key password in the other three secrets. Keep `release.keystore` and all passwords private; do not commit them. For production distribution, enroll in Google Play App Signing and retain a secure backup of your upload key.
