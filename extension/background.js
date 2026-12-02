chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "toggle-picker" || !tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "domit:toggle" });
  } catch {
    // Picker isn't on this page yet. Opening the panel lets the user enable it.
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  }
});
