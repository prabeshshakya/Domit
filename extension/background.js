chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

// Settings hold the bridge token. Only the panel reads them, so keep them out of content scripts' reach.
chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "toggle-picker" || !tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "domit:toggle" });
  } catch {
    // Picker isn't on this page yet. Opening the panel lets the user enable it.
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  }
});
