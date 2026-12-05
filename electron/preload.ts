import { contextBridge, ipcRenderer } from 'electron';

export interface TabInfo {
  id: string;
  title: string;
  url: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface BrowserLayoutBounds {
  sidebarOpen: boolean;
  sidebarWidth: number;
  topBarHeight: number;
  modalOpen: boolean;
}

export interface AgentLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'action' | 'success' | 'warn' | 'error';
  message: string;
}

export interface ApprovalRequest {
  actionSummary: string;
  elementLabel: string;
  currentUrl: string;
}

const api = {
  // Foreground WebContentsView Tab Management
  getTabs: (): Promise<{ tabs: TabInfo[]; activeTabId: string | null }> =>
    ipcRenderer.invoke('browser:get-tabs'),
  createTab: (url?: string): Promise<TabInfo> => ipcRenderer.invoke('browser:create-tab', url),
  switchTab: (tabId: string): Promise<void> => ipcRenderer.invoke('browser:switch-tab', tabId),
  closeTab: (tabId: string): Promise<void> => ipcRenderer.invoke('browser:close-tab', tabId),
  navigate: (url: string): Promise<void> => ipcRenderer.invoke('browser:navigate', url),
  goBack: (): Promise<void> => ipcRenderer.invoke('browser:go-back'),
  goForward: (): Promise<void> => ipcRenderer.invoke('browser:go-forward'),
  reload: (): Promise<void> => ipcRenderer.invoke('browser:reload'),
  setLayout: (bounds: BrowserLayoutBounds): Promise<void> =>
    ipcRenderer.invoke('browser:set-layout', bounds),

  // Window Controls
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: (): Promise<void> => ipcRenderer.invoke('window:maximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  toggleFullscreen: (): Promise<void> => ipcRenderer.invoke('window:toggle-fullscreen'),
  captureWindow: (): Promise<string | null> => ipcRenderer.invoke('window:capture'),
  isFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:is-fullscreen'),
  getFsTopOffset: (): Promise<number> => ipcRenderer.invoke('window:get-fs-top-offset'),
  reportTopHover: (hovered: boolean): Promise<void> =>
    ipcRenderer.invoke('window:report-top-hover', hovered),
  onFsTopOffset: (cb: (offset: number) => void) => {
    const listener = (_: unknown, offset: number) => cb(offset);
    ipcRenderer.on('window:fs-top-offset', listener);
    return () => ipcRenderer.removeListener('window:fs-top-offset', listener);
  },
  setWindowTheme: (theme: string): Promise<void> => ipcRenderer.invoke('theme:set', theme),
  setSearchEngine: (urlTemplate: string): Promise<void> =>
    ipcRenderer.invoke('settings:set-search-engine', urlTemplate),
  getNewsHeadlines: (source?: string, topic?: string) =>
    ipcRenderer.invoke('news:get-headlines', source, topic),
  getSportsScores: (league?: string) => ipcRenderer.invoke('sports:get-scores', league),
  getWeatherData: (city?: string, unit?: string) => ipcRenderer.invoke('weather:get-data', city, unit),
  onFullscreenChanged: (cb: (isFullscreen: boolean) => void) => {
    const listener = (_: unknown, state: boolean) => cb(state);
    ipcRenderer.on('window:fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('window:fullscreen-changed', listener);
  },
  isFocused: (): Promise<boolean> => ipcRenderer.invoke('window:is-focused'),
  onFocusChanged: (cb: (isFocused: boolean) => void) => {
    const listener = (_: unknown, state: boolean) => cb(state);
    ipcRenderer.on('window:focus-changed', listener);
    return () => ipcRenderer.removeListener('window:focus-changed', listener);
  },

  // Browsing History
  getHistory: (): Promise<unknown[]> => ipcRenderer.invoke('history:get'),
  searchHistory: (query: string): Promise<unknown[]> => ipcRenderer.invoke('history:search', query),
  deleteHistoryEntry: (id: string): Promise<boolean> => ipcRenderer.invoke('history:delete', id),
  clearHistory: (): Promise<void> => ipcRenderer.invoke('history:clear'),

  // Extensions Management
  getExtensions: (): Promise<unknown> => ipcRenderer.invoke('extensions:get'),
  toggleExtension: (id: string): Promise<unknown> => ipcRenderer.invoke('extensions:toggle', id),
  loadUnpackedExtension: (): Promise<unknown> => ipcRenderer.invoke('extensions:load-unpacked'),
  installExtensionPackage: (): Promise<unknown> => ipcRenderer.invoke('extensions:install-package'),
  onTabsUpdated: (cb: (payload: { tabs: TabInfo[]; activeTabId: string | null }) => void) => {
    const listener = (_: unknown, payload: { tabs: TabInfo[]; activeTabId: string | null }) =>
      cb(payload);
    ipcRenderer.on('browser:tabs-updated', listener);
    return () => ipcRenderer.removeListener('browser:tabs-updated', listener);
  },

  // Model & UI Preset Settings
  getSettings: (): Promise<unknown> => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: unknown): Promise<void> => ipcRenderer.invoke('settings:save', settings),
  getUserProfile: (): Promise<unknown> => ipcRenderer.invoke('profile:get'),
  saveUserProfile: (profile: unknown): Promise<unknown> => ipcRenderer.invoke('profile:save', profile),
  getUiPresets: (): Promise<unknown> => ipcRenderer.invoke('presets:get'),
  saveUiPresets: (presets: unknown): Promise<void> => ipcRenderer.invoke('presets:save', presets),
  testModelEndpoint: (config: unknown): Promise<{ ok: boolean; message: string; latencyMs: number }> =>
    ipcRenderer.invoke('settings:test-endpoint', config),

  // Autonomous Background Agent
  startAgentTask: (
    prompt: string,
    startUrl?: string,
    attachedFilePath?: string,
    turboMode?: boolean,
    chatHistory?: Array<{ role: 'user' | 'assistant'; content: string }>
  ): Promise<void> =>
    ipcRenderer.invoke('agent:start', prompt, startUrl, attachedFilePath, turboMode, chatHistory),
  steerAgentTask: (instruction: string, taskId?: string): Promise<void> =>
    ipcRenderer.invoke('agent:steer', instruction, taskId),
  stopSubTask: (taskId: string): Promise<void> => ipcRenderer.invoke('agent:stop-subtask', taskId),
  getAgentPlan: () => ipcRenderer.invoke('agent:get-plan'),
  pickFile: (): Promise<string | null> => ipcRenderer.invoke('dialog:pick-file'),
  stopAgentTask: (): Promise<void> => ipcRenderer.invoke('agent:stop'),
  approveAgentAction: (approved: unknown, id?: string): Promise<void> =>
    ipcRenderer.invoke('agent:approve', approved, id),
  toggleAgentLiveView: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke('agent:toggle-live-view', enabled),
  openInteractiveAgentLogin: (url?: string): Promise<void> =>
    ipcRenderer.invoke('agent:open-interactive-login', url),
  focusAgentWindow: (): Promise<boolean> =>
    ipcRenderer.invoke('agent:focus-window'),

  // Passwords & Edge Data Migration
  getSavedCredentials: () => ipcRenderer.invoke('passwords:get'),
  saveCredential: (cred: unknown) => ipcRenderer.invoke('passwords:save', cred),
  deleteCredential: (id: string) => ipcRenderer.invoke('passwords:delete', id),
  findCredentialsForUrl: (url: string) => ipcRenderer.invoke('passwords:find-for-url', url),
  getAutofillItems: () => ipcRenderer.invoke('autofill:get-items'),
  importBrowserDataDirect: (options: unknown) =>
    ipcRenderer.invoke('browser:import-direct', options),
  importBrowserCustomFolder: (options: unknown) =>
    ipcRenderer.invoke('browser:import-custom-folder', options),
  getAvailableBrowserSources: () => ipcRenderer.invoke('browser:get-sources'),
  importEdgeCsv: (csvContent?: string) => ipcRenderer.invoke('edge:import-csv', csvContent),
  importEdgeSampleData: () => ipcRenderer.invoke('edge:import-sample'),
  detectEdgeProfiles: () => ipcRenderer.invoke('edge:detect-profiles'),
  autofillActiveTab: (username?: string, password?: string) =>
    ipcRenderer.invoke('autofill:inject', username, password),
  onAutofillAvailable: (
    cb: (payload: {
      tabId: string;
      url: string;
      count: number;
      accounts: Array<{ id: string; username: string; name: string }>;
      hasLoginForm?: boolean;
    }) => void
  ) => {
    const listener = (
      _: unknown,
      payload: {
        tabId: string;
        url: string;
        count: number;
        accounts: Array<{ id: string; username: string; name: string }>;
        hasLoginForm?: boolean;
      }
    ) => cb(payload);
    ipcRenderer.on('tab:autofill-available', listener);
    return () => ipcRenderer.removeListener('tab:autofill-available', listener);
  },
  runSpeedBenchmark: () => ipcRenderer.invoke('browser:benchmark'),

  onAgentLog: (cb: (entry: AgentLogEntry) => void) => {
    const listener = (_: unknown, entry: AgentLogEntry) => cb(entry);
    ipcRenderer.on('agent:log', listener);
    return () => ipcRenderer.removeListener('agent:log', listener);
  },
  onAgentStatus: (cb: (status: string) => void) => {
    const listener = (_: unknown, status: string) => cb(status);
    ipcRenderer.on('agent:status', listener);
    return () => ipcRenderer.removeListener('agent:status', listener);
  },
  onAgentFrame: (cb: (dataUrl: string) => void) => {
    const listener = (_: unknown, dataUrl: string) => cb(dataUrl);
    ipcRenderer.on('agent:frame', listener);
    return () => ipcRenderer.removeListener('agent:frame', listener);
  },
  onAgentApprovalRequest: (cb: (req: ApprovalRequest | null) => void) => {
    const listener = (_: unknown, req: ApprovalRequest | null) => cb(req);
    ipcRenderer.on('agent:approval-request', listener);
    return () => ipcRenderer.removeListener('agent:approval-request', listener);
  },

  // Local computer: memory, schedules, sandbox, MCP and orchestrator
  getMemories: () => ipcRenderer.invoke('memory:get-all'),
  saveMemory: (item: unknown) => ipcRenderer.invoke('memory:save', item),
  deleteMemory: (id: string) => ipcRenderer.invoke('memory:delete', id),
  clearMemories: () => ipcRenderer.invoke('memory:clear'),
  getScheduledTasks: () => ipcRenderer.invoke('scheduler:get-tasks'),
  scheduleTask: (task: unknown) => ipcRenderer.invoke('scheduler:schedule', task),
  cancelScheduledTask: (id: string) => ipcRenderer.invoke('scheduler:cancel', id),
  toggleScheduledTask: (id: string, enabled: boolean) =>
    ipcRenderer.invoke('scheduler:toggle', id, enabled),
  runScheduledTaskNow: (id: string) => ipcRenderer.invoke('scheduler:run-now', id),
  getDeliverables: () => ipcRenderer.invoke('sandbox:list-deliverables'),
  readDeliverableFile: (filename: string) => ipcRenderer.invoke('sandbox:read-file', filename),
  deleteDeliverableFile: (filename: string) => ipcRenderer.invoke('sandbox:delete-file', filename),
  openDeliverable: (filename: string) => ipcRenderer.invoke('sandbox:open', filename),
  revealDeliverable: (filename: string) => ipcRenderer.invoke('sandbox:reveal', filename),
  getApprovedFolders: () => ipcRenderer.invoke('sandbox:get-folders'),
  addApprovedFolder: () => ipcRenderer.invoke('sandbox:add-folder'),
  removeApprovedFolder: (dir: string) => ipcRenderer.invoke('sandbox:remove-folder', dir),
  getSites: () => ipcRenderer.invoke('sites:get'),
  addSite: (url: string) => ipcRenderer.invoke('sites:add', url),
  removeSite: (id: string) => ipcRenderer.invoke('sites:remove', id),
  readResume: (file: string) => ipcRenderer.invoke('profile:read-resume', file),
  getMcpServers: () => ipcRenderer.invoke('mcp:get-servers'),
  saveMcpServer: (server: unknown) => ipcRenderer.invoke('mcp:save-server', server),
  removeMcpServer: (id: string) => ipcRenderer.invoke('mcp:remove-server', id),
  listMcpTools: () => ipcRenderer.invoke('mcp:list-tools'),
  getModelStatus: () => ipcRenderer.invoke('models:status'),
  openModelsFolder: () => ipcRenderer.invoke('models:open-folder'),
  suggestModels: () => ipcRenderer.invoke('models:suggest'),
  onAssistantFeed: (cb: (item: unknown) => void) => {
    const listener = (_: unknown, item: unknown) => cb(item);
    ipcRenderer.on('assistant:feed', listener);
    return () => ipcRenderer.removeListener('assistant:feed', listener);
  },
  onSchedulesChanged: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('scheduler:changed', listener);
    return () => ipcRenderer.removeListener('scheduler:changed', listener);
  },
  onOrchestratorPlan: (cb: (plan: unknown) => void) => {
    const listener = (_: unknown, plan: unknown) => cb(plan);
    ipcRenderer.on('orchestrator:plan-update', listener);
    return () => ipcRenderer.removeListener('orchestrator:plan-update', listener);
  },
  onDeliverableCreated: (cb: (deliv: unknown) => void) => {
    const listener = (_: unknown, deliv: unknown) => cb(deliv);
    ipcRenderer.on('orchestrator:deliverable-created', listener);
    return () => ipcRenderer.removeListener('orchestrator:deliverable-created', listener);
  },

  platform: process.platform,
};

contextBridge.exposeInMainWorld('agentBrowser', api);
