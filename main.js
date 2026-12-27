const { app, BrowserWindow, WebContentsView, Menu, ipcMain, dialog, session, shell, protocol, net, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL, fileURLToPath } = require('node:url');
const crypto = require('node:crypto');
const os = require('node:os');
const { searchBolt, resolveEndpoint } = require('./bolt-search');
const extractZip = require('extract-zip');
const { configurePermissions, DEFAULTS: DEFAULT_PERMISSION_SETTINGS } = require('./permissions');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const { autoUpdater } = require('electron-updater');

protocol.registerSchemesAsPrivileged([{ scheme: 'bolt', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
// Use an English Chromium locale regardless of the host operating-system language.
app.commandLine.appendSwitch('lang', 'en-US');
// Set BOLT_GOOGLE_API_KEY in the build environment; never commit a private API key.
if (process.env.BOLT_GOOGLE_API_KEY && !process.env.GOOGLE_API_KEY) process.env.GOOGLE_API_KEY = process.env.BOLT_GOOGLE_API_KEY;

let win;
let tabs = new Map();
let activeTabId = null;
let workspaces = ['Personal'];
let activeWorkspace = 'Personal';
let historyEntries = [];
let overlayOpen = false;
let extensionPopupWindows = new Map();
let nextTabId = 1;
let chromeHidden = false;
let boltAiSidebarOpen = false;
let permissionManager;
let extensionManager;
let permissionSettings = { ...DEFAULT_PERMISSION_SETTINGS };
let siteOverrides = {};
let shieldEnabled = true;
let blockedRequestCount = 0;
let shieldRequestListener = null;
let uiSettings = { theme: 'bolt-dark', accent: '#b8f36b', searchEngine: 'bolt', searchServiceUrl: process.env.BOLT_SEARCH_API_URL || '', startup: 'newtab', newTabBackground: 'default', newTabBackgroundImage: '', restoreSession: true };
let sessionSaveTimer = null;
let resourceMonitorTimer = null;
let updateState = { status: 'idle' };
let splitView = null;
let splitDividerView = null;
let isRestoringSession = false;
let pendingProtocolUrl = process.argv.find(arg => /^bolt:\/\//i.test(arg)) || null;
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const sessionPath = () => path.join(app.getPath('userData'), 'session.json');
function loadSettings() { try { const saved = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); permissionSettings = { ...DEFAULT_PERMISSION_SETTINGS, ...(saved.permissions || {}) }; siteOverrides = saved.siteOverrides && typeof saved.siteOverrides === 'object' && !Array.isArray(saved.siteOverrides) ? saved.siteOverrides : {}; shieldEnabled = saved.shieldEnabled !== false; uiSettings = { ...uiSettings, ...(saved.uiSettings || {}) }; uiSettings.searchEngine = 'bolt'; if (uiSettings.searchServiceUrl) process.env.BOLT_SEARCH_API_URL = uiSettings.searchServiceUrl; workspaces = Array.isArray(saved.workspaces) ? [...new Set(saved.workspaces.filter(name => typeof name === 'string' && /^[\w -]{1,24}$/.test(name)))].slice(0, 12) : ['Personal']; if (!workspaces.length) workspaces = ['Personal']; activeWorkspace = workspaces.includes(saved.activeWorkspace) ? saved.activeWorkspace : workspaces[0]; historyEntries = Array.isArray(saved.history) ? saved.history.filter(entry => entry && typeof entry.url === 'string' && (entry.url.startsWith('http://') || entry.url.startsWith('https://'))).slice(-500) : []; } catch (_) {} }
function saveSettings() { fs.mkdirSync(path.dirname(settingsPath()), { recursive: true }); fs.writeFileSync(settingsPath(), JSON.stringify({ permissions: permissionSettings, siteOverrides, shieldEnabled, uiSettings, workspaces, activeWorkspace, history: historyEntries }, null, 2), 'utf8'); }

const boltProtocolSessions = new WeakSet();
async function handleBoltProtocol(request) {
  let host;
  try { host = new URL(request.url).hostname.toLowerCase(); }
  catch (_) { return new Response('Invalid Bolt URL', { status: 400 }); }
  if (host === 'quit') { app.quit(); return new Response('Bolt Browser is closing.', { status: 200 }); }
  const file = host === 'newtab' ? 'newtab.html' : host === 'search' ? 'search.html' : host === 'extensions' ? 'extensions.html' : ['history', 'privacy', 'help'].includes(host) ? 'internal.html' : null;
  if (!file) {
    try {
      const html = await fs.promises.readFile(path.join(__dirname, 'bolt-error.html'), 'utf8');
      return new Response(html, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    } catch (error) {
      console.error('Could not load Bolt not-found page:', error);
      return new Response('Bolt page not found.', { status: 404 });
    }
  }
  try {
    const html = await fs.promises.readFile(path.join(__dirname, file), 'utf8');
    return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Could not load Bolt internal page:', file, error);
    return new Response('Bolt internal page could not be loaded.', { status: 500 });
  }
}
function registerBoltProtocol(ses) {
  if (!ses || boltProtocolSessions.has(ses)) return;
  ses.protocol.handle('bolt', handleBoltProtocol);
  boltProtocolSessions.add(ses);
}

function isChromeWebStoreRequest(details) {
  try {
    const requestUrl = new URL(details.url);
    const initiator = details.initiator ? new URL(details.initiator) : null;
    // Do not interfere with the Web Store document or resources it loads.
    // The Store uses multiple Google-owned origins for its application bundle,
    // account state, images, and extension metadata.
    return requestUrl.hostname === 'chromewebstore.google.com'
      || requestUrl.hostname === 'chrome.google.com'
      || initiator?.hostname === 'chromewebstore.google.com'
      || initiator?.hostname === 'chrome.google.com';
  } catch (_) { return false; }
}
function isBlockedAdRequest(rawUrl) {
  try {
    const u = new URL(rawUrl); const host = u.hostname.toLowerCase(); const pathName = u.pathname.toLowerCase();
    const domains = ['doubleclick.net','googlesyndication.com','google-analytics.com','googletagmanager.com','googleadservices.com','adnxs.com','taboola.com','outbrain.com','scorecardresearch.com','adform.net','adroll.com','criteo.com','adsrvr.org','rubiconproject.com','pubmatic.com','openx.net','casalemedia.com','demdex.net','quantserve.com','hotjar.com','segment.io','segment.com','mixpanel.com','amplitude.com','branch.io','appsflyer.com','adjust.com','pixel.facebook.com','connect.facebook.net'];
    if (domains.some(domain => host === domain || host.endsWith('.' + domain))) return true;
    if (host === 'facebook.net' && pathName.startsWith('/tr')) return true;
    return false;
  } catch (_) { return false; }
}
function configureShield(ses) {
  if (shieldRequestListener) ses.webRequest.onBeforeRequest(null);
  shieldRequestListener = (details, callback) => {
    const blocked = shieldEnabled && !isChromeWebStoreRequest(details) && isBlockedAdRequest(details.url);
    if (blocked) { blockedRequestCount += 1; send('shield-count', blockedRequestCount); }
    callback({ cancel: blocked });
  };
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, shieldRequestListener);
  send('shield-state', { enabled: shieldEnabled, blocked: blockedRequestCount });
}
function setShieldEnabled(enabled) {
  shieldEnabled = Boolean(enabled); saveSettings();
  if (!shieldEnabled) blockedRequestCount = 0;
  send('shield-state', { enabled: shieldEnabled, blocked: blockedRequestCount });
  return { enabled: shieldEnabled, blocked: blockedRequestCount };
}
const partition = 'persist:bolt';
const browserSession = () => session.fromPartition(partition);
const workspaceSessions = new Map();
const workspacePermissionManagers = new Map();
function workspacePartition(name) {
  if (name === 'Personal') return partition;
  const slug = crypto.createHash('sha256').update(String(name)).digest('hex').slice(0, 20);
  return 'persist:bolt-workspace-' + slug;
}
function workspaceSession(name) {
  const key = workspacePartition(name);
  if (workspaceSessions.has(key)) return workspaceSessions.get(key);
  const ses = session.fromPartition(key);
  registerBoltProtocol(ses);
  const ua = cleanChromeUserAgent(ses.getUserAgent());
  ses.setUserAgent(ua);
  ses.webRequest.onBeforeSendHeaders((details, callback) => { details.requestHeaders['User-Agent'] = ua; details.requestHeaders['Accept-Language'] = 'en-US,en;q=0.9'; callback({ requestHeaders: details.requestHeaders }); });
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const blocked = shieldEnabled && !isChromeWebStoreRequest(details) && isBlockedAdRequest(details.url);
    if (blocked) { blockedRequestCount += 1; send('shield-count', blockedRequestCount); }
    callback({ cancel: blocked });
  });
  const manager = configurePermissions({ ses, getWindow: () => win, getSettings: () => permissionSettings, getSiteOverrides: () => siteOverrides });
  workspaceSessions.set(key, ses);
  workspacePermissionManagers.set(key, manager);
  return ses;
}
// Electron 35+ exposes extension methods on ses.extensions; older versions expose them on ses.
const browserExtensions = () => {
  const ses = browserSession();
  // Remove Electron/Bolt product tokens from requests made by the browser session.
  const cleanUserAgent = cleanChromeUserAgent(ses.getUserAgent());
  ses.setUserAgent(cleanUserAgent);
  const extApi = ses.extensions || ses;
  return extApi;
};
const extensionStorePath = () => path.join(app.getPath('userData'), 'extensions.json');
let extensionPaths = [];

function cleanChromeUserAgent(userAgent) {
  return String(userAgent || '')
    .replace(/\s*Electron\/[\d.]+/gi, '')
    .replace(/\s*Bolt[\w-]*\/[\d.]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
function showWebStoreInstallToast(webContents, message) {
  if (webContents && !webContents.isDestroyed()) {
    const safeMessage = JSON.stringify(String(message));
    webContents.executeJavaScript(`(() => {
      const old = document.getElementById('bolt-install-toast');
      if (old) old.remove();
      const toast = document.createElement('div');
      toast.id = 'bolt-install-toast';
      toast.textContent = ${safeMessage};
      Object.assign(toast.style, {
        position: 'fixed', zIndex: '2147483647', right: '24px', bottom: '24px',
        padding: '12px 18px', borderRadius: '10px', background: '#20251d',
        color: '#eaffd2', border: '1px solid #b8f36b', font: '13px sans-serif',
        boxShadow: '0 4px 24px #0008'
      });
      document.documentElement.appendChild(toast);
      setTimeout(() => toast.remove(), 4500);
    })()`).catch(() => {});
  }
}
function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function publishUpdateState(state) { updateState = state; send('updates-state', state); }

function configureAutoUpdates() {
  // The current public release pipeline publishes Windows NSIS installers to GitHub Releases.
  // Development builds and unsupported desktop platforms must never contact the updater.
  if (!app.isPackaged || process.platform !== 'win32') return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on('checking-for-update', () => publishUpdateState({ status: 'checking' }));
  autoUpdater.on('update-available', info => publishUpdateState({ status: 'available', version: info.version }));
  autoUpdater.on('update-not-available', info => publishUpdateState({ status: 'current', version: info.version }));
  autoUpdater.on('download-progress', progress => publishUpdateState({ status: 'downloading', percent: Math.round(progress.percent || 0) }));
  autoUpdater.on('update-downloaded', info => publishUpdateState({ status: 'downloaded', version: info.version }));
  autoUpdater.on('error', error => {
    console.warn('Automatic update check failed:', error.message);
    publishUpdateState({ status: 'error', message: error.message });
  });
  const check = () => autoUpdater.checkForUpdates().catch(error => {
    console.warn('Automatic update check failed:', error.message);
    send('updates-state', { status: 'error', message: error.message });
  });
  setTimeout(check, 10000);
  setInterval(check, 4 * 60 * 60 * 1000);
}

function publicUiSettings() {
  return { ...uiSettings, newTabBackgroundImage: uiSettings.newTabBackgroundImage && fs.existsSync(uiSettings.newTabBackgroundImage) ? pathToFileURL(uiSettings.newTabBackgroundImage).href : '' };
}
function publishUiSettings() {
  const payload = publicUiSettings();
  if (win && !win.isDestroyed()) win.webContents.send('ui-settings-updated', payload);

  for (const { view } of tabs.values()) {
    const webContents = view?.webContents;
    if (!webContents || webContents.isDestroyed()) continue;
    try {
      const senderUrl = new URL(webContents.getURL());
      if (senderUrl.protocol !== 'file:' || senderUrl.search || senderUrl.hash) continue;
      const senderPath = path.resolve(fileURLToPath(senderUrl));
      const expectedPath = path.resolve(path.join(__dirname, path.basename(senderPath)));
      if (senderPath !== expectedPath || path.basename(senderPath) !== 'newtab.html') continue;
      webContents.send('ui-settings-updated', payload);
    } catch (_) {}
  }
}
function handleExternalProtocol(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'bolt:' || !['newtab', 'extensions', 'history', 'privacy', 'help', 'quit'].includes(parsed.hostname)) return false;
    if (parsed.hostname === 'quit') { app.quit(); return true; }
    if (win && !win.isDestroyed()) createTab(rawUrl); else pendingProtocolUrl = rawUrl;
    return true;
  } catch (_) { return false; }
}
app.on('open-url', (event, url) => { event.preventDefault(); handleExternalProtocol(url); });

function attachDevToolsShortcut(webContents) {
  if (!webContents || webContents.isDestroyed()) return;
  webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') { event.preventDefault(); if (!webContents.isDestroyed()) webContents.toggleDevTools(); return; }
    const entry = [...tabs.entries()].find(([, item]) => item.view.webContents === webContents);
    if (!entry) return;
    const [id, item] = entry;
    focusTabPane(id);
    const mod = Boolean(input.control || input.meta), key = String(input.key || '').toLowerCase();
    if (mod && key === 'l') { event.preventDefault(); send('focus-address', true); return; }
    if (mod && key === 't') {
      event.preventDefault();
      const options = { workspace: item.workspace || activeWorkspace };
      if (item.ephemeral) options.ephemeral = true; else if (item.incognito) options.incognito = true;
      createTab('bolt://newtab', options); return;
    }
    if (mod && input.shift && key === 'e') { event.preventDefault(); createTab('bolt://newtab', { workspace: item.workspace || activeWorkspace, ephemeral: true }); return; }
    if (mod && key === 'w') { event.preventDefault(); closeTab(id); return; }
    if ((mod && key === 'r') || input.key === 'F5') { event.preventDefault(); if (item.crashedUrl && (item.crashedUrl.startsWith('http://') || item.crashedUrl.startsWith('https://'))) { const target = item.crashedUrl; item.crashedUrl = null; item.crashPage = false; webContents.loadURL(target); } else webContents.reload(); return; }
    if (input.alt && input.key === 'ArrowLeft' && webContents.navigationHistory.canGoBack()) { event.preventDefault(); webContents.navigationHistory.goBack(); return; }
    if (input.alt && input.key === 'ArrowRight' && webContents.navigationHistory.canGoForward()) { event.preventDefault(); webContents.navigationHistory.goForward(); }
  });
}

function displayUrl(rawUrl) {
  const value = String(rawUrl || '');
  if (!value || value === 'about:blank') return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'bolt:' && parsed.hostname === 'search') {
      const query = parsed.searchParams.get('q') || '';
      return 'https://bolt.browser.com/?q=' + encodeURIComponent(query);
    }
    if (parsed.protocol === 'file:') {
      const page = path.basename(decodeURIComponent(parsed.pathname)).toLowerCase();
      if (page === 'newtab.html') return '';
      if (page === 'extensions.html') return 'bolt://extensions';
      if (page === 'internal.html') return 'bolt://' + (new URL(value).searchParams.get('page') || 'help');
      if (page === 'crash.html') return 'Page crashed';
    }
  } catch (_) {}
  return value;
}
function sessionSafeUrl(webContents) {
  try {
    const raw = webContents.getURL();
    const parsed = new URL(raw);
    if (parsed.protocol === 'file:') {
      const file = path.basename(decodeURIComponent(parsed.pathname)).toLowerCase();
      if (file === 'newtab.html') return 'bolt://newtab';
      if (file === 'extensions.html') return 'bolt://extensions';
      if (file === 'internal.html') return 'bolt://' + (parsed.searchParams.get('page') || 'help');
      return null;
    }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      parsed.username = '';
      parsed.password = '';
      return parsed.toString();
    }
    if (parsed.protocol === 'bolt:' && ['newtab', 'extensions', 'history', 'privacy', 'help'].includes(parsed.hostname)) return parsed.toString();
  } catch (_) {}
  return null;
}
function saveSessionNow() {
  if (isRestoringSession) return;
  if (!uiSettings.restoreSession) { try { fs.rmSync(sessionPath(), { force: true }); } catch (_) {} return; }
  try {
    const entries = [...tabs.entries()].filter(([, item]) => !item.incognito && !item.ephemeral).map(([id, item]) => ({
      url: sessionSafeUrl(item.view.webContents) || 'bolt://newtab',
      group: typeof item.group === 'string' ? item.group.slice(0, 24) : '',
      workspace: item.workspace || 'Personal'
    }));
    const persistentIds = [...tabs.entries()].filter(([, item]) => !item.incognito && !item.ephemeral).map(([id]) => id);
    const activeIndex = Math.max(0, persistentIds.indexOf(activeTabId));
    fs.mkdirSync(path.dirname(sessionPath()), { recursive: true });
    fs.writeFileSync(sessionPath(), JSON.stringify({ version: 1, tabs: entries, activeIndex }, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch (error) { console.error('Could not save browser session:', error); }
}
function scheduleSessionSave() {
  if (isRestoringSession) return;
  clearTimeout(sessionSaveTimer);
  sessionSaveTimer = setTimeout(saveSessionNow, 350);
}
function restoreSession() {
  if (!uiSettings.restoreSession) { createTab(); return; }
  let saved;
  try { saved = JSON.parse(fs.readFileSync(sessionPath(), 'utf8')); } catch (_) { saved = null; }
  const entries = Array.isArray(saved?.tabs) ? saved.tabs.slice(0, 50) : [];
  if (!entries.length) { createTab(); return; }
  isRestoringSession = true;
  try {
    const restoredIds = [];
    for (const entry of entries) {
      let url = typeof entry?.url === 'string' ? entry.url : 'bolt://newtab';
      let valid = false;
      try {
        const parsed = new URL(url);
        valid = ['http:', 'https:'].includes(parsed.protocol)
          || (parsed.protocol === 'bolt:' && ['newtab', 'extensions', 'history', 'privacy', 'help'].includes(parsed.hostname));
      } catch (_) {}
      if (!valid) url = 'bolt://newtab';
      const entryWorkspace = typeof entry.workspace === 'string' && /^[\w -]{1,24}$/.test(entry.workspace) ? entry.workspace : 'Personal';
      if (!workspaces.includes(entryWorkspace) && workspaces.length < 12) workspaces.push(entryWorkspace);
      const id = createTab(url, { workspace: entryWorkspace });
      const item = tabs.get(id);
      if (item && typeof entry.group === 'string') item.group = entry.group.slice(0, 24);
      if (item) item.workspace = entryWorkspace;
      restoredIds.push(id);
    }
    const index = Number.isInteger(saved.activeIndex) ? Math.min(Math.max(saved.activeIndex, 0), restoredIds.length - 1) : 0;
    activeWorkspace = tabs.get(restoredIds[index])?.workspace || activeWorkspace;
    activate(restoredIds[index]);
  } finally { isRestoringSession = false; }
  publishTabs();
  scheduleSessionSave();
}
function recordHistory(item, url) {
  if (!item || item.incognito || item.ephemeral || typeof url !== 'string') return;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return;
    parsed.username = '';
    parsed.password = '';
    const safeUrl = parsed.toString();
    historyEntries.push({ url: safeUrl, title: item.view.webContents.getTitle() || safeUrl, visitedAt: Date.now() });
    historyEntries = historyEntries.slice(-500);
    saveSettings();
  } catch (_) {}
}
function snapshot() {
  return [...tabs.entries()].filter(([, item]) => (item.workspace || 'Personal') === activeWorkspace).map(([id, item]) => ({
    id, url: displayUrl(item.view.webContents.getURL()), title: item.view.webContents.getTitle() || 'New tab',
    loading: item.view.webContents.isLoading(), active: id === activeTabId, incognito: Boolean(item.incognito), ephemeral: Boolean(item.ephemeral),
    splitPane: splitView?.left === id ? 'left' : splitView?.right === id ? 'right' : '', paneActive: Boolean(splitView && activeTabId === id),
    group: typeof item.group === 'string' ? item.group : '', workspace: item.workspace || 'Personal'
  }));
}
function publishTabs() { send('tabs-updated', snapshot()); scheduleSessionSave(); }
function sendSplitState() { send('split-state', splitView ? { enabled: true, left: splitView.left, right: splitView.right, ratio: splitView.ratio, activePane: splitView.activePane } : { enabled: false, left: null, right: null, ratio: 0.5, activePane: 'left' }); }
function sendActivePageState(id = activeTabId) {
  const item = tabs.get(id); if (!item || item.view.webContents.isDestroyed()) return;
  const wc = item.view.webContents;
  send('page-state', { id, url: displayUrl(wc.getURL()), title: wc.getTitle() || 'New tab', canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward() });
  send('reader-state', Boolean(item.readerCssKey)); send('incognito-state', Boolean(item.incognito || item.ephemeral));
}
function layoutViews() {
  if (!win || win.isDestroyed()) return;
  const { width, height } = win.getContentBounds();
  // AI focus mode hides browser chrome and gives the native Chromium view the
  // remaining left-hand area. WebContentsView is a native child and cannot be
  // covered reliably by DOM z-index, so reserve real window space for the AI.
  const hideChrome = chromeHidden || boltAiSidebarOpen;
  const top = hideChrome ? 0 : 116;
  const viewHeight = Math.max(100, height - top - (hideChrome ? 0 : 24));
  const sidebarWidth = boltAiSidebarOpen ? Math.min(420, Math.max(320, Math.floor(width * 0.36)), Math.max(0, width - 360)) : 0;
  const pageWidth = Math.max(180, width - sidebarWidth);
  const splitReady = Boolean(splitView && tabs.has(splitView.left) && tabs.has(splitView.right) && splitView.left !== splitView.right);
  if (splitView && !splitReady) splitView = null;
  const leftWidth = splitReady ? Math.max(180, Math.min(pageWidth - 188, Math.round(pageWidth * splitView.ratio))) : pageWidth;
  for (const [id, item] of tabs) {
    let bounds = { x: 0, y: top, width: pageWidth, height: viewHeight }, visible = id === activeTabId && (item.workspace || 'Personal') === activeWorkspace;
    if (splitReady) {
      if (id === splitView.left) { bounds = { x: 0, y: top, width: leftWidth, height: viewHeight }; visible = true; }
      else if (id === splitView.right) { bounds = { x: leftWidth + 8, y: top, width: Math.max(180, pageWidth - leftWidth - 8), height: viewHeight }; visible = true; }
      else visible = false;
    }
    item.view.setBounds(bounds); item.view.setVisible(visible && !overlayOpen);
  }
  if (splitDividerView && !splitDividerView.webContents.isDestroyed()) {
    splitDividerView.setBounds({ x: leftWidth, y: top, width: 8, height: viewHeight });
    splitDividerView.setVisible(splitReady && !overlayOpen);
  }
}
ipcMain.handle('boltai:sidebar-toggle', (event, open) => {
  if (!win || ![win.webContents, ...BrowserWindow.getAllWindows().filter(window => !window.isDestroyed() && path.basename(new URL(window.webContents.getURL() || 'file:///').pathname).toLowerCase() === 'boltai.html').map(window => window.webContents)].includes(event.sender)) throw new Error('BoltAI sidebar access denied.');
  boltAiSidebarOpen = Boolean(open);
  layoutViews();
  if (!win.isDestroyed()) win.webContents.send('boltai:window-state', boltAiSidebarOpen);
  return { open: boltAiSidebarOpen };
});

function focusTabPane(id) {
  if (!tabs.has(id) || !splitView || (id !== splitView.left && id !== splitView.right)) return;
  activeTabId = id; splitView.activePane = id === splitView.left ? 'left' : 'right';
  const item = tabs.get(id), wc = item?.view.webContents;
  if (extensionManager && wc && wc.session === browserSession() && !item.incognito && !item.ephemeral && (item.workspace || 'Personal') === 'Personal') {
    try { extensionManager.selectTab(wc); } catch (error) { console.warn('Could not select extension tab:', error.message); }
  }
  sendActivePageState(id); sendSplitState(); publishTabs();
}
function activate(id) {
  if (!tabs.has(id)) return;
  const item = tabs.get(id);
  if (splitView) {
    const leftItem = tabs.get(splitView.left), rightItem = tabs.get(splitView.right);
    if (!leftItem || !rightItem || (item.workspace || 'Personal') !== (leftItem.workspace || 'Personal')) splitView = null;
    else if (id === splitView.left) splitView.activePane = 'left';
    else if (id === splitView.right) splitView.activePane = 'right';
    else if (splitView.activePane === 'left') splitView.left = id; else splitView.right = id;
  }
  activeTabId = id; activeWorkspace = item.workspace || activeWorkspace; layoutViews();
  const wc = item.view.webContents;
  if (extensionManager && wc.session === browserSession() && !item.incognito && !item.ephemeral && (item.workspace || 'Personal') === 'Personal') {
    try { extensionManager.selectTab(wc); } catch (error) { console.warn('Could not select extension tab:', error.message); }
  }
  sendActivePageState(id); sendSplitState(); publishTabs();
}
function openSplitView(id) {
  id = Number(id); const target = tabs.get(id); if (!target) throw new Error('Tab not found.');
  let otherId = activeTabId;
  if (!tabs.has(otherId) || otherId === id) otherId = [...tabs.entries()].find(([tabId, item]) => tabId !== id && (item.workspace || 'Personal') === (target.workspace || 'Personal'))?.[0];
  if (!otherId || !tabs.has(otherId)) throw new Error('Open another tab in this workspace before using Split View.');
  if ((tabs.get(otherId).workspace || 'Personal') !== (target.workspace || 'Personal')) throw new Error('Split View only supports tabs from the same workspace.');
  splitView = { left: otherId, right: id, ratio: 0.5, activePane: 'right' }; activeTabId = id; activeWorkspace = target.workspace || activeWorkspace;
  layoutViews(); sendActivePageState(id); sendSplitState(); publishTabs(); return { left: splitView.left, right: splitView.right };
}
function exitSplitView() { if (!splitView) return false; splitView = null; layoutViews(); sendSplitState(); sendActivePageState(activeTabId); publishTabs(); return true; }
function swapSplitView() {
  if (!splitView) return false;
  [splitView.left, splitView.right] = [splitView.right, splitView.left];
  splitView.activePane = splitView.activePane === 'left' ? 'right' : 'left';
  layoutViews(); sendSplitState(); publishTabs(); return true;
}
function internalPageForUrl(value) {
  const input = String(value || '').trim();
  const match = input.match(/^(?:chrome|bolt):\/\/([^/?#]+)(?:[/?#].*)?$/i);
  if (!match) return null;
  const page = match[1].toLowerCase();
  if (page === 'extensions') return 'extensions';
  if (page === 'newtab') return 'newtab';
  if (['history', 'privacy', 'help', 'quit', 'search'].includes(page)) return page;
  return 'unsupported';
}
function isExtensionsUrl(value) { return internalPageForUrl(value) === 'extensions'; }
function loadInternalPage(webContents, page, requestedUrl = '') {
  if (!webContents || webContents.isDestroyed()) return;
  if (page === 'quit') { app.quit(); return; }
  const file = page === 'extensions' ? 'extensions.html' : page === 'newtab' ? 'newtab.html' : page === 'search' ? 'search.html' : ['history', 'privacy', 'help'].includes(page) ? 'internal.html' : null;
  if (file === 'internal.html') webContents.loadFile(path.join(__dirname, file), { query: { page } });
  else if (page === 'search') {
    let query = {};
    try { query = Object.fromEntries(new URL(requestedUrl || 'bolt://search').searchParams.entries()); } catch (_) {}
    webContents.loadFile(path.join(__dirname, file), { query }).catch(error => console.error('Could not load Bolt Search page:', error));
  } else if (file) webContents.loadFile(path.join(__dirname, file));
  else if (page === 'unsupported') webContents.loadFile(path.join(__dirname, 'bolt-error.html'), { query: { address: requestedUrl || webContents.getURL() || '' } }).catch(error => console.error('Could not load Bolt not-found page:', error));
}
function openExtensionsPage(webContents) { loadInternalPage(webContents, 'extensions'); }
function navigateTo(input) {
  const value = String(input || '').trim();
  if (!value) return '';
  // The branded Bolt Search address is a display URL for the internal search page.
  try {
    const branded = new URL(value);
    if (branded.protocol === 'https:' && branded.hostname.toLowerCase() === 'bolt.browser.com' && branded.pathname === '/') {
      const query = branded.searchParams.get('q');
      if (query !== null) return 'bolt://search?q=' + encodeURIComponent(query);
    }
  } catch (_) {}
  // The official Chrome Web Store is a normal HTTPS destination, never an internal/blocked URL.
  if (/^https:\/\/chromewebstore\.google\.com\//i.test(value)) return value;
  const internalPage = internalPageForUrl(value);
  if (internalPage === 'extensions') return 'bolt://extensions';
  if (internalPage === 'newtab') return 'bolt://newtab';
  if (internalPage === 'search') return value;
  if (internalPage && internalPage !== 'unsupported') return 'bolt://' + internalPage;
  if (internalPage === 'unsupported') return '';
  if (/^(https?:|file:|about:)/i.test(value)) return value;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(value) || /^localhost(:\d+)?/.test(value)) return 'https://' + value;
  return 'bolt://search?q=' + encodeURIComponent(value);
}
function createTab(url = 'bolt://newtab', options = {}) {
  const id = nextTabId++;
  const incognito = options.incognito === true;
  const ephemeral = options.ephemeral === true;
  const privateSession = incognito || ephemeral;
  const tabWorkspace = typeof options.workspace === 'string' && workspaces.includes(options.workspace) ? options.workspace : activeWorkspace;
  const tabSession = privateSession ? session.fromPartition((ephemeral ? 'bolt-ephemeral-' : 'bolt-incognito-') + crypto.randomUUID()) : workspaceSession(tabWorkspace);
  registerBoltProtocol(tabSession);
  if (privateSession) {
    const ua = cleanChromeUserAgent(tabSession.getUserAgent());
    tabSession.setUserAgent(ua);
    tabSession.webRequest.onBeforeSendHeaders((details, callback) => { details.requestHeaders['User-Agent'] = ua; details.requestHeaders['Accept-Language'] = 'en-US,en;q=0.9'; callback({ requestHeaders: details.requestHeaders }); });
    tabSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => callback({ cancel: shieldEnabled && !isChromeWebStoreRequest(details) && isBlockedAdRequest(details.url) }));
  }
  const view = new WebContentsView({
    webPreferences: {
      session: tabSession,
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  win.contentView.addChildView(view);
  if (splitDividerView && !splitDividerView.webContents.isDestroyed()) { win.contentView.removeChildView(splitDividerView); win.contentView.addChildView(splitDividerView); }
  const item = { view, group: '', workspace: tabWorkspace, incognito, ephemeral, tabSession, lastUrl: /^https?:\/\//i.test(String(url)) ? String(url) : '', crashedUrl: null, crashPage: false };
  if (privateSession) item.permissionManager = configurePermissions({ ses: tabSession, getWindow: () => win, getSettings: () => permissionSettings, getSiteOverrides: () => siteOverrides });
  else item.permissionManager = workspacePermissionManagers.get(workspacePartition(activeWorkspace)) || permissionManager;
  tabs.set(id, item);
  const wc = view.webContents;
  if (!privateSession && tabWorkspace === 'Personal' && tabSession === browserSession() && extensionManager && win && !win.isDestroyed()) {
    try { extensionManager.addTab(wc, win); } catch (error) { console.warn('Could not register extension tab:', error.message); }
  }
  // Keep the session and each embedded page on the same Chrome-like UA.
  wc.setUserAgent(cleanChromeUserAgent(tabSession.getUserAgent()));
  wc.on('ipc-message', async (event, channel, extensionId) => {
    if (channel !== 'bolt-webstore-install' || !/^[a-p]{32}$/.test(String(extensionId || ''))) return;
    let page;
    try { page = new URL(wc.getURL()); } catch (_) { return; }
    if (page.protocol !== 'https:' || page.hostname !== 'chromewebstore.google.com') return;
    const pathId = page.pathname.split('/').filter(Boolean).find(part => /^[a-p]{32}$/.test(part));
    if (pathId !== extensionId) return;
    try {
      const installed = await downloadCrxById(extensionId);
      if (installed?.canceled) {
        showWebStoreInstallToast(wc, 'Extension installation canceled.');
        return;
      }
      const label = installed?.name || 'Extension';
      showWebStoreInstallToast(wc, label + ' installed in Bolt Browser.');
      if (Notification.isSupported()) new Notification({ title: 'Extension installed', body: label + ' is ready to use.' }).show();
    } catch (error) {
      showWebStoreInstallToast(wc, 'Could not install extension: ' + error.message);
      console.error('Chrome Web Store installation failed:', error);
    }
  });
  attachDevToolsShortcut(wc);
  wc.on('focus', () => focusTabPane(id));
  const tabPermissionManager = item.permissionManager || permissionManager;
  if (tabPermissionManager) tabPermissionManager.attachWebContents(wc);
  wc.on('context-menu', (_event, params) => {
    // ElectronChromeExtensions only accepts WebContents created with its configured session.
    // Workspace and private tabs use isolated sessions, so never pass them to its APIs.
    if (!extensionManager || privateSession || tabWorkspace !== 'Personal' || tabSession !== browserSession() || wc.isDestroyed()) return;
    try {
      const items = extensionManager.getContextMenuItems(wc, params) || [];
      if (items.length && win && !win.isDestroyed()) Menu.buildFromTemplate(items).popup({ window: win, x: params.x, y: params.y });
    } catch (error) {
      console.warn('Could not build extension context menu:', error.message);
    }
  });
  wc.on('did-create-window', childWindow => { if (childWindow?.webContents) { attachDevToolsShortcut(childWindow.webContents); if (tabPermissionManager) tabPermissionManager.attachWebContents(childWindow.webContents); } });
  wc.setWindowOpenHandler(({ url, features }) => {
    const internalPage = internalPageForUrl(url);
    if (internalPage) {
      if (internalPage === 'quit') app.quit(); else createTab(url, { workspace: tabWorkspace, incognito, ephemeral });
      return { action: 'deny' };
    }
    let target;
    try { target = new URL(url); } catch { return { action: 'deny' }; }
    if (!['http:', 'https:', 'about:'].includes(target.protocol)) {
      if (target.protocol !== 'about:') shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    }
    // Keep web popups inside Bolt's managed tab system. Creating an unmanaged
    // BrowserWindow here can detach Web Store auth/navigation from the tab
    // lifecycle and has caused the app window to become unstable.
    createTab(url, { workspace: tabWorkspace, incognito, ephemeral });
    return { action: 'deny' };
  });
  wc.on('enter-html-full-screen', () => { chromeHidden = true; layoutViews(); send('fullscreen-changed', true); });
  wc.on('leave-html-full-screen', () => { chromeHidden = Boolean(win?.isFullScreen()); layoutViews(); send('fullscreen-changed', chromeHidden); });
  wc.on('page-title-updated', publishTabs);
  wc.on('did-start-loading', publishTabs);
  wc.on('did-stop-loading', () => {
    publishTabs();
    if (id === activeTabId) send('page-state', { id, url: displayUrl(wc.getURL()), title: wc.getTitle() || 'New tab', canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward() });
  });
  wc.on('did-navigate', (_event, navigatedUrl) => {
    item.readerCssKey = null;
    if (/^https?:\/\//i.test(String(navigatedUrl))) { item.lastUrl = navigatedUrl; item.crashPage = false; }
    recordHistory(item, navigatedUrl);
    if (id === activeTabId) send('reader-state', false);
    if (id === activeTabId) send('page-state', { id, url: displayUrl(navigatedUrl), title: wc.getTitle() || 'New tab', canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward() });
    publishTabs();
  });
  wc.on('will-navigate', (event, navigatedUrl) => {
    const internalPage = internalPageForUrl(navigatedUrl);
    if (internalPage) {
      event.preventDefault();
      loadInternalPage(wc, internalPage);
      return;
    }
    send('navigation-started', { id, url: navigatedUrl });
  });
  wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (isMainFrame && errorCode !== -3 && id === activeTabId) send('browser-error', { id, message: `Could not load ${validatedURL}: ${errorDescription} (${errorCode})` });
  });
  wc.on('render-process-gone', (_event, details) => {
    if (item.crashPage || wc.isDestroyed()) return;
    const currentUrl = wc.getURL();
    item.crashedUrl = /^https?:\/\//i.test(currentUrl) ? currentUrl : item.lastUrl;
    item.crashPage = true;
    send('browser-error', { id, message: 'This tab stopped unexpectedly (' + details.reason + ').' });
    wc.loadFile(path.join(__dirname, 'crash.html')).catch(error => console.error('Could not show tab recovery page:', error));
  });
  activate(id);
  if (url === 'bolt://newtab' || internalPageForUrl(url) === 'newtab') {
    const override = extensionManager?.getURLOverrides().newtab;
    if (override) wc.loadURL(override); else loadInternalPage(wc, 'newtab');
  }
  else if (['history', 'privacy', 'help', 'quit'].includes(internalPageForUrl(url))) loadInternalPage(wc, internalPageForUrl(url));
  else if (internalPageForUrl(url) === 'extensions') openExtensionsPage(wc);
  else if (internalPageForUrl(url) === 'unsupported') loadInternalPage(wc, 'unsupported', url);
  else wc.loadURL(navigateTo(url));
  return id;
}
async function closeTab(id, fromExtension = false) {
  const item = tabs.get(id); if (!item) return;
  const wasActive = activeTabId === id;
  let closingOrigin = '';
  try { const u = new URL(item.view.webContents.getURL()); if (['http:', 'https:'].includes(u.protocol)) closingOrigin = u.origin; } catch (_) {}
  if (!closingOrigin && item.lastUrl) { try { closingOrigin = new URL(item.lastUrl).origin; } catch (_) {} }
  const shouldShred = Boolean(closingOrigin && siteOverrides[closingOrigin]?.autoShredOnClose);
  tabs.delete(id);
  if (splitView && (splitView.left === id || splitView.right === id)) {
    const survivor = splitView.left === id ? splitView.right : splitView.left; splitView = null;
    if (activeTabId === id && tabs.has(survivor)) activeTabId = survivor;
  }
  if (extensionManager && !fromExtension && !item.incognito && !item.ephemeral && (item.workspace || 'Personal') === 'Personal') extensionManager.removeTab(item.view.webContents);
  win?.contentView.removeChildView(item.view);
  if (!item.view.webContents.isDestroyed()) item.view.webContents.close();
  if ((item.incognito || item.ephemeral) && item.tabSession) {
    try { await Promise.all([item.tabSession.clearStorageData(), item.tabSession.clearCache()]); } catch (error) { console.warn('Could not clear temporary tab data:', error); }
  }
  const hasOpenOrigin = [...tabs.values()].some(tab => {
    const candidates = [tab.view.webContents.getURL(), tab.lastUrl].filter(Boolean);
    return candidates.some(value => { try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) && u.origin === closingOrigin; } catch (_) { return false; } });
  });
  if (shouldShred && !hasOpenOrigin) {
    const sessions = new Set([browserSession(), ...workspaceSessions.values(), ...[...tabs.values()].map(tab => tab.tabSession), item.tabSession].filter(Boolean));
    await Promise.all([...sessions].map(ses => ses.clearStorageData({ origin: closingOrigin }).catch(error => console.warn('Auto-Shred failed for ' + closingOrigin + ':', error))));
  }
  if (wasActive || !tabs.has(activeTabId)) {
    const next = tabs.has(activeTabId) ? activeTabId : [...tabs.entries()].filter(([, tab]) => (tab.workspace || 'Personal') === activeWorkspace).map(([tabId]) => tabId).at(-1);
    if (next) activate(next); else createTab();
  } else { layoutViews(); sendSplitState(); publishTabs(); }
  scheduleSessionSave();
}
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 940, minWidth: 760, minHeight: 560,
    backgroundColor: '#10131b',
    title: 'Bolt Browser',
    webPreferences: { preload: path.join(__dirname, 'preload.bundle.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  splitDividerView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'split-divider-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.contentView.addChildView(splitDividerView); splitDividerView.setVisible(false);
  splitDividerView.webContents.loadFile(path.join(__dirname, 'split-divider.html')).catch(error => console.error('Could not load split divider:', error));
  win.loadFile(path.join(__dirname, 'index.html')).catch(error => console.error('Could not load browser UI:', error));
  attachDevToolsShortcut(win.webContents);
  win.on('resize', layoutViews);
  win.on('enter-full-screen', () => { chromeHidden = true; layoutViews(); send('fullscreen-changed', true); });
  win.on('leave-full-screen', () => { chromeHidden = false; layoutViews(); send('fullscreen-changed', false); });
  win.on('closed', () => { saveSessionNow(); win = null; tabs.clear(); splitView = null; splitDividerView = null; boltAiSidebarOpen = false; });
  win.webContents.on('did-finish-load', () => {
    restoreSession();
    if (!resourceMonitorTimer) resourceMonitorTimer = setInterval(async () => {
      const stats = await Promise.all([...tabs.entries()].map(async ([id, item]) => {
        try {
          const memory = await item.view.webContents.getProcessMemoryInfo();
          return { id, title: item.view.webContents.getTitle() || 'New tab', url: displayUrl(item.view.webContents.getURL()), memoryMB: Math.round((memory.residentSet || memory.private || 0) / 1024) };
        } catch (_) { return { id, title: 'Unavailable', url: '', memoryMB: null }; }
      }));
      send('resource-stats', stats);
    }, 2500);
    if (pendingProtocolUrl) { const url = pendingProtocolUrl; pendingProtocolUrl = null; handleExternalProtocol(url); }
  });
}

function saveExtensionPaths() {
  fs.mkdirSync(path.dirname(extensionStorePath()), { recursive: true });
  fs.writeFileSync(extensionStorePath(), JSON.stringify(extensionPaths, null, 2), 'utf8');
}
async function restoreExtensions() {
  try {
    const saved = JSON.parse(fs.readFileSync(extensionStorePath(), 'utf8'));
    extensionPaths = Array.isArray(saved) ? saved.filter(p => typeof p === 'string') : [];
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Could not read saved extension paths:', error);
    extensionPaths = [];
  }
  const validPaths = [];
  for (const extensionPath of extensionPaths) {
    try {
      if (!fs.existsSync(path.join(extensionPath, 'manifest.json'))) continue;
      await browserExtensions().loadExtension(extensionPath, { allowFileAccess: false });
      validPaths.push(extensionPath);
    } catch (error) {
      console.error('Could not restore extension:', extensionPath, error);
    }
  }
  extensionPaths = validPaths;
  saveExtensionPaths();
}
function readProtoFields(buffer) {
  const fields = []; let offset = 0;
  const varint = () => { let value = 0n, shift = 0n; while (offset < buffer.length) { const byte = buffer[offset++]; value |= BigInt(byte & 0x7f) << shift; if (!(byte & 0x80)) return Number(value); shift += 7n; if (shift > 63n) throw new Error('Invalid CRX3 protobuf varint.'); } throw new Error('Truncated CRX3 protobuf.'); };
  while (offset < buffer.length) {
    const tag = varint(), field = tag >>> 3, wire = tag & 7;
    if (wire === 0) fields.push({ field, wire, value: varint() });
    else if (wire === 2) { const length = varint(); if (length < 0 || offset + length > buffer.length) throw new Error('Invalid CRX3 protobuf length.'); fields.push({ field, wire, value: buffer.subarray(offset, offset + length) }); offset += length; }
    else if (wire === 1) { fields.push({ field, wire, value: buffer.subarray(offset, offset + 8) }); offset += 8; }
    else if (wire === 5) { fields.push({ field, wire, value: buffer.subarray(offset, offset + 4) }); offset += 4; }
    else throw new Error('Unsupported CRX3 protobuf wire type.');
  }
  return fields;
}
function crxIdFromBytes(bytes) { return [...bytes].map(byte => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join(''); }
function parseCrx3(buffer) {
  if (buffer.length < 16 || buffer.toString('ascii', 0, 4) !== 'Cr24' || buffer.readUInt32LE(4) !== 3) throw new Error('Only valid CRX3 packages are supported.');
  const headerLength = buffer.readUInt32LE(8), payloadOffset = 12 + headerLength;
  if (!headerLength || payloadOffset >= buffer.length) throw new Error('Invalid CRX3 header length.');
  const header = buffer.subarray(12, payloadOffset), payload = buffer.subarray(payloadOffset);
  if (payload[0] !== 0x50 || payload[1] !== 0x4b) throw new Error('CRX3 package does not contain a ZIP payload.');
  const headerFields = readProtoFields(header);
  const signedData = headerFields.find(field => field.field === 10000 && field.wire === 2)?.value;
  const signedFields = signedData ? readProtoFields(signedData) : [];
  const crxId = signedFields.find(field => field.field === 1 && field.wire === 2)?.value;
  if (!crxId || crxId.length !== 16) throw new Error('CRX3 package is missing its extension ID.');
  const id = crxIdFromBytes(crxId);
  let publicKey = null, signature = null;
  for (const field of headerFields.filter(item => (item.field === 2 || item.field === 3) && item.wire === 2)) {
    const pair = readProtoFields(field.value);
    publicKey ||= pair.find(item => item.field === 1 && item.wire === 2)?.value || null;
    signature ||= pair.find(item => item.field === 2 && item.wire === 2)?.value || null;
  }
  if (!publicKey || !signature || !signedData) throw new Error('CRX3 package is missing its signature data.');
  const derivedId = crypto.createHash('sha256').update(publicKey).digest().subarray(0, 16);
  if (crxIdFromBytes(derivedId) !== id) throw new Error('CRX3 public key does not match its extension ID.');
  const signedBytes = Buffer.concat([signedData, crxId, payload]);
  const valid = crypto.verify('sha256', signedBytes, { key: publicKey, format: 'der', type: 'spki' }, signature);
  if (!valid) throw new Error('CRX3 signature verification failed. The package may be corrupted or tampered with.');
  return { id, publicKey: publicKey.toString('base64'), payload };
}
async function installCrxBuffer(buffer, expectedId) {
  const parsed = parseCrx3(buffer);
  if (expectedId && parsed.id !== expectedId) throw new Error('Downloaded extension ID does not match the requested ID.');
  const root = path.join(app.getPath('userData'), 'installed-extensions');
  const target = path.join(root, parsed.id);
  fs.mkdirSync(root, { recursive: true });
  const tempZip = path.join(os.tmpdir(), 'bolt-' + parsed.id + '-' + Date.now() + '.zip');
  const staging = target + '.extracting-' + process.pid;
  try {
    fs.rmSync(staging, { recursive: true, force: true });
    fs.writeFileSync(tempZip, parsed.payload);
    await extractZip(tempZip, { dir: staging });
    const manifestPath = path.join(staging, 'manifest.json');
    if (!fs.existsSync(manifestPath)) throw new Error('CRX3 archive has no manifest.json.');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.manifest_version !== 3) throw new Error('Only Manifest V3 extensions are supported by Bolt.');
    const requested = [...(manifest.permissions || []), ...(manifest.host_permissions || [])];
    const approval = await dialog.showMessageBox(win, { type: 'warning', title: 'Review CRX extension permissions', message: 'Install "' + (manifest.name || parsed.id) + '"?', detail: requested.length ? 'This extension requests access to:\n' + requested.join('\n') : 'No permissions are declared in its manifest.', buttons: ['Cancel', 'Install extension'], defaultId: 0, cancelId: 0, noLink: true });
    if (approval.response !== 1) { fs.rmSync(staging, { recursive: true, force: true }); return { canceled: true }; }
    manifest.key = parsed.publicKey;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(staging, target);
    const extension = await browserExtensions().loadExtension(target, { allowFileAccess: false });
    if (extension.id !== parsed.id) {
      await browserExtensions().removeExtension(extension.id);
      fs.rmSync(target, { recursive: true, force: true });
      throw new Error('Electron loaded a different extension ID than the signed CRX3 package.');
    }
    if (!extensionPaths.includes(target)) extensionPaths.push(target);
    saveExtensionPaths();
    return extensionSummary(extension);
  } catch (error) { fs.rmSync(staging, { recursive: true, force: true }); throw error; }
  finally { fs.rmSync(tempZip, { force: true }); }
}
async function downloadCrxById(id) {
  if (!/^[a-p]{32}$/.test(id)) throw new Error('Enter a valid 32-character Chrome extension ID.');
  const endpoint = 'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=131.0.0.0&acceptformat=crx2,crx3&x=id%3D' + id + '%26uc';
  const response = await net.fetch(endpoint, { redirect: 'follow' });
  if (!response.ok) throw new Error('Google update service returned HTTP ' + response.status + '.');
  return installCrxBuffer(Buffer.from(await response.arrayBuffer()), id);
}
function extractChromeExtensionId(input) {
  const value = String(input || '').trim();
  if (/^[a-p]{32}$/.test(value)) return value;
  let parsed; try { parsed = new URL(value); } catch (_) { throw new Error('Paste a Chrome Web Store URL or a 32-character extension ID.'); }
  if (!['https:'].includes(parsed.protocol) || !['chromewebstore.google.com','chrome.google.com'].includes(parsed.hostname)) throw new Error('Only official Chrome Web Store URLs are accepted.');
  const parts = parsed.pathname.split('/').filter(Boolean);
  const id = parts.find(part => /^[a-p]{32}$/.test(part));
  if (!id) throw new Error('Could not find a 32-character extension ID in that Web Store URL.');
  return id;
}
function extensionSummary(extension) {
  return { id: extension.id, name: extension.name, version: extension.version, description: extension.manifest?.description || '', hasPopup: Boolean(extension.manifest?.action?.default_popup || extension.manifest?.browser_action?.default_popup) };
}
function isAppUiSender(event) {
  try {
    if (!event?.sender || !event?.senderFrame || event.senderFrame !== event.sender.mainFrame) return false;
    const senderUrl = new URL(event.senderFrame.url);
    const isManagedTab = [...tabs.values()].some(item =>
      item.view.webContents === event.sender && !item.view.webContents.isDestroyed()
    );
    if (senderUrl.protocol === 'bolt:' && senderUrl.hostname === 'search' &&
        senderUrl.pathname === '/' && !senderUrl.searchParams.has('page') &&
        !senderUrl.hash) return Boolean(isManagedTab);
    if (senderUrl.protocol !== 'file:' || senderUrl.hash) return false;
    const allowedFiles = new Set(['index.html', 'newtab.html', 'extensions.html', 'internal.html', 'crash.html']);
    const senderFile = path.basename(decodeURIComponent(senderUrl.pathname)).toLowerCase();
    if (senderUrl.search && (senderFile !== 'internal.html' || !['history', 'privacy', 'help'].includes(senderUrl.searchParams.get('page')))) return false;
    const cleanSenderUrl = new URL(senderUrl.href); cleanSenderUrl.search = '';
    const senderPath = path.resolve(fileURLToPath(cleanSenderUrl));
    const expectedPath = path.resolve(path.join(__dirname, path.basename(senderPath)));
    if (!allowedFiles.has(path.basename(senderPath)) || senderPath !== expectedPath) return false;
    const isBrowserUi = win && !win.isDestroyed() && event.sender === win.webContents;
    const isManagedFileTab = [...tabs.values()].some(item =>
      item.view.webContents === event.sender && !item.view.webContents.isDestroyed()
    );
    return Boolean(isBrowserUi || isManagedFileTab);
  } catch (_) { return false; }
}
function isExtensionsManagerSender(event) {
  return isAppUiSender(event);
}


ipcMain.handle('search:get-endpoint', event => {
  if (!isAppUiSender(event)) throw new Error('Bolt Search access denied.');
  return uiSettings.searchServiceUrl || process.env.BOLT_SEARCH_API_URL || '';
});

ipcMain.handle('search:configure', (event, endpoint) => {
  if (!isAppUiSender(event)) throw new Error('Bolt Search access denied.');
  if (typeof endpoint !== 'string' || endpoint.length > 2048) throw new Error('Enter a valid Bolt Search server URL.');
  const normalized = new URL(resolveEndpoint(endpoint)).origin;
  uiSettings.searchServiceUrl = normalized;
  process.env.BOLT_SEARCH_API_URL = normalized;
  saveSettings();
  return normalized;
});

ipcMain.handle('search:query', async (event, query) => {
  if (!isAppUiSender(event)) throw new Error('Bolt Search access denied.');
  if (typeof query !== 'string' || !query.trim() || query.length > 400)
    throw new Error('Enter a search query of up to 400 characters.');
  return searchBolt(query, (url, options) => net.fetch(url, options), uiSettings.searchServiceUrl || process.env.BOLT_SEARCH_API_URL);
});

ipcMain.handle('history:list', event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  return [...historyEntries].reverse();
});
ipcMain.handle('history:clear', event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  historyEntries = [];
  saveSettings();
  return true;
});
ipcMain.handle('tab:overlay', (_e, isOpen) => {
  if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.');
  overlayOpen = Boolean(isOpen);
  layoutViews();
});
ipcMain.handle('tab:new', (_e, url) => { if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.'); return createTab(url || 'bolt://newtab'); });
ipcMain.handle('tab:new-incognito', (_e, url) => { if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.'); return createTab(url || 'bolt://newtab', { incognito: true }); });
ipcMain.handle('tab:new-ephemeral', (_e, url) => { if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.'); return createTab(url || 'bolt://newtab', { ephemeral: true }); });
ipcMain.handle('split:open', (_e, id) => { if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.'); return openSplitView(Number(id)); });
ipcMain.handle('split:exit', _e => { if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.'); return exitSplitView(); });
ipcMain.handle('split:swap', _e => { if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.'); return swapSplitView(); });
ipcMain.on('split:resize', (event, delta) => {
  if (!splitDividerView || event.sender !== splitDividerView.webContents || !splitView || !win || win.isDestroyed()) return;
  const width = Math.max(1, win.getContentBounds().width), movement = Math.max(-120, Math.min(120, Number(delta) || 0));
  splitView.ratio = Math.max(0.25, Math.min(0.75, splitView.ratio + movement / width)); layoutViews(); sendSplitState();
});
ipcMain.on('split:key', (event, input) => {
  if (!splitDividerView || event.sender !== splitDividerView.webContents || !splitView || !input || typeof input.key !== 'string') return;
  const id = activeTabId, item = tabs.get(id), wc = item?.view.webContents;
  if (!item || !wc || wc.isDestroyed()) return;
  const key = input.key.toLowerCase(), mod = Boolean(input.control || input.meta);
  if (mod && key === 'l') { send('focus-address', true); return; }
  if (mod && key === 't') { const options = { workspace: item.workspace || activeWorkspace }; if (item.ephemeral) options.ephemeral = true; else if (item.incognito) options.incognito = true; createTab('bolt://newtab', options); return; }
  if (mod && input.shift && key === 'e') { createTab('bolt://newtab', { workspace: item.workspace || activeWorkspace, ephemeral: true }); return; }
  if (mod && key === 'w') { closeTab(id); return; }
  if ((mod && key === 'r') || input.key === 'F5') { if (item.crashedUrl && (item.crashedUrl.startsWith('http://') || item.crashedUrl.startsWith('https://'))) { const target = item.crashedUrl; item.crashedUrl = null; item.crashPage = false; wc.loadURL(target); } else wc.reload(); return; }
  if (input.alt && input.key === 'ArrowLeft' && wc.navigationHistory.canGoBack()) { wc.navigationHistory.goBack(); return; }
  if (input.alt && input.key === 'ArrowRight' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
});
ipcMain.handle('tab:activate', (_e, id) => { if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.'); return activate(Number(id)); });
ipcMain.handle('workspace:list', event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  return { workspaces: [...workspaces], active: activeWorkspace };
});
ipcMain.handle('workspace:create', (event, name) => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  if (typeof name !== 'string') throw new Error('Workspace name must be text.');
  const clean = name.trim();
  if (!/^[\w -]{1,24}$/.test(clean)) throw new Error('Workspace names must be 1–24 letters, numbers, spaces, _ or -.');
  const previousWorkspaces = [...workspaces];
  const previousWorkspace = activeWorkspace;
  if (!workspaces.includes(clean)) {
    if (workspaces.length >= 12) throw new Error('You can create up to 12 workspaces.');
    workspaces.push(clean);
  }
  activeWorkspace = clean;
  try {
    // Initialize the isolated session before attaching a new view to the window.
    workspaceSession(clean);
    const existing = [...tabs.entries()].find(([, item]) => (item.workspace || 'Personal') === clean)?.[0];
    if (existing) activate(existing);
    else createTab('bolt://newtab', { workspace: clean });
    saveSettings();
    const result = { workspaces: [...workspaces], active: activeWorkspace };
    send('workspaces-updated', result);
    return result;
  } catch (error) {
    workspaces = previousWorkspaces;
    activeWorkspace = previousWorkspace;
    try { saveSettings(); } catch (_) {}
    throw new Error('Could not create workspace: ' + error.message);
  }
});
ipcMain.handle('workspace:switch', (event, name) => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  if (typeof name !== 'string' || !workspaces.includes(name)) throw new Error('Workspace not found.');
  activeWorkspace = name;
  saveSettings();
  const existing = [...tabs.entries()].find(([, item]) => (item.workspace || 'Personal') === name)?.[0];
  if (existing) activate(existing); else createTab();
  send('workspaces-updated', { workspaces: [...workspaces], active: activeWorkspace });
  return { workspaces: [...workspaces], active: activeWorkspace };
});
ipcMain.handle('tab:set-group', (_e, id, group) => {
  if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.');
  const item = tabs.get(Number(id));
  if (!item) throw new Error('Tab not found.');
  if (typeof group !== 'string' || group.length > 24 || /[\\r\\n\\0]/.test(group)) throw new Error('Invalid tab group name.');
  item.group = group.trim();
  publishTabs();
  return item.group;
});
ipcMain.handle('tab:close', (_e, id) => { if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.'); return closeTab(Number(id)); });
ipcMain.handle('tab:navigate', (_e, input) => {
  if (!isAppUiSender(_e)) throw new Error('Browser UI access denied.');
  const item = tabs.get(activeTabId);
  if (!item) return;
  const page = internalPageForUrl(input);
  if (page === 'quit') app.quit();
  else if (page === 'search') loadInternalPage(item.view.webContents, page, input);
  else if (page && page !== 'unsupported') loadInternalPage(item.view.webContents, page);
  else if (page === 'unsupported') loadInternalPage(item.view.webContents, 'unsupported', input);
  else item.view.webContents.loadURL(navigateTo(input));
});
ipcMain.handle('tab:back', event => { if (!isAppUiSender(event)) throw new Error('Browser UI access denied.'); const wc = tabs.get(activeTabId)?.view.webContents; if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); });
ipcMain.handle('tab:forward', event => { if (!isAppUiSender(event)) throw new Error('Browser UI access denied.'); const wc = tabs.get(activeTabId)?.view.webContents; if (wc?.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); });
ipcMain.handle('tab:reload', event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  const item = tabs.get(activeTabId);
  if (!item) return;
  if (item.crashedUrl && /^https?:\/\//i.test(item.crashedUrl)) {
    const target = item.crashedUrl;
    item.crashedUrl = null;
    item.crashPage = false;
    return item.view.webContents.loadURL(target);
  }
  return item.view.webContents.reload();
});
ipcMain.handle('tab:recover', event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  const item = [...tabs.values()].find(entry => entry.view.webContents === event.sender);
  if (!item || !item.crashedUrl || !/^https?:\/\//i.test(item.crashedUrl)) throw new Error('There is no crashed web page to recover.');
  const target = item.crashedUrl;
  item.crashedUrl = null;
  item.crashPage = false;
  return item.view.webContents.loadURL(target);
});

ipcMain.handle('tab:home', event => { if (!isAppUiSender(event)) throw new Error('Browser UI access denied.'); const wc = tabs.get(activeTabId)?.view.webContents; if (wc) wc.loadFile(path.join(__dirname, 'newtab.html')); });
ipcMain.handle('download:open-folder', event => { if (!isAppUiSender(event)) throw new Error('Browser UI access denied.'); return shell.openPath(app.getPath('downloads')); });
ipcMain.handle('app:quit', event => { if (!isAppUiSender(event)) throw new Error('Browser UI access denied.'); app.quit(); return true; });
ipcMain.handle('reader:toggle', async event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  const item = tabs.get(activeTabId);
  if (!item) return false;
  const wc = item.view.webContents;
  if (item.readerCssKey) {
    try { await wc.removeInsertedCSS(item.readerCssKey); } catch (_) {}
    try { await wc.executeJavaScript("document.querySelectorAll('[data-bolt-reader-hidden],[data-bolt-reader-content]').forEach(el=>{el.removeAttribute('data-bolt-reader-hidden');el.removeAttribute('data-bolt-reader-content')});document.documentElement.removeAttribute('data-bolt-reader');document.body?.removeAttribute('data-bolt-reader');"); } catch (_) {}
    item.readerCssKey = null;
    send('reader-state', false);
    return false;
  }
  try {
    await wc.executeJavaScript("(() => {\n  const visible = el => {\n    const style = getComputedStyle(el);\n    const rect = el.getBoundingClientRect();\n    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;\n  };\n  const candidates = [...document.querySelectorAll('article, main, [role=\"main\"], [itemprop=\"articleBody\"], section, div')]\n    .filter(el => visible(el) && (el.innerText || '').trim().length >= 240);\n  const score = el => {\n    const text = (el.innerText || '').trim();\n    const paragraphs = el.querySelectorAll('p').length;\n    const headings = el.querySelectorAll('h1,h2,h3').length;\n    const images = el.querySelectorAll('img,figure').length;\n    const links = [...el.querySelectorAll('a')].reduce((n,a)=>n+(a.innerText||'').length,0);\n    const density = text.length ? Math.min(1, links / text.length) : 1;\n    return Math.min(text.length, 12000) + paragraphs * 180 + headings * 90 + images * 45 - density * text.length * 0.65;\n  };\n  candidates.sort((a,b)=>score(b)-score(a));\n  const content = candidates[0] || document.body;\n  let branch = content;\n  while (branch && branch.parentElement && branch.parentElement !== document.body) {\n    for (const sibling of branch.parentElement.children) if (sibling !== branch) sibling.setAttribute('data-bolt-reader-hidden','');\n    branch = branch.parentElement;\n  }\n  if (branch && branch.parentElement === document.body) {\n    for (const sibling of document.body.children) if (sibling !== branch) sibling.setAttribute('data-bolt-reader-hidden','');\n  }\n  content.setAttribute('data-bolt-reader-content','');\n  content.querySelectorAll('nav,aside,footer,[role=\"navigation\"],[role=\"complementary\"],[aria-label*=\"advert\" i],[id*=\"advert\" i],[class*=\"advert\" i],[id*=\"cookie\" i],[class*=\"cookie\" i],[id*=\"popup\" i],[class*=\"popup\" i],[id*=\"modal\" i],[class*=\"modal\" i]').forEach(el=>el.setAttribute('data-bolt-reader-hidden',''));\n  document.documentElement.setAttribute('data-bolt-reader','true');\n  document.body.setAttribute('data-bolt-reader','true');\n  return true;\n})()");
    item.readerCssKey = await wc.insertCSS("html[data-bolt-reader=\"true\"], body[data-bolt-reader=\"true\"] { background:#f5f0e6 !important; color:#24231f !important; }\\nbody[data-bolt-reader=\"true\"] { margin:0 !important; font-family:Georgia,\"Times New Roman\",serif !important; font-size:19px !important; line-height:1.8 !important; }\\n[data-bolt-reader-hidden] { display:none !important; }\\n[data-bolt-reader-content] { display:block !important; width:calc(100% - 32px) !important; max-width:760px !important; margin:36px auto !important; padding:clamp(20px,4vw,48px) !important; box-sizing:border-box !important; background:#fffdf8 !important; color:#24231f !important; font-family:Georgia,\"Times New Roman\",serif !important; font-size:19px !important; line-height:1.8 !important; box-shadow:0 8px 40px #0001 !important; }\\n[data-bolt-reader-content] h1,[data-bolt-reader-content] h2,[data-bolt-reader-content] h3 { color:#1e211c !important; line-height:1.25 !important; }\\n[data-bolt-reader-content] p,[data-bolt-reader-content] li,[data-bolt-reader-content] blockquote { max-width:72ch !important; color:#302f29 !important; }\\n[data-bolt-reader-content] img,[data-bolt-reader-content] video,[data-bolt-reader-content] svg { max-width:100% !important; height:auto !important; }\\n[data-bolt-reader-content] figure { margin:1.5em 0 !important; text-align:center !important; }\\n[data-bolt-reader-content] a { color:#245c8a !important; }");
    send('reader-state', true);
    return true;
  } catch (error) {
    item.readerCssKey = null;
    throw new Error('Could not prepare reader view: ' + error.message);
  }
});
ipcMain.handle('resource:get-stats', event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  return snapshot().map(tab => ({ id: tab.id, title: tab.title, url: tab.url }));
});
ipcMain.handle('backup:export', async event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  const result = await dialog.showSaveDialog(win, { title: 'Export Bolt Browser backup', defaultPath: 'Bolt-Browser-Backup.json', filters: [{ name: 'Bolt backup', extensions: ['json'] }] });
  if (result.canceled || !result.filePath) return { canceled: true };
  const backup = {
    format: 'bolt-browser-backup', version: 1, createdAt: new Date().toISOString(),
    uiSettings: { ...uiSettings, newTabBackgroundImage: '' },
    permissions: { ...permissionSettings },
    siteOverrides: { ...siteOverrides },
    shieldEnabled,
    tabs: [...tabs.values()].filter(item => !item.incognito && !item.ephemeral).map(item => ({ url: sessionSafeUrl(item.view.webContents) || 'bolt://newtab', group: item.group || '', workspace: item.workspace || 'Personal' })),
    workspaces: [...workspaces], activeWorkspace,
    activeIndex: Math.max(0, [...tabs.entries()].filter(([, item]) => !item.incognito && !item.ephemeral).map(([id]) => id).indexOf(activeTabId))
  };
  fs.writeFileSync(result.filePath, JSON.stringify(backup, null, 2), { encoding: 'utf8', mode: 0o600 });
  return { canceled: false, path: result.filePath };
});
ipcMain.handle('backup:import', async event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  const result = await dialog.showOpenDialog(win, { title: 'Import Bolt Browser backup', properties: ['openFile'], filters: [{ name: 'Bolt backup', extensions: ['json'] }] });
  if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
  const stat = fs.statSync(result.filePaths[0]);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('Backup file is too large or invalid.');
  const backup = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8'));
  if (backup?.format !== 'bolt-browser-backup' || backup.version !== 1) throw new Error('This is not a supported Bolt Browser backup.');
  const incomingUi = backup.uiSettings && typeof backup.uiSettings === 'object' ? backup.uiSettings : {};
  const themes = ['bolt-dark','midnight-neon','oled-black','clean-light'];
  const backgrounds = ['default','aurora','ocean','sunset','forest'];
  uiSettings = {
    ...uiSettings,
    theme: themes.includes(incomingUi.theme) ? incomingUi.theme : uiSettings.theme,
    accent: /^#[0-9a-f]{6}$/i.test(String(incomingUi.accent || '')) ? incomingUi.accent.toLowerCase() : uiSettings.accent,
    searchEngine: 'bolt',
    newTabBackground: backgrounds.includes(incomingUi.newTabBackground) ? incomingUi.newTabBackground : uiSettings.newTabBackground,
    restoreSession: incomingUi.restoreSession !== false,
    newTabBackgroundImage: ''
  };
  if (backup.permissions && typeof backup.permissions === 'object') {
    permissionSettings = { ...DEFAULT_PERMISSION_SETTINGS };
    for (const key of Object.keys(DEFAULT_PERMISSION_SETTINGS)) if (typeof backup.permissions[key] === 'boolean') permissionSettings[key] = backup.permissions[key];
    permissionManager?.updateSettings(permissionSettings);
  }
  siteOverrides = {};
  if (backup.siteOverrides && typeof backup.siteOverrides === 'object' && !Array.isArray(backup.siteOverrides)) {
    const allowedSitePermissions = ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read', 'display-capture'];
    for (const [origin, rules] of Object.entries(backup.siteOverrides).slice(0, 500)) {
      let validOrigin = false;
      try { const parsed = new URL(origin); validOrigin = ['http:', 'https:'].includes(parsed.protocol) && parsed.origin === origin; } catch (_) {}
      if (!validOrigin || !rules || typeof rules !== 'object' || Array.isArray(rules)) continue;
      const cleanRules = {};
      for (const key of allowedSitePermissions) if (typeof rules[key] === 'boolean') cleanRules[key] = rules[key];
      if (typeof rules.autoShredOnClose === 'boolean') cleanRules.autoShredOnClose = rules.autoShredOnClose;
      if (Object.keys(cleanRules).length) siteOverrides[origin] = cleanRules;
    }
  }
  shieldEnabled = backup.shieldEnabled !== false;
  blockedRequestCount = 0;
  send('shield-state', { enabled: shieldEnabled, blocked: blockedRequestCount });
  workspaces = Array.isArray(backup.workspaces) ? [...new Set(backup.workspaces.filter(name => typeof name === 'string' && /^[\w -]{1,24}$/.test(name)))].slice(0, 12) : ['Personal'];
  if (!workspaces.length) workspaces = ['Personal'];
  if (!workspaces.includes('Personal') && workspaces.length < 12) workspaces.unshift('Personal');
  activeWorkspace = workspaces.includes(backup.activeWorkspace) ? backup.activeWorkspace : workspaces[0];
  const incomingTabs = Array.isArray(backup.tabs) ? backup.tabs.slice(0, 50).map(entry => {
    let url = typeof entry?.url === 'string' ? entry.url : 'bolt://newtab';
    try { const parsed = new URL(url); if (!(['http:', 'https:'].includes(parsed.protocol) || (parsed.protocol === 'bolt:' && ['newtab','extensions','history','privacy','help'].includes(parsed.hostname)))) url = 'bolt://newtab'; } catch (_) { url = 'bolt://newtab'; }
    const workspace = typeof entry?.workspace === 'string' && workspaces.includes(entry.workspace) ? entry.workspace : 'Personal';
    return { url, group: typeof entry?.group === 'string' ? entry.group.slice(0, 24) : '', workspace };
  }) : [];
  saveSettings();
  if (uiSettings.restoreSession) {
    fs.mkdirSync(path.dirname(sessionPath()), { recursive: true });
    const activeIndex = Number.isInteger(backup.activeIndex) ? Math.min(Math.max(backup.activeIndex, 0), Math.max(0, incomingTabs.length - 1)) : 0;
    fs.writeFileSync(sessionPath(), JSON.stringify({ version: 1, tabs: incomingTabs, activeIndex }, null, 2), { encoding: 'utf8', mode: 0o600 });
  } else { try { fs.rmSync(sessionPath(), { force: true }); } catch (_) {} }
  publishUiSettings();
  return { canceled: false, tabs: incomingTabs.length };
});

ipcMain.handle('shield:get-state', event => { if (!isExtensionsManagerSender(event)) throw new Error('Settings access denied.'); return { enabled: shieldEnabled, blocked: blockedRequestCount }; });
ipcMain.handle('shield:set-enabled', (event, enabled) => { if (!isExtensionsManagerSender(event)) throw new Error('Settings access denied.'); return setShieldEnabled(enabled); });
ipcMain.handle('updates:get-state', event => {
  if (!isAppUiSender(event)) throw new Error('Update access denied.');
  return !app.isPackaged || process.platform !== 'win32' ? { status: 'unsupported' } : updateState;
});
ipcMain.handle('updates:check', async event => {
  if (!isAppUiSender(event)) throw new Error('Update access denied.');
  if (!app.isPackaged || process.platform !== 'win32') return { status: 'unsupported' };
  try { await autoUpdater.checkForUpdates(); return { status: 'checking' }; }
  catch (error) { send('updates-state', { status: 'error', message: error.message }); return { status: 'error', message: error.message }; }
});
ipcMain.handle('updates:install', event => {
  if (!isAppUiSender(event)) throw new Error('Update access denied.');
  if (!app.isPackaged || process.platform !== 'win32') throw new Error('Automatic installation is only available in packaged Windows builds.');
  autoUpdater.quitAndInstall(false, true);
  return true;
});
ipcMain.handle('app:get-info', event => {
  if (!isExtensionsManagerSender(event)) throw new Error('Application information access denied.');
  return {
    version: app.getVersion(),
    electron: process.versions.electron || 'Unknown',
    chromium: process.versions.chrome || 'Unknown',
    node: process.versions.node || 'Unknown'
  };
});
ipcMain.handle('settings:get-ui', event => {
  if (!isExtensionsManagerSender(event)) throw new Error('Settings access denied.');
  return publicUiSettings();
});
ipcMain.handle('settings:set-ui', (event, next) => {
  if (!isExtensionsManagerSender(event)) throw new Error('Settings access denied.');
  if (!next || typeof next !== 'object' || Array.isArray(next)) throw new Error('Invalid UI settings.');
  const themes = ['bolt-dark','midnight-neon','oled-black','clean-light'];
  const theme = themes.includes(next.theme) ? next.theme : uiSettings.theme;
  const accent = /^#[0-9a-f]{6}$/i.test(String(next.accent || '')) ? String(next.accent).toLowerCase() : uiSettings.accent;
  const searchEngine = 'bolt';
  const backgrounds = ['default','aurora','ocean','sunset','forest'];
  const newTabBackground = backgrounds.includes(next.newTabBackground) ? next.newTabBackground : uiSettings.newTabBackground;
  const restoreSession = typeof next.restoreSession === 'boolean' ? next.restoreSession : uiSettings.restoreSession;
  uiSettings = { ...uiSettings, theme, accent, searchEngine, startup: 'newtab', newTabBackground, restoreSession, newTabBackgroundImage: uiSettings.newTabBackgroundImage || '' };
  if (!restoreSession) { try { fs.rmSync(sessionPath(), { force: true }); } catch (_) {} }
  saveSettings();
  publishUiSettings();
  return publicUiSettings();
});
ipcMain.handle('settings:pick-background', async event => {
  if (!isExtensionsManagerSender(event)) throw new Error('Settings access denied.');
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose New Tab background',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
  });
  if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
  const source = result.filePaths[0];
  const extension = path.extname(source).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(extension)) throw new Error('Choose a PNG, JPEG or WebP image.');
  const stat = fs.statSync(source);
  if (!stat.isFile() || stat.size > 10 * 1024 * 1024) throw new Error('Background images must be 10 MB or smaller.');
  const directory = path.join(app.getPath('userData'), 'newtab-backgrounds');
  fs.mkdirSync(directory, { recursive: true });
  const destination = path.join(directory, 'background' + extension);
  fs.copyFileSync(source, destination);
  uiSettings.newTabBackgroundImage = destination;
  saveSettings();
  publishUiSettings();
  return { canceled: false, url: pathToFileURL(destination).href };
});
ipcMain.handle('settings:clear-background', event => {
  if (!isExtensionsManagerSender(event)) throw new Error('Settings access denied.');
  const previous = uiSettings.newTabBackgroundImage;
  uiSettings.newTabBackgroundImage = '';
  if (previous) {
    const directory = path.resolve(path.join(app.getPath('userData'), 'newtab-backgrounds'));
    const candidate = path.resolve(previous);
    if (candidate.startsWith(directory + path.sep)) { try { fs.rmSync(candidate, { force: true }); } catch (_) {} }
  }
  saveSettings();
  publishUiSettings();
  return true;
});
function currentSiteOrigin() {
  try {
    const item = tabs.get(activeTabId);
    const raw = item?.view.webContents.getURL() || item?.lastUrl || '';
    const parsed = new URL(raw);
    if (['http:', 'https:'].includes(parsed.protocol)) return parsed.origin;
    if (item?.lastUrl) { const last = new URL(item.lastUrl); return ['http:', 'https:'].includes(last.protocol) ? last.origin : ''; }
    return '';
  } catch (_) { return ''; }
}
ipcMain.handle('site:get-settings', event => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  const origin = currentSiteOrigin();
  return { origin, settings: origin ? { ...(siteOverrides[origin] || {}) } : {} };
});
ipcMain.handle('site:set-settings', (event, next) => {
  if (!isAppUiSender(event)) throw new Error('Browser UI access denied.');
  const origin = currentSiteOrigin();
  if (!origin) throw new Error('Open a website before changing site-specific settings.');
  if (!next || typeof next !== 'object' || Array.isArray(next)) throw new Error('Invalid site settings.');
  const allowed = ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read', 'display-capture', 'autoShredOnClose'];
  const updated = { ...(siteOverrides[origin] || {}) };
  for (const key of allowed) {
    if (!(key in next)) continue;
    if (next[key] === null) delete updated[key];
    else if (typeof next[key] === 'boolean') updated[key] = next[key];
    else throw new Error('Invalid decision for ' + key + '.');
  }
  if (Object.keys(updated).length) siteOverrides[origin] = updated;
  else delete siteOverrides[origin];
  saveSettings();
  send('site-settings-updated', { origin, settings: { ...updated } });
  return { origin, settings: { ...updated } };
});
ipcMain.handle('settings:get-permissions', (event) => {
  if (!isExtensionsManagerSender(event)) throw new Error('Settings access denied.');
  return { ...permissionSettings };
});
ipcMain.handle('settings:set-permissions', (event, next) => {
  if (!isExtensionsManagerSender(event)) throw new Error('Settings access denied.');
  if (!next || typeof next !== 'object') throw new Error('Invalid permission settings.');
  permissionSettings = permissionManager ? permissionManager.updateSettings({ ...permissionSettings, ...next }) : { ...DEFAULT_PERMISSION_SETTINGS, ...next };
  for (const manager of workspacePermissionManagers.values()) manager.updateSettings({ ...permissionSettings });
  for (const item of tabs.values()) if ((item.incognito || item.ephemeral) && item.permissionManager) item.permissionManager.updateSettings({ ...permissionSettings });
  saveSettings();
  return { ...permissionSettings };
});
ipcMain.handle('extensions:list', (event) => {
  if (!isExtensionsManagerSender(event)) throw new Error('Extension manager access denied.');
  return browserExtensions().getAllExtensions().filter(extension => extension.manifest?.manifest_version === 3).map(extensionSummary);
});
ipcMain.handle('extensions:install', async (event) => {
  if (!isExtensionsManagerSender(event)) throw new Error('Extension manager access denied.');
  const result = await dialog.showOpenDialog(win, { title: 'Select an unpacked Chromium extension folder', properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const extensionPath = path.resolve(result.filePaths[0]);
  const manifestPath = path.join(extensionPath, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('That folder does not contain manifest.json.');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.manifest_version !== 3) throw new Error('Only Manifest V3 extensions are supported.');
  const requested = [...(manifest.permissions || []), ...(manifest.host_permissions || [])];
  const approval = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'Review extension permissions',
    message: 'Install "' + (manifest.name || 'this extension') + '"?',
    detail: requested.length ? 'This extension requests access to:\n' + requested.join('\n') : 'This extension did not declare permissions in its manifest.',
    buttons: ['Cancel', 'Install extension'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  if (approval.response !== 1) return { canceled: true };
  const extension = await browserExtensions().loadExtension(extensionPath, { allowFileAccess: false });
  if (!extensionPaths.includes(extensionPath)) extensionPaths.push(extensionPath);
  saveExtensionPaths();
  return extensionSummary(extension);
});
ipcMain.handle('extensions:install-crx-file', async event => {
  if (!isExtensionsManagerSender(event)) throw new Error('Extension manager access denied.');
  const result = await dialog.showOpenDialog(win, { title: 'Select a Chrome CRX3 package', properties: ['openFile'], filters: [{ name: 'Chrome extension package', extensions: ['crx'] }] });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const buffer = fs.readFileSync(result.filePaths[0]);
  const installed = await installCrxBuffer(buffer);
  if (installed?.canceled) return installed;
  const approval = await dialog.showMessageBox(win, { type: 'warning', title: 'Extension installed', message: 'Installed ' + installed.name + '.', detail: 'Only use extensions from sources you trust. Review the extension permissions in the extensions manager.', buttons: ['OK'], noLink: true });
  return installed;
});
ipcMain.handle('extensions:install-crx-url', async (event, input) => {
  if (!isExtensionsManagerSender(event)) throw new Error('Extension manager access denied.');
  const id = extractChromeExtensionId(input);
  const approval = await dialog.showMessageBox(win, { type: 'warning', title: 'Install Chrome Web Store extension?', message: 'Download and install extension ' + id + '?', detail: 'The package will be fetched from Google’s official update service. Extension permissions can provide broad access to websites and data.', buttons: ['Cancel', 'Download and install'], defaultId: 0, cancelId: 0, noLink: true });
  if (approval.response !== 1) return { canceled: true };
  return downloadCrxById(id);
});
ipcMain.handle('extensions:open-popup', async (event, id) => {
  if (!isExtensionsManagerSender(event)) throw new Error('Extension manager access denied.');
  const extension = browserExtensions().getAllExtensions().find(item => item.id === id && item.manifest?.manifest_version === 3);
  if (!extension) throw new Error('Extension not found.');
  const popupPath = extension.manifest?.action?.default_popup || extension.manifest?.browser_action?.default_popup;
  if (!popupPath) throw new Error('This extension does not provide a toolbar popup. Electron does not implement Chrome action click events.');
  const popupUrl = new URL(popupPath, extension.url.endsWith('/') ? extension.url : extension.url + '/').toString();
  const existing = extensionPopupWindows.get(id);
  if (existing && !existing.isDestroyed()) { existing.show(); existing.focus(); return true; }
  const popup = new BrowserWindow({
    width: 380, height: 560, minWidth: 280, minHeight: 240,
    parent: win, show: false, autoHideMenuBar: true, backgroundColor: '#191b18',
    webPreferences: { session: browserSession(), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  extensionPopupWindows.set(id, popup);
  popup.on('closed', () => { if (extensionPopupWindows.get(id) === popup) extensionPopupWindows.delete(id); });
  try { await popup.loadURL(popupUrl); if (!popup.isDestroyed()) popup.show(); }
  catch (error) { extensionPopupWindows.delete(id); if (!popup.isDestroyed()) popup.destroy(); throw new Error('Could not open extension popup: ' + error.message); }
  return true;
});
ipcMain.handle('extensions:remove', async (event, id) => {
  if (!isExtensionsManagerSender(event)) throw new Error('Extension manager access denied.');
  const extension = browserExtensions().getAllExtensions().find(item => item.id === id && item.manifest?.manifest_version === 3);
  if (!extension) throw new Error('Extension not found.');
  const popup = extensionPopupWindows.get(id);
  if (popup && !popup.isDestroyed()) popup.close();
  extensionPopupWindows.delete(id);
  await browserExtensions().removeExtension(id);
  const crxDirectory = path.resolve(path.join(app.getPath('userData'), 'installed-extensions', id));
  if (crxDirectory.startsWith(path.resolve(path.join(app.getPath('userData'), 'installed-extensions')) + path.sep)) fs.rmSync(crxDirectory, { recursive: true, force: true });
  if (extension.path) {
    const removedPath = path.resolve(extension.path);
    extensionPaths = extensionPaths.filter(extensionPath => path.resolve(extensionPath) !== removedPath);
    saveExtensionPaths();
  }
  extensionPaths = extensionPaths.filter(extensionPath => path.resolve(extensionPath) !== crxDirectory);
  saveExtensionPaths();
  return true;
});

app.whenReady().then(async () => {
  app.setAppUserModelId('com.bolt.browser');
  app.on('before-quit', () => { clearTimeout(sessionSaveTimer); if (resourceMonitorTimer) clearInterval(resourceMonitorTimer); saveSessionNow(); });
  if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient('bolt', process.execPath, [path.resolve(process.argv[1])]);
  else app.setAsDefaultProtocolClient('bolt');
  Menu.setApplicationMenu(null);

  // Session access is only valid after Electron has emitted app 'ready'.
  loadSettings();
  const ses = browserSession();
  // Compute and apply the cleaned UA once, then reuse it for all session requests.
  const cleanUserAgent = cleanChromeUserAgent(ses.getUserAgent());
  ses.setUserAgent(cleanUserAgent);
  configureShield(ses);
  // Keep request headers consistent with the cleaned session UA. Electron's
  // brand can also appear in Chromium Client Hints; remove only that brand and
  // preserve the remaining Chromium brand/version entries.
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders;
    headers['User-Agent'] = cleanUserAgent;
    headers['Accept-Language'] = 'en-US,en;q=0.9';
    for (const headerName of Object.keys(headers)) {
      if (!/^sec-ch-ua(?:-full-version-list)?$/i.test(headerName)) continue;
      const value = String(headers[headerName] || '');
      const cleaned = value
        .split(/,\s*(?=(?:"|'))/)
        .filter(entry => !/"Electron"\s*;\s*v\s*=|\bElectron\b/i.test(entry))
        .join(', ')
        .trim();
      if (cleaned) headers[headerName] = cleaned;
      else delete headers[headerName];
    }
    callback({ requestHeaders: headers });
  });
  permissionManager = configurePermissions({ ses, getWindow: () => win, getSettings: () => permissionSettings, getSiteOverrides: () => siteOverrides });
  extensionManager = new ElectronChromeExtensions({
    session: ses,
    createTab: async details => {
      if (!win || win.isDestroyed()) throw new Error('Bolt Browser window is not available.');
      if (typeof details.windowId === 'number' && details.windowId !== win.id) throw new Error('The requested browser window is not available.');
      const previousTabId = activeTabId;
      if (activeWorkspace !== 'Personal') throw new Error('Extensions are currently available only in the Personal workspace.');
      const id = createTab(details.url || 'bolt://newtab');
      const item = tabs.get(id);
      if (details.active === false && previousTabId && tabs.has(previousTabId)) activate(previousTabId);
      return [item.view.webContents, win];
    },
    selectTab: (webContents, browserWindow) => {
      if (!win || browserWindow !== win) return;
      const entry = [...tabs.entries()].find(([, item]) => item.view.webContents === webContents && !item.incognito && !item.ephemeral && (item.workspace || 'Personal') === 'Personal');
      if (entry) activate(entry[0]);
    },
    removeTab: webContents => {
      const entry = [...tabs.entries()].find(([, item]) => item.view.webContents === webContents);
      if (entry) closeTab(entry[0], true);
    },
    requestPermissions: async (extension, requested) => {
      const names = [...(requested.permissions || []), ...(requested.origins || [])];
      const result = await dialog.showMessageBox(win, {
        type: 'warning',
        title: 'Extension permission request',
        message: (extension.name || 'An extension') + ' wants additional permissions.',
        detail: names.length ? names.join('\\n') : 'No additional permissions were specified.',
        buttons: ['Block', 'Allow'],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      });
      return result.response === 1;
    }
  });
  // The extension-action protocol returns HTTP 400 when an action has no usable icon.
  // Keep the toolbar quiet by supplying Bolt's own icon only for those missing-icon responses.
  const fallbackExtensionIcon = nativeImage.createFromPath(path.join(__dirname, 'icon-192.png')).toPNG();
  const browserActionApi = extensionManager.api?.browserAction;
  if (browserActionApi && typeof browserActionApi.handleCRXRequest === 'function' && fallbackExtensionIcon.length) {
    const handleCRXRequest = browserActionApi.handleCRXRequest.bind(browserActionApi);
    browserActionApi.handleCRXRequest = async request => {
      const response = await handleCRXRequest(request);
      if (response.status !== 400) return response;
      try {
        const requestUrl = new URL(request.url);
        if (requestUrl.hostname !== 'extension-icon') return response;
        const extensionId = requestUrl.pathname.split('/').filter(Boolean)[0];
        if (!(ses.extensions || ses).getExtension(extensionId)) return response;
        return new Response(fallbackExtensionIcon, { status: 200, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } });
      } catch (_) { return response; }
    };
  }
  ElectronChromeExtensions.handleCRXProtocol(ses);
  // The toolbar lives in the app window's default session; extension data lives in persist:bolt.
  ElectronChromeExtensions.handleCRXProtocol(session.defaultSession);

  if (process.platform === 'darwin' && typeof app.configureWebAuthn === 'function' && process.env.BOLT_WEBAUTHN_KEYCHAIN_GROUP) {
    app.configureWebAuthn({
      touchID: { keychainAccessGroup: process.env.BOLT_WEBAUTHN_KEYCHAIN_GROUP, promptReason: 'verify your identity for $1' },
      platformPasskeys: process.env.BOLT_ENABLE_PLATFORM_PASSKEYS === '1'
    });
    ses.on('select-webauthn-account', async (_event, details, callback) => {
      try {
        const accounts = details.accounts || [];
        if (!accounts.length) return callback();
        const labels = accounts.map(account => account.name || account.displayName || account.credentialId);
        const result = await dialog.showMessageBox(win, {
          type: 'question', title: 'Choose a passkey', message: 'Choose an account for ' + details.relyingPartyId,
          buttons: [...labels, 'Cancel'], defaultId: 0, cancelId: labels.length, noLink: true
        });
        callback(result.response < accounts.length ? accounts[result.response].credentialId : undefined);
      } catch (error) { console.error('WebAuthn account selection failed:', error); callback(); }
    });
    ses.on('select-webauthn-authenticator', (event, callback) => {
      try { callback(event.authenticators.includes('platformPasskeys') ? 'platformPasskeys' : event.authenticators[0]); }
      catch (error) { console.error('WebAuthn authenticator selection failed:', error); callback(); }
    });
  }
  registerBoltProtocol(session.defaultSession);
  ses.on('will-download', (_event, item) => {
    const filename = item.getFilename();
    const downloadId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    send('download-started', { id: downloadId, filename, totalBytes: item.getTotalBytes() });
    item.on('updated', (_e, state) => send('download-progress', { id: downloadId, filename, receivedBytes: item.getReceivedBytes(), totalBytes: item.getTotalBytes(), state }));
    item.once('done', (_e, state) => send('download-finished', { id: downloadId, filename, state, path: item.getSavePath() }));
  });

  await restoreExtensions();
  // Castlabs ECS exposes a components API for installing/updating the Widevine CDM.
  try { const components = require('electron').components; if (components?.whenReady) await components.whenReady(); }
  catch (error) { console.warn('Widevine component setup was unavailable:', error.message); }
  createWindow();
  configureAutoUpdates();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
