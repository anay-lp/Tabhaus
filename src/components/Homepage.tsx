import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Cloud,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  ExternalLink,
  Newspaper,
  Pencil,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Trash2,
  Trophy,
  Wind,
} from 'lucide-react';
import {
  BUILTIN_SEARCH_ENGINES,
  DEFAULT_SHORTCUTS,
  DEFAULT_WIDGETS_CONFIG,
  type BrowserTheme,
  type ClockFormat,
  type ClockStyle,
  type HomepageConfig,
  type NewsSource,
  type NewsTopic,
  type SearchEngineOption,
  type ShortcutItem,
} from '../types';
type SettingsTab = string;

interface HomepageProps {
  onNavigate: (url: string) => void;
  onAskAgent?: (prompt: string) => void;
  onOpenEdgeModal?: () => void;
  onOpenSpeedModal?: () => void;
  onOpenSettings?: (tab?: SettingsTab) => void;
  theme?: BrowserTheme;
  config?: HomepageConfig;
  activeSearchEngine?: SearchEngineOption;
}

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

function extractDomain(url: string): string {
  try {
    const target = url.startsWith('http://') || url.startsWith('https://') ? url : `https://${url}`;
    return new URL(target).hostname;
  } catch {
    return url;
  }
}

// ==========================================
// 1. FLIQLO MAC SCREENSAVER FLIP CLOCK
// ==========================================

interface FlipUnitProps {
  value: string;
  badge?: string;
  isLight: boolean;
}

const FlipUnit: React.FC<FlipUnitProps> = ({ value, badge, isLight }) => {
  const [currentVal, setCurrentVal] = useState(value);
  const [prevVal, setPrevVal] = useState(value);
  const [isFlipping, setIsFlipping] = useState(false);

  useEffect(() => {
    if (value !== currentVal) {
      setPrevVal(currentVal);
      setCurrentVal(value);
      setIsFlipping(true);
      const timer = setTimeout(() => {
        setIsFlipping(false);
      }, 550);
      return () => clearTimeout(timer);
    }
  }, [value, currentVal]);

  return (
    <div className="relative w-28 h-32 md:w-36 md:h-40 select-none [perspective:1000px]">
      {/* 1. Underlying Top Half (shows current/new value waiting) */}
      <div
        className={`absolute inset-x-0 top-0 h-1/2 overflow-hidden rounded-t-2xl flex items-end justify-center border-t border-x ${
          isLight
            ? 'bg-slate-100 border-slate-300 text-slate-800 shadow-sm'
            : 'bg-[#18181b] border-zinc-700/60 text-white/95 shadow-2xl'
        }`}
      >
        <span className="text-6xl md:text-7xl font-bold tracking-tight translate-y-1/2 leading-none font-sans">
          {currentVal}
        </span>
      </div>

      {/* 2. Underlying Bottom Half (shows current/new value waiting) */}
      <div
        className={`absolute inset-x-0 bottom-0 h-1/2 overflow-hidden rounded-b-2xl flex items-start justify-center border-b border-x ${
          isLight
            ? 'bg-slate-100 border-slate-300 text-slate-800 shadow-sm'
            : 'bg-[#18181b] border-zinc-700/60 text-white/95 shadow-2xl'
        }`}
      >
        <span className="text-6xl md:text-7xl font-bold tracking-tight -translate-y-1/2 leading-none font-sans">
          {currentVal}
        </span>
      </div>

      {/* 3. Flipping Flap (Top: starts 0deg, flips down to -90deg showing prev value) */}
      {isFlipping && (
        <div
          className={`absolute inset-x-0 top-0 h-1/2 overflow-hidden rounded-t-2xl flex items-end justify-center border-t border-x z-20 origin-bottom [backface-visibility:hidden] animate-flipTop ${
            isLight
              ? 'bg-slate-100 border-slate-300 text-slate-800'
              : 'bg-[#18181b] border-zinc-700/60 text-white/95'
          }`}
        >
          <span className="text-6xl md:text-7xl font-bold tracking-tight translate-y-1/2 leading-none font-sans">
            {prevVal}
          </span>
        </div>
      )}

      {/* 4. Flipping Flap (Bottom: starts 90deg, flips down to 0deg showing new value) */}
      {isFlipping && (
        <div
          className={`absolute inset-x-0 bottom-0 h-1/2 overflow-hidden rounded-b-2xl flex items-start justify-center border-b border-x z-20 origin-top [backface-visibility:hidden] animate-flipBottom ${
            isLight
              ? 'bg-slate-100 border-slate-300 text-slate-800'
              : 'bg-[#18181b] border-zinc-700/60 text-white/95'
          }`}
        >
          <span className="text-6xl md:text-7xl font-bold tracking-tight -translate-y-1/2 leading-none font-sans">
            {currentVal}
          </span>
        </div>
      )}

      {/* Horizontal Split Seam across middle */}
      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1.5px] bg-black/60 shadow-[0_1px_0_rgba(255,255,255,0.08)] z-30 pointer-events-none" />

      {/* Left & Right Mechanical Hinge Notches */}
      <div className="absolute top-1/2 -translate-y-1/2 left-0 w-1.5 h-3 bg-black/70 rounded-r-sm z-30 pointer-events-none" />
      <div className="absolute top-1/2 -translate-y-1/2 right-0 w-1.5 h-3 bg-black/70 rounded-l-sm z-30 pointer-events-none" />

      {/* Corner AM/PM Badge */}
      {badge && (
        <div className="absolute bottom-2.5 left-3 text-[10px] md:text-xs font-bold tracking-wider text-white/45 uppercase z-30 pointer-events-none">
          {badge}
        </div>
      )}
    </div>
  );
};

interface FlipClockProps {
  format?: ClockFormat;
  isLight: boolean;
}

const FlipClock: React.FC<FlipClockProps> = ({ format = '12h', isLight }) => {
  const [hours, setHours] = useState('12');
  const [minutes, setMinutes] = useState('00');
  const [ampm, setAmpm] = useState('AM');

  useEffect(() => {
    const update = () => {
      const now = new Date();
      let h = now.getHours();
      const m = now.getMinutes();

      if (format === '12h') {
        const isPm = h >= 12;
        setAmpm(isPm ? 'PM' : 'AM');
        h = h % 12;
        if (h === 0) h = 12;
        setHours(h < 10 ? `0${h}` : `${h}`);
      } else {
        setHours(h < 10 ? `0${h}` : `${h}`);
        setAmpm('');
      }

      setMinutes(m < 10 ? `0${m}` : `${m}`);
    };

    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [format]);

  return (
    <div className="flex items-center justify-center gap-3 md:gap-4 drop-shadow-xl">
      <FlipUnit value={hours} badge={format === '12h' ? ampm : undefined} isLight={isLight} />
      <FlipUnit value={minutes} isLight={isLight} />
    </div>
  );
};

// ==========================================
// 2. LIVE WIDGETS
// ==========================================

// A. Weather Widget
interface WeatherData {
  city: string;
  temp: number;
  unit: string;
  weatherCode: number;
  high: number;
  low: number;
  humidity: number;
  windSpeed: number;
}

function getWeatherIcon(code: number, isLight: boolean) {
  const cls = `w-8 h-8 ${isLight ? 'text-amber-500' : 'text-amber-400'}`;
  if (code === 0) return <Sun className={cls} />;
  if (code <= 3) return <CloudSun className={`w-8 h-8 ${isLight ? 'text-sky-500' : 'text-sky-400'}`} />;
  if (code >= 51 && code <= 67) return <CloudRain className="w-8 h-8 text-blue-400" />;
  if (code >= 71 && code <= 77) return <CloudSnow className="w-8 h-8 text-cyan-200" />;
  if (code >= 95) return <CloudLightning className="w-8 h-8 text-amber-300" />;
  return <Cloud className="w-8 h-8 text-zinc-400" />;
}

function getWeatherDescription(code: number): string {
  if (code === 0) return 'Clear Skies';
  if (code === 1) return 'Mainly Clear';
  if (code === 2) return 'Partly Cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Foggy';
  if (code >= 51 && code <= 55) return 'Light Drizzle';
  if (code >= 61 && code <= 65) return 'Rain Showers';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 95) return 'Thunderstorm';
  return 'Cloudy';
}

const WeatherWidget: React.FC<{
  city: string;
  unit: 'F' | 'C';
  isLight: boolean;
}> = ({ city, unit, isLight }) => {
  const [data, setData] = useState<WeatherData | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchWeather = async () => {
    setLoading(true);
    try {
      if (window.agentBrowser?.getWeatherData) {
        const res = await window.agentBrowser.getWeatherData(city, unit);
        if (res && !res.error) {
          setData(res);
          setLoading(false);
          return;
        }
      }
      // Direct Fallback
      const geoRes = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`
      );
      const geoJson = await geoRes.json();
      const place = geoJson.results?.[0];
      if (place) {
        const tempUnit = unit === 'C' ? 'celsius' : 'fahrenheit';
        const fRes = await fetch(
          `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,weather_code,relative_humidity_2m,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&temperature_unit=${tempUnit}&timezone=auto`
        );
        const fJson = await fRes.json();
        setData({
          city: place.name,
          temp: Math.round(fJson.current?.temperature_2m ?? 70),
          unit: unit === 'C' ? '°C' : '°F',
          weatherCode: fJson.current?.weather_code ?? 0,
          humidity: fJson.current?.relative_humidity_2m ?? 50,
          windSpeed: Math.round(fJson.current?.wind_speed_10m ?? 0),
          high: Math.round(fJson.daily?.temperature_2m_max?.[0] ?? 75),
          low: Math.round(fJson.daily?.temperature_2m_min?.[0] ?? 60),
        });
      }
    } catch (e) {
      console.error('Weather fetch error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchWeather();
    const interval = setInterval(fetchWeather, 15 * 60 * 1000);
    return () => clearInterval(interval);
  }, [city, unit]);

  return (
    <div
      className={`rounded-2xl p-4 border transition-all ${
        isLight
          ? 'bg-white/80 border-slate-200/90 text-slate-800 shadow-sm'
          : 'bg-[#18181b]/70 border-zinc-700/60 text-zinc-100 shadow-md backdrop-blur-md'
      }`}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold tracking-wide uppercase text-zinc-400">
            {data?.city || city}
          </span>
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
        </div>
        <button
          onClick={fetchWeather}
          title="Refresh weather"
          className="p-1 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-white/5 transition-colors"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          {data ? getWeatherIcon(data.weatherCode, isLight) : <CloudSun className="w-8 h-8 text-amber-400" />}
          <div>
            <div className="text-2xl font-bold tracking-tight">
              {data ? `${data.temp}${data.unit}` : `--${unit === 'C' ? '°C' : '°F'}`}
            </div>
            <div className="text-[11px] text-zinc-400 font-medium">
              {data ? getWeatherDescription(data.weatherCode) : 'Loading...'}
            </div>
          </div>
        </div>

        {data && (
          <div className="text-right text-[11px] text-zinc-400 space-y-0.5">
            <div>
              <span className="text-zinc-300 font-medium">H: {data.high}°</span> • L: {data.low}°
            </div>
            <div className="flex items-center justify-end gap-1 text-[10px]">
              <Droplets className="w-3 h-3 text-cyan-400" />
              <span>{data.humidity}%</span>
              <Wind className="w-3 h-3 ml-1 text-slate-400" />
              <span>{data.windSpeed} km/h</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// B. News Spotlight Widget
interface NewsItem {
  title: string;
  url: string;
  source: string;
  timeAgo?: string;
}

const NEWS_SOURCE_LABELS: Record<NewsSource, string> = {
  'google-news': 'Google News',
  bbc: 'BBC News',
  npr: 'NPR',
  techcrunch: 'TechCrunch',
  hackernews: 'Hacker News',
};

const NEWS_TOPIC_LABELS: Record<NewsTopic, string> = {
  general: 'Top Stories',
  technology: 'Technology',
  business: 'Business',
  science: 'Science',
  world: 'World',
  sports: 'Sports',
  entertainment: 'Entertainment',
};

const NewsWidget: React.FC<{
  source: NewsSource;
  topic: NewsTopic;
  isLight: boolean;
  onNavigate: (url: string) => void;
}> = ({ source, topic, isLight, onNavigate }) => {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchNews = async () => {
    setLoading(true);
    try {
      if (window.agentBrowser?.getNewsHeadlines) {
        const res = await window.agentBrowser.getNewsHeadlines(source, topic);
        if (res && res.length > 0) {
          setItems(res.slice(0, 4));
          setLoading(false);
          return;
        }
      }
      // Direct Fallback via Hacker News
      const topRes = await fetch('https://hacker-news.firebaseio.com/v0/topstories.json');
      const ids = (await topRes.json()).slice(0, 3);
      const fetched = await Promise.all(
        ids.map(async (id: number) => {
          const r = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`);
          const data = await r.json();
          let itemSource = 'Hacker News';
          if (data.url) {
            try {
              itemSource = new URL(data.url).hostname.replace(/^www\./, '');
            } catch {}
          }
          const hoursAgo = Math.max(1, Math.round((Date.now() / 1000 - data.time) / 3600));
          return {
            title: data.title,
            url: data.url || `https://news.ycombinator.com/item?id=${id}`,
            source: itemSource,
            timeAgo: `${hoursAgo}h ago`,
          };
        })
      );
      setItems(fetched);
    } catch (e) {
      console.error('News fetch error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchNews();
    const interval = setInterval(fetchNews, 20 * 60 * 1000);
    return () => clearInterval(interval);
  }, [source, topic]);

  const sourceLabel = NEWS_SOURCE_LABELS[source] || 'Google News';
  const topicLabel = NEWS_TOPIC_LABELS[topic] || 'Top Stories';
  const showTopic =
    source !== 'hackernews' && source !== 'techcrunch' && topic !== 'general';

  return (
    <div
      className={`rounded-2xl p-4 border transition-all ${
        isLight
          ? 'bg-white/80 border-slate-200/90 text-slate-800 shadow-sm'
          : 'bg-[#18181b]/70 border-zinc-700/60 text-zinc-100 shadow-md backdrop-blur-md'
      }`}
    >
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Newspaper className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          <span className="text-xs font-semibold tracking-wide uppercase text-zinc-400 truncate">
            {sourceLabel}{showTopic ? ` • ${topicLabel}` : ''}
          </span>
        </div>
        <button
          onClick={fetchNews}
          title="Refresh news"
          className="p-1 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-white/5 transition-colors"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="space-y-2">
        {loading && items.length === 0 ? (
          <div className="text-xs text-zinc-500 py-2">Loading headlines...</div>
        ) : (
          items.map((item, idx) => (
            <div
              key={idx}
              onClick={() => onNavigate(item.url)}
              className={`group flex items-start justify-between gap-2 cursor-pointer p-1.5 -mx-1.5 rounded-lg transition-colors ${
                isLight ? 'hover:bg-slate-100/80' : 'hover:bg-white/5'
              }`}
            >
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium leading-snug line-clamp-1 group-hover:text-blue-400 transition-colors">
                  {item.title}
                </p>
                <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-zinc-500">
                  <span className="truncate max-w-[120px]">{item.source}</span>
                  <span>•</span>
                  <span>{item.timeAgo}</span>
                </div>
              </div>
              <ExternalLink className="w-3 h-3 text-zinc-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 mt-0.5" />
            </div>
          ))
        )}
      </div>
    </div>
  );
};

// C. Sports Widget
interface SportsGame {
  id: string;
  name: string;
  status: string;
  isLive: boolean;
  homeTeam: { name: string; abbreviation: string; score: string; logo?: string };
  awayTeam: { name: string; abbreviation: string; score: string; logo?: string };
}

const SportsWidget: React.FC<{
  league: 'nba' | 'nfl' | 'mlb' | 'soccer';
  isLight: boolean;
}> = ({ league, isLight }) => {
  const [games, setGames] = useState<SportsGame[]>([]);
  const [loading, setLoading] = useState(true);

  const leagueTitle =
    league === 'nba'
      ? 'NBA Basketball'
      : league === 'nfl'
      ? 'NFL Football'
      : league === 'mlb'
      ? 'MLB Baseball'
      : 'Premier League';

  const fetchScores = async () => {
    setLoading(true);
    try {
      if (window.agentBrowser?.getSportsScores) {
        const res = await window.agentBrowser.getSportsScores(league);
        if (res && res.length > 0) {
          setGames(res.slice(0, 3));
          setLoading(false);
          return;
        }
      }
      let pathStr = 'basketball/nba';
      if (league === 'nfl') pathStr = 'football/nfl';
      else if (league === 'mlb') pathStr = 'baseball/mlb';
      else if (league === 'soccer') pathStr = 'soccer/eng.1';

      const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${pathStr}/scoreboard`);
      const data = await res.json();
      const events = data.events || [];
      const parsed: SportsGame[] = events.slice(0, 3).map((e: any) => {
        const comp = e.competitions?.[0];
        const home = comp?.competitors?.find((c: any) => c.homeAway === 'home');
        const away = comp?.competitors?.find((c: any) => c.homeAway === 'away');
        return {
          id: e.id,
          name: e.shortName || e.name,
          status: e.status?.type?.detail || 'Final',
          isLive: e.status?.type?.state === 'in',
          homeTeam: {
            name: home?.team?.displayName || 'Home',
            abbreviation: home?.team?.abbreviation || 'HOME',
            score: home?.score || '0',
            logo: home?.team?.logo,
          },
          awayTeam: {
            name: away?.team?.displayName || 'Away',
            abbreviation: away?.team?.abbreviation || 'AWAY',
            score: away?.score || '0',
            logo: away?.team?.logo,
          },
        };
      });
      setGames(parsed);
    } catch (e) {
      console.error('Sports scores error:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchScores();
    const interval = setInterval(fetchScores, 10 * 60 * 1000);
    return () => clearInterval(interval);
  }, [league]);

  return (
    <div
      className={`rounded-2xl p-4 border transition-all ${
        isLight
          ? 'bg-white/80 border-slate-200/90 text-slate-800 shadow-sm'
          : 'bg-[#18181b]/70 border-zinc-700/60 text-zinc-100 shadow-md backdrop-blur-md'
      }`}
    >
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-1.5">
          <Trophy className="w-3.5 h-3.5 text-amber-400" />
          <span className="text-xs font-semibold tracking-wide uppercase text-zinc-400">
            {leagueTitle}
          </span>
        </div>
        <button
          onClick={fetchScores}
          title="Refresh scores"
          className="p-1 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-white/5 transition-colors"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="space-y-2">
        {loading && games.length === 0 ? (
          <div className="text-xs text-zinc-500 py-2">Loading scores...</div>
        ) : games.length === 0 ? (
          <div className="text-xs text-zinc-500 py-2">No active games scheduled today.</div>
        ) : (
          games.map((g) => (
            <div
              key={g.id}
              className={`p-2 rounded-xl border flex items-center justify-between ${
                isLight ? 'bg-slate-50 border-slate-200/80' : 'bg-black/30 border-white/5'
              }`}
            >
              <div className="space-y-1 flex-1">
                <div className="flex items-center justify-between text-xs pr-4 font-semibold">
                  <span>{g.awayTeam.abbreviation}</span>
                  <span>{g.awayTeam.score}</span>
                </div>
                <div className="flex items-center justify-between text-xs pr-4 font-semibold">
                  <span>{g.homeTeam.abbreviation}</span>
                  <span>{g.homeTeam.score}</span>
                </div>
              </div>

              <div className="text-right shrink-0 border-l border-zinc-700/60 pl-3">
                {g.isLive ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30 animate-pulse">
                    LIVE
                  </span>
                ) : (
                  <span className="text-[10px] text-zinc-400 font-medium">{g.status}</span>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

// D. Quick Notes Widget
const QuickNotesWidget: React.FC<{ isLight: boolean }> = ({ isLight }) => {
  const [note, setNote] = useState(() => {
    return localStorage.getItem('agent_homepage_quick_notes') || '';
  });

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setNote(val);
    localStorage.setItem('agent_homepage_quick_notes', val);
  };

  const handleClear = () => {
    setNote('');
    localStorage.removeItem('agent_homepage_quick_notes');
  };

  return (
    <div
      className={`rounded-2xl p-4 border flex flex-col transition-all ${
        isLight
          ? 'bg-white/80 border-slate-200/90 text-slate-800 shadow-sm'
          : 'bg-[#18181b]/70 border-zinc-700/60 text-zinc-100 shadow-md backdrop-blur-md'
      }`}
    >
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1.5">
          <Pencil className="w-3.5 h-3.5 text-cyan-400" />
          <span className="text-xs font-semibold tracking-wide uppercase text-zinc-400">
            Quick Notes
          </span>
        </div>
        {note && (
          <button
            onClick={handleClear}
            title="Clear notes"
            className="text-[10px] text-zinc-500 hover:text-rose-400 transition-colors"
          >
            Clear
          </button>
        )}
      </div>
      <textarea
        value={note}
        onChange={handleChange}
        placeholder="Jot down quick thoughts, links, or to-dos..."
        rows={3}
        className={`w-full flex-1 bg-transparent text-xs resize-none outline-none focus:outline-none placeholder-zinc-500 leading-relaxed font-sans ${
          isLight ? 'text-slate-800' : 'text-zinc-200'
        }`}
      />
      <div className="mt-1 text-right text-[10px] text-zinc-500">
        {note.length} {note.length === 1 ? 'char' : 'chars'}
      </div>
    </div>
  );
};

// ==========================================
// 3. SHORTCUT TILE COMPONENT
// ==========================================

function ShortcutTile({
  name,
  url,
  onNavigate,
  isLight,
}: {
  name: string;
  url: string;
  onNavigate: (url: string) => void;
  isLight: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const domain = extractDomain(url);

  return (
    <button
      type="button"
      onClick={() => onNavigate(url)}
      className="group flex flex-col items-center gap-2 p-1.5 rounded-2xl hover:bg-white/5 transition-all duration-150 w-[74px] shrink-0 cursor-pointer"
    >
      <div
        className={`w-12 h-12 rounded-2xl flex items-center justify-center border transition-all duration-150 ${
          isLight
            ? 'bg-white border-slate-200/80 shadow-sm group-hover:shadow group-hover:bg-slate-50'
            : 'bg-[#1c1c1e] border-zinc-700/60 group-hover:border-zinc-500/80 group-hover:bg-[#252528]'
        }`}
      >
        {!imgFailed && domain ? (
          <img
            src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`}
            alt={name}
            onError={() => setImgFailed(true)}
            className="w-6 h-6 rounded object-contain"
          />
        ) : (
          <span
            className={`text-sm font-semibold uppercase ${
              isLight ? 'text-slate-700' : 'text-zinc-200'
            }`}
          >
            {name.charAt(0) || '•'}
          </span>
        )}
      </div>
      <span
        className={`text-[11px] font-medium truncate max-w-[68px] text-center transition-colors ${
          isLight
            ? 'text-slate-600 group-hover:text-slate-900'
            : 'text-zinc-400 group-hover:text-zinc-200'
        }`}
      >
        {name}
      </span>
    </button>
  );
}

export function looksLikeTask(t: string): boolean {
  return (
    !/^https?:\/\//i.test(t) &&
    t.split(/\s+/).length > 2 &&
    /^(?:please |can you |could you )*(find out|help|update|create|make|write|build|research|compare|email|send|fill|complete|apply|schedule|remind|summari[sz]e|check|every|book|play|draft|organi[sz]e|convert|remember|list)\b/i.test(t)
  );
}

// ==========================================
// 4. MAIN HOMEPAGE COMPONENT
// ==========================================

export const Homepage: React.FC<HomepageProps> = ({
  onNavigate,
  onAskAgent,
  onOpenSettings,
  theme = 'dark',
  config = DEFAULT_HOMEPAGE_CONFIG,
  activeSearchEngine,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [timeStr, setTimeStr] = useState('');

  const isLight = theme === 'light';
  const shortcuts =
    config.shortcuts && config.shortcuts.length > 0 ? config.shortcuts : DEFAULT_SHORTCUTS;

  const currentEngine =
    activeSearchEngine ||
    (config.customSearchEngines || [])
      .concat(BUILTIN_SEARCH_ENGINES)
      .find((e) => e.id === config.searchEngine) ||
    BUILTIN_SEARCH_ENGINES[0];

  const searchPlaceholder = `Ask for anything, search ${currentEngine.name}, or type an address`;

  // Minimal clock time ticker
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setTimeStr(
        now.toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
          hour12: config.clockFormat !== '24h',
        })
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, [config.clockFormat]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    if (!trimmed) return;
    // A plain address opens; a request goes to the assistant; everything else is a search.
    if (looksLikeTask(trimmed)) onAskAgent?.(trimmed);
    else onNavigate(trimmed);
  };

  // Background styling resolver
  const wallpaper = config.wallpaper || (isLight ? 'light' : 'obsidian');
  const customUrl = config.customWallpaperData || config.customWallpaperUrl;
  const dim = config.wallpaperDim ?? 0;
  const blur = config.wallpaperBlur ?? 0;

  const getBackgroundStyle = (): React.CSSProperties => {
    if (wallpaper === 'custom' && customUrl) {
      return {
        backgroundImage: `url(${customUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      };
    }
    if (wallpaper === 'obsidian') return { backgroundColor: 'var(--bg)' };
    if (wallpaper === 'pure-black') return { backgroundColor: '#000000' };
    if (wallpaper === 'slate') return { backgroundColor: '#0f172a' };
    if (wallpaper === 'light') return { backgroundColor: '#f8f9fa' };
    if (wallpaper === 'night-city') {
      return {
        background: 'linear-gradient(135deg, #09090b 0%, #18181b 50%, #27272a 100%)',
      };
    }
    if (wallpaper === 'day-city') {
      return {
        background: 'linear-gradient(135deg, #e0f2fe 0%, #dbeafe 50%, #e0e7ff 100%)',
      };
    }
    if (wallpaper === 'aurora') {
      return {
        background: 'linear-gradient(135deg, #022c22 0%, #134e4a 50%, #312e81 100%)',
      };
    }
    if (wallpaper === 'mountain-dusk') {
      return {
        background: 'linear-gradient(135deg, #451a03 0%, #701a75 50%, #311042 100%)',
      };
    }
    if (wallpaper === 'deep-space') {
      return {
        background: 'linear-gradient(135deg, #09090b 0%, #1e1b4b 50%, #000000 100%)',
      };
    }
    if (wallpaper === 'sunset') {
      return {
        background: 'linear-gradient(135deg, #7c2d12 0%, #831843 50%, #3b0764 100%)',
      };
    }
    if (wallpaper === 'minimal-glass') {
      return {
        background: 'linear-gradient(180deg, #18181b 0%, #121214 100%)',
      };
    }
    return { backgroundColor: isLight ? '#f8f9fa' : '#121214' };
  };

  const clockStyle: ClockStyle = config.showClock === false ? 'hidden' : config.clockStyle || 'flip';
  const widgets = config.widgets || DEFAULT_WIDGETS_CONFIG;
  const activeWidgetCount = [
    widgets.weather,
    widgets.news,
    widgets.sports,
    widgets.notes,
  ].filter(Boolean).length;

  return (
    <div className="relative w-full h-full overflow-hidden font-sans select-none flex flex-col items-center justify-center">
      {/* Background layer with optional blur and scale to prevent blur edges */}
      <div
        className="absolute inset-0 transition-all duration-300 pointer-events-none"
        style={{
          ...getBackgroundStyle(),
          filter: blur > 0 ? `blur(${blur}px)` : undefined,
          transform: blur > 0 ? 'scale(1.05)' : undefined,
        }}
      />

      {/* Background Dim Overlay */}
      {dim > 0 && (
        <div
          className="absolute inset-0 transition-opacity duration-200 pointer-events-none"
          style={{ backgroundColor: `rgba(0, 0, 0, ${dim / 100})` }}
        />
      )}

      {/* Top Right Page Customization Button */}
      <div className="absolute top-4 right-5 z-20 titlebar-no-drag">
        <button
          onClick={() => onOpenSettings?.('appearance')}
          title="Customize page settings"
          className={`p-2 rounded-lg transition-colors backdrop-blur-sm ${
            isLight
              ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/10'
          }`}
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Center Content */}
      <div className="relative z-10 w-full h-full overflow-y-auto flex flex-col items-center justify-start py-8 px-4 sm:px-6">
        <div className="w-full max-w-3xl flex flex-col items-center space-y-7 my-auto">
          {/* Clock: Flip Clock, Minimal, or Hidden */}
          {clockStyle === 'flip' && (
            <div className="pt-2 pb-1">
              <FlipClock format={config.clockFormat || '12h'} isLight={isLight} />
            </div>
          )}

          {clockStyle === 'minimal' && (
            <div className="flex flex-col items-center text-center">
              <div
                className={`text-6xl font-extralight tracking-tight font-sans drop-shadow-md ${
                  isLight ? 'text-slate-800' : 'text-white/95'
                }`}
              >
                {timeStr}
              </div>
            </div>
          )}

          {/* Minimal Centered Search Bar */}
          <form onSubmit={handleSearchSubmit} className="w-full max-w-2xl">
            <div
className="relative flex items-center rounded-2xl border border-line bg-panel focus-within:border-accent transition px-4 py-3.5 shadow-lg"
            >
              <Search
                className={`w-4 h-4 mr-3 shrink-0 ${
                  isLight ? 'text-slate-400' : 'text-zinc-400'
                }`}
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={searchPlaceholder}
                className={`flex-1 min-w-0 bg-transparent text-[15px] outline-none focus:outline-none focus-visible:outline-none ${
                  isLight
                    ? 'text-ink placeholder:text-mute'
                    : 'text-ink placeholder:text-mute'
                }`}
              />
              {searchInput.trim() && (
                <button type="button" onClick={() => onAskAgent?.(searchInput.trim())} className="ml-2 h-8 px-3 rounded-lg bg-accent text-accent-ink text-[12.5px] font-semibold shrink-0">
                  Ask assistant
                </button>
              )}
            </div>
          </form>

          {/* Real Favicons Shortcuts (Visible when showShortcuts is true) */}
          {config.showShortcuts && (
            <div className="w-full flex items-center justify-center gap-2 pt-1 flex-nowrap overflow-x-auto">
              {shortcuts.map((s) => (
                <ShortcutTile
                  key={s.id || s.name}
                  name={s.name}
                  url={s.url}
                  onNavigate={onNavigate}
                  isLight={isLight}
                />
              ))}
            </div>
          )}

          {/* Toggleable Live Widgets Grid */}
          {activeWidgetCount > 0 && (
            <div
              className={`w-full max-w-2xl pt-2 grid gap-4 ${
                activeWidgetCount === 1
                  ? 'grid-cols-1 max-w-md mx-auto'
                  : 'grid-cols-1 md:grid-cols-2'
              }`}
            >
              {widgets.weather && (
                <WeatherWidget
                  city={widgets.weatherCity || 'New York'}
                  unit={widgets.weatherUnit || 'F'}
                  isLight={isLight}
                />
              )}
              {widgets.news && (
                <NewsWidget
                  source={widgets.newsSource || 'google-news'}
                  topic={widgets.newsTopic || 'general'}
                  isLight={isLight}
                  onNavigate={onNavigate}
                />
              )}
              {widgets.sports && (
                <SportsWidget league={widgets.sportsLeague || 'nba'} isLight={isLight} />
              )}
              {widgets.notes && <QuickNotesWidget isLight={isLight} />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
