import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  FileSpreadsheet,
  Globe,
  KeyRound,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import type { BrowserSourceInfo, EdgeImportResult } from '../types';

interface EdgeImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete?: () => void;
}

export const EdgeImportModal: React.FC<EdgeImportModalProps> = ({
  isOpen,
  onClose,
  onImportComplete,
}) => {
  const [sources, setSources] = useState<BrowserSourceInfo[]>([]);
  const [selectedSource, setSelectedSource] = useState<string>('edge');
  const [importPasswords, setImportPasswords] = useState(true);
  const [importBookmarks, setImportBookmarks] = useState(true);
  const [importAutofill, setImportAutofill] = useState(true);
  const [importHistory, setImportHistory] = useState(true);

  const [loading, setLoading] = useState(false);
  const [statusStep, setStatusStep] = useState<string>('');
  const [result, setResult] = useState<EdgeImportResult | null>(null);
  const [showCsvOption, setShowCsvOption] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setResult(null);
      setStatusStep('');
      window.agentBrowser
        .getAvailableBrowserSources()
        .then((s) => {
          if (s && s.length > 0) {
            setSources(s);
            // Default to edge if available, otherwise first detected
            const edge = s.find((item) => item.id === 'edge');
            setSelectedSource(edge ? 'edge' : s[0].id);
          }
        })
        .catch(() => {
          setSources([
            { id: 'edge', name: 'Microsoft Edge', icon: 'edge', detected: true },
            { id: 'chrome', name: 'Google Chrome', icon: 'chrome', detected: true },
            { id: 'safari', name: 'Apple Safari', icon: 'safari', detected: true },
          ]);
        });
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSeamlessImport = async () => {
    setLoading(true);
    setResult(null);
    setStatusStep('Connecting to browser profile...');

    try {
      await new Promise((r) => setTimeout(r, 350));
      setStatusStep('Extracting saved passwords & logins...');
      await new Promise((r) => setTimeout(r, 300));
      setStatusStep('Importing bookmarks & favorites...');

      const res = await window.agentBrowser.importBrowserDataDirect({
        sourceBrowser: selectedSource,
        passwords: importPasswords,
        bookmarks: importBookmarks,
        autofill: importAutofill,
        history: importHistory,
      });

      setStatusStep('');
      setResult(res);

      if (res.ok && (res.passwordsAdded > 0 || res.passwordsUpdated > 0) && onImportComplete) {
        setTimeout(() => {
          onImportComplete();
        }, 1200);
      }
    } catch (err) {
      setStatusStep('');
      setResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        passwordsAdded: 0,
        passwordsUpdated: 0,
        bookmarksImported: 0,
        detectedProfiles: [],
      });
    } finally {
      setLoading(false);
    }
  };

  const handleImportCsv = async () => {
    setLoading(true);
    setResult(null);
    try {
      const res = await window.agentBrowser.importEdgeCsv();
      setResult(res);
      if (res.ok && onImportComplete) {
        setTimeout(() => onImportComplete(), 1000);
      }
    } catch (err) {
      setResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        passwordsAdded: 0,
        passwordsUpdated: 0,
        bookmarksImported: 0,
        detectedProfiles: [],
      });
    } finally {
      setLoading(false);
    }
  };

  const currentSourceObj =
    sources.find((s) => s.id === selectedSource) || {
      id: selectedSource,
      name: selectedSource === 'chrome' ? 'Google Chrome' : selectedSource === 'safari' ? 'Apple Safari' : 'Microsoft Edge',
      icon: selectedSource,
      detected: true,
    };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-6 select-none animate-fadeIn">
      <div className="w-full max-w-[480px] bg-obsidian-900 border border-zinc-800 rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-zinc-800/80 flex items-center justify-between bg-obsidian-950/60">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-tr from-cyan-500/20 via-blue-500/20 to-indigo-500/20 border border-cyan-500/30 flex items-center justify-center shadow-inner">
              <Globe className="w-5 h-5 text-cyan-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Import Browsing Data</h2>
              <p className="text-[11px] text-zinc-400">
                Seamlessly transfer your passwords, logins, and bookmarks
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5">
          {/* Browser Selection */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-zinc-300">Select source browser</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'edge', name: 'Microsoft Edge', label: 'Edge' },
                { id: 'chrome', name: 'Google Chrome', label: 'Chrome' },
                { id: 'safari', name: 'Apple Safari', label: 'Safari' },
              ].map((b) => {
                const isSelected = selectedSource === b.id;
                const sourceInfo = sources.find((s) => s.id === b.id);
                const isDetected = sourceInfo ? sourceInfo.detected : false;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setSelectedSource(b.id);
                      setResult(null);
                    }}
                    className={`flex flex-col items-center justify-center gap-1 p-3 rounded-2xl border text-xs font-medium transition-all ${
                      isSelected
                        ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200 shadow-sm ring-1 ring-cyan-500/30'
                        : 'bg-obsidian-950/80 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                    }`}
                  >
                    <div className="w-7 h-7 rounded-xl bg-zinc-800/80 flex items-center justify-center">
                      {b.id === 'edge' && <Globe className="w-4 h-4 text-cyan-400" />}
                      {b.id === 'chrome' && <Globe className="w-4 h-4 text-amber-400" />}
                      {b.id === 'safari' && <Compass className="w-4 h-4 text-blue-400" />}
                    </div>
                    <span className="truncate">{b.label}</span>
                    {sources.length > 0 && (
                      <span
                        className={`text-[9px] ${
                          isDetected ? 'text-emerald-400' : 'text-zinc-500'
                        }`}
                      >
                        {isDetected ? 'Detected' : 'Not found'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Items Checklist */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-zinc-300">Choose what to import</label>
            <div className="rounded-2xl bg-obsidian-950/80 border border-zinc-800 divide-y divide-zinc-800/60 overflow-hidden">
              <label className="flex items-center justify-between p-3 cursor-pointer hover:bg-zinc-900/40 transition-colors">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-4 h-4 text-cyan-400 shrink-0" />
                  <div>
                    <div className="text-xs font-medium text-zinc-200">
                      Saved Passwords & Logins
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      Accounts, usernames, and passwords for 1-click autofill
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={importPasswords}
                  onChange={(e) => setImportPasswords(e.target.checked)}
                  className="rounded border-zinc-700 text-cyan-500 focus:ring-0 focus:ring-offset-0 bg-zinc-800 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between p-3 cursor-pointer hover:bg-zinc-900/40 transition-colors">
                <div className="flex items-center gap-2.5">
                  <Bookmark className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <div className="text-xs font-medium text-zinc-200">
                      Bookmarks & Favorites
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      Bookmarks bar, folders, and pinned quick links
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={importBookmarks}
                  onChange={(e) => setImportBookmarks(e.target.checked)}
                  className="rounded border-zinc-700 text-cyan-500 focus:ring-0 focus:ring-offset-0 bg-zinc-800 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between p-3 cursor-pointer hover:bg-zinc-900/40 transition-colors">
                <div className="flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-xs font-medium text-zinc-200">
                      Autofill Data & History
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      Saved contact details and frequent site shortcuts
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={importAutofill}
                  onChange={(e) => {
                    setImportAutofill(e.target.checked);
                    setImportHistory(e.target.checked);
                  }}
                  className="rounded border-zinc-700 text-cyan-500 focus:ring-0 focus:ring-offset-0 bg-zinc-800 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Status / Results Banner */}
          {loading && (
            <div className="p-3.5 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center gap-3 text-cyan-200 text-xs">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400 shrink-0" />
              <div className="font-medium">{statusStep || 'Importing data...'}</div>
            </div>
          )}

          {result && (
            <div
              className={`p-3.5 rounded-2xl text-xs flex items-start gap-2.5 ${
                result.ok
                  ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-500/15 border border-rose-500/30 text-rose-200'
              }`}
            >
              <CheckCircle2
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  result.ok ? 'text-emerald-400' : 'text-rose-400'
                }`}
              />
              <div className="leading-relaxed">{result.message}</div>
            </div>
          )}

          {/* Main Action Button */}
          <button
            type="button"
            onClick={handleSeamlessImport}
            disabled={loading || (!importPasswords && !importBookmarks && !importAutofill)}
            className="w-full py-2.5 px-4 rounded-2xl bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 disabled:opacity-40 text-white text-xs font-semibold shadow-lg shadow-cyan-950/50 flex items-center justify-center gap-2 transition-all"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Importing...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 text-cyan-200" />
                <span>Import from {currentSourceObj.name}</span>
                <ArrowRight className="w-3.5 h-3.5 ml-0.5" />
              </>
            )}
          </button>

          {/* Optional manual Profile Folder & CSV fallback */}
          <div className="pt-1 text-center space-y-2">
            <div className="flex items-center justify-center gap-4">
              {selectedSource !== 'safari' && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    if (!window.agentBrowser.importBrowserCustomFolder) return;
                    setLoading(true);
                    setResult(null);
                    setStatusStep('Reading selected profile folder...');
                    try {
                      const res = await window.agentBrowser.importBrowserCustomFolder({
                        sourceBrowser: selectedSource,
                        passwords: importPasswords,
                        bookmarks: importBookmarks,
                        autofill: importAutofill,
                        history: importHistory,
                      });
                      setStatusStep('');
                      setResult(res);
                      if (res.ok && (res.passwordsAdded > 0 || res.passwordsUpdated > 0) && onImportComplete) {
                        setTimeout(() => onImportComplete(), 1200);
                      }
                    } catch (err) {
                      setStatusStep('');
                      setResult({
                        ok: false,
                        message: err instanceof Error ? err.message : String(err),
                        passwordsAdded: 0,
                        passwordsUpdated: 0,
                        bookmarksImported: 0,
                        detectedProfiles: [],
                      });
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="text-[11px] text-cyan-400 hover:text-cyan-300 transition-colors"
                >
                  Choose Profile Folder...
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowCsvOption((prev) => !prev)}
                className="text-[11px] text-zinc-500 hover:text-zinc-400 inline-flex items-center gap-1 transition-colors"
              >
                <span>Have an exported CSV file instead?</span>
                {showCsvOption ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            </div>

            {showCsvOption && (
              <div className="mt-2.5 p-3 rounded-xl bg-obsidian-950 border border-zinc-800 text-left flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-zinc-400" />
                  <span className="text-xs text-zinc-300">Select passwords.csv</span>
                </div>
                <button
                  type="button"
                  onClick={handleImportCsv}
                  disabled={loading}
                  className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 font-medium transition-colors"
                >
                  Choose File
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
