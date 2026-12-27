require('./preload.js');
const { contextBridge, ipcRenderer } = require('electron');
if (window.location.protocol === 'file:' && window.location.pathname.endsWith('/index.html')) {
  contextBridge.exposeInMainWorld('boltAI', {
    open: async () => {
      await ipcRenderer.invoke('boltai:sidebar-toggle', true);
      return ipcRenderer.invoke('boltai:window-toggle');
    }
  });
  window.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('bolt-ai-launcher')) return;
    const css = document.createElement('style');
    css.textContent = '#bolt-ai-launcher{height:32px;flex:0 0 auto;margin-left:6px;padding:0 12px;border:0;border-radius:8px;background:#b8f36b;color:#17200d;font:700 12px system-ui;cursor:pointer;white-space:nowrap}body.bolt-ai-open #browserChrome,body.bolt-ai-open #browserStatus{display:none!important}';
    document.head.appendChild(css);
    const launch = document.createElement('button');
    launch.id = 'bolt-ai-launcher';
    launch.type = 'button';
    launch.textContent = '✦ BoltAI';
    launch.onclick = async () => {
      launch.disabled = true;
      try {
        // Keep the launcher independent of a page-world bridge lookup. The
        // preload owns ipcRenderer and can invoke the two trusted main-process
        // handlers directly even if a stale/overridden window.boltAI is absent.
        await ipcRenderer.invoke('boltai:sidebar-toggle', true);
        await ipcRenderer.invoke('boltai:window-toggle');
      } catch (error) {
        console.error('BoltAI launcher failed:', error);
        window.alert('BoltAI could not open: ' + (error.message || String(error)));
      }
      finally { launch.disabled = false; }
    };
    const toolbar = document.querySelector('.toolbar');
    if (toolbar) toolbar.append(launch);
    else document.body.append(launch);
    ipcRenderer.on('boltai:window-state', (_event, open) => {
      document.body.classList.toggle('bolt-ai-open', Boolean(open));
    });
  });
}
