import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  CloudSun,
  ExternalLink,
  Eye,
  EyeOff,
  FolderPlus,
  Gauge,
  Globe,
  History,
  Image as ImageIcon,
  Info,
  KeyRound,
  Lock,
  Moon,
  Newspaper,
  Palette,
  Pencil,
  Plus,
  Puzzle,
  RotateCcw,
  RotateCw,
  Search,
  Settings,
  Shield,
  Sliders,
  Sparkles,
  SunMedium,
  Trash2,
  Trophy,
  Upload,
  X,
  Zap,
  Cpu,
} from 'lucide-react';
import {
  BUILTIN_SEARCH_ENGINES,
  DEFAULT_SHORTCUTS,
  DEFAULT_WIDGETS_CONFIG,
  type AgentSettings,
  type BrowserExtension,
  type BrowserTheme,
  type ClockFormat,
  type ClockStyle,
  type HistoryItem,
  type HomepageConfig,
  type HomepageWallpaper,
  type HomepageWidgetsConfig,
  type NewsSource,
  type NewsTopic,
  type SavedCredential,
  type SearchEngineOption,
  type ShortcutItem,
  type SpeedBenchmarkResult,
} from '../types';
import { ComputerSettings, ModelRolesPanel } from './ComputerSettings';

export type InternalSettingsPage =
  | 'settings'
  | 'appearance'
  | 'search'
  | 'history'
  | 'extensions'
  | 'passwords'
  | 'ai'
  | 'computer'
  | 'performance'
  | 'about';

interface SettingsPageProps {
  pageUrl: string; // e.g. agent://settings, agent://history, etc.
  onNavigate: (url: string) => void;
  theme: BrowserTheme;
  onThemeChange: (theme: BrowserTheme) => void;
  homepageConfig: HomepageConfig;
  onHomepageConfigChange: (cfg: HomepageConfig) => void;
  onOpenEdgeModal: () => void;
}

const SOLID_WALLPAPERS: {
  id: HomepageWallpaper;
  name: string;
  desc: string;
  color: string;
}[] = [
  { id: 'obsidian', name: 'Obsidian Black', desc: 'Default Edge dark surface', color: '#121214' },
  { id: 'pure-black', name: 'Pure OLED Black', desc: 'True zero-light black', color: '#000000' },
  { id: 'slate', name: 'Deep Slate', desc: 'Midnight navy slate', color: '#0f172a' },
  { id: 'light', name: 'Clean Light', desc: 'Pure studio white', color: '#f8f9fa' },
];

const SCENIC_WALLPAPERS: {
  id: HomepageWallpaper;
  name: string;
  desc: string;
  previewClass: string;
}[] = [
  {
    id: 'night-city',
    name: 'Night Cityscape',
    desc: 'Deep obsidian skyline with radiant urban lights',
    previewClass: 'from-blue-950 via-slate-900 to-zinc-950 border-cyan-500/40',
  },
  {
    id: 'day-city',
    name: 'Sunlit Metropolis',
    desc: 'Crisp azure skies and modern sunlit architecture',
    previewClass: 'from-sky-100 via-blue-50 to-indigo-100 border-sky-400',
  },
  {
    id: 'aurora',
    name: 'Aurora Borealis',
    desc: 'Vibrant emerald, violet and indigo northern lights',
    previewClass: 'from-emerald-950 via-teal-900 to-indigo-950 border-emerald-500/40',
  },
  {
    id: 'mountain-dusk',
    name: 'Mountain Sunset',
    desc: 'Serene mountain ridges at twilight with amber dusk',
    previewClass: 'from-amber-950 via-rose-950 to-purple-950 border-rose-500/40',
  },
  {
    id: 'deep-space',
    name: 'Cosmic Nebula',
    desc: 'Distant starfields and luminous celestial dust',
    previewClass: 'from-purple-950 via-indigo-950 to-black border-purple-500/40',
  },
  {
    id: 'sunset',
    name: 'Sunset Glow',
    desc: 'Warm crimson and radiant violet twilight',
    previewClass: 'from-rose-950 via-purple-950 to-amber-950 border-rose-500/40',
  },
  {
    id: 'minimal-glass',
    name: 'Minimal Glass',
    desc: 'Frosted charcoal glassmorphic surface',
    previewClass: 'from-zinc-900 via-zinc-950 to-black border-zinc-700',
  },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  pageUrl,
  onNavigate,
  theme,
  onThemeChange,
  homepageConfig,
  onHomepageConfigChange,
  onOpenEdgeModal,
}) => {
  const isLight = theme === 'light';

  // Determine active section from pageUrl (e.g. agent://history -> history)
  const getSectionFromUrl = (url: string): InternalSettingsPage => {
    if (url.includes('search')) return 'search';
    if (url.includes('history')) return 'history';
    if (url.includes('extensions')) return 'extensions';
    if (url.includes('passwords') || url.includes('password')) return 'passwords';
    if (/^agent:\/\/(ai|models)\b/.test(url)) return 'ai';
    if (url.includes('computer') || url.includes('memory') || url.includes('scheduler')) return 'computer';
    if (url.includes('performance') || url.includes('speed')) return 'performance';
    if (url.includes('about')) return 'about';
    return 'appearance';
  };

  const activeSection = getSectionFromUrl(pageUrl);

  // History State
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Extensions State
  const [extensions, setExtensions] = useState<BrowserExtension[]>([]);
  const [loadingExtensions, setLoadingExtensions] = useState(false);

  // Passwords State
  const [credentials, setCredentials] = useState<SavedCredential[]>([]);
  const [passwordSearch, setPasswordSearch] = useState('');
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({});

  // AI Settings State
  const [aiSettings, setAiSettings] = useState<AgentSettings>({
    baseUrl: 'http://localhost:11434/v1',
    apiKey: '',
    model: 'gemma4:26b-a4b-it-qat',
  });
  const [savingAiSettings, setSavingAiSettings] = useState(false);
  const [aiSavedSuccess, setAiSavedSuccess] = useState(false);

  // Benchmark State
  const [benchmarkResult, setBenchmarkResult] = useState<SpeedBenchmarkResult | null>(null);
  const [runningBenchmark, setRunningBenchmark] = useState(false);

  // Custom Wallpaper URL
  const [customWallUrl, setCustomWallUrl] = useState(homepageConfig.customWallpaperUrl || '');

  // Manage Shortcuts Editor State
  const [newShortcutName, setNewShortcutName] = useState('');
  const [newShortcutUrl, setNewShortcutUrl] = useState('');
  const [editingShortcutId, setEditingShortcutId] = useState<string | null>(null);
  const [editShortcutName, setEditShortcutName] = useState('');
  const [editShortcutUrl, setEditShortcutUrl] = useState('');

  // Search Engine State
  const [newEngineName, setNewEngineName] = useState('');
  const [newEngineTemplate, setNewEngineTemplate] = useState('');
  const [editingEngineId, setEditingEngineId] = useState<string | null>(null);
  const [editEngineName, setEditEngineName] = useState('');
  const [editEngineTemplate, setEditEngineTemplate] = useState('');

  // Widgets State
  const [weatherCityInput, setWeatherCityInput] = useState(
    homepageConfig.widgets?.weatherCity || 'New York'
  );

  useEffect(() => {
    // Load history
    if (window.agentBrowser.getHistory) {
      setLoadingHistory(true);
      window.agentBrowser
        .getHistory()
        .then((items) => setHistoryItems((items as HistoryItem[]) || []))
        .catch(() => {})
        .finally(() => setLoadingHistory(false));
    }

    // Load extensions
    window.agentBrowser
      .getExtensions()
      .then((exts) => setExtensions(exts || []))
      .catch(() => {});

    // Load credentials
    window.agentBrowser
      .getSavedCredentials()
      .then((creds) => setCredentials(creds || []))
      .catch(() => {});

    // Load AI settings
    window.agentBrowser
      .getSettings()
      .then((s) => setAiSettings(s))
      .catch(() => {});
  }, [pageUrl]);

  // History Actions
  const handleDeleteHistory = async (id: string) => {
    if (window.agentBrowser.deleteHistoryEntry) {
      await window.agentBrowser.deleteHistoryEntry(id);
      setHistoryItems((prev) => prev.filter((i) => i.id !== id));
    }
  };

  const handleClearHistory = async () => {
    if (confirm('Clear all browsing history?')) {
      if (window.agentBrowser.clearHistory) {
        await window.agentBrowser.clearHistory();
        setHistoryItems([]);
      }
    }
  };

  // Extensions Actions
  const handleToggleExtension = async (id: string) => {
    try {
      const updated = await window.agentBrowser.toggleExtension(id);
      setExtensions(updated);
    } catch {
      // Ignore
    }
  };

  const handleLoadUnpacked = async () => {
    setLoadingExtensions(true);
    try {
      const newExt = await window.agentBrowser.loadUnpackedExtension();
      if (newExt) {
        const updated = await window.agentBrowser.getExtensions();
        setExtensions(updated || []);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingExtensions(false);
    }
  };

  const handleInstallPackage = async () => {
    if (!window.agentBrowser.installExtensionPackage) return;
    setLoadingExtensions(true);
    try {
      const newExt = await window.agentBrowser.installExtensionPackage();
      if (newExt) {
        const updated = await window.agentBrowser.getExtensions();
        setExtensions(updated || []);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingExtensions(false);
    }
  };

  // Password Actions
  const handleDeletePassword = async (id: string) => {
    await window.agentBrowser.deleteCredential(id);
    setCredentials((prev) => prev.filter((c) => c.id !== id));
  };

  const togglePasswordReveal = (id: string) => {
    setRevealedPasswords((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // AI Actions
  const handleSaveAi = async () => {
    setSavingAiSettings(true);
    try {
      await window.agentBrowser.saveSettings(aiSettings);
      setAiSavedSuccess(true);
      setTimeout(() => setAiSavedSuccess(false), 2000);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAiSettings(false);
    }
  };

  // Benchmark Actions
  const handleRunBenchmark = async () => {
    setRunningBenchmark(true);
    try {
      const res = await window.agentBrowser.runSpeedBenchmark();
      setBenchmarkResult(res);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningBenchmark(false);
    }
  };

  const filteredHistory = historyItems.filter(
    (item) =>
      item.title.toLowerCase().includes(historySearch.toLowerCase()) ||
      item.url.toLowerCase().includes(historySearch.toLowerCase())
  );

  const filteredCredentials = credentials.filter(
    (c) =>
      (c.name || c.url).toLowerCase().includes(passwordSearch.toLowerCase()) ||
      c.username.toLowerCase().includes(passwordSearch.toLowerCase())
  );

  const allEngines = [...BUILTIN_SEARCH_ENGINES, ...(homepageConfig.customSearchEngines || [])];

  const navItems = [
    { id: 'appearance', url: 'agent://settings', label: 'Appearance & Home', icon: Palette },
    { id: 'search', url: 'agent://search', label: 'Search Engine', icon: Search },
    { id: 'history', url: 'agent://history', label: 'History', icon: History },
    { id: 'extensions', url: 'agent://extensions', label: 'Extensions', icon: Puzzle },
    { id: 'passwords', url: 'agent://passwords', label: 'Passwords & Autofill', icon: KeyRound },
    { id: 'ai', url: 'agent://ai', label: 'AI & Models', icon: Sparkles },
    { id: 'computer', url: 'agent://computer', label: 'Computer & Memory', icon: Cpu },
    { id: 'performance', url: 'agent://performance', label: 'Performance', icon: Gauge },
    { id: 'about', url: 'agent://about', label: 'About Tabhaus', icon: Info },
  ];

  const renderSearchEngineSection = () => (
    <div className="space-y-4 pt-2">
      <div>
        <label
          className={`text-xs font-bold uppercase tracking-wider ${
            isLight ? 'text-slate-700' : 'text-zinc-300'
          }`}
        >
          Default Search Engine
        </label>
        <p className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
          Choose the search engine used in the address bar and New Tab search.
        </p>
      </div>

      {/* Engine Selector Radio / Card Grid */}
      <div
        className={`rounded-2xl border divide-y overflow-hidden ${
          isLight
            ? 'bg-slate-50 border-slate-200 divide-slate-200'
            : 'bg-panel border-line divide-zinc-800/80'
        }`}
      >
        {allEngines.map((engine) => {
          const isSelected = (homepageConfig.searchEngine || 'google') === engine.id;
          let domain = '';
          try {
            const target = engine.urlTemplate.replace(/%s/g, 'query');
            domain = new URL(target).hostname;
          } catch {}

          return (
            <div
              key={engine.id}
              onClick={() => {
                onHomepageConfigChange({
                  ...homepageConfig,
                  searchEngine: engine.id,
                });
              }}
              className={`flex items-center justify-between p-3.5 cursor-pointer transition-colors ${
                isSelected
                  ? isLight
                    ? 'bg-blue-50/80'
                    : 'bg-blue-500/10'
                  : isLight
                  ? 'hover:bg-slate-100/70'
                  : 'hover:bg-zinc-800/40'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                    isLight ? 'bg-white border-slate-200' : 'bg-zinc-800/80 border-white/5'
                  }`}
                >
                  {domain ? (
                    <img
                      src={`https://www.google.com/s2/favicons?domain=${domain}&sz=32`}
                      alt=""
                      className="w-4 h-4 rounded object-contain"
                      onError={(e) => {
                        (e.currentTarget as HTMLElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <Search className="w-4 h-4 text-zinc-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-semibold truncate ${
                        isLight ? 'text-slate-800' : 'text-zinc-200'
                      }`}
                    >
                      {engine.name}
                    </span>
                    {engine.isCustom && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                        Custom
                      </span>
                    )}
                  </div>
                  <div
                    className={`text-[11px] truncate font-mono mt-0.5 ${
                      isLight ? 'text-slate-500' : 'text-zinc-500'
                    }`}
                  >
                    {engine.urlTemplate}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div
                  className={`w-5 h-5 rounded-full border flex items-center justify-center transition-all ${
                    isSelected
                      ? 'border-blue-500 bg-blue-600 text-white'
                      : isLight
                      ? 'border-slate-300 bg-white'
                      : 'border-zinc-700 bg-zinc-900'
                  }`}
                >
                  {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Custom Search Engine */}
      <div className="space-y-3 pt-3">
        <div>
          <label
            className={`text-xs font-bold uppercase tracking-wider ${
              isLight ? 'text-slate-700' : 'text-zinc-300'
            }`}
          >
            Custom Search Engines
          </label>
          <p className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
            Add and configure custom search engines with <code className="px-1 py-0.5 rounded bg-zinc-800 text-blue-300 font-mono text-[10px]">%s</code> for the query parameter.
          </p>
        </div>

        {/* Add Form */}
        <div
          className={`p-3.5 rounded-2xl border ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-panel border-line'
          }`}
        >
          <div
            className={`text-xs font-semibold mb-2.5 flex items-center gap-1.5 ${
              isLight ? 'text-slate-800' : 'text-zinc-200'
            }`}
          >
            <Plus className="w-3.5 h-3.5 text-blue-500" />
            <span>Add Custom Engine</span>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newEngineName.trim() || !newEngineTemplate.trim()) return;
              let template = newEngineTemplate.trim();
              if (!template.startsWith('http://') && !template.startsWith('https://')) {
                template = `https://${template}`;
              }
              if (!template.includes('%s')) {
                template = `${template}${template.includes('?') ? '&' : '?'}q=%s`;
              }
              const newEngine: SearchEngineOption = {
                id: `custom-${Date.now()}`,
                name: newEngineName.trim(),
                urlTemplate: template,
                isCustom: true,
              };
              const currentCustom = homepageConfig.customSearchEngines || [];
              onHomepageConfigChange({
                ...homepageConfig,
                customSearchEngines: [...currentCustom, newEngine],
              });
              setNewEngineName('');
              setNewEngineTemplate('');
            }}
            className="space-y-2.5"
          >
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newEngineName}
                onChange={(e) => setNewEngineName(e.target.value)}
                placeholder="Engine Name (e.g. ChatGPT, Kagi, SearXNG)"
                className={`flex-1 px-3 py-2 text-xs rounded-xl border focus:outline-none ${
                  isLight
                    ? 'bg-white border-slate-300 text-slate-900 focus:border-blue-500'
                    : 'bg-zinc-950 border-zinc-700/80 text-zinc-100 focus:border-blue-500'
                }`}
              />
              <input
                type="text"
                value={newEngineTemplate}
                onChange={(e) => setNewEngineTemplate(e.target.value)}
                placeholder="URL Template with %s (e.g. https://chatgpt.com/?q=%s)"
                className={`flex-[2] px-3 py-2 text-xs rounded-xl border focus:outline-none font-mono ${
                  isLight
                    ? 'bg-white border-slate-300 text-slate-900 focus:border-blue-500'
                    : 'bg-zinc-950 border-zinc-700/80 text-zinc-100 focus:border-blue-500'
                }`}
              />
              <button
                type="submit"
                disabled={!newEngineName.trim() || !newEngineTemplate.trim()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold shadow transition-colors flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Engine</span>
              </button>
            </div>
            <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
              Hint: Enter <span className="font-mono text-zinc-300">%s</span> where the query should be inserted (e.g. <span className="font-mono text-zinc-400">https://search.brave.com/search?q=%s</span>).
            </div>
          </form>
        </div>

        {/* Custom Engines List */}
        {(homepageConfig.customSearchEngines || []).length > 0 && (
          <div
            className={`rounded-2xl border divide-y overflow-hidden ${
              isLight
                ? 'bg-slate-50 border-slate-200 divide-slate-200'
                : 'bg-panel border-line divide-zinc-800/80'
            }`}
          >
            {(homepageConfig.customSearchEngines || []).map((engine) => {
              const isEditing = editingEngineId === engine.id;
              const isCurrentDefault = (homepageConfig.searchEngine || 'google') === engine.id;
              let domain = '';
              try {
                const target = engine.urlTemplate.replace(/%s/g, 'query');
                domain = new URL(target).hostname;
              } catch {}

              return (
                <div key={engine.id} className="p-3.5 flex items-center justify-between gap-3">
                  {isEditing ? (
                    <div className="flex-1 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={editEngineName}
                        onChange={(e) => setEditEngineName(e.target.value)}
                        className={`flex-1 px-2.5 py-1.5 text-xs rounded-lg border focus:outline-none ${
                          isLight
                            ? 'bg-white border-slate-300 text-slate-900 focus:border-blue-500'
                            : 'bg-zinc-950 border-zinc-700 text-zinc-100 focus:border-blue-500'
                        }`}
                      />
                      <input
                        type="text"
                        value={editEngineTemplate}
                        onChange={(e) => setEditEngineTemplate(e.target.value)}
                        className={`flex-[2] px-2.5 py-1.5 text-xs rounded-lg border focus:outline-none font-mono ${
                          isLight
                            ? 'bg-white border-slate-300 text-slate-900 focus:border-blue-500'
                            : 'bg-zinc-950 border-zinc-700 text-zinc-100 focus:border-blue-500'
                        }`}
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (!editEngineName.trim() || !editEngineTemplate.trim()) return;
                            let template = editEngineTemplate.trim();
                            if (!template.startsWith('http://') && !template.startsWith('https://')) {
                              template = `https://${template}`;
                            }
                            if (!template.includes('%s')) {
                              template = `${template}${template.includes('?') ? '&' : '?'}q=%s`;
                            }
                            const updated = (homepageConfig.customSearchEngines || []).map((e) =>
                              e.id === engine.id
                                ? { ...e, name: editEngineName.trim(), urlTemplate: template }
                                : e
                            );
                            onHomepageConfigChange({
                              ...homepageConfig,
                              customSearchEngines: updated,
                            });
                            setEditingEngineId(null);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingEngineId(null)}
                          className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                            isLight
                              ? 'border-slate-300 text-slate-700 hover:bg-slate-100'
                              : 'border-zinc-700 text-zinc-300 hover:bg-white/5'
                          }`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                            isLight ? 'bg-white border-slate-200' : 'bg-zinc-800/80 border-white/5'
                          }`}
                        >
                          {domain ? (
                            <img
                              src={`https://www.google.com/s2/favicons?domain=${domain}&sz=32`}
                              alt=""
                              className="w-4 h-4 rounded object-contain"
                              onError={(e) => {
                                (e.currentTarget as HTMLElement).style.display = 'none';
                              }}
                            />
                          ) : (
                            <Search className="w-4 h-4 text-zinc-400" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-semibold truncate ${
                                isLight ? 'text-slate-800' : 'text-zinc-200'
                              }`}
                            >
                              {engine.name}
                            </span>
                            {isCurrentDefault && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 font-medium">
                                Default
                              </span>
                            )}
                          </div>
                          <div
                            className={`text-[11px] truncate font-mono mt-0.5 ${
                              isLight ? 'text-slate-500' : 'text-zinc-500'
                            }`}
                          >
                            {engine.urlTemplate}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isCurrentDefault && (
                          <button
                            type="button"
                            onClick={() => {
                              onHomepageConfigChange({
                                ...homepageConfig,
                                searchEngine: engine.id,
                              });
                            }}
                            className={`text-[11px] px-2 py-1 rounded-lg border transition-colors ${
                              isLight
                                ? 'border-slate-300 text-slate-700 hover:bg-slate-100'
                                : 'border-zinc-700 text-zinc-300 hover:bg-white/5'
                            }`}
                          >
                            Set as Default
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEngineId(engine.id);
                            setEditEngineName(engine.name);
                            setEditEngineTemplate(engine.urlTemplate);
                          }}
                          title="Edit engine"
                          className={`p-1.5 rounded-lg transition-colors ${
                            isLight
                              ? 'text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                              : 'text-zinc-400 hover:bg-white/10 hover:text-zinc-100'
                          }`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = (homepageConfig.customSearchEngines || []).filter(
                              (e) => e.id !== engine.id
                            );
                            const fallbackId =
                              homepageConfig.searchEngine === engine.id
                                ? 'google'
                                : homepageConfig.searchEngine;
                            onHomepageConfigChange({
                              ...homepageConfig,
                              searchEngine: fallbackId,
                              customSearchEngines: updated,
                            });
                          }}
                          title="Delete engine"
                          className={`p-1.5 rounded-lg transition-colors ${
                            isLight ? 'text-rose-600 hover:bg-rose-50' : 'text-rose-400 hover:bg-rose-500/10'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className={`w-full h-full flex flex-col font-sans select-none overflow-hidden transition-colors ${
        isLight ? 'bg-white text-slate-800' : 'bg-bg text-zinc-100'
      }`}
    >
      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        {/* Left Navigation Rail (Like Edge/Chrome Settings) */}
        <nav
          className={`md:w-60 border-b md:border-b-0 md:border-r p-2 md:p-4 gap-1 flex md:flex-col shrink-0 overflow-auto ${
            isLight
              ? 'bg-slate-50/90 border-slate-200'
              : 'bg-panel border-line'
          }`}
        >
          <div className="hidden md:flex px-3 py-2 items-center gap-2 mb-3">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-cyan-500/20 to-blue-500/20 border border-cyan-500/30 flex items-center justify-center">
              <Settings className="w-4 h-4 text-cyan-600" />
            </div>
            <span
              className={`text-xs font-bold uppercase tracking-wider ${
                isLight ? 'text-slate-800' : 'text-zinc-200'
              }`}
            >
              Settings
            </span>
          </div>

          {navItems.map((item) => {
            const Icon = item.icon;
            const isCurrent = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.url)}
                className={`md:w-full shrink-0 flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[13px] font-medium transition ${
                  isCurrent
                    ? isLight
                      ? 'bg-accent-soft text-ink'
                      : 'bg-accent-soft text-ink'
                    : isLight
                    ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
                }`}
              >
                <Icon
                  className={`w-4 h-4 ${
                    isCurrent
                      ? isLight
                        ? 'text-cyan-600'
                        : 'text-cyan-400'
                      : isLight
                      ? 'text-slate-500'
                      : 'text-zinc-500'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right Main Content Panel */}
        <main
          className={`flex-1 min-w-0 overflow-y-auto p-5 md:p-10 space-y-8 ${
            isLight ? 'bg-white' : 'bg-bg'
          }`}
        >
          {/* SECTION 1: APPEARANCE & HOMEPAGE */}
          {activeSection === 'appearance' && (
            <div className="max-w-3xl space-y-8 animate-fadeIn">
              <div>
                <h2
                  className={`text-xl font-bold tracking-tight ${
                    isLight ? 'text-slate-900' : 'text-zinc-100'
                  }`}
                >
                  Appearance & Homepage
                </h2>
                <p className={`text-xs mt-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Customize browser colors, desktop backdrops, and new tab widgets.
                </p>
              </div>

              {/* Theme Selector */}
              <div className="space-y-3">
                <label
                  className={`text-xs font-bold uppercase tracking-wider ${
                    isLight ? 'text-slate-700' : 'text-zinc-300'
                  }`}
                >
                  Browser Theme
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { id: 'dark', name: 'Edge Dark', desc: 'Obsidian pitch black', icon: Moon },
                    { id: 'light', name: 'Edge Light', desc: 'Crisp clean white & slate', icon: SunMedium },
                    { id: 'midnight', name: 'Midnight Blue', desc: 'Deep sapphire navy', icon: Sparkles },
                    { id: 'amethyst', name: 'Sunset Amethyst', desc: 'Royal violet & plum', icon: Sparkles },
                  ].map((t) => {
                    const isSelected = theme === t.id;
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          onThemeChange(t.id as BrowserTheme);
                          if (t.id === 'light' && homepageConfig.wallpaper === 'night-city') {
                            onHomepageConfigChange({ ...homepageConfig, wallpaper: 'day-city' });
                          } else if (t.id === 'dark' && homepageConfig.wallpaper === 'day-city') {
                            onHomepageConfigChange({ ...homepageConfig, wallpaper: 'night-city' });
                          }
                        }}
                        className={`p-3.5 rounded-2xl border text-left flex flex-col gap-2 transition-all ${
                          isSelected
                            ? isLight
                              ? 'bg-cyan-50 border-cyan-500 text-cyan-800 shadow-md ring-1 ring-cyan-500'
                              : 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200 shadow-md ring-1 ring-cyan-500/30'
                            : isLight
                            ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                            : 'bg-panel border-line text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <Icon className="w-4 h-4 text-cyan-600" />
                          {isSelected && <Check className="w-4 h-4 text-cyan-600 font-bold" />}
                        </div>
                        <div>
                          <div className="text-xs font-bold">{t.name}</div>
                          <div
                            className={`text-[10px] mt-0.5 ${
                              isLight ? 'text-slate-500' : 'text-zinc-500'
                            }`}
                          >
                            {t.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Wallpaper & Background Customizer */}
              <div className="space-y-4">
                <div>
                  <label
                    className={`text-xs font-bold uppercase tracking-wider ${
                      isLight ? 'text-slate-700' : 'text-zinc-300'
                    }`}
                  >
                    Homepage Background & Wallpaper
                  </label>
                  <p
                    className={`text-[11px] mt-0.5 ${
                      isLight ? 'text-slate-500' : 'text-zinc-400'
                    }`}
                  >
                    Select a clean solid, curated scenic gradient, or upload a custom image.
                  </p>
                </div>

                {/* 1. Solid Color Presets */}
                <div className="space-y-2">
                  <div className={`text-[11px] font-semibold uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Solid Colors
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {SOLID_WALLPAPERS.map((s) => {
                      const isSelected = homepageConfig.wallpaper === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => onHomepageConfigChange({ ...homepageConfig, wallpaper: s.id })}
                          className={`p-2.5 rounded-2xl border text-left flex items-center gap-3 transition-all ${
                            isSelected
                              ? isLight
                                ? 'bg-cyan-50 border-cyan-500 ring-1 ring-cyan-500 shadow-sm'
                                : 'bg-cyan-500/15 border-cyan-500/50 ring-1 ring-cyan-500/30 shadow-md'
                              : isLight
                              ? 'bg-slate-50 hover:bg-slate-100 border-slate-200'
                              : 'bg-panel border-line hover:border-zinc-700'
                          }`}
                        >
                          <div
                            className="w-7 h-7 rounded-lg border border-white/20 shrink-0 shadow-inner flex items-center justify-center"
                            style={{ backgroundColor: s.color }}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5 text-white font-bold drop-shadow" />}
                          </div>
                          <div className="min-w-0">
                            <div className={`text-xs font-bold truncate ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                              {s.name}
                            </div>
                            <div className={`text-[10px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
                              {s.desc}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Curated Scenic / Gradient Presets */}
                <div className="space-y-2 pt-1">
                  <div className={`text-[11px] font-semibold uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Scenic & Gradient Backdrops
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                    {SCENIC_WALLPAPERS.map((w) => {
                      const isSelected = homepageConfig.wallpaper === w.id;
                      return (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => onHomepageConfigChange({ ...homepageConfig, wallpaper: w.id })}
                          className={`p-2.5 rounded-2xl border text-left space-y-2 transition-all ${
                            isSelected
                              ? isLight
                                ? 'bg-cyan-50 border-cyan-500 ring-1 ring-cyan-500 shadow-sm'
                                : 'bg-cyan-500/15 border-cyan-500/50 ring-1 ring-cyan-500/30 shadow-md'
                              : isLight
                              ? 'bg-slate-50 hover:bg-slate-100 border-slate-200'
                              : 'bg-panel border-line hover:border-zinc-700'
                          }`}
                        >
                          <div
                            className={`w-full h-12 rounded-xl bg-gradient-to-tr ${w.previewClass} border shadow-inner flex items-center justify-center`}
                          >
                            {isSelected && (
                              <div className="w-5 h-5 rounded-full bg-cyan-600 text-white flex items-center justify-center shadow-lg">
                                <Check className="w-3 h-3 font-bold" />
                              </div>
                            )}
                          </div>
                          <div>
                            <div className={`text-xs font-bold truncate ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                              {w.name}
                            </div>
                            <div className={`text-[10px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
                              {w.desc}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3. Custom Image Upload, URL & Dim/Blur Sliders */}
                <div
                  className={`p-4 rounded-2xl border space-y-4 ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-800'
                      : 'bg-panel border-line text-zinc-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <ImageIcon className="w-4 h-4 text-cyan-600" />
                      <span>Custom Image Wallpaper</span>
                    </div>
                    {homepageConfig.wallpaper === 'custom' && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-500 border border-cyan-500/20">
                        Active
                      </span>
                    )}
                  </div>

                  {/* Upload file + URL row */}
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <label className="flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-cyan-600/10 hover:bg-cyan-600/20 text-cyan-600 border border-cyan-500/30 text-xs font-semibold cursor-pointer transition-colors shrink-0">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Local File</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            const reader = new FileReader();
                            reader.onload = () => {
                              onHomepageConfigChange({
                                ...homepageConfig,
                                wallpaper: 'custom',
                                customWallpaperData: reader.result as string,
                              });
                            };
                            reader.readAsDataURL(file);
                          }
                        }}
                      />
                    </label>

                    <div className="flex flex-1 gap-2">
                      <input
                        type="text"
                        value={customWallUrl}
                        onChange={(e) => setCustomWallUrl(e.target.value)}
                        placeholder="Or paste an image URL (https://...)"
                        className={`flex-1 rounded-xl px-3 py-2 text-xs focus:outline-none border ${
                          isLight
                            ? 'bg-white border-slate-300 text-slate-900 focus:border-cyan-500'
                            : 'bg-bg border-zinc-700 text-zinc-100 focus:border-cyan-500/60'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (customWallUrl.trim()) {
                            onHomepageConfigChange({
                              ...homepageConfig,
                              wallpaper: 'custom',
                              customWallpaperUrl: customWallUrl.trim(),
                            });
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-accent text-accent-ink hover:brightness-110 text-xs font-semibold shadow transition-colors shrink-0"
                      >
                        Apply
                      </button>
                    </div>
                  </div>

                  {/* Sliders: Dim and Blur */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 border-t border-line/60">
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className={`font-medium ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                          Background Dim
                        </span>
                        <span className="font-mono text-cyan-500 font-semibold">
                          {homepageConfig.wallpaperDim ?? 0}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="80"
                        step="5"
                        value={homepageConfig.wallpaperDim ?? 0}
                        onChange={(e) =>
                          onHomepageConfigChange({
                            ...homepageConfig,
                            wallpaperDim: Number(e.target.value),
                          })
                        }
                        className="w-full accent-cyan-500 cursor-pointer h-1.5 bg-zinc-700/60 rounded-lg"
                      />
                      <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                        Darkens backdrop so clock & search stay 100% legible.
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className={`font-medium ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                          Background Blur
                        </span>
                        <span className="font-mono text-cyan-500 font-semibold">
                          {homepageConfig.wallpaperBlur ?? 0}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="20"
                        step="1"
                        value={homepageConfig.wallpaperBlur ?? 0}
                        onChange={(e) =>
                          onHomepageConfigChange({
                            ...homepageConfig,
                            wallpaperBlur: Number(e.target.value),
                          })
                        }
                        className="w-full accent-cyan-500 cursor-pointer h-1.5 bg-zinc-700/60 rounded-lg"
                      />
                      <div className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                        Softens backdrop details for a glassmorphic aesthetic.
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Clock Style & Format */}
              <div className="space-y-3">
                <div>
                  <label
                    className={`text-xs font-bold uppercase tracking-wider ${
                      isLight ? 'text-slate-700' : 'text-zinc-300'
                    }`}
                  >
                    New Tab Clock Style & Format
                  </label>
                  <p
                    className={`text-[11px] mt-0.5 ${
                      isLight ? 'text-slate-500' : 'text-zinc-400'
                    }`}
                  >
                    Select the macOS Fliqlo flip clock, minimal typography, or hide the clock.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    {
                      id: 'flip',
                      name: 'Flip Clock',
                      desc: 'Classic macOS Fliqlo 3D flip screensaver',
                      icon: Clock,
                    },
                    {
                      id: 'minimal',
                      name: 'Minimal Time',
                      desc: 'Clean, distraction-free modern typography',
                      icon: Clock,
                    },
                    {
                      id: 'hidden',
                      name: 'Hidden',
                      desc: 'Distraction-free page with no clock',
                      icon: X,
                    },
                  ].map((c) => {
                    const currentStyle: ClockStyle =
                      homepageConfig.showClock === false
                        ? 'hidden'
                        : homepageConfig.clockStyle || 'flip';
                    const isSelected = currentStyle === c.id;
                    const Icon = c.icon;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          onHomepageConfigChange({
                            ...homepageConfig,
                            showClock: c.id !== 'hidden',
                            clockStyle: c.id as ClockStyle,
                          })
                        }
                        className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1.5 transition-all ${
                          isSelected
                            ? isLight
                              ? 'bg-cyan-50 border-cyan-500 ring-1 ring-cyan-500 shadow-sm'
                              : 'bg-cyan-500/15 border-cyan-500/50 ring-1 ring-cyan-500/30 shadow-md'
                            : isLight
                            ? 'bg-slate-50 hover:bg-slate-100 border-slate-200'
                            : 'bg-panel border-line hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <Icon className={`w-4 h-4 ${isSelected ? 'text-cyan-500' : 'text-zinc-500'}`} />
                          {isSelected && <Check className="w-3.5 h-3.5 text-cyan-500 font-bold" />}
                        </div>
                        <div>
                          <div className={`text-xs font-bold ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                            {c.name}
                          </div>
                          <div className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-zinc-500'} mt-0.5`}>
                            {c.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* 12h vs 24h Toggle */}
                {homepageConfig.showClock !== false && homepageConfig.clockStyle !== 'hidden' && (
                  <div
                    className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                      isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-800'
                        : 'bg-panel border-line text-zinc-200'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold">Clock Format</div>
                      <div className={`text-[10px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        Toggle between 12-hour (AM/PM) and 24-hour (military) display
                      </div>
                    </div>
                    <div className="flex items-center gap-1 p-0.5 rounded-xl border border-zinc-700/60 bg-black/20">
                      <button
                        type="button"
                        onClick={() =>
                          onHomepageConfigChange({
                            ...homepageConfig,
                            clockFormat: '12h',
                          })
                        }
                        className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${
                          homepageConfig.clockFormat !== '24h'
                            ? 'bg-cyan-600 text-white shadow-sm'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        12h
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onHomepageConfigChange({
                            ...homepageConfig,
                            clockFormat: '24h',
                          })
                        }
                        className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${
                          homepageConfig.clockFormat === '24h'
                            ? 'bg-cyan-600 text-white shadow-sm'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        24h
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Toggleable Live Widgets */}
              <div className="space-y-3">
                <div>
                  <label
                    className={`text-xs font-bold uppercase tracking-wider ${
                      isLight ? 'text-slate-700' : 'text-zinc-300'
                    }`}
                  >
                    Homepage Live Widgets
                  </label>
                  <p
                    className={`text-[11px] mt-0.5 ${
                      isLight ? 'text-slate-500' : 'text-zinc-400'
                    }`}
                  >
                    Optional live information cards displayed below the search bar.
                  </p>
                </div>

                <div
                  className={`rounded-2xl border divide-y overflow-hidden ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 divide-slate-200'
                      : 'bg-panel border-line divide-zinc-800/80'
                  }`}
                >
                  {/* Weather Widget */}
                  <div className="p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <CloudSun className="w-4 h-4 text-amber-500" />
                        <div>
                          <div className={`text-xs font-bold ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                            Live Weather Widget
                          </div>
                          <div className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Real live temperatures and forecasts from Open-Meteo
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                          onHomepageConfigChange({
                            ...homepageConfig,
                            widgets: { ...current, weather: !current.weather },
                          });
                        }}
                        className={`w-11 h-6 rounded-full transition-colors relative p-0.5 ${
                          homepageConfig.widgets?.weather
                            ? 'bg-blue-600'
                            : isLight
                            ? 'bg-slate-300'
                            : 'bg-zinc-700'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${
                            homepageConfig.widgets?.weather ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {homepageConfig.widgets?.weather && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-line/40">
                        <input
                          type="text"
                          value={weatherCityInput}
                          onChange={(e) => setWeatherCityInput(e.target.value)}
                          placeholder="City name (e.g. New York, London, Tokyo)"
                          className={`flex-1 px-3 py-1.5 text-xs rounded-xl border focus:outline-none ${
                            isLight
                              ? 'bg-white border-slate-300 text-slate-900 focus:border-cyan-500'
                              : 'bg-bg border-zinc-700 text-zinc-100 focus:border-cyan-500'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (weatherCityInput.trim()) {
                              const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                              onHomepageConfigChange({
                                ...homepageConfig,
                                widgets: { ...current, weatherCity: weatherCityInput.trim() },
                              });
                            }
                          }}
                          className="px-3 py-1.5 rounded-xl bg-accent text-accent-ink hover:brightness-110 text-xs font-semibold shadow transition-colors"
                        >
                          Save City
                        </button>
                        <div className="flex items-center gap-1 p-0.5 rounded-xl border border-zinc-700/60 bg-black/20">
                          <button
                            type="button"
                            onClick={() => {
                              const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                              onHomepageConfigChange({
                                ...homepageConfig,
                                widgets: { ...current, weatherUnit: 'F' },
                              });
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                              (homepageConfig.widgets?.weatherUnit || 'F') === 'F'
                                ? 'bg-cyan-600 text-white shadow-sm'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            °F
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                              onHomepageConfigChange({
                                ...homepageConfig,
                                widgets: { ...current, weatherUnit: 'C' },
                              });
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                              homepageConfig.widgets?.weatherUnit === 'C'
                                ? 'bg-cyan-600 text-white shadow-sm'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            °C
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* News Spotlight Widget */}
                  <div className="p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <Newspaper className="w-4 h-4 text-blue-400" />
                        <div>
                          <div className={`text-xs font-bold ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                            News Spotlight Widget
                          </div>
                          <div className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Top headlines with 3–4 live clickable story links
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                          onHomepageConfigChange({
                            ...homepageConfig,
                            widgets: { ...current, news: !current.news },
                          });
                        }}
                        className={`w-11 h-6 rounded-full transition-colors relative p-0.5 ${
                          homepageConfig.widgets?.news
                            ? 'bg-blue-600'
                            : isLight
                            ? 'bg-slate-300'
                            : 'bg-zinc-700'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${
                            homepageConfig.widgets?.news ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {homepageConfig.widgets?.news && (
                      <div className="space-y-2.5 pt-2 border-t border-line/40">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`text-xs font-medium mr-1 ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                            Source:
                          </span>
                          {([
                            { id: 'google-news', label: 'Google News' },
                            { id: 'bbc', label: 'BBC News' },
                            { id: 'npr', label: 'NPR' },
                            { id: 'techcrunch', label: 'TechCrunch' },
                            { id: 'hackernews', label: 'Hacker News' },
                          ] as { id: NewsSource; label: string }[]).map((src) => {
                            const isSel = (homepageConfig.widgets?.newsSource || 'google-news') === src.id;
                            return (
                              <button
                                key={src.id}
                                type="button"
                                onClick={() => {
                                  const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                                  onHomepageConfigChange({
                                    ...homepageConfig,
                                    widgets: { ...current, newsSource: src.id },
                                  });
                                }}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                                  isSel
                                    ? 'bg-cyan-600 text-white shadow-sm'
                                    : isLight
                                    ? 'text-slate-600 hover:bg-slate-200/70 border border-slate-300'
                                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-zinc-700/60'
                                }`}
                              >
                                {src.label}
                              </button>
                            );
                          })}
                        </div>

                        {homepageConfig.widgets?.newsSource !== 'hackernews' &&
                          homepageConfig.widgets?.newsSource !== 'techcrunch' && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`text-xs font-medium mr-1 ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                                Topic:
                              </span>
                              {([
                                { id: 'general', label: 'Top Stories' },
                                { id: 'technology', label: 'Technology' },
                                { id: 'business', label: 'Business' },
                                { id: 'science', label: 'Science' },
                                { id: 'world', label: 'World' },
                                { id: 'sports', label: 'Sports' },
                                { id: 'entertainment', label: 'Entertainment' },
                              ] as { id: NewsTopic; label: string }[]).map((tp) => {
                                const isSel = (homepageConfig.widgets?.newsTopic || 'general') === tp.id;
                                return (
                                  <button
                                    key={tp.id}
                                    type="button"
                                    onClick={() => {
                                      const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                                      onHomepageConfigChange({
                                        ...homepageConfig,
                                        widgets: { ...current, newsTopic: tp.id },
                                      });
                                    }}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                                      isSel
                                        ? 'bg-cyan-600 text-white shadow-sm'
                                        : isLight
                                        ? 'text-slate-600 hover:bg-slate-200/70 border border-slate-300'
                                        : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-zinc-700/60'
                                    }`}
                                  >
                                    {tp.label}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                      </div>
                    )}
                  </div>

                  {/* Sports Scores Widget */}
                  <div className="p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <Trophy className="w-4 h-4 text-amber-400" />
                        <div>
                          <div className={`text-xs font-bold ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                            Live Sports Scores Widget
                          </div>
                          <div className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Live scores and recent games from ESPN
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                          onHomepageConfigChange({
                            ...homepageConfig,
                            widgets: { ...current, sports: !current.sports },
                          });
                        }}
                        className={`w-11 h-6 rounded-full transition-colors relative p-0.5 ${
                          homepageConfig.widgets?.sports
                            ? 'bg-blue-600'
                            : isLight
                            ? 'bg-slate-300'
                            : 'bg-zinc-700'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${
                            homepageConfig.widgets?.sports ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {homepageConfig.widgets?.sports && (
                      <div className="flex items-center gap-2 pt-2 border-t border-line/40">
                        <span className={`text-xs font-medium ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                          League:
                        </span>
                        {(['nba', 'nfl', 'mlb', 'soccer'] as const).map((lg) => {
                          const isSel = (homepageConfig.widgets?.sportsLeague || 'nba') === lg;
                          return (
                            <button
                              key={lg}
                              type="button"
                              onClick={() => {
                                const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                                onHomepageConfigChange({
                                  ...homepageConfig,
                                  widgets: { ...current, sportsLeague: lg },
                                });
                              }}
                              className={`px-3 py-1 rounded-lg text-xs font-semibold uppercase transition-all ${
                                isSel
                                  ? 'bg-cyan-600 text-white shadow-sm'
                                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-zinc-700/60'
                              }`}
                            >
                              {lg}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Quick Notes Widget */}
                  <div className="flex items-center justify-between p-4">
                    <div className="flex items-center gap-2.5">
                      <Pencil className="w-4 h-4 text-cyan-400" />
                      <div>
                        <div className={`text-xs font-bold ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                          Quick Notes Scratchpad
                        </div>
                        <div className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Minimal persistent scratchpad saved automatically on your device
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const current = homepageConfig.widgets || DEFAULT_WIDGETS_CONFIG;
                        onHomepageConfigChange({
                          ...homepageConfig,
                          widgets: { ...current, notes: !current.notes },
                        });
                      }}
                      className={`w-11 h-6 rounded-full transition-colors relative p-0.5 ${
                        homepageConfig.widgets?.notes
                          ? 'bg-blue-600'
                          : isLight
                          ? 'bg-slate-300'
                          : 'bg-zinc-700'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${
                          homepageConfig.widgets?.notes ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>

              {/* Shortcuts Section */}
              <div className="space-y-4">
                <label
                  className={`text-xs font-bold uppercase tracking-wider ${
                    isLight ? 'text-slate-700' : 'text-zinc-300'
                  }`}
                >
                  Quick Access Shortcuts
                </label>
                <div
                  className={`rounded-2xl border divide-y overflow-hidden ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 divide-slate-200'
                      : 'bg-panel border-line divide-zinc-800/80'
                  }`}
                >
                  <div className="flex items-center justify-between p-4">
                    <div>
                      <div
                        className={`text-xs font-bold ${
                          isLight ? 'text-slate-800' : 'text-zinc-200'
                        }`}
                      >
                        Show Shortcuts on New Tab
                      </div>
                      <div
                        className={`text-[11px] mt-0.5 ${
                          isLight ? 'text-slate-500' : 'text-zinc-400'
                        }`}
                      >
                        Display quick access tiles below the search bar
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onHomepageConfigChange({
                          ...homepageConfig,
                          showShortcuts: !homepageConfig.showShortcuts,
                        })
                      }
                      className={`w-11 h-6 rounded-full transition-colors relative p-0.5 ${
                        homepageConfig.showShortcuts ? 'bg-blue-600' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${
                          homepageConfig.showShortcuts ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Manage Shortcuts Editor */}
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <label
                        className={`text-xs font-bold uppercase tracking-wider ${
                          isLight ? 'text-slate-700' : 'text-zinc-300'
                        }`}
                      >
                        Manage Shortcuts
                      </label>
                      <p
                        className={`text-[11px] mt-0.5 ${
                          isLight ? 'text-slate-500' : 'text-zinc-400'
                        }`}
                      >
                        Add, edit, or remove quick access shortcuts on your New Tab page.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onHomepageConfigChange({
                          ...homepageConfig,
                          shortcuts: DEFAULT_SHORTCUTS,
                        });
                      }}
                      className={`text-xs px-2.5 py-1 rounded-lg border transition-colors flex items-center gap-1.5 ${
                        isLight
                          ? 'border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                          : 'border-line text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
                      }`}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset Defaults</span>
                    </button>
                  </div>

                  {/* Add New Shortcut Form */}
                  <div
                    className={`p-3.5 rounded-2xl border ${
                      isLight ? 'bg-slate-50 border-slate-200' : 'bg-panel border-line'
                    }`}
                  >
                    <div
                      className={`text-xs font-semibold mb-2.5 flex items-center gap-1.5 ${
                        isLight ? 'text-slate-800' : 'text-zinc-200'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5 text-blue-500" />
                      <span>Add New Shortcut</span>
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!newShortcutName.trim() || !newShortcutUrl.trim()) return;
                        const formattedUrl =
                          newShortcutUrl.trim().startsWith('http://') ||
                          newShortcutUrl.trim().startsWith('https://')
                            ? newShortcutUrl.trim()
                            : `https://${newShortcutUrl.trim()}`;
                        const current = homepageConfig.shortcuts || DEFAULT_SHORTCUTS;
                        const updated = [
                          ...current,
                          {
                            id: `sc-${Date.now()}`,
                            name: newShortcutName.trim(),
                            url: formattedUrl,
                          },
                        ];
                        onHomepageConfigChange({
                          ...homepageConfig,
                          shortcuts: updated,
                        });
                        setNewShortcutName('');
                        setNewShortcutUrl('');
                      }}
                      className="flex flex-col sm:flex-row gap-2"
                    >
                      <input
                        type="text"
                        value={newShortcutName}
                        onChange={(e) => setNewShortcutName(e.target.value)}
                        placeholder="Shortcut Name (e.g. YouTube)"
                        className={`flex-1 px-3 py-2 text-xs rounded-xl border focus:outline-none ${
                          isLight
                            ? 'bg-white border-slate-300 text-slate-900 focus:border-blue-500'
                            : 'bg-zinc-950 border-zinc-700/80 text-zinc-100 focus:border-blue-500'
                        }`}
                      />
                      <input
                        type="text"
                        value={newShortcutUrl}
                        onChange={(e) => setNewShortcutUrl(e.target.value)}
                        placeholder="URL (e.g. https://youtube.com)"
                        className={`flex-[2] px-3 py-2 text-xs rounded-xl border focus:outline-none ${
                          isLight
                            ? 'bg-white border-slate-300 text-slate-900 focus:border-blue-500'
                            : 'bg-zinc-950 border-zinc-700/80 text-zinc-100 focus:border-blue-500'
                        }`}
                      />
                      <button
                        type="submit"
                        disabled={!newShortcutName.trim() || !newShortcutUrl.trim()}
                        className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold shadow transition-colors flex items-center justify-center gap-1.5 shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add</span>
                      </button>
                    </form>
                  </div>

                  {/* Shortcuts List / Inline Editor */}
                  <div
                    className={`rounded-2xl border divide-y overflow-hidden ${
                      isLight
                        ? 'bg-slate-50 border-slate-200 divide-slate-200'
                        : 'bg-panel border-line divide-zinc-800/80'
                    }`}
                  >
                    {(homepageConfig.shortcuts || DEFAULT_SHORTCUTS).map((item) => {
                      const isEditing = editingShortcutId === item.id;
                      let domain = '';
                      try {
                        const target =
                          item.url.startsWith('http://') || item.url.startsWith('https://')
                            ? item.url
                            : `https://${item.url}`;
                        domain = new URL(target).hostname;
                      } catch {}

                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between p-3.5 gap-3"
                        >
                          {isEditing ? (
                            <div className="flex-1 flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={editShortcutName}
                                onChange={(e) => setEditShortcutName(e.target.value)}
                                className={`flex-1 px-2.5 py-1.5 text-xs rounded-lg border focus:outline-none ${
                                  isLight
                                    ? 'bg-white border-slate-300 text-slate-900 focus:border-blue-500'
                                    : 'bg-zinc-950 border-zinc-700 text-zinc-100 focus:border-blue-500'
                                }`}
                              />
                              <input
                                type="text"
                                value={editShortcutUrl}
                                onChange={(e) => setEditShortcutUrl(e.target.value)}
                                className={`flex-[2] px-2.5 py-1.5 text-xs rounded-lg border focus:outline-none ${
                                  isLight
                                    ? 'bg-white border-slate-300 text-slate-900 focus:border-blue-500'
                                    : 'bg-zinc-950 border-zinc-700 text-zinc-100 focus:border-blue-500'
                                }`}
                              />
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!editShortcutName.trim() || !editShortcutUrl.trim()) return;
                                    const formatted =
                                      editShortcutUrl.trim().startsWith('http://') ||
                                      editShortcutUrl.trim().startsWith('https://')
                                        ? editShortcutUrl.trim()
                                        : `https://${editShortcutUrl.trim()}`;
                                    const current = homepageConfig.shortcuts || DEFAULT_SHORTCUTS;
                                    const updated = current.map((sc) =>
                                      sc.id === item.id
                                        ? { ...sc, name: editShortcutName.trim(), url: formatted }
                                        : sc
                                    );
                                    onHomepageConfigChange({
                                      ...homepageConfig,
                                      shortcuts: updated,
                                    });
                                    setEditingShortcutId(null);
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Save</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingShortcutId(null)}
                                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                                    isLight
                                      ? 'border-slate-300 text-slate-700 hover:bg-slate-100'
                                      : 'border-zinc-700 text-zinc-300 hover:bg-white/5'
                                  }`}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <div
                                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                                    isLight
                                      ? 'bg-white border-slate-200'
                                      : 'bg-zinc-800/80 border-white/5'
                                  }`}
                                >
                                  {domain ? (
                                    <img
                                      src={`https://www.google.com/s2/favicons?domain=${domain}&sz=32`}
                                      alt=""
                                      className="w-4 h-4 rounded object-contain"
                                      onError={(e) => {
                                        (e.currentTarget as HTMLElement).style.display = 'none';
                                      }}
                                    />
                                  ) : (
                                    <Globe className="w-4 h-4 text-zinc-400" />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div
                                    className={`text-xs font-semibold truncate ${
                                      isLight ? 'text-slate-800' : 'text-zinc-200'
                                    }`}
                                  >
                                    {item.name}
                                  </div>
                                  <div
                                    className={`text-[11px] truncate ${
                                      isLight ? 'text-slate-500' : 'text-zinc-500'
                                    }`}
                                  >
                                    {item.url}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingShortcutId(item.id);
                                    setEditShortcutName(item.name);
                                    setEditShortcutUrl(item.url);
                                  }}
                                  title="Edit shortcut"
                                  className={`p-1.5 rounded-lg transition-colors ${
                                    isLight
                                      ? 'text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                                      : 'text-zinc-400 hover:bg-white/10 hover:text-zinc-100'
                                  }`}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const current = homepageConfig.shortcuts || DEFAULT_SHORTCUTS;
                                    const updated = current.filter((sc) => sc.id !== item.id);
                                    onHomepageConfigChange({
                                      ...homepageConfig,
                                      shortcuts: updated,
                                    });
                                  }}
                                  title="Delete shortcut"
                                  className={`p-1.5 rounded-lg transition-colors ${
                                    isLight
                                      ? 'text-rose-600 hover:bg-rose-50'
                                      : 'text-rose-400 hover:bg-rose-500/10'
                                  }`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Search Engine Settings */}
                {renderSearchEngineSection()}
              </div>
            </div>
          )}

          {/* SECTION: SEARCH ENGINE */}
          {activeSection === 'search' && (
            <div className="max-w-3xl space-y-6 animate-fadeIn">
              <div>
                <h2
                  className={`text-xl font-bold tracking-tight ${
                    isLight ? 'text-slate-900' : 'text-zinc-100'
                  }`}
                >
                  Search Engine
                </h2>
                <p className={`text-xs mt-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Manage search providers used in the address bar and New Tab search.
                </p>
              </div>

              {renderSearchEngineSection()}
            </div>
          )}

          {/* SECTION 2: BROWSING HISTORY */}
          {activeSection === 'history' && (
            <div className="max-w-3xl space-y-6 animate-fadeIn">
              <div className="flex items-center justify-between">
                <div>
                  <h2
                    className={`text-xl font-bold tracking-tight ${
                      isLight ? 'text-slate-900' : 'text-zinc-100'
                    }`}
                  >
                    Browsing History
                  </h2>
                  <p className={`text-xs mt-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Revisit websites or manage your browsing records.
                  </p>
                </div>
                {historyItems.length > 0 && (
                  <button
                    onClick={handleClearHistory}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-600 bg-rose-500/10 border border-rose-500/20 hover:bg-rose-500/20 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear All History</span>
                  </button>
                )}
              </div>

              {/* History Search */}
              <div className="relative">
                <Search
                  className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${
                    isLight ? 'text-slate-400' : 'text-zinc-500'
                  }`}
                />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search history by title or web address..."
                  className={`w-full rounded-2xl pl-10 pr-4 py-2.5 text-xs focus:outline-none border ${
                    isLight
                      ? 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-cyan-500'
                      : 'bg-panel border-line text-zinc-100 placeholder-zinc-500 focus:border-cyan-500/60'
                  }`}
                />
              </div>

              {loadingHistory ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-zinc-500">
                  <RotateCw className="w-6 h-6 animate-spin text-cyan-500" />
                  <span>Loading history records...</span>
                </div>
              ) : filteredHistory.length === 0 ? (
                <div
                  className={`py-16 text-center space-y-3 rounded-3xl border ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-panel border-line'
                  }`}
                >
                  <History className="w-10 h-10 text-zinc-400 mx-auto" />
                  <div className={`text-xs font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                    {historySearch ? 'No matching history entries found' : 'No browsing history recorded yet'}
                  </div>
                </div>
              ) : (
                <div
                  className={`rounded-2xl border divide-y overflow-hidden ${
                    isLight
                      ? 'bg-white border-slate-200 divide-slate-200'
                      : 'bg-panel border-line divide-zinc-800/80'
                  }`}
                >
                  {filteredHistory.map((item) => {
                    const dateStr = new Date(item.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    return (
                      <div
                        key={item.id}
                        className={`group flex items-center justify-between p-3.5 transition-colors ${
                          isLight ? 'hover:bg-slate-50' : 'hover:bg-zinc-850'
                        }`}
                      >
                        <div
                          onClick={() => onNavigate(item.url)}
                          className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
                        >
                          <span
                            className={`text-[11px] font-mono w-16 shrink-0 ${
                              isLight ? 'text-slate-400' : 'text-zinc-500'
                            }`}
                          >
                            {dateStr}
                          </span>
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                              isLight
                                ? 'bg-slate-100 border-slate-200'
                                : 'bg-zinc-800 border-zinc-700'
                            }`}
                          >
                            <Globe className="w-3.5 h-3.5 text-cyan-600" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-xs font-bold group-hover:text-cyan-600 truncate transition-colors ${
                                isLight ? 'text-slate-800' : 'text-zinc-200'
                              }`}
                            >
                              {item.title || item.url}
                            </div>
                            <div
                              className={`text-[11px] truncate ${
                                isLight ? 'text-slate-500' : 'text-zinc-400'
                              }`}
                            >
                              {item.url}
                            </div>
                          </div>
                        </div>
                        <button
                          onClick={() => handleDeleteHistory(item.id)}
                          title="Remove from history"
                          className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-zinc-400 hover:text-rose-500 hover:bg-rose-50 transition-all ml-2"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SECTION 3: EXTENSIONS */}
          {activeSection === 'extensions' && (
            <div className="max-w-3xl space-y-6 animate-fadeIn">
              <div className="flex items-center justify-between">
                <div>
                  <h2
                    className={`text-xl font-bold tracking-tight ${
                      isLight ? 'text-slate-900' : 'text-zinc-100'
                    }`}
                  >
                    Extensions Manager
                  </h2>
                  <p className={`text-xs mt-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Load any unpacked Chrome extension folder, a Chrome/Edge Extensions directory, or a .crx/.zip package.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => onNavigate('https://chromewebstore.google.com')}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-cyan-500 bg-cyan-500/15 border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors shadow-sm"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Chrome Web Store</span>
                  </button>
                  <button
                    onClick={handleInstallPackage}
                    disabled={loadingExtensions}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-blue-600 bg-blue-500/15 border border-blue-500/30 hover:bg-blue-500/25 transition-colors shadow-sm"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Install .CRX / .ZIP</span>
                  </button>
                  <button
                    onClick={handleLoadUnpacked}
                    disabled={loadingExtensions}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-purple-700 bg-purple-500/15 border border-purple-500/30 hover:bg-purple-500/25 transition-colors shadow-sm"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>Load Chrome Extension(s)</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {extensions.map((ext) => (
                  <div
                    key={ext.id}
                    className={`p-4 rounded-2xl border flex items-center justify-between gap-4 transition-all ${
                      isLight
                        ? 'bg-white border-slate-200 shadow-sm'
                        : 'bg-panel border-line'
                    }`}
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-purple-500/20 to-indigo-500/20 border border-purple-500/30 flex items-center justify-center shrink-0 shadow-inner">
                        <Puzzle className="w-5 h-5 text-purple-600" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-bold ${
                              isLight ? 'text-slate-800' : 'text-zinc-100'
                            }`}
                          >
                            {ext.name}
                          </span>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              isLight ? 'bg-slate-100 text-slate-600' : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            v{ext.version}
                          </span>
                          {ext.enabled && (
                            <span className="text-[9px] font-bold text-emerald-600 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded-full">
                              Active
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-[11px] mt-0.5 leading-relaxed line-clamp-2 ${
                            isLight ? 'text-slate-600' : 'text-zinc-400'
                          }`}
                        >
                          {ext.description}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleExtension(ext.id)}
                      className={`w-11 h-6 rounded-full transition-colors relative p-0.5 shrink-0 ${
                        ext.enabled ? 'bg-purple-600' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${
                          ext.enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SECTION 4: PASSWORDS & AUTOFILL */}
          {activeSection === 'passwords' && (
            <div className="max-w-3xl space-y-6 animate-fadeIn">
              <div className="flex items-center justify-between">
                <div>
                  <h2
                    className={`text-xl font-bold tracking-tight ${
                      isLight ? 'text-slate-900' : 'text-zinc-100'
                    }`}
                  >
                    Passwords & Autofill
                  </h2>
                  <p className={`text-xs mt-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Stored account credentials and 1-click browser migration.
                  </p>
                </div>
                <button
                  onClick={onOpenEdgeModal}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-cyan-700 bg-cyan-500/15 border border-cyan-500/30 hover:bg-cyan-500/25 transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Import from Edge / Chrome</span>
                </button>
              </div>

              {/* Password Search */}
              <div className="relative">
                <Search
                  className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${
                    isLight ? 'text-slate-400' : 'text-zinc-500'
                  }`}
                />
                <input
                  type="text"
                  value={passwordSearch}
                  onChange={(e) => setPasswordSearch(e.target.value)}
                  placeholder="Search saved accounts by domain or username..."
                  className={`w-full rounded-2xl pl-10 pr-4 py-2.5 text-xs focus:outline-none border ${
                    isLight
                      ? 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-cyan-500'
                      : 'bg-panel border-line text-zinc-100 placeholder-zinc-500 focus:border-cyan-500/60'
                  }`}
                />
              </div>

              {filteredCredentials.length === 0 ? (
                <div
                  className={`py-16 text-center space-y-3 rounded-3xl border ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-panel border-line'
                  }`}
                >
                  <KeyRound className="w-10 h-10 text-zinc-400 mx-auto" />
                  <div className={`text-xs font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                    No saved passwords yet. Click "Import from Edge / Chrome" above to migrate in 1 click!
                  </div>
                </div>
              ) : (
                <div
                  className={`rounded-2xl border divide-y overflow-hidden ${
                    isLight
                      ? 'bg-white border-slate-200 divide-slate-200'
                      : 'bg-panel border-line divide-zinc-800/80'
                  }`}
                >
                  {filteredCredentials.map((cred) => {
                    const isRevealed = revealedPasswords[cred.id];
                    return (
                      <div
                        key={cred.id}
                        className={`p-4 flex items-center justify-between gap-4 transition-colors ${
                          isLight ? 'hover:bg-slate-50' : 'hover:bg-zinc-850'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
                            <Lock className="w-4 h-4 text-amber-500" />
                          </div>
                          <div className="min-w-0">
                            <div
                              className={`text-xs font-bold ${
                                isLight ? 'text-slate-800' : 'text-zinc-200'
                              }`}
                            >
                              {cred.name || cred.url}
                            </div>
                            <div
                              className={`text-[11px] font-mono mt-0.5 ${
                                isLight ? 'text-slate-500' : 'text-zinc-400'
                              }`}
                            >
                              {cred.username}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <div
                            className={`font-mono text-xs px-3 py-1 rounded-lg min-w-[120px] text-center border ${
                              isLight
                                ? 'bg-slate-100 border-slate-200 text-slate-800'
                                : 'bg-zinc-900 border-line text-zinc-300'
                            }`}
                          >
                            {isRevealed ? cred.password : '••••••••••••'}
                          </div>
                          <button
                            onClick={() => togglePasswordReveal(cred.id)}
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-600 transition-colors"
                          >
                            {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            onClick={() => handleDeletePassword(cred.id)}
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-500 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SECTION 5: AI & MODELS */}
          {activeSection === 'ai' && (
            <div className="max-w-3xl space-y-6 animate-fadeIn">
              <div>
                <h2
                  className={`text-xl font-bold tracking-tight ${
                    isLight ? 'text-slate-900' : 'text-zinc-100'
                  }`}
                >
                  AI & Model Router
                </h2>
                <p className={`text-xs mt-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Configure the neural model routing autonomous browser research and task synthesis.
                </p>
              </div>

              <div
                className={`space-y-4 rounded-2xl border p-5 ${
                  isLight ? 'bg-slate-50 border-slate-200' : 'bg-panel border-line'
                }`}
              >
                <div className="space-y-1.5">
                  <label
                    className={`text-xs font-bold ${
                      isLight ? 'text-slate-700' : 'text-zinc-300'
                    }`}
                  >
                    Base Endpoint URL
                  </label>
                  <input
                    type="text"
                    value={aiSettings.baseUrl}
                    onChange={(e) => setAiSettings({ ...aiSettings, baseUrl: e.target.value })}
                    placeholder="local://embedded or http://localhost:11434/v1"
                    className={`w-full rounded-xl px-3.5 py-2 text-xs font-mono border focus:outline-none ${
                      isLight
                        ? 'bg-white border-slate-300 text-slate-900 focus:border-cyan-500'
                        : 'bg-bg border-zinc-700 text-zinc-100 focus:border-cyan-500/60'
                    }`}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    className={`text-xs font-bold ${
                      isLight ? 'text-slate-700' : 'text-zinc-300'
                    }`}
                  >
                    API Key
                  </label>
                  <input
                    type="password"
                    value={aiSettings.apiKey}
                    onChange={(e) => setAiSettings({ ...aiSettings, apiKey: e.target.value })}
                    placeholder="local or API key"
                    className={`w-full rounded-xl px-3.5 py-2 text-xs font-mono border focus:outline-none ${
                      isLight
                        ? 'bg-white border-slate-300 text-slate-900 focus:border-cyan-500'
                        : 'bg-bg border-zinc-700 text-zinc-100 focus:border-cyan-500/60'
                    }`}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    className={`text-xs font-bold ${
                      isLight ? 'text-slate-700' : 'text-zinc-300'
                    }`}
                  >
                    Model Name
                  </label>
                  <input
                    type="text"
                    value={aiSettings.model}
                    onChange={(e) => setAiSettings({ ...aiSettings, model: e.target.value })}
                    placeholder="gemma4:26b-a4b-it-qat, qwen3:8b, or a .gguf file in models/"
                    className={`w-full rounded-xl px-3.5 py-2 text-xs font-mono border focus:outline-none ${
                      isLight
                        ? 'bg-white border-slate-300 text-slate-900 focus:border-cyan-500'
                        : 'bg-bg border-zinc-700 text-zinc-100 focus:border-cyan-500/60'
                    }`}
                  />
                </div>

                <ModelRolesPanel
                  isLight={isLight}
                  roles={aiSettings.roles ?? {}}
                  onChange={(roles) => setAiSettings({ ...aiSettings, roles: roles as AgentSettings['roles'] })}
                />

                <div className="pt-2 flex items-center justify-between">
                  <button
                    onClick={handleSaveAi}
                    disabled={savingAiSettings}
                    className="px-5 py-2 rounded-xl bg-accent text-accent-ink hover:brightness-110 text-xs font-semibold flex items-center gap-2 shadow transition-all"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Save Model Router</span>
                  </button>
                  {aiSavedSuccess && (
                    <span className="text-xs text-emerald-600 font-bold animate-fadeIn">
                      Saved successfully!
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SECTION: COMPUTER & MEMORY */}
          {activeSection === 'computer' && <ComputerSettings isLight={isLight} />}

          {/* SECTION 6: PERFORMANCE */}
          {activeSection === 'performance' && (
            <div className="max-w-3xl space-y-6 animate-fadeIn">
              <div>
                <h2
                  className={`text-xl font-bold tracking-tight ${
                    isLight ? 'text-slate-900' : 'text-zinc-100'
                  }`}
                >
                  Speed & Performance Benchmark
                </h2>
                <p className={`text-xs mt-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Measure hardware-accelerated rendering latency, JS operations, and paint speed.
                </p>
              </div>

              <div
                className={`p-6 rounded-2xl border space-y-4 ${
                  isLight ? 'bg-slate-50 border-slate-200' : 'bg-panel border-line'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div
                      className={`text-sm font-bold ${
                        isLight ? 'text-slate-800' : 'text-zinc-200'
                      }`}
                    >
                      GPU Rasterization & Compositing Core
                    </div>
                    <div
                      className={`text-xs mt-0.5 ${
                        isLight ? 'text-slate-500' : 'text-zinc-400'
                      }`}
                    >
                      Zero-copy textures and 120 FPS hardware acceleration active.
                    </div>
                  </div>
                  <button
                    onClick={handleRunBenchmark}
                    disabled={runningBenchmark}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold flex items-center gap-2 shadow transition-all"
                  >
                    <Gauge className="w-4 h-4" />
                    <span>{runningBenchmark ? 'Benchmarking...' : 'Run Performance Test'}</span>
                  </button>
                </div>

                {benchmarkResult && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
                    <div
                      className={`p-3.5 rounded-xl border text-center ${
                        isLight
                          ? 'bg-white border-slate-200 text-slate-800'
                          : 'bg-zinc-900 border-line text-zinc-100'
                      }`}
                    >
                      <div className="text-[10px] text-zinc-500 font-bold uppercase">Speed Score</div>
                      <div className="text-xl font-bold text-amber-500 mt-1">
                        {benchmarkResult.overallScore}/100
                      </div>
                    </div>
                    <div
                      className={`p-3.5 rounded-xl border text-center ${
                        isLight
                          ? 'bg-white border-slate-200 text-slate-800'
                          : 'bg-zinc-900 border-line text-zinc-100'
                      }`}
                    >
                      <div className="text-[10px] text-zinc-500 font-bold uppercase">DOM Latency</div>
                      <div className="text-xl font-bold text-emerald-500 mt-1">
                        {benchmarkResult.domLatencyMs}ms
                      </div>
                    </div>
                    <div
                      className={`p-3.5 rounded-xl border text-center ${
                        isLight
                          ? 'bg-white border-slate-200 text-slate-800'
                          : 'bg-zinc-900 border-line text-zinc-100'
                      }`}
                    >
                      <div className="text-[10px] text-zinc-500 font-bold uppercase">JS Ops/Sec</div>
                      <div className="text-xl font-bold text-cyan-600 mt-1">
                        {(benchmarkResult.jsOpsSec / 1000).toFixed(0)}k
                      </div>
                    </div>
                    <div
                      className={`p-3.5 rounded-xl border text-center ${
                        isLight
                          ? 'bg-white border-slate-200 text-slate-800'
                          : 'bg-zinc-900 border-line text-zinc-100'
                      }`}
                    >
                      <div className="text-[10px] text-zinc-500 font-bold uppercase">Paint Latency</div>
                      <div className="text-xl font-bold text-purple-600 mt-1">
                        {benchmarkResult.paintLatencyMs}ms
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SECTION 7: ABOUT */}
          {activeSection === 'about' && (
            <div className="max-w-3xl space-y-6 animate-fadeIn">
              <div
                className={`p-8 rounded-3xl border space-y-4 ${
                  isLight
                    ? 'bg-slate-50 border-slate-200 text-slate-800'
                    : 'bg-gradient-to-tr from-obsidian-950 via-zinc-900 to-obsidian-950 border-line text-zinc-100'
                }`}
              >
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-cyan-500/20 via-blue-500/20 to-indigo-500/20 border border-cyan-500/30 flex items-center justify-center">
                  <Globe className="w-6 h-6 text-cyan-600" />
                </div>
                <div>
                  <h2 className="text-xl font-bold">Tabhaus</h2>
                  <p
                    className={`text-xs mt-1 leading-relaxed ${
                      isLight ? 'text-slate-600' : 'text-zinc-400'
                    }`}
                  >
                    Next-generation AI desktop browser featuring autonomous web research, real-time live automation,
                    and 1-click browser migration.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2 text-xs font-mono">
                  <div
                    className={`p-3 rounded-xl border ${
                      isLight ? 'bg-white border-slate-200' : 'bg-zinc-900 border-line'
                    }`}
                  >
                    <span className="text-zinc-500">Version:</span>{' '}
                    <span className="font-bold">1.0.0 (Release)</span>
                  </div>
                  <div
                    className={`p-3 rounded-xl border ${
                      isLight ? 'bg-white border-slate-200' : 'bg-zinc-900 border-line'
                    }`}
                  >
                    <span className="text-zinc-500">Architecture:</span>{' '}
                    <span className="font-bold">Chromium 130 + Playwright Core</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
