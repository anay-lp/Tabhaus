import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Gauge,
  Globe,
  History,
  Info,
  KeyRound,
  Loader2,
  Maximize2,
  Minus,
  Moon,
  MoreHorizontal,
  Palette,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Puzzle,
  RotateCw,
  Search,
  Settings,
  Sparkles,
  SunMedium,
  User,
  X,
  Zap,
} from 'lucide-react';
import { EdgeImportModal } from './components/EdgeImportModal';
import { Homepage } from './components/Homepage';
import { SettingsPage } from './components/SettingsPage';
import { Sidebar } from './components/Sidebar';
import {
  BUILTIN_SEARCH_ENGINES,
  DEFAULT_SHORTCUTS,
  DEFAULT_WIDGETS_CONFIG,
  buildSearchUrl,
  type AgentLogEntry,
  type AgentStatus,
  type ApprovalRequest,
  type BrowserTheme,
  type HomepageConfig,
  type SearchEngineOption,
  type TabInfo,
} from './types';

const DEFAULT_SIDEBAR_WIDTH = 410;
const MIN_SIDEBAR_WIDTH = 300;
const MAX_SIDEBAR_WIDTH = 900;
const TOP_BAR_HEIGHT = 80;
/** Below this the assistant takes the whole window instead of squeezing the page. */
const NARROW = 860;

const DEFAULT_HOMEPAGE_CONFIG: HomepageConfig = {
  wallpaper: 'obsidian',
  wallpaperDim: 0,
  wallpaperBlur: 0,
  showClock: true,
  clockStyle: 'flip',
  clockFormat: '12h',
  showShortcuts: false,
  shortcuts: DEFAULT_SHORTCUTS,
  showMarketTicker: false,
  showExplorePrompts: false,
  searchEngine: 'google',
  customSearchEngines: [],
  widgets: DEFAULT_WIDGETS_CONFIG,
};

function getAllSearchEngines(config: HomepageConfig): SearchEngineOption[] {
  const custom = config.customSearchEngines || [];
  return [...BUILTIN_SEARCH_ENGINES, ...custom];
}

function getActiveSearchEngine(config: HomepageConfig): SearchEngineOption {
  const all = getAllSearchEngines(config);
  return all.find((e) => e.id === config.searchEngine) || BUILTIN_SEARCH_ENGINES[0];
}

function extractSearchQuery(url: string, engines?: SearchEngineOption[]): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);

    // 1. Check custom and built-in engines by matching urlTemplate
    if (engines && engines.length > 0) {
      for (const engine of engines) {
        try {
          const sample = engine.urlTemplate.replace(/%s/g, '___QUERY___');
          const tUrl = new URL(sample);
          if (parsed.hostname === tUrl.hostname && parsed.pathname === tUrl.pathname) {
            for (const [key, val] of tUrl.searchParams.entries()) {
              if (val.includes('___QUERY___')) {
                const found = parsed.searchParams.get(key);
                if (found) return decodeURIComponent(found.replace(/\+/g, ' '));
              }
            }
          }
        } catch {}
      }
    }

    // 2. Direct checks for popular engines
    if (parsed.hostname.includes('google.') && (parsed.pathname === '/search' || parsed.pathname === '/webhp')) {
      const q = parsed.searchParams.get('q');
      if (q) return decodeURIComponent(q.replace(/\+/g, ' '));
    }
    if (parsed.hostname.includes('bing.com') && parsed.pathname === '/search') {
      const q = parsed.searchParams.get('q');
      if (q) return decodeURIComponent(q.replace(/\+/g, ' '));
    }
    if (parsed.hostname.includes('duckduckgo.com')) {
      const q = parsed.searchParams.get('q');
      if (q) return decodeURIComponent(q.replace(/\+/g, ' '));
    }
    if (parsed.hostname.includes('search.yahoo.com') && parsed.pathname === '/search') {
      const p = parsed.searchParams.get('p');
      if (p) return decodeURIComponent(p.replace(/\+/g, ' '));
    }
    if (parsed.hostname.includes('search.brave.com') && parsed.pathname === '/search') {
      const q = parsed.searchParams.get('q');
      if (q) return decodeURIComponent(q.replace(/\+/g, ' '));
    }
    if (parsed.hostname.includes('chatgpt.com')) {
      const q = parsed.searchParams.get('q');
      if (q) return decodeURIComponent(q.replace(/\+/g, ' '));
    }
    if (parsed.hostname.includes('perplexity.ai')) {
      const q = parsed.searchParams.get('q');
      if (q) return decodeURIComponent(q.replace(/\+/g, ' '));
    }
    return '';
  } catch {
    return '';
  }
}

function extractSearchQueryOrUrl(url: string, engines?: SearchEngineOption[]): string {
  const query = extractSearchQuery(url, engines);
  return query || url;
}

function isSearchUrl(url: string, engines?: SearchEngineOption[]): boolean {
  return Boolean(extractSearchQuery(url, engines));
}

function TabFavicon({
  url,
  isLoading,
  isLight,
  isActive,
}: {
  url: string;
  isLoading: boolean;
  isLight: boolean;
  isActive: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [url]);

  if (isLoading) {
    return <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400 shrink-0" />;
  }

  let domain = '';
  if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
    try {
      domain = new URL(url).hostname;
    } catch {}
  }

  if (domain && !imgFailed) {
    return (
      <img
        src={`https://www.google.com/s2/favicons?domain=${domain}&sz=32`}
        alt=""
        onError={() => setImgFailed(true)}
        className="w-3.5 h-3.5 shrink-0 object-contain rounded-sm"
      />
    );
  }

  return (
    <Globe
      className={`w-3.5 h-3.5 shrink-0 ${
        isActive
          ? isLight
            ? 'text-slate-700'
            : 'text-zinc-300'
          : isLight
          ? 'text-slate-400'
          : 'text-zinc-500'
      }`}
    />
  );
}

export function App() {
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [isOmniboxFocused, setIsOmniboxFocused] = useState(false);
  const omniboxRef = useRef<HTMLInputElement>(null);

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('agent_sidebar_width');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!isNaN(parsed) && parsed >= MIN_SIDEBAR_WIDTH && parsed <= MAX_SIDEBAR_WIDTH) {
          return parsed;
        }
      }
    } catch {}
    return DEFAULT_SIDEBAR_WIDTH;
  });
  const [winWidth, setWinWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWinWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [focusMode, setFocusMode] = useState(false);
  const [queued, setQueued] = useState<{ id: number; text: string } | null>(null);
  const [isDraggingSidebar, setIsDraggingSidebar] = useState(false);

  // Always open to homepage without assistant open; stay open only if explicitly opened in session
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('assistant_stay_open') === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleSidebar = () => {
    setSidebarOpen((prev) => {
      const next = !prev;
      try {
        if (next) {
          sessionStorage.setItem('assistant_stay_open', 'true');
        } else {
          sessionStorage.removeItem('assistant_stay_open');
        }
      } catch {}
      return next;
    });
  };

  const handleOpenSidebar = () => {
    setSidebarOpen(true);
    try {
      sessionStorage.setItem('assistant_stay_open', 'true');
    } catch {}
  };

  const handleCloseSidebar = () => {
    setSidebarOpen(false);
    try {
      sessionStorage.removeItem('assistant_stay_open');
    } catch {}
  };

  const handleSplitterMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingSidebar(true);

    const startX = e.clientX;
    const startWidth = sidebarWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = startX - moveEvent.clientX; // moving mouse left increases sidebar width
      const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, Math.round(window.innerWidth * 0.75));
      const newWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxAllowed, startWidth + deltaX));
      setSidebarWidth(newWidth);
    };

    const onMouseUp = (upEvent: MouseEvent) => {
      setIsDraggingSidebar(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);

      const deltaX = startX - upEvent.clientX;
      const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, Math.round(window.innerWidth * 0.75));
      const finalWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxAllowed, startWidth + deltaX));
      try {
        localStorage.setItem('agent_sidebar_width', String(finalWidth));
      } catch {}
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };
  const [edgeModalOpen, setEdgeModalOpen] = useState(false);
  const [edgeMenuOpen, setEdgeMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [matchingAccounts, setMatchingAccounts] = useState<
    Array<{ id: string; username: string; name: string }>
  >([]);
  const [hasLoginForm, setHasLoginForm] = useState(false);
  const [autofillSuccess, setAutofillSuccess] = useState(false);

  // Theme State
  const [theme, setTheme] = useState<BrowserTheme>(() => {
    return (localStorage.getItem('agent_browser_theme') as BrowserTheme) || 'dark';
  });

  // Homepage Customization State
  const [homepageConfig, setHomepageConfig] = useState<HomepageConfig>(() => {
    try {
      const raw = localStorage.getItem('agent_homepage_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...DEFAULT_HOMEPAGE_CONFIG,
          ...parsed,
          shortcuts: parsed.shortcuts && parsed.shortcuts.length > 0 ? parsed.shortcuts : DEFAULT_SHORTCUTS,
        };
      }
    } catch {
      // Ignore
    }
    return DEFAULT_HOMEPAGE_CONFIG;
  });

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsTopOffset, setFsTopOffset] = useState(0);
  const [isWindowFocused, setIsWindowFocused] = useState(true);

  const [agentStatus, setAgentStatus] = useState<AgentStatus>('idle');
  const [logs, setLogs] = useState<AgentLogEntry[]>([]);
  const [approvalRequest, setApprovalRequest] = useState<ApprovalRequest | null>(null);

  const activeTab = tabs.find((t) => t.id === activeTabId) || null;
  const isHomepage = !activeTab || activeTab.url === 'agent://home' || activeTab.url === 'about:blank';
  const isSettingsPage =
    Boolean(activeTab?.url.startsWith('agent://')) && activeTab?.url !== 'agent://home';
  const allEngines = getAllSearchEngines(homepageConfig);
  const activeSearchEngine = getActiveSearchEngine(homepageConfig);
  const isAnyModalOpen = edgeModalOpen;
  const isSearch = !isOmniboxFocused && isSearchUrl(urlInput, allEngines);
  const isLight = theme === 'light';
  const isMac =
    window.agentBrowser.platform === 'darwin' ||
    (typeof navigator !== 'undefined' && /Mac|iP[ad|hone]/i.test(navigator.userAgent));

  const omniboxDisplayValue =
    urlInput === 'agent://home' ? '' : extractSearchQueryOrUrl(urlInput, allEngines);

  // Sync active search engine with main process
  useEffect(() => {
    window.agentBrowser.setSearchEngine?.(activeSearchEngine.urlTemplate);
  }, [activeSearchEngine.urlTemplate]);

  const presetsLoadedRef = useRef(false);

  // Load persisted UI presets from Electron userData on startup
  useEffect(() => {
    window.agentBrowser
      .getUiPresets?.()
      .then((saved) => {
        if (saved) {
          if (saved.theme) setTheme(saved.theme);
          if (saved.homepageConfig) {
            setHomepageConfig({
              ...DEFAULT_HOMEPAGE_CONFIG,
              ...saved.homepageConfig,
              shortcuts:
                saved.homepageConfig.shortcuts && saved.homepageConfig.shortcuts.length > 0
                  ? saved.homepageConfig.shortcuts
                  : DEFAULT_SHORTCUTS,
              widgets: {
                ...DEFAULT_WIDGETS_CONFIG,
                ...(saved.homepageConfig.widgets || {}),
              },
            });
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        presetsLoadedRef.current = true;
      });
  }, []);

  // Sync theme changes to root DOM, Electron background, and disk presets
  useEffect(() => {
    localStorage.setItem('agent_browser_theme', theme);
    const root = document.documentElement;
    root.classList.remove('light', 'dark', 'theme-midnight', 'theme-amethyst');
    if (theme === 'light') {
      root.classList.add('light');
    } else if (theme === 'midnight') {
      root.classList.add('dark', 'theme-midnight');
    } else if (theme === 'amethyst') {
      root.classList.add('dark', 'theme-amethyst');
    } else {
      root.classList.add('dark');
    }
    window.agentBrowser.setWindowTheme?.(theme);
    if (presetsLoadedRef.current) {
      window.agentBrowser.saveUiPresets?.({ theme, homepageConfig });
    }
  }, [theme]);

  // Sync homepage configuration to localStorage and disk presets
  const handleHomepageConfigChange = (newConfig: HomepageConfig) => {
    setHomepageConfig(newConfig);
    localStorage.setItem('agent_homepage_config', JSON.stringify(newConfig));
    window.agentBrowser.saveUiPresets?.({ theme, homepageConfig: newConfig });
  };

  // Initial cold-start sync of tabs so activeTab is never null
  useEffect(() => {
    window.agentBrowser
      .getTabs()
      .then(({ tabs: initialTabs, activeTabId: initialId }) => {
        if (initialTabs && initialTabs.length > 0) {
          setTabs(initialTabs);
          setActiveTabId(initialId);
          const active = initialTabs.find((t) => t.id === initialId);
          if (active) setUrlInput(active.url);
        }
      })
      .catch(() => {});

    // Listen for macOS native fullscreen changes
    window.agentBrowser
      .isFullscreen?.()
      .then((fs) => {
        if (typeof fs === 'boolean') setIsFullscreen(fs);
      })
      .catch(() => {});

    const unsubFs = window.agentBrowser.onFullscreenChanged?.((fs) => {
      setIsFullscreen(fs);
    });

    // Listen for window focus/blur changes
    window.agentBrowser
      .isFocused?.()
      .then((focused) => {
        if (typeof focused === 'boolean') setIsWindowFocused(focused);
      })
      .catch(() => {});

    const unsubFocus = window.agentBrowser.onFocusChanged?.((focused) => {
      setIsWindowFocused(focused);
    });

    const onWinFocus = () => setIsWindowFocused(true);
    const onWinBlur = () => {
      window.agentBrowser
        .isFocused?.()
        .then((focused) => {
          if (typeof focused === 'boolean') setIsWindowFocused(focused);
        })
        .catch(() => {});
    };

    window.addEventListener('focus', onWinFocus);
    window.addEventListener('blur', onWinBlur);

    return () => {
      unsubFs?.();
      unsubFocus?.();
      window.removeEventListener('focus', onWinFocus);
      window.removeEventListener('blur', onWinBlur);
    };
  }, []);

  // Real-time subscription to tab updates and agent streams
  useEffect(() => {
    const unsubTabs = window.agentBrowser.onTabsUpdated(({ tabs: nextTabs, activeTabId: nextId }) => {
      setTabs(nextTabs);
      setActiveTabId(nextId);
      const active = nextTabs.find((t) => t.id === nextId);
      if (active) setUrlInput(active.url);
    });

    const unsubLog = window.agentBrowser.onAgentLog((entry) => {
      setLogs((prev) => [...prev.slice(-200), entry]);
    });
    const unsubStatus = window.agentBrowser.onAgentStatus(setAgentStatus);
    const unsubApproval = window.agentBrowser.onAgentApprovalRequest((req) => {
      setApprovalRequest(req);
      if (req) handleOpenSidebar();
    });

    return () => {
      unsubTabs();
      unsubLog();
      unsubStatus();
      unsubApproval();
    };
  }, []);

  // Sync fullscreen top offset from Electron main process coordinator
  useEffect(() => {
    window.agentBrowser
      .getFsTopOffset?.()
      .then((offset) => {
        if (typeof offset === 'number') setFsTopOffset(offset);
      })
      .catch(() => {});

    const unsub = window.agentBrowser.onFsTopOffset?.((offset: number) => {
      setFsTopOffset(offset);
    });
    return () => unsub?.();
  }, []);

  const expanded = sidebarOpen && (focusMode || winWidth < NARROW);
  const shownWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.min(sidebarWidth, Math.round(winWidth * 0.5)));
  useEffect(() => {
    window.agentBrowser.setLayout({
      sidebarOpen,
      sidebarWidth: shownWidth,
      topBarHeight: TOP_BAR_HEIGHT,
      modalOpen: isAnyModalOpen || expanded || edgeMenuOpen || profileMenuOpen,
    });
  }, [sidebarOpen, shownWidth, isAnyModalOpen, expanded, edgeMenuOpen, profileMenuOpen]);

  // Listen for real-time autofill availability
  useEffect(() => {
    const unsubAutofill = window.agentBrowser.onAutofillAvailable?.((payload) => {
      if (payload.tabId === activeTabId) {
        setMatchingAccounts(payload.accounts || []);
        setHasLoginForm(Boolean(payload.hasLoginForm));
      }
    });
    return () => unsubAutofill?.();
  }, [activeTabId]);

  // When active tab or URL changes, query matching credentials
  useEffect(() => {
    if (activeTab && activeTab.url && !activeTab.url.startsWith('agent://')) {
      window.agentBrowser
        .findCredentialsForUrl?.(activeTab.url)
        .then((creds) => {
          if (Array.isArray(creds)) {
            setMatchingAccounts(
              creds.map((c) => ({ id: c.id, username: c.username, name: c.name }))
            );
          }
        })
        .catch(() => setMatchingAccounts([]));
    } else {
      setMatchingAccounts([]);
      setHasLoginForm(false);
    }
  }, [activeTabId, activeTab?.url]);

  // Close menus on outside click
  useEffect(() => {
    const handleDocumentClick = () => {
      setEdgeMenuOpen(false);
      setProfileMenuOpen(false);
    };
    if (edgeMenuOpen || profileMenuOpen) {
      document.addEventListener('click', handleDocumentClick);
    }
    return () => document.removeEventListener('click', handleDocumentClick);
  }, [edgeMenuOpen, profileMenuOpen]);

  const handleNavigate = (url: string) => {
    const trimmed = url.trim();
    if (!trimmed) return;

    let normalized = trimmed;
    if (trimmed.startsWith('chrome://') || trimmed.startsWith('edge://')) {
      normalized = trimmed.replace(/^(chrome|edge):\/\//, 'agent://');
    } else if (
      !trimmed.startsWith('http://') &&
      !trimmed.startsWith('https://') &&
      !trimmed.startsWith('agent://') &&
      !/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(trimmed)
    ) {
      normalized = buildSearchUrl(activeSearchEngine.urlTemplate, trimmed);
    }

    // Optimistically update activeTab
    setTabs((prev) =>
      prev.map((t) => (t.id === activeTabId ? { ...t, url: normalized, isLoading: !normalized.startsWith('agent://') } : t))
    );
    setUrlInput(normalized);
    setIsOmniboxFocused(false);
    omniboxRef.current?.blur();
    window.agentBrowser.navigate(normalized);
  };

  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (urlInput.trim()) {
      handleNavigate(urlInput.trim());
    }
  };

  const handleOmniboxFocus = () => {
    const query = extractSearchQuery(urlInput, allEngines);
    if (query) setUrlInput(query);
    setIsOmniboxFocused(true);
    requestAnimationFrame(() => {
      omniboxRef.current?.select();
    });
  };

  const handleOmniboxMouseDown = (e: React.MouseEvent<HTMLInputElement>) => {
    if (!isOmniboxFocused) {
      e.preventDefault();
      const query = extractSearchQuery(urlInput, allEngines);
      if (query) setUrlInput(query);
      setIsOmniboxFocused(true);
      omniboxRef.current?.focus();
      requestAnimationFrame(() => {
        omniboxRef.current?.select();
      });
    }
  };

  const handleOmniboxBlur = () => {
    setIsOmniboxFocused(false);
  };

  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden font-sans select-none transition-colors ${
        'bg-bg text-ink'
      }`}
    >
      {/* Top Chrome: Tab Strip + Navigation Bar (Matching Microsoft Edge) */}
      <header
        style={{
          paddingTop: `${fsTopOffset}px`,
          height: `${TOP_BAR_HEIGHT + fsTopOffset}px`,
        }}
        className={`shrink-0 flex flex-col transition-none ${
          'bg-[var(--chrome)] text-ink'
        }`}
      >
        {/* Tab Strip (Pure Black background matching Edge) */}
        <div
          onDoubleClick={() => window.agentBrowser.maximizeWindow()}
          className={`h-9 ${isMac && !isFullscreen ? 'pl-[74px]' : 'pl-3.5'} pr-3 flex items-center gap-2 titlebar-drag select-none transition-colors ${
            'bg-[var(--chrome)]'
          }`}
        >
          {(!isMac || isFullscreen) && (
            <div className="flex items-center gap-2 pr-1.5 titlebar-no-drag group/traffic">
              <button
                type="button"
                disabled={!isWindowFocused}
                onClick={() => {
                  if (!isWindowFocused) return;
                  window.agentBrowser.closeWindow();
                }}
                title="Close"
                className={`w-3 h-3 rounded-full flex items-center justify-center border border-black/20 transition-colors ${
                  isWindowFocused
                    ? 'bg-[#ff5f57] hover:brightness-105 cursor-pointer'
                    : 'bg-[#3A3A3C]/60 cursor-default'
                }`}
              >
                <X
                  className={`w-2 h-2 text-[#4d0000] stroke-[2.5] transition-opacity ${
                    isWindowFocused ? 'opacity-0 group-hover/traffic:opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
              <button
                type="button"
                disabled={!isWindowFocused}
                onClick={() => {
                  if (!isWindowFocused) return;
                  window.agentBrowser.minimizeWindow();
                }}
                title="Minimize"
                className={`w-3 h-3 rounded-full flex items-center justify-center border border-black/20 transition-colors ${
                  isWindowFocused
                    ? 'bg-[#febc2e] hover:brightness-105 cursor-pointer'
                    : 'bg-[#3A3A3C]/60 cursor-default'
                }`}
              >
                <Minus
                  className={`w-2 h-2 text-[#5c3d00] stroke-[2.5] transition-opacity ${
                    isWindowFocused ? 'opacity-0 group-hover/traffic:opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
              <button
                type="button"
                disabled={!isWindowFocused}
                onClick={() => {
                  if (!isWindowFocused) return;
                  window.agentBrowser.maximizeWindow();
                }}
                title={isFullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}
                className={`w-3 h-3 rounded-full flex items-center justify-center border border-black/20 transition-colors ${
                  isWindowFocused
                    ? 'bg-[#28c840] hover:brightness-105 cursor-pointer'
                    : 'bg-[#3A3A3C]/60 cursor-default'
                }`}
              >
                <Plus
                  className={`w-2 h-2 text-[#004d00] stroke-[2.5] transition-opacity ${
                    isWindowFocused ? 'opacity-0 group-hover/traffic:opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            </div>
          )}

          {/* Tabs Container (empty space is draggable; tabs & + button are non-draggable) */}
          <div className="flex-1 flex items-end h-full gap-1 overflow-x-auto titlebar-drag ml-0.5">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              const isAgentActiveTab = isActive && agentStatus === 'running';
              return (
                <div
                  key={tab.id}
                  onClick={() => window.agentBrowser.switchTab(tab.id)}
                  title={isAgentActiveTab ? 'Tabhaus is working in this tab' : tab.title}
                  className={`titlebar-no-drag group relative flex items-center gap-2 flex-1 max-w-[220px] min-w-[72px] px-3.5 h-8 rounded-t-lg text-xs cursor-pointer transition-all ${
                    isActive ? 'bg-panel text-ink font-medium' : 'text-mute hover:text-ink hover:bg-raise'
                  }`}
                >
                  {isAgentActiveTab && <div className="absolute top-0 inset-x-2 h-0.5 bg-accent rounded-full animate-pulse" />}

                  <TabFavicon
                    url={tab.url}
                    isLoading={tab.isLoading}
                    isLight={isLight}
                    isActive={isActive}
                  />
                  <span className="truncate flex-1 font-medium">{tab.title || 'New Tab'}</span>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      window.agentBrowser.closeTab(tab.id);
                    }}
                    className={`opacity-0 group-hover:opacity-100 p-0.5 rounded-md transition-opacity ${
                      isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-zinc-600 text-zinc-300'
                    }`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
            <button
              onClick={() => window.agentBrowser.createTab()}
              title="New Tab (Cmd+T)"
              className={`titlebar-no-drag p-1.5 mb-1 rounded-lg transition-colors ${
                'text-mute hover:bg-raise hover:text-ink'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Navigation Bar + Omnibox (Matching Edge #242428 toolbar seamless with active tab) */}
        <div
          className={`h-11 px-3 flex items-center gap-2 titlebar-drag transition-colors ${
            'bg-panel'
          }`}
        >
          <div className="flex items-center gap-1 titlebar-no-drag">
            <button
              onClick={() => window.agentBrowser.goBack()}
              disabled={!activeTab?.canGoBack}
              className={`p-1.5 rounded-lg transition-colors disabled:opacity-30 ${
                'text-mute hover:bg-raise hover:text-ink'
              }`}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => window.agentBrowser.goForward()}
              disabled={!activeTab?.canGoForward}
              className={`p-1.5 rounded-lg transition-colors disabled:opacity-30 ${
                'text-mute hover:bg-raise hover:text-ink'
              }`}
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => window.agentBrowser.reload()}
              className={`p-1.5 rounded-lg transition-colors ${
                'text-mute hover:bg-raise hover:text-ink'
              }`}
            >
              <RotateCw className={`w-3.5 h-3.5 ${activeTab?.isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <form onSubmit={handleNavigateSubmit} className="flex-1 titlebar-no-drag">
            <div className="relative flex items-center">
              <div className="absolute left-3 pointer-events-none text-zinc-500 flex items-center justify-center">
                {isSearch ? (
                  <Search className="w-3.5 h-3.5 text-blue-500" />
                ) : (
                  <Globe className="w-3.5 h-3.5 text-zinc-400" />
                )}
              </div>
              <input
                ref={omniboxRef}
                value={omniboxDisplayValue}
                onChange={(e) => setUrlInput(e.target.value)}
                onFocus={handleOmniboxFocus}
                onBlur={handleOmniboxBlur}
                onMouseDown={handleOmniboxMouseDown}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setIsOmniboxFocused(false);
                    omniboxRef.current?.blur();
                  }
                }}
                placeholder={`Search ${activeSearchEngine.name} or enter web address`}
                className={`w-full h-8 pl-9 ${
                  hasLoginForm && matchingAccounts.length > 0 && !isHomepage && !isSettingsPage
                    ? 'pr-14'
                    : 'pr-8'
                } rounded-full text-[13px] focus:outline-none transition-all font-sans border ${
                  'bg-raise border-transparent text-ink placeholder:text-mute focus:border-accent'
                }`}
              />

              {/* Subtle In-Omnibox Key Icon when login form is present */}
              {hasLoginForm && matchingAccounts.length > 0 && !isHomepage && !isSettingsPage && (
                <div className="absolute right-8 flex items-center">
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      const ok = await window.agentBrowser.autofillActiveTab();
                      if (ok) {
                        setAutofillSuccess(true);
                        setTimeout(() => setAutofillSuccess(false), 2000);
                      }
                    }}
                    title={
                      autofillSuccess
                        ? 'Form autofilled!'
                        : `Autofill saved credentials (${matchingAccounts.length} account${
                            matchingAccounts.length > 1 ? 's' : ''
                          })`
                    }
                    className={`w-6 h-6 rounded-md flex items-center justify-center transition-all ${
                      autofillSuccess
                        ? 'text-emerald-400 bg-emerald-500/15'
                        : isLight
                        ? 'text-amber-700 hover:text-amber-900 hover:bg-amber-100/60'
                        : 'text-amber-400 hover:text-amber-300 hover:bg-white/10'
                    }`}
                  >
                    {autofillSuccess ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <KeyRound className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              )}

              {urlInput && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('');
                    omniboxRef.current?.focus();
                  }}
                  className="absolute right-2.5 text-zinc-400 hover:text-zinc-600"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </form>

          {/* Right Toolbar Controls matching Microsoft Edge (Extensions, Profile, ..., Sidebar) */}
          <div className="flex items-center gap-1.5 titlebar-no-drag pr-0.5">
            {/* Extensions Shortcut */}
            <button
              type="button"
              onClick={() => handleNavigate('agent://extensions')}
              title="Extensions"
              className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
                isLight
                  ? 'text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                  : 'text-zinc-400 hover:bg-white/10 hover:text-zinc-100'
              }`}
            >
              <Puzzle className="w-4 h-4" />
            </button>

            {/* Profile Avatar Button */}
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setProfileMenuOpen((prev) => !prev);
                  setEdgeMenuOpen(false);
                }}
                title="Profile & Sync"
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors border ${
                  isLight
                    ? 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                    : 'bg-zinc-800 border-zinc-700/80 text-zinc-300 hover:bg-zinc-700'
                }`}
              >
                <User className="w-3.5 h-3.5" />
              </button>

              {profileMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute right-0 mt-2 w-64 rounded-2xl border shadow-2xl p-3 z-50 animate-fadeIn ${
                    isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-obsidian-900 border-zinc-800 text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-3 pb-3 border-b border-zinc-700/40">
                    <div className="w-9 h-9 rounded-full bg-zinc-700 text-white flex items-center justify-center font-medium text-xs">
                      A
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-zinc-200">Personal Profile</div>
                      <div className="text-[10px] text-zinc-500">Sync active</div>
                    </div>
                  </div>
                  <div className="pt-2.5 space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEdgeModalOpen(true);
                        setProfileMenuOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium hover:bg-white/10 text-zinc-200 flex items-center gap-2 transition-colors"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-zinc-400" />
                      <span>Import Data from Edge / Chrome</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleNavigate('agent://passwords');
                        setProfileMenuOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium hover:bg-white/10 text-zinc-200 flex items-center gap-2 transition-colors"
                    >
                      <span>Saved Passwords & Autofill</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Edge-Style Three Dots Menu (...) */}
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEdgeMenuOpen((prev) => !prev);
                  setProfileMenuOpen(false);
                }}
                title="Settings and more"
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
                  isLight
                    ? 'text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                    : 'text-zinc-400 hover:bg-white/10 hover:text-zinc-100'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {edgeMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute right-0 mt-2 w-60 rounded-2xl border shadow-2xl py-2 z-50 animate-fadeIn ${
                    isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-obsidian-900 border-zinc-800 text-zinc-100'
                  }`}
                >
                  <button
                    onClick={() => {
                      window.agentBrowser.createTab();
                      setEdgeMenuOpen(false);
                    }}
                    className="w-full px-4 py-2 text-xs text-left flex items-center justify-between hover:bg-white/10 transition-colors"
                  >
                    <div className="flex items-center gap-2.5">
                      <Plus className="w-3.5 h-3.5 text-zinc-400" />
                      <span>New Tab</span>
                    </div>
                    <span className="text-[10px] text-zinc-500 font-mono">Cmd+T</span>
                  </button>

                  <div className={`my-1 h-px ${isLight ? 'bg-slate-200' : 'bg-zinc-800'}`} />

                  <button
                    onClick={() => {
                      handleNavigate('agent://history');
                      setEdgeMenuOpen(false);
                    }}
                    className="w-full px-4 py-2 text-xs text-left flex items-center gap-2.5 hover:bg-white/10 transition-colors"
                  >
                    <History className="w-3.5 h-3.5 text-zinc-400" />
                    <span>History</span>
                  </button>

                  <button
                    onClick={() => {
                      handleNavigate('agent://extensions');
                      setEdgeMenuOpen(false);
                    }}
                    className="w-full px-4 py-2 text-xs text-left flex items-center gap-2.5 hover:bg-white/10 transition-colors"
                  >
                    <Puzzle className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Extensions</span>
                  </button>

                  <button
                    onClick={() => {
                      handleNavigate('https://chromewebstore.google.com');
                      setEdgeMenuOpen(false);
                    }}
                    className="w-full px-4 py-2 text-xs text-left flex items-center gap-2.5 hover:bg-white/10 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Chrome Web Store</span>
                  </button>

                  <button
                    onClick={() => {
                      handleNavigate('agent://passwords');
                      setEdgeMenuOpen(false);
                    }}
                    className="w-full px-4 py-2 text-xs text-left flex items-center gap-2.5 hover:bg-white/10 transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Passwords & Autofill</span>
                  </button>

                  <button
                    onClick={() => {
                      setEdgeModalOpen(true);
                      setEdgeMenuOpen(false);
                    }}
                    className="w-full px-4 py-2 text-xs text-left flex items-center gap-2.5 hover:bg-white/10 transition-colors text-zinc-200"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Import Browser Data</span>
                  </button>

                  <div className={`my-1 h-px ${isLight ? 'bg-slate-200' : 'bg-zinc-800'}`} />

                  {/* Theme Switcher Sub-menu */}
                  <div className="px-4 py-1.5 text-[10px] font-bold text-zinc-500 uppercase tracking-wider">
                    Theme
                  </div>
                  <div className="px-3 pb-1 grid grid-cols-2 gap-1.5">
                    {[
                      { id: 'dark', label: 'Dark', icon: Moon },
                      { id: 'light', label: 'Light', icon: SunMedium },
                      { id: 'midnight', label: 'Midnight', icon: Sparkles },
                      { id: 'amethyst', label: 'Amethyst', icon: Sparkles },
                    ].map((t) => (
                      <button
                        key={t.id}
                        onClick={() => {
                          setTheme(t.id as BrowserTheme);
                          setEdgeMenuOpen(false);
                        }}
                        className={`px-2 py-1 rounded-lg text-xs flex items-center gap-1.5 ${
                          theme === t.id
                            ? 'bg-white/15 text-zinc-100 font-semibold'
                            : 'hover:bg-white/5 text-zinc-400'
                        }`}
                      >
                        <t.icon className="w-3 h-3" />
                        <span>{t.label}</span>
                      </button>
                    ))}
                  </div>

                  <div className={`my-1 h-px ${isLight ? 'bg-slate-200' : 'bg-zinc-800'}`} />

                  <button
                    onClick={() => {
                      handleNavigate('agent://settings');
                      setEdgeMenuOpen(false);
                    }}
                    className="w-full px-4 py-2 text-xs text-left flex items-center justify-between hover:bg-white/10 transition-colors font-medium text-zinc-200"
                  >
                    <div className="flex items-center gap-2.5">
                      <Settings className="w-3.5 h-3.5 text-zinc-400" />
                      <span>Settings</span>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* Sidebar Toggle Button */}
            <button
              type="button"
              onClick={handleToggleSidebar}
              title={sidebarOpen ? 'Hide Assistant' : 'Open Assistant'}
              className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
                sidebarOpen
                  ? isLight
                    ? 'bg-slate-200 text-slate-800'
                    : 'bg-white/15 text-zinc-100'
                  : isLight
                  ? 'text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                  : 'text-zinc-400 hover:bg-white/10 hover:text-zinc-100'
              }`}
            >
              <PanelRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area: Left WebContentsView Host (or In-Tab Homepage / In-Tab SettingsPage) + Right Collapsible Sidebar */}
      <div className="flex-1 flex min-h-0 relative">
        {expanded ? null : isHomepage ? (
          <div className="flex-1 h-full overflow-hidden relative">
            <Homepage
              onNavigate={handleNavigate}
              onAskAgent={(prompt) => {
                handleOpenSidebar();
                setQueued({ id: Date.now(), text: prompt });
              }}
              onOpenEdgeModal={() => setEdgeModalOpen(true)}
              onOpenSpeedModal={() => handleNavigate('agent://performance')}
              onOpenSettings={(page) => handleNavigate(page ? `agent://${page}` : 'agent://settings')}
              theme={theme}
              config={homepageConfig}
              activeSearchEngine={activeSearchEngine}
            />
          </div>
        ) : isSettingsPage ? (
          <div className="flex-1 h-full overflow-hidden relative">
            <SettingsPage
              pageUrl={activeTab?.url || 'agent://settings'}
              onNavigate={handleNavigate}
              theme={theme}
              onThemeChange={setTheme}
              homepageConfig={homepageConfig}
              onHomepageConfigChange={handleHomepageConfigChange}
              onOpenEdgeModal={() => setEdgeModalOpen(true)}
            />
          </div>
        ) : (
          <main className="flex-1 bg-transparent relative" />
        )}

        {sidebarOpen && !expanded && (
          <>
            {/* Draggable Splitter to resize Assistant and Web Page */}
            <div
              onMouseDown={handleSplitterMouseDown}
              className={`w-1.5 -ml-1 h-full cursor-col-resize z-20 group relative shrink-0 select-none transition-colors ${
                isDraggingSidebar ? 'bg-accent' : 'hover:bg-accent bg-transparent'
              }`}
              title="Drag to resize Assistant or Web Page"
            >
              <div
                className={`absolute inset-y-0 left-1/2 -translate-x-1/2 w-0.5 transition-colors ${
                  isDraggingSidebar ? 'bg-accent' : 'bg-line'
                }`}
              />
            </div>
          </>
        )}
        {/* Stays mounted while closed so running tasks and scheduled results are never lost. */}
            <Sidebar
              hidden={!sidebarOpen}
              width={shownWidth}
              expanded={expanded}
              onToggleExpand={() => (winWidth < NARROW ? handleCloseSidebar() : setFocusMode(!focusMode))}
              queued={queued}
              activeUrl={activeTab?.url || ''}
              status={agentStatus}
              logs={logs}
              approvalRequest={approvalRequest}
              onClearLogs={() => setLogs([])}
              onClose={handleCloseSidebar}
            />
      </div>

      {/* Global Transparent Drag Overlay (prevents pointer-event trapping during active drag) */}
      {isDraggingSidebar && (
        <div className="fixed inset-0 z-50 cursor-col-resize select-none pointer-events-auto" />
      )}

      {/* 1-Click Native Edge/Chrome/Safari Data Importer Modal */}
      <EdgeImportModal
        isOpen={edgeModalOpen}
        onClose={() => setEdgeModalOpen(false)}
        onImportComplete={() => handleNavigate('agent://passwords')}
      />
    </div>
  );
}

export default App;
