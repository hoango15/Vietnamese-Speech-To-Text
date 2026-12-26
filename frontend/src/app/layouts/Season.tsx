import { createContext, useContext, useEffect, useLayoutEffect, useState } from "react";
import { AudioLines, CalendarDays, Clock3, CheckCircle2, Pause, Play, Snowflake, Sparkles } from "lucide-react";
import { api } from "../../shared/api/client";
import { useResource } from "../../shared/hooks/useResource";
import { useAction } from "../../shared/hooks/useAction";
import { ErrorBox, Loading } from "../../shared/ui/components";
import type { Season } from "../../shared/ui/seasonCalendar";
import "./season.css";

const names = { default: "Mặc định", tet: "Tết", christmas: "Giáng sinh", mid_autumn: "Trung thu" };
const greetings = { tet: "Chúc mừng năm mới", christmas: "Giáng sinh an lành", mid_autumn: "Vui Tết Trung thu" };

type Organization = { season: Season };

export function useSeason(enabled: boolean) {
  const org = useResource<Organization>(enabled ? "/organizations/current" : null);
  const { reload } = org;
  const season = org.data?.season ?? "default";
  useLayoutEffect(() => {
    document.documentElement.dataset.season = season;
    return () => { document.documentElement.dataset.season = "default"; };
  }, [season]);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => { if (!document.hidden) reload(); };
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [enabled, reload]);
  return { ...org, season };
}

export const SeasonContext = createContext<ReturnType<typeof useSeason> | null>(null);

function Lantern({ x, y, short = false }: { x: number; y: number; short?: boolean }) {
  return <g transform={`translate(${x} ${y})`}>
    <path d={short ? "M0 -24V-17 M0 17V31 M-2 24V31 M2 24V31" : "M0 -60V-17 M0 17V31 M-2 24V31 M2 24V31"} stroke="var(--holiday-gold)" strokeWidth="1.5" />
    <ellipse rx="20" ry="16" fill="var(--art-red)" stroke="var(--holiday-gold)" />
    <ellipse rx="12" ry="16" fill="none" stroke="var(--art-thread)" />
    <path d="M0 -16V16" stroke="var(--art-thread)" />
    <path d="M-7 -16H7 M-7 16H7" stroke="var(--holiday-gold)" strokeWidth="4" />
  </g>;
}

export function Ornament({ season }: Organization) {
  if (season === "default") return <AudioLines aria-hidden size={30} />;
  if (season === "mid_autumn") return <span className="moon-scene" aria-hidden="true" />;
  if (season === "christmas") return <span className="winter-landscape" aria-hidden="true" />;
  return <svg aria-hidden="true" className="season-art" viewBox="0 0 180 80" fill="none">
      <path d="M-10 78Q34 28 91 28M27 48Q38 41 45 14" stroke="var(--art-branch)" strokeWidth="4" />
      {[[18,58],[42,22],[57,35],[79,27],[36,52]].map(([x,y],i) =>
        <g key={x} transform={`translate(${x} ${y}) scale(${i % 2 ? 0.67 : 1})`}>
          {[0,72,144,216,288].map(r => <ellipse key={r} transform={`rotate(${r})`} cy="-6" rx="5" ry="7" fill={i % 2 ? "var(--art-petal)" : "var(--art-bloom)"} />)}
          <circle r="3" fill="var(--art-heart)" />
        </g>)}
      <Lantern x={114} y={28} />
      <g transform="translate(148 29) rotate(12)">
        <rect width="24" height="37" rx="3" fill="var(--art-red)" stroke="var(--holiday-gold)" />
        <path d="M0 7Q12 20 24 7" stroke="var(--holiday-gold)" />
        <circle cx="12" cy="15" r="4" fill="var(--holiday-gold)" />
      </g>
  </svg>;
}

const lowPower = typeof navigator !== "undefined" && (navigator.hardwareConcurrency <= 4 ||
  ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4);
const flakes = Array.from({ length: lowPower ? 5 : 14 }, (_, i) => ({
  left: `${(i * 37 + 3) % 100}%`,
  animationDuration: `${6 + i * 7 % 8}s`,
  animationDelay: `-${(i * 3.71) % (6 + i * 7 % 8)}s`,
  fontSize: `${7 + i * 5 % 8}px`,
}));

export function SeasonGarland({ season }: Organization) {
  if (season === "default") return null;
  if (season === "mid_autumn") return (
    <svg className="season-garland moon-stars" viewBox="0 0 220 36" aria-hidden="true">
      <path d="M4 5Q110 28 216 5" stroke="currentColor" fill="none" />
      {[30,70,110,150,190].map((x,i) => <g key={x} transform={`translate(${x} ${i === 2 ? 20 : i % 2 ? 17 : 12}) scale(${i === 2 ? 1 : .66})`}>
        <path d="M0-12 3-4 12-4 5 2 7 11 0 6-7 11-5 2-12-4-3-4Z" stroke="#ffce73" fill="#ed7343" />
        <path d="M0-12V6M-12-4 7 11M12-4-7 11" stroke="#ffe7a2" fill="none" />
      </g>)}
    </svg>
  );
  if (season === "christmas") return (
    <svg className="season-garland winter-sprig" viewBox="0 0 220 32" aria-hidden="true">
      <path d="M4 16H77M143 16H216" stroke="currentColor" opacity=".65" />
      {[1, -1].map(direction => <g key={direction} transform={`translate(110 16) scale(${direction} 1)`}>
        <path d="M-1 3Q10-10 25-9Q20-5 25-2Q16-2 17 4Q10 0-1 3" fill="var(--art-fir)" />
        <path d="M1 3L20-6" stroke="currentColor" strokeWidth=".9" />
      </g>)}
      <g fill="var(--art-red)" stroke="var(--surface)" strokeWidth=".8">
        <circle cx="110" cy="13" r="4.6" /><circle cx="106" cy="20" r="4.6" /><circle cx="114" cy="20" r="4.6" />
      </g>
    </svg>
  );
  return <svg className="season-garland" viewBox="0 0 220 36" aria-hidden="true">
    <path d="M0 2 Q55 24 110 2 Q165 24 220 2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    {[14, 36, 58, 80, 102, 124, 146, 168, 190, 212].map((x, i) => {
      const y = 13 - 11 * ((x % 110 - 55) / 55) ** 2;
      return <g key={x} transform={`translate(${x} ${y})`}>
        {i % 2 === 0 ? <g transform="translate(0 9) scale(.38)">
          <Lantern x={0} y={0} short />
        </g> : <>
          <path d="M0 0v5" stroke="currentColor" />
          <ellipse cy="8" rx="3" ry="4" fill="var(--holiday-gold)" />
        </>}
      </g>;
    })}
  </svg>;
}

const vietnamTime = { timeZone: "Asia/Ho_Chi_Minh" };
const dateFormat = new Intl.DateTimeFormat("vi-VN", {
  ...vietnamTime, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("vi-VN", {
  ...vietnamTime, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function BannerClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <time className="banner-clock" dateTime={now.toISOString()} title="Giờ Việt Nam (UTC+7)">
    <CalendarDays size={14} aria-hidden />{dateFormat.format(now)}
    <span><Clock3 size={14} aria-hidden />{timeFormat.format(now)}</span>
  </time>;
}

export function SeasonBanner({ season }: Organization) {
  const [paused, setPaused] = useState(() => {
    try { return localStorage.getItem("thanh-am:pause-season") === "1"; }
    catch { return false; }
  });
  if (season === "default") return <div className="workspace-date"><BannerClock /></div>;
  const label = paused ? "Bật hiệu ứng rơi" : "Tắt hiệu ứng rơi";
  return <div className="season-banner season-surface" data-season={season}>
    <Ornament season={season} />
    {!paused && <div className="season-fall" aria-hidden="true">
      {flakes.map((style, i) => <i key={i} style={style}>
        {season === "mid_autumn" ? <svg viewBox="0 0 20 20"><path fill="currentColor" d="M10 0Q11 9 20 10Q11 11 10 20Q9 11 0 10Q9 9 10 0" /></svg> :
          season === "christmas" ? (i % 3 === 0 ? <Snowflake /> : <b />) :
          (i % 5 === 0 ? <svg viewBox="-12 -12 24 24">
            {[0, 72, 144, 216, 288].map(angle =>
              <ellipse key={angle} transform={`rotate(${angle})`} cy="-6" rx="4.5" ry="6" fill="currentColor" />)}
            <circle r="3" fill="var(--art-heart)" />
          </svg> : <b />)}
      </i>)}
    </div>}
    <div className="season-message">
      <span>{greetings[season]} <Sparkles size={18} aria-hidden /></span>
      <BannerClock />
    </div>
    <button type="button" className="season-motion" aria-label={label} title={label} onClick={() => {
      setPaused(!paused);
      try { localStorage.setItem("thanh-am:pause-season", paused ? "0" : "1"); }
      catch { /* Keep the choice for this page if storage is unavailable. */ }
    }}>
      {paused ? <Play size={15} /> : <Pause size={15} />}
    </button>
  </div>;
}

export function SeasonSettings() {
  const org = useContext(SeasonContext);
  const action = useAction();
  if (!org) return null;
  function apply(season: Season) {
    if (!org || org.season === season) return;
    void action.run(async () => {
      const saved = await api.request<Organization>("/organizations/current/season", {
        method: "PATCH", body: { season },
      });
      org.setData(saved);
      org.reload();
    }, `Đã áp dụng giao diện ${names[season]} cho mọi người.`);
  }
  return <section className="card console-panel season-settings">
    <h2>Giao diện lễ hội</h2>
    <p className="muted">Chọn một mẫu để áp dụng cho toàn bộ không gian làm việc. Mỗi người vẫn có thể chọn chế độ sáng hoặc tối.</p>
    {org.error ? <ErrorBox error={org.error} retry={org.reload} /> : !org.data ? <Loading /> :
      <div className="season-options">
        {(["default", "tet", "christmas", "mid_autumn"] as const).map(value =>
          <button key={value} type="button" aria-pressed={org.season === value}
            disabled={action.busy} onClick={() => apply(value)}>
            <span className="season-surface" data-season={value}><Ornament season={value} /></span>
            <span>{names[value]}{org.season === value && <CheckCircle2 size={18} aria-hidden />}</span>
          </button>)}
      </div>}
  </section>;
}
