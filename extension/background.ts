/**
 * MV3 service worker: context menu → stash selection in session storage
 * (memory-backed, cleared when the browser closes) → open the side panel.
 */
const MENU_ID = 'splitshield-tokenize';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: 'Tokenize selection with SplitShield', contexts: ['selection'] });
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.selectionText) return;
  // sidePanel.open must be called synchronously within the user gesture.
  if (tab?.windowId !== undefined) void chrome.sidePanel.open({ windowId: tab.windowId });
  void chrome.storage.session.set({
    pendingSelection: { text: info.selectionText, sourceTitle: tab?.title ?? 'Web page', at: Date.now() },
  });
});
