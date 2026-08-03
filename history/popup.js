document.getElementById('inject-btn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  
  // Inject CSS first, then scripts in order
  await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['panel.css'] }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['patterns.js'] }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => {});
  
  window.close();
});

document.getElementById('demo-btn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  
  await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['panel.css'] }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['patterns.js'] }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => {});

  // After panel loads, trigger demo
  setTimeout(async () => {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const btn = document.getElementById('ps-demo-btn');
        if (btn) { btn.click(); setTimeout(() => document.getElementById('ps-scan-btn')?.click(), 200); }
      }
    });
  }, 400);
  
  window.close();
});
