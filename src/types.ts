export interface HistoryItem {
  id: string;
  title: string;
  url: string;
  timestamp: number;
  visitCount: number;
}

export type ClockStyle = 'flip' | 'minimal' | 'hidden';
export type ClockFormat = '12h' | '24h';

export type HomepageWallpaper =
  | 'obsidian'
  | 'pure-black'
  | 'slate'
  | 'light'
  | 'night-city'
  | 'day-city'
  | 'aurora'
  | 'mountain-dusk'
  | 'deep-space'
  | 'sunset'
  | 'minimal-glass'
  | 'clean-minimal'
  | 'custom';

export interface ShortcutItem {
  id: string;
  name: string;
  url: string;
}

export const DEFAULT_SHORTCUTS: ShortcutItem[] = [
  { id: 'sc-1', name: 'Google', url: 'https://www.google.com' },
  { id: 'sc-2', name: 'YouTube', url: 'https://www.youtube.com' },
  { id: 'sc-3', name: 'GitHub', url: 'https://github.com' },
  { id: 'sc-4', name: 'X', url: 'https://x.com' },
  { id: 'sc-5', name: 'Reddit', url: 'https://www.reddit.com' },
  { id: 'sc-6', name: 'Wikipedia', url: 'https://www.wikipedia.org' },
  { id: 'sc-7', name: 'Amazon', url: 'https://www.amazon.com' },
  { id: 'sc-8', name: 'Hacker News', url: 'https://news.ycombinator.com' },
];

export interface SearchEngineOption {
  id: string;
  name: string;
  urlTemplate: string;
  isCustom?: boolean;
}

export const BUILTIN_SEARCH_ENGINES: SearchEngineOption[] = [
  { id: 'google', name: 'Google', urlTemplate: 'https://www.google.com/search?q=%s' },
  { id: 'duckduckgo', name: 'DuckDuckGo', urlTemplate: 'https://duckduckgo.com/?q=%s' },
  { id: 'bing', name: 'Bing', urlTemplate: 'https://www.bing.com/search?q=%s' },
  { id: 'yahoo', name: 'Yahoo', urlTemplate: 'https://search.yahoo.com/search?p=%s' },
  { id: 'brave', name: 'Brave Search', urlTemplate: 'https://search.brave.com/search?q=%s' },
  {
    id: 'no-tracking',
    name: 'Ungoogled Chromium (No-Tracking / DuckDuckGo)',
    urlTemplate: 'https://duckduckgo.com/?q=%s&kae=d',
  },
  { id: 'chatgpt', name: 'ChatGPT', urlTemplate: 'https://chatgpt.com/?q=%s' },
  { id: 'perplexity', name: 'Perplexity', urlTemplate: 'https://www.perplexity.ai/search?q=%s' },
];

export function buildSearchUrl(template: string, query: string): string {
  const encoded = encodeURIComponent(query.trim());
  if (template.includes('%s')) {
    return template.replace(/%s/g, encoded);
  }
  return `${template}${encoded}`;
}

export type NewsSource = 'google-news' | 'bbc' | 'npr' | 'techcrunch' | 'hackernews';
export type NewsTopic = 'general' | 'technology' | 'business' | 'science' | 'world' | 'sports' | 'entertainment';

export interface HomepageWidgetsConfig {
  weather: boolean;
  news: boolean;
  sports: boolean;
  notes: boolean;
  weatherCity: string;
  weatherUnit: 'F' | 'C';
  sportsLeague: 'nba' | 'nfl' | 'mlb' | 'soccer';
  newsSource?: NewsSource;
  newsTopic?: NewsTopic;
}

export const DEFAULT_WIDGETS_CONFIG: HomepageWidgetsConfig = {
  weather: false,
  news: false,
  sports: false,
  notes: false,
  weatherCity: 'New York',
  weatherUnit: 'F',
  sportsLeague: 'nba',
  newsSource: 'google-news',
  newsTopic: 'general',
};

export interface HomepageConfig {
  wallpaper: HomepageWallpaper;
  customWallpaperUrl?: string;
  customWallpaperData?: string;
  wallpaperDim?: number; // 0 - 80 (%)
  wallpaperBlur?: number; // 0 - 20 (px)
  showClock: boolean;
  clockStyle?: ClockStyle; // 'flip' | 'minimal' | 'hidden'
  clockFormat?: ClockFormat; // '12h' | '24h'
  showShortcuts: boolean;
  shortcuts?: ShortcutItem[];
  showMarketTicker: boolean;
  showExplorePrompts: boolean;
  searchEngine: string;
  customSearchEngines?: SearchEngineOption[];
  widgets?: HomepageWidgetsConfig;
}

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

export interface ModelConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature?: number;
}

export interface AgentSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  turboMode?: boolean;
  roles?: Partial<Record<ModelRole, { baseUrl: string; model: string; apiKey?: string }>>;
  autoDetect?: boolean;
}

export type ModelRole = 'planner' | 'action' | 'vision' | 'coder';

export interface ModelStatus {
  roles: Array<{ role: ModelRole; model: string | null; baseUrl: string | null; source: string; local: boolean }>;
  servers: Array<{ baseUrl: string; models: string[] }>;
  embedded: string[];
  /** Models found on this computer without any setup. */
  discovered?: { ollama: string[]; ggufs: Array<{ file: string; name: string; sizeBytes: number; source: string }>; dropFolder: string };
  /** What Tabhaus uses when the person has not chosen. */
  active?: { baseUrl: string; model: string };
}

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  enabled: boolean;
}

export interface AssistantFeedItem {
  id: string;
  taskId: string;
  taskName: string;
  status: 'completed' | 'failed' | 'needs_approval';
  output: string;
  deliverables: DeliverableItem[];
  timestamp: number;
}

export interface AgentLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'action' | 'success' | 'warn' | 'error';
  message: string;
}

export interface ApprovalAccountItem {
  id: string;
  service: string;
  domain: string;
  username: string;
  url?: string;
}

export interface IntakeField {
  key: string;
  label: string;
  hint: string;
  optional: boolean;
  type: 'text' | 'long' | 'file' | 'choice' | 'checklist';
  options?: string[];
  format?: 'url';
  /** Likely answers found on this computer; the first one is filled in. */
  suggestions?: string[];
}

export interface ApprovalResponse {
  values?: Record<string, unknown>;
  approved: boolean;
  selectedAccountIds?: string[];
  mode?: 'batch' | 'sequential' | 'approve' | 'skip' | 'cancel';
}

export interface ApprovalRequest {
  id?: string;
  previewText?: string;
  subAgent?: string;
  actionSummary: string;
  elementLabel: string;
  currentUrl: string;
  type?: 'generic' | 'account_batch' | 'account_single' | 'form_submit' | 'intake';
  fields?: IntakeField[];
  accounts?: ApprovalAccountItem[];
  currentAccountIndex?: number;
  totalAccounts?: number;
  previewScreenshot?: string;
}

export type AgentStatus = 'idle' | 'running' | 'awaiting_approval' | 'error' | 'completed';

export interface SavedCredential {
  id: string;
  name: string;
  url: string;
  username: string;
  password: string;
  createdAt: string;
  updatedAt?: string;
}

export type BrowserTheme = 'dark' | 'light' | 'midnight' | 'amethyst';

export interface BrowserExtension {
  id: string;
  name: string;
  version: string;
  description: string;
  icon: string;
  enabled: boolean;
  category: 'security' | 'productivity' | 'utility' | 'ai';
}

export interface BrowserSourceInfo {
  id: string;
  name: string;
  icon: string;
  detected: boolean;
  profilePath?: string;
}

export interface DirectImportOptions {
  sourceBrowser: string;
  passwords: boolean;
  bookmarks: boolean;
  autofill: boolean;
  history: boolean;
}

export interface EdgeImportResult {
  ok: boolean;
  message: string;
  passwordsAdded: number;
  passwordsUpdated: number;
  bookmarksImported: number;
  historyImported?: number;
  autofillImported?: number;
  detectedProfiles: string[];
}

export interface SpeedBenchmarkResult {
  overallScore: number;
  domLatencyMs: number;
  jsOpsSec: number;
  paintLatencyMs: number;
  networkLatencyMs: number;
  hardwareAcceleration: boolean;
  rating: string;
}

export interface AgentBrowserAPI {
  getTabs: () => Promise<{ tabs: TabInfo[]; activeTabId: string | null }>;
  createTab: (url?: string) => Promise<TabInfo>;
  switchTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  navigate: (url: string) => Promise<void>;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  reload: () => Promise<void>;
  setLayout: (bounds: BrowserLayoutBounds) => Promise<void>;

  // Window Controls
  minimizeWindow: () => Promise<void>;
  maximizeWindow: () => Promise<void>;
  closeWindow: () => Promise<void>;
  toggleFullscreen?: () => Promise<void>;
  isFullscreen?: () => Promise<boolean>;
  getFsTopOffset?: () => Promise<number>;
  reportTopHover?: (hovered: boolean) => Promise<void>;
  onFsTopOffset?: (cb: (offset: number) => void) => () => void;
  setWindowTheme?: (theme: string) => Promise<void>;
  setSearchEngine?: (urlTemplate: string) => Promise<void>;

  // Live Widgets API
  getNewsHeadlines?: (source?: string, topic?: string) => Promise<Array<{ title: string; url: string; source: string; timeAgo?: string }>>;
  getSportsScores?: (league?: string) => Promise<any>;
  getWeatherData?: (city?: string, unit?: string) => Promise<any>;
  captureWindow?: () => Promise<string | null>;
  onFullscreenChanged?: (cb: (isFullscreen: boolean) => void) => () => void;
  isFocused?: () => Promise<boolean>;
  onFocusChanged?: (cb: (isFocused: boolean) => void) => () => void;

  // History Management
  getHistory?: () => Promise<HistoryItem[]>;
  searchHistory?: (query: string) => Promise<HistoryItem[]>;
  deleteHistoryEntry?: (id: string) => Promise<boolean>;
  clearHistory?: () => Promise<void>;

  // Extensions
  getExtensions: () => Promise<BrowserExtension[]>;
  toggleExtension: (id: string) => Promise<BrowserExtension[]>;
  loadUnpackedExtension: () => Promise<BrowserExtension | null>;
  installExtensionPackage?: () => Promise<BrowserExtension | null>;
  onTabsUpdated: (
    cb: (payload: { tabs: TabInfo[]; activeTabId: string | null }) => void
  ) => () => void;

  getSettings: () => Promise<AgentSettings>;
  saveSettings: (settings: AgentSettings) => Promise<void>;
  getUiPresets?: () => Promise<{ theme?: BrowserTheme; homepageConfig?: HomepageConfig } | null>;
  saveUiPresets?: (presets: { theme: BrowserTheme; homepageConfig: HomepageConfig }) => Promise<void>;
  testModelEndpoint: (
    config: ModelConfig
  ) => Promise<{ ok: boolean; message: string; latencyMs: number }>;
  startAgentTask: (
    prompt: string,
    startUrl?: string,
    attachedFilePath?: string,
    turboMode?: boolean,
    chatHistory?: Array<{ role: 'user' | 'assistant'; content: string }>
  ) => Promise<void>;
  stopSubTask: (taskId: string) => Promise<void>;
  getAgentPlan: () => Promise<TaskPlan | null>;
  steerAgentTask: (instruction: string, taskId?: string) => Promise<void>;
  pickFile: () => Promise<string | null>;
  stopAgentTask: () => Promise<void>;
  approveAgentAction: (approved: boolean | ApprovalResponse, id?: string) => Promise<void>;
  toggleAgentLiveView: (enabled: boolean) => Promise<void>;
  openInteractiveAgentLogin: (url?: string) => Promise<void>;
  focusAgentWindow?: () => Promise<boolean>;
  getAgentState?: () => Promise<{ unfinished: TaskPlan | null }>;
  resumeAgentTask?: (history?: Array<{ role: string; content: string }>) => Promise<void>;
  /** Edge panel only: the app keeps the "Do next" list, so it survives closing the panel. */
  queueAgentTask?: (text: string, turbo?: boolean) => Promise<number>;
  unqueueAgentTask?: (index: number) => Promise<number>;
  onAgentQueue?: (cb: (queue: string[]) => void) => () => void;
  onAgentRun?: (cb: (text: string) => void) => () => void;
  dismissUnfinished?: (id: string) => Promise<void>;

  // Password & Seamless Browser Migration API
  getSavedCredentials: () => Promise<SavedCredential[]>;
  saveCredential: (cred: Omit<SavedCredential, 'id' | 'createdAt'>) => Promise<SavedCredential>;
  deleteCredential: (id: string) => Promise<boolean>;
  findCredentialsForUrl?: (url: string) => Promise<SavedCredential[]>;
  getAutofillItems?: () => Promise<Array<{ name: string; value: string; count: number }>>;
  getAvailableBrowserSources: () => Promise<BrowserSourceInfo[]>;
  importBrowserDataDirect: (options: DirectImportOptions) => Promise<EdgeImportResult>;
  importBrowserCustomFolder?: (options: DirectImportOptions) => Promise<EdgeImportResult>;
  importEdgeCsv: (csvContent?: string) => Promise<EdgeImportResult>;
  importEdgeSampleData: () => Promise<EdgeImportResult>;
  detectEdgeProfiles: () => Promise<string[]>;
  autofillActiveTab: (username?: string, password?: string) => Promise<boolean>;
  onAutofillAvailable?: (
    cb: (payload: {
      tabId: string;
      url: string;
      count: number;
      accounts: Array<{ id: string; username: string; name: string }>;
      hasLoginForm?: boolean;
    }) => void
  ) => () => void;
  runSpeedBenchmark: () => Promise<SpeedBenchmarkResult>;

  onAgentLog: (cb: (entry: AgentLogEntry) => void) => () => void;
  onAgentStatus: (cb: (status: AgentStatus) => void) => () => void;
  onAgentFrame: (cb: (dataUrl: string) => void) => () => void;
  onAgentApprovalRequest: (cb: (req: ApprovalRequest | null) => void) => () => void;

  // Local computer: memory, schedules, sandbox, MCP and orchestrator
  getMemories: () => Promise<MemoryItem[]>;
  saveMemory: (item: Partial<MemoryItem>) => Promise<MemoryItem>;
  deleteMemory: (id: string) => Promise<boolean>;
  clearMemories: () => Promise<void>;
  getScheduledTasks: () => Promise<ScheduledTask[]>;
  scheduleTask: (task: Partial<ScheduledTask>) => Promise<ScheduledTask>;
  cancelScheduledTask: (id: string) => Promise<boolean>;
  toggleScheduledTask: (id: string, enabled: boolean) => Promise<ScheduledTask | null>;
  runScheduledTaskNow: (id: string) => Promise<string>;
  getDeliverables: () => Promise<DeliverableItem[]>;
  readDeliverableFile: (filename: string) => Promise<string>;
  deleteDeliverableFile: (filename: string) => Promise<boolean>;
  openDeliverable: (filename: string) => Promise<TabInfo>;
  revealDeliverable: (filename: string) => Promise<void>;
  getApprovedFolders: () => Promise<string[]>;
  addApprovedFolder: () => Promise<string[]>;
  removeApprovedFolder: (dir: string) => Promise<string[]>;
  getSites: () => Promise<Array<{ id: string; url: string }>>;
  addSite: (url: string) => Promise<Array<{ id: string; url: string }>>;
  removeSite: (id: string) => Promise<Array<{ id: string; url: string }>>;
  readResume: (file: string) => Promise<Partial<UserProfile>>;
  getMcpServers: () => Promise<McpServerConfig[]>;
  saveMcpServer: (server: Partial<McpServerConfig>) => Promise<McpServerConfig[]>;
  removeMcpServer: (id: string) => Promise<McpServerConfig[]>;
  listMcpTools: () => Promise<{ tools: Array<{ server: string; name: string; description: string }>; errors: string[] }>;
  getModelStatus: () => Promise<ModelStatus>;
  openModelsFolder: () => Promise<string>;
  /** Opens the setup window, which suggests models that fit this computer. */
  suggestModels: () => Promise<void>;
  getUserProfile: () => Promise<UserProfile>;
  saveUserProfile: (profile: Partial<UserProfile>) => Promise<UserProfile>;
  onAssistantFeed: (cb: (item: AssistantFeedItem) => void) => () => void;
  onSchedulesChanged: (cb: () => void) => () => void;
  onOrchestratorPlan: (cb: (plan: TaskPlan | null) => void) => () => void;
  onDeliverableCreated: (cb: (deliv: DeliverableItem) => void) => () => void;

  platform?: string;
}

export interface MemoryItem {
  id: string;
  category: 'profile' | 'preference' | 'workflow' | 'project' | 'fact';
  key: string;
  value: string;
  createdAt: number;
  updatedAt: number;
}

export interface ScheduledTask {
  id: string;
  name: string;
  instruction: string;
  scheduleExpr: string;
  nextRunAt: number;
  lastRunAt?: number;
  enabled: boolean;
  lastResult?: string;
  lastStatus?: 'completed' | 'failed' | 'needs_approval';
  targetUrl?: string;
  createdAt: number;
}

export interface DeliverableItem {
  id: string;
  name: string;
  type: 'document' | 'pdf' | 'code' | 'data' | 'html' | 'image';
  filePath: string;
  fileUrl: string;
  sizeBytes: number;
  createdAt: number;
  description?: string;
}

export interface SubTask {
  id: string;
  title: string;
  agentType: 'research' | 'browser' | 'code' | 'tool' | 'game' | 'email' | 'write' | 'verify';
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'stopped';
  dependsOn: string[];
  startedAt?: number;
  finishedAt?: number;
  progress?: string;
  input: string;
  output?: string;
  artifacts?: DeliverableItem[];
}

export interface TaskPlan {
  id: string;
  goal: string;
  tasks: SubTask[];
  status: 'planning' | 'running' | 'completed' | 'failed' | 'stopped';
}

export interface UserProfile {
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  phone: string;
  phoneCountryCode: string;
  city: string;
  country: string;
  address: string;
  postalCode: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  school: string;
  degree: string;
  major: string;
  graduationYear: string;
  gpa: string;
  authorizedInUS: boolean | null;
  authorizedInCanada: boolean | null;
  requireSponsorship: boolean | null;
  skills: string[];
  resumePath: string;
  skipped: string[];
}

declare global {
  interface Window {
    agentBrowser: AgentBrowserAPI;
  }
}
