import { useState, useEffect } from "react";
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis,
  CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from "recharts";

const P1_COLOR = "#FF6B35";
const P2_COLOR = "#4ECDC4";
// Jahresziel pro Jahr: frühere Jahre behalten ihr damaliges Ziel.
function goalForYear(year) {
  return year >= 2027 ? 4500 : 4000;
}
const CURRENT_YEAR = new Date().getFullYear();

function formatKm(km) {
  return km >= 1000 ? `${(km / 1000).toFixed(1)}K` : `${Math.round(km)}`;
}

function getMonthName(monthStr) {
  const m = parseInt(monthStr.split("-")[1]);
  return ["Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez"][m - 1];
}

function getPaceKmForDate(dateStr, year) {
  const date = new Date(dateStr);
  const start = new Date(`${year}-01-01`);
  const end = new Date(`${year}-12-31`);
  const elapsed = (date - start) / (end - start);
  return parseFloat((Math.max(0, Math.min(1, elapsed)) * goalForYear(year)).toFixed(2));
}

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const displayDate = payload[0]?.payload?.fullDate
    ? payload[0].payload.fullDate.substring(5)
    : label;
  return (
    <div style={{ background: "#0f1117", border: "1px solid #2a2d3a", borderRadius: 8, padding: "10px 14px", fontSize: 13 }}>
      <p style={{ color: "#888", marginBottom: 6 }}>{displayDate}</p>
      {payload.map((p) => (
        <p key={p.name} style={{ color: p.color, margin: "2px 0" }}>
          <strong>{p.name}:</strong> {Number(p.value).toFixed(1)} km
        </p>
      ))}
    </div>
  );
}

function berlinYearMonthNow() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year").value;
  const m = parts.find((p) => p.type === "month").value;
  return `${y}-${m}`;
}

// km pro Spieler für einen Monat. Ist der Monat eingefroren (Snapshot um Mitternacht),
// zählt der Snapshot. Sonst die Live-Daten von Strava.
function monthKms(month, players, snapshots) {
  const live = players.map((p) => p.monthly.find((d) => d.month === month)?.km ?? 0);
  const snap = snapshots?.[month];
  if (snap?.km) {
    return { kms: players.map((p) => snap.km[String(p.id)] ?? 0), live, frozen: true, closed: true };
  }
  return { kms: live, live, frozen: false, closed: month < berlinYearMonthNow() };
}

function countCrowns(players, snapshots) {
  const crowns = { [players[0].name]: 0, [players[1].name]: 0 };
  const allMonths = [...new Set([
    ...players.flatMap((p) => p.monthly.map((d) => d.month)),
    ...Object.keys(snapshots || {}),
  ])].sort();
  allMonths.forEach((month) => {
    const { kms, closed } = monthKms(month, players, snapshots);
    if (!closed) return;
    if (kms[0] > kms[1]) crowns[players[0].name]++;
    else if (kms[1] > kms[0]) crowns[players[1].name]++;
  });
  return crowns;
}

function CrownRow({ count }) {
  if (count === 0) return <span style={{ color: "#555", fontSize: 12 }}>noch keine Krone</span>;
  return (
    <span style={{ fontSize: 15, letterSpacing: 2 }}>
      {"👑".repeat(Math.min(count, 8))}
      {count > 8 ? <span style={{ color: "#888", fontSize: 12 }}> +{count - 8}</span> : null}
    </span>
  );
}

function LeaderboardCard({ players, prevPlayers, snapshots }) {
  const sorted = [...players].sort((a, b) => b.totalKm - a.totalKm);
  const leader = sorted[0];
  const trailer = sorted[1];
  const diff = leader.totalKm - trailer.totalKm;
  const leaderColor = leader.id === players[0].id ? P1_COLOR : P2_COLOR;
  const trailerColor = trailer.id === players[0].id ? P1_COLOR : P2_COLOR;
  const crowns = countCrowns(players, snapshots);

  return (
    <div style={{ background: "linear-gradient(135deg, #0f1117 0%, #1a1d2e 100%)", border: "1px solid #2a2d3a", borderRadius: 16, padding: 24, marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <h2 style={{ color: "#fff", fontSize: 18, margin: 0 }}>🏆 Leaderboard</h2>
        <span style={{ color: "#888", fontSize: 13 }}>Live</span>
      </div>
      {[{ player: leader, emoji: "🥇", color: leaderColor, role: "Führend" }, { player: trailer, emoji: "🥈", color: trailerColor, role: "Verfolger" }].map(({ player, emoji, color, role }) => (
        <div key={player.id} style={{
          display: "flex", alignItems: "center", gap: 12, padding: 14, borderRadius: 12,
          background: role === "Führend" ? `${color}15` : "#ffffff08",
          border: `1px solid ${role === "Führend" ? color + "40" : "#2a2d3a"}`,
          marginBottom: 10,
        }}>
          <span style={{ fontSize: 22 }}>{emoji}</span>
          {player.profile && <img src={player.profile} alt="" style={{ width: 40, height: 40, borderRadius: "50%", border: `2px solid ${color}` }} />}
          <div style={{ flex: 1 }}>
            <p style={{ color: "#fff", margin: 0, fontWeight: 700, fontSize: 15 }}>{player.name}</p>
            <div style={{ marginTop: 3 }}><CrownRow count={crowns[player.name]} /></div>
          </div>
          <div style={{ textAlign: "right" }}>
            <p style={{ color, margin: 0, fontWeight: 800, fontSize: 24, fontFamily: "monospace" }}>
              {player.totalKm.toFixed(0)}<span style={{ fontSize: 13, fontWeight: 400 }}> km</span>
            </p>
            {(() => {
              const prev = prevPlayers?.find(p => p.id === player.id);
              if (!prev) return null;
              // Compare same calendar day (MM-DD) in previous year
              const todayMMDD = new Date().toISOString().split("T")[0].substring(5);
              const prevAtSameDay = prev.cumulative.findLast?.(d => d.date.substring(5) <= todayMMDD)
                ?? [...prev.cumulative].filter(d => d.date.substring(5) <= todayMMDD).pop();
              if (!prevAtSameDay) return null;
              const diff = player.totalKm - prevAtSameDay.km;
              const isAhead = diff >= 0;
              return (
                <p style={{ margin: 0, fontSize: 11, color: isAhead ? "#4ECDC4" : "#ff6b6b", fontWeight: 600 }}>
                  {isAhead ? "▲" : "▼"} {Math.abs(diff).toFixed(0)} km vs. Vorjahr (selber Tag)
                </p>
              );
            })()}
          </div>
        </div>
      ))}
      <div style={{ textAlign: "center", padding: 10, background: "#ffffff05", borderRadius: 8 }}>
        <span style={{ color: "#888", fontSize: 13 }}>
          Rückstand: <strong style={{ color: "#fff" }}>{diff.toFixed(1)} km</strong>
          {" — "}ca. <strong style={{ color: "#fff" }}>{Math.round(diff / 30)} Tages-Rides</strong>
        </span>
      </div>
    </div>
  );
}

function GoalCard({ players, year }) {
  const GOAL_KM = goalForYear(year);
  const isCurrentYear = year === CURRENT_YEAR;
  const today = new Date().toISOString().split("T")[0];
  const refDate = isCurrentYear ? today : `${year}-12-31`;
  const paceNow = getPaceKmForDate(refDate, year);
  const start = new Date(`${year}-01-01`);
  const end = new Date(`${year}-12-31`);
  const progressPct = isCurrentYear
    ? ((new Date() - start) / (end - start)) * 100
    : 100;

  return (
    <div style={{ background: "linear-gradient(135deg, #0f1117 0%, #1a1d2e 100%)", border: "1px solid #2a2d3a", borderRadius: 16, padding: 24, marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <h2 style={{ color: "#fff", fontSize: 18, margin: 0 }}>🎯 Jahresziel {GOAL_KM.toLocaleString()} km</h2>
        <span style={{ color: "#888", fontSize: 13 }}>{isCurrentYear ? `Pace: ${Math.round(paceNow)} km` : `${year}`}</span>
      </div>
      {isCurrentYear && (
        <div style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
            <span style={{ color: "#666", fontSize: 12 }}>Jahresfortschritt</span>
            <span style={{ color: "#666", fontSize: 12 }}>{progressPct.toFixed(1)}% des Jahres</span>
          </div>
          <div style={{ height: 6, background: "#1e2235", borderRadius: 3, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${progressPct}%`, background: "linear-gradient(90deg, #444, #666)", borderRadius: 3 }} />
          </div>
        </div>
      )}
      {players.map((player, pi) => {
        const color = pi === 0 ? P1_COLOR : P2_COLOR;
        const diff = player.totalKm - paceNow;
        const pct = Math.min((player.totalKm / GOAL_KM) * 100, 100);
        const isAhead = diff >= 0;
        return (
          <div key={player.id} style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {player.profile && <img src={player.profile} alt="" style={{ width: 26, height: 26, borderRadius: "50%", border: `1.5px solid ${color}` }} />}
                <span style={{ color: "#fff", fontSize: 13, fontWeight: 700 }}>{player.name}</span>
              </div>
              <div style={{ textAlign: "right" }}>
                <span style={{ color, fontSize: 13, fontWeight: 700 }}>{player.totalKm.toFixed(0)} km</span>
                {isCurrentYear && (
                  <span style={{ fontSize: 12, marginLeft: 8, color: isAhead ? "#4ECDC4" : "#ff6b6b", fontWeight: 600 }}>
                    {isAhead ? "+" : ""}{diff.toFixed(0)} km vs. Pace
                  </span>
                )}
              </div>
            </div>
            <div style={{ position: "relative", height: 10, background: "#1e2235", borderRadius: 5 }}>
              <div style={{ height: "100%", width: `${pct}%`, background: `linear-gradient(90deg, ${color}88, ${color})`, borderRadius: 5 }} />
              {isCurrentYear && (
                <div style={{ position: "absolute", top: -3, left: `${progressPct}%`, width: 2, height: 16, background: "#fff", borderRadius: 1, transform: "translateX(-50%)" }} />
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
              <span style={{ color: "#555", fontSize: 11 }}>{pct.toFixed(1)}% des Ziels</span>
              <span style={{ color: "#555", fontSize: 11 }}>noch {Math.max(0, GOAL_KM - player.totalKm).toFixed(0)} km</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function WeekCard({ players }) {
  const now = new Date();
  const dayOfWeek = (now.getDay() + 6) % 7; // Mon=0, Tue=1, ..., Sun=6
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - dayOfWeek);
  // Use local date (not UTC) to avoid timezone shift
  const weekStartStr = `${weekStart.getFullYear()}-${String(weekStart.getMonth() + 1).padStart(2, '0')}-${String(weekStart.getDate()).padStart(2, '0')}`;

  const weekKm = players.map(player => {
    const km = player.activities
      .filter(a => a.date >= weekStartStr)
      .reduce((s, a) => s + a.km, 0);
    return { ...player, weekKm: parseFloat(km.toFixed(1)) };
  });

  const sorted = [...weekKm].sort((a, b) => b.weekKm - a.weekKm);
  const hasRides = sorted.some(p => p.weekKm > 0);

  return (
    <div style={{ background: "linear-gradient(135deg, #0f1117 0%, #1a1d2e 100%)", border: "1px solid #2a2d3a", borderRadius: 16, padding: 20, marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h2 style={{ color: "#fff", fontSize: 16, margin: 0 }}>⚡ Diese Woche</h2>
        <span style={{ color: "#666", fontSize: 12 }}>Mo – heute</span>
      </div>
      {!hasRides ? (
        <p style={{ color: "#555", fontSize: 13, margin: 0, textAlign: "center", padding: "8px 0" }}>Noch keine Rides diese Woche 🛋️</p>
      ) : (
        <>
          {sorted.map((player, pi) => {
            const color = player.id === players[0].id ? P1_COLOR : P2_COLOR;
            const maxKm = Math.max(...weekKm.map(p => p.weekKm), 1);
            const barPct = (player.weekKm / maxKm) * 100;
            const isLeader = pi === 0;
            return (
              <div key={player.id} style={{ marginBottom: pi === 0 ? 12 : 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {isLeader && <span style={{ fontSize: 14 }}>🔥</span>}
                    {player.profile && <img src={player.profile} alt="" style={{ width: 24, height: 24, borderRadius: "50%", border: `1.5px solid ${color}` }} />}
                    <span style={{ color: "#fff", fontSize: 13, fontWeight: 700 }}>{player.name}</span>
                  </div>
                  <span style={{ color, fontSize: 14, fontWeight: 800, fontFamily: "monospace" }}>{player.weekKm} km</span>
                </div>
                <div style={{ height: 6, background: "#1e2235", borderRadius: 3 }}>
                  <div style={{ height: "100%", width: `${barPct}%`, background: color, borderRadius: 3, opacity: isLeader ? 1 : 0.5 }} />
                </div>
              </div>
            );
          })}
          {sorted[0].weekKm > sorted[1].weekKm && (
            <p style={{ color: "#666", fontSize: 12, margin: "10px 0 0", textAlign: "center" }}>
              <strong style={{ color: sorted[0].id === players[0].id ? P1_COLOR : P2_COLOR }}>{sorted[0].name}</strong> führt diese Woche um {(sorted[0].weekKm - sorted[1].weekKm).toFixed(1)} km
            </p>
          )}
        </>
      )}
    </div>
  );
}

function getPrevYearCumulative(currentPlayers, prevPlayers, year) {
  if (!prevPlayers) return [];
  return currentPlayers.map((player, pi) => {
    const prev = prevPlayers.find(p => p.id === player.id);
    if (!prev) return null;
    const color = pi === 0 ? P1_COLOR : P2_COLOR;
    // Align prev year dates to current year for overlay
    const currentMap = Object.fromEntries(player.cumulative.map(d => [d.date.substring(5), d.km]));
    const prevMap = Object.fromEntries(prev.cumulative.map(d => [d.date.substring(5), d.km]));
    const allKeys = [...new Set([...Object.keys(currentMap), ...Object.keys(prevMap)])].sort();
    return { player, prev, color, allKeys, currentMap, prevMap };
  }).filter(Boolean);
}

export default function App() {
  const [data, setData] = useState(null);
  const [prevData, setPrevData] = useState(null);
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("cumulative");
  const [year, setYear] = useState(CURRENT_YEAR);

  const params = new URLSearchParams(window.location.search);
  const justConnected = params.get("connected");
  const connectedName = params.get("name");
  const connectError = params.get("error");

  useEffect(() => {
    if (justConnected || connectError) window.history.replaceState({}, "", "/");
    loadData();
  }, []);

  useEffect(() => {
    if (status?.ready) loadData();
  }, [year]);

  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      const [statusRes, actRes, prevActRes] = await Promise.all([
        fetch("/api/status"),
        fetch(`/api/activities?year=${year}`),
        fetch(`/api/activities?year=${year - 1}`),
      ]);
      const statusData = await statusRes.json();
      const actData = await actRes.json();
      const prevActData = await prevActRes.json();
      setStatus(statusData);
      if (actData.status === "ready") setData(actData);
      if (prevActData.status === "ready") setPrevData(prevActData);
      else setPrevData(null);
    } catch (e) {
      setError(e.message);
    }
    setLoading(false);
  }

  function handleConnect() {
    const clientId = import.meta.env.VITE_STRAVA_CLIENT_ID;
    const redirectUri = window.location.origin + "/api/auth";
    window.location.href =
      `https://www.strava.com/oauth/authorize?client_id=${clientId}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&response_type=code&scope=activity:read_all&approval_prompt=force`;
  }

  function getMergedCumulative() {
    if (!data) return [];
    const p1 = data.players[0];
    const p2 = data.players[1];
    const p1Map = Object.fromEntries(p1.cumulative.map((d) => [d.date, d.km]));
    const p2Map = Object.fromEntries(p2.cumulative.map((d) => [d.date, d.km]));
    const allDates = [...new Set([...p1.cumulative.map(d => d.date), ...p2.cumulative.map(d => d.date)])].sort();
    return allDates.map((date, i) => ({
      date: i % 14 === 0 ? date.substring(5) : "",
      fullDate: date,
      [p1.name]: p1Map[date] ?? null,
      [p2.name]: p2Map[date] ?? null,
      "Ziel-Pace": getPaceKmForDate(date, year),
    }));
  }

  function getMergedMonthly() {
    if (!data) return [];
    const p1 = data.players[0];
    const p2 = data.players[1];
    const allMonths = [...new Set([
      ...data.players.flatMap((p) => p.monthly.map((d) => d.month)),
      ...Object.keys(data.snapshots || {}),
    ])].sort();
    return allMonths.map((month) => {
      const { kms, closed } = monthKms(month, data.players, data.snapshots);
      const [p1km, p2km] = kms;
      const winner = closed ? (p1km > p2km ? p1.name : p2km > p1km ? p2.name : null) : null;
      return { month: getMonthName(month), [p1.name]: p1km, [p2.name]: p2km, winner, p1Name: p1.name, p2Name: p2.name };
    });
  }

  function MonthWinnerLabel(props) {
    const { x, width, value, index, monthData, playerName } = props;
    if (!monthData || !monthData[index]) return null;
    const row = monthData[index];
    if (row.winner !== playerName) return null;
    const otherKm = playerName === row.p1Name ? row[row.p2Name] : row[row.p1Name];
    if (value < otherKm) return null;
    return <text x={x + width / 2} y={props.y - 8} textAnchor="middle" fontSize={14}>👑</text>;
  }

  const s = {
    app: { minHeight: "100vh", background: "#080a10", color: "#fff", fontFamily: "'Space Grotesk', sans-serif", paddingBottom: 40 },
    container: { padding: "0 16px", maxWidth: 480, margin: "0 auto" },
    card: { background: "linear-gradient(135deg, #0f1117 0%, #1a1d2e 100%)", border: "1px solid #2a2d3a", borderRadius: 16, padding: 20, marginBottom: 16 },
    cardTitle: { fontSize: 15, fontWeight: 700, color: "#fff", marginBottom: 14 },
    tab: (active) => ({ flex: 1, padding: "10px 0", borderRadius: 10, border: "none", background: active ? "#1e2235" : "transparent", color: active ? "#fff" : "#888", fontWeight: active ? 700 : 400, fontSize: 13, cursor: "pointer" }),
  };

  const monthlyData = data ? getMergedMonthly() : [];
  // Fahrten, die nach Monatsende synchronisiert wurden: zählen fürs Jahr, nicht für die Krone
  const lateChanges = data
    ? Object.keys(data.snapshots || {}).sort().flatMap((month) => {
        const { kms, live } = monthKms(month, data.players, data.snapshots);
        return data.players
          .map((p, i) => ({ month, name: p.name.split(" ")[0], diff: live[i] - kms[i] }))
          .filter((c) => Math.abs(c.diff) >= 0.1);
      })
    : [];
  const availableYears = Array.from({ length: CURRENT_YEAR - 2023 }, (_, i) => 2024 + i);

  return (
    <div style={s.app}>
      <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;600;700;800&display=swap" rel="stylesheet" />

      <div style={{ padding: "20px 20px 0", background: "linear-gradient(180deg, #0f1117 0%, transparent 100%)" }}>
        <div style={{ ...s.container, paddingTop: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <div>
              <h1 style={{ fontSize: 26, fontWeight: 800, margin: "0 0 4px", background: `linear-gradient(90deg, ${P1_COLOR}, ${P2_COLOR})`, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>
                🚴 Duel
              </h1>
              <p style={{ color: "#888", fontSize: 13, margin: 0 }}>Jahreswettbewerb</p>
            </div>
            {/* Year switcher */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
              <button
                onClick={() => setYear(y => Math.max(2024, y - 1))}
                disabled={year <= 2024}
                style={{ background: "none", border: "1px solid #2a2d3a", color: year <= 2024 ? "#333" : "#888", borderRadius: 8, width: 28, height: 28, cursor: year <= 2024 ? "default" : "pointer", fontSize: 14, display: "flex", alignItems: "center", justifyContent: "center" }}>
                ‹
              </button>
              <span style={{ color: "#fff", fontWeight: 700, fontSize: 16, minWidth: 40, textAlign: "center" }}>{year}</span>
              <button
                onClick={() => setYear(y => Math.min(CURRENT_YEAR, y + 1))}
                disabled={year >= CURRENT_YEAR}
                style={{ background: "none", border: "1px solid #2a2d3a", color: year >= CURRENT_YEAR ? "#333" : "#888", borderRadius: 8, width: 28, height: 28, cursor: year >= CURRENT_YEAR ? "default" : "pointer", fontSize: 14, display: "flex", alignItems: "center", justifyContent: "center" }}>
                ›
              </button>
            </div>
          </div>
        </div>
      </div>

      <div style={s.container}>
        {justConnected && (
          <div style={{ ...s.card, borderColor: "#4ECDC440", background: "#4ECDC410", marginTop: 20 }}>
            <p style={{ margin: 0, color: "#4ECDC4" }}>✅ <strong>{connectedName}</strong> ist jetzt verbunden!</p>
          </div>
        )}
        {connectError && (
          <div style={{ ...s.card, borderColor: "#ff4444", background: "#ff444410", marginTop: 20 }}>
            <p style={{ margin: 0, color: "#ff6666" }}>❌ Fehler beim Verbinden.</p>
          </div>
        )}
        {error && (
          <div style={{ ...s.card, borderColor: "#ff4444", background: "#ff444410", marginTop: 20 }}>
            <p style={{ margin: 0, color: "#ff6666" }}>Fehler: {error}</p>
          </div>
        )}

        {loading ? (
          <div style={{ textAlign: "center", padding: "80px 0", color: "#888" }}>
            <div style={{ fontSize: 40, marginBottom: 16 }}>⏳</div>
            <p>Lade Daten von Strava...</p>
          </div>
        ) : !status?.ready ? (
          <div style={{ paddingTop: 32 }}>
            <div style={s.card}>
              <h2 style={{ fontSize: 18, fontWeight: 700, color: "#fff", marginBottom: 8 }}>Verbinde dein Strava</h2>
              <p style={{ color: "#888", fontSize: 14, marginBottom: 20, lineHeight: 1.6 }}>
                Beide Fahrer müssen ihre Strava-Accounts verbinden.
                {status?.connectedCount === 1 && <span> <strong style={{ color: P2_COLOR }}>1/2 verbunden</strong> — noch eine Person fehlt.</span>}
              </p>
              {status?.players?.map((p) => (
                <div key={p.slot} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", borderBottom: "1px solid #2a2d3a", marginBottom: 8 }}>
                  {p.profile && <img src={p.profile} alt="" style={{ width: 32, height: 32, borderRadius: "50%" }} />}
                  <span style={{ color: "#fff" }}>{p.name}</span>
                  <span style={{ padding: "2px 8px", borderRadius: 20, background: "#4ECDC420", color: "#4ECDC4", fontSize: 12, fontWeight: 600 }}>✓ Verbunden</span>
                </div>
              ))}
              <button style={{ width: "100%", padding: 16, borderRadius: 12, border: "none", background: `linear-gradient(90deg, ${P1_COLOR}, #ff8c42)`, color: "#fff", fontWeight: 700, fontSize: 16, cursor: "pointer", marginTop: 8 }} onClick={handleConnect}>
                Mit Strava verbinden →
              </button>
              <p style={{ color: "#666", fontSize: 12, textAlign: "center", marginTop: 10 }}>Schick den Link auch deinem Kumpel – er muss dasselbe tun.</p>
            </div>
          </div>
        ) : data ? (
          <>
            <div style={{ marginTop: 24 }}>
              <LeaderboardCard players={data.players} prevPlayers={prevData?.players} snapshots={data.snapshots} />
              {year === CURRENT_YEAR && <WeekCard players={data.players} />}
              <GoalCard players={data.players} year={year} />
            </div>

            <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
              <button style={s.tab(tab === "cumulative")} onClick={() => setTab("cumulative")}>📈 Verlauf</button>
              <button style={s.tab(tab === "monthly")} onClick={() => setTab("monthly")}>📊 Monate</button>
              <button style={s.tab(tab === "prevyear")} onClick={() => setTab("prevyear")}>🔄 Vorjahr</button>
            </div>

            {tab === "cumulative" && (
              <div style={s.card}>
                <p style={s.cardTitle}>Kumulative km – {year}</p>
                <p style={{ color: "#666", fontSize: 12, marginBottom: 16, marginTop: -8 }}>Gestrichelt = Pace für {goalForYear(year).toLocaleString()} km</p>
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={getMergedCumulative()}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e2235" />
                    <XAxis dataKey="date" tick={{ fill: "#666", fontSize: 11 }} />
                    <YAxis tick={{ fill: "#666", fontSize: 11 }} width={42} tickFormatter={formatKm} />
                    <Tooltip content={<CustomTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 12, color: "#888" }} />
                    <Line type="monotone" dataKey="Ziel-Pace" stroke="#555" strokeWidth={1.5} dot={false} strokeDasharray="5 3" connectNulls />
                    <Line type="monotone" dataKey={data.players[0].name} stroke={P1_COLOR} strokeWidth={2.5} dot={false} connectNulls />
                    <Line type="monotone" dataKey={data.players[1].name} stroke={P2_COLOR} strokeWidth={2.5} dot={false} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}

            {tab === "monthly" && (
              <div style={s.card}>
                <p style={s.cardTitle}>Monatliche km – {year}</p>
                <p style={{ color: "#666", fontSize: 12, marginBottom: 16, marginTop: -8 }}>👑 = Monatssieger · Stand um Mitternacht eingefroren</p>
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={monthlyData} margin={{ top: 20, right: 0, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e2235" />
                    <XAxis dataKey="month" tick={{ fill: "#666", fontSize: 11 }} />
                    <YAxis tick={{ fill: "#666", fontSize: 11 }} width={42} tickFormatter={formatKm} />
                    <Tooltip content={<CustomTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 12, color: "#888" }} />
                    <Bar dataKey={data.players[0].name} fill={P1_COLOR} radius={[4, 4, 0, 0]}
                      label={<MonthWinnerLabel monthData={monthlyData} playerName={data.players[0].name} />} />
                    <Bar dataKey={data.players[1].name} fill={P2_COLOR} radius={[4, 4, 0, 0]}
                      label={<MonthWinnerLabel monthData={monthlyData} playerName={data.players[1].name} />} />
                  </BarChart>
                </ResponsiveContainer>
                {lateChanges.length > 0 && (
                  <p style={{ color: "#666", fontSize: 11, marginTop: 12, marginBottom: 0, lineHeight: 1.5 }}>
                    ℹ️ Nach Monatsende geändert (zählt fürs Jahr, nicht für die Krone):{" "}
                    {lateChanges.map((c) => `${c.name} ${c.diff > 0 ? "+" : "−"}${Math.abs(c.diff).toFixed(0)} km (${getMonthName(c.month)})`).join(", ")}
                  </p>
                )}
              </div>
            )}

            {tab === "prevyear" && (
              <div style={s.card}>
                <p style={s.cardTitle}>Ich vs. Vorjahr – {year} vs. {year - 1}</p>
                <p style={{ color: "#666", fontSize: 12, marginBottom: 16, marginTop: -8 }}>
                  Durchgezogen = {year}, gestrichelt = {year - 1}
                </p>
                {!prevData ? (
                  <p style={{ color: "#555", fontSize: 13, textAlign: "center", padding: "20px 0" }}>
                    Keine Vorjahresdaten verfügbar
                  </p>
                ) : (
                  data.players.map((player, pi) => {
                    const color = pi === 0 ? P1_COLOR : P2_COLOR;
                    const prev = prevData.players.find(p => p.id === player.id);
                    if (!prev) return null;
                    const currentMap = Object.fromEntries(player.cumulative.map(d => [d.date.substring(5), d.km]));
                    const prevMap = Object.fromEntries(prev.cumulative.map(d => [d.date.substring(5), d.km]));
                    const allKeys = [...new Set([...Object.keys(currentMap), ...Object.keys(prevMap)])].sort();
                    const chartData = allKeys.map((key, i) => ({
                      date: i % 14 === 0 ? key : "",
                      [`${year}`]: currentMap[key] ?? null,
                      [`${year - 1}`]: prevMap[key] ?? null,
                    }));
                    const todayMMDD = new Date().toISOString().split("T")[0].substring(5);
                    const prevAtSameDay = [...prev.cumulative].filter(d => d.date.substring(5) <= todayMMDD).pop();
                    const prevKmAtSameDay = prevAtSameDay?.km ?? prev.totalKm;
                    const diff = player.totalKm - prevKmAtSameDay;
                    const isAhead = diff >= 0;
                    return (
                      <div key={player.id} style={{ marginBottom: pi === 0 ? 24 : 0 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            {player.profile && <img src={player.profile} alt="" style={{ width: 28, height: 28, borderRadius: "50%", border: `2px solid ${color}` }} />}
                            <span style={{ color: "#fff", fontWeight: 700, fontSize: 14 }}>{player.name}</span>
                          </div>
                          <span style={{ fontSize: 12, color: isAhead ? "#4ECDC4" : "#ff6b6b", fontWeight: 700 }}>
                            {isAhead ? "▲" : "▼"} {Math.abs(diff).toFixed(0)} km vs. Vorjahr
                          </span>
                        </div>
                        <ResponsiveContainer width="100%" height={180}>
                          <LineChart data={chartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#1e2235" />
                            <XAxis dataKey="date" tick={{ fill: "#666", fontSize: 10 }} />
                            <YAxis tick={{ fill: "#666", fontSize: 10 }} width={38} tickFormatter={formatKm} />
                            <Tooltip content={<CustomTooltip />} />
                            <Legend wrapperStyle={{ fontSize: 11, color: "#888" }} />
                            <Line type="monotone" dataKey={`${year}`} stroke={color} strokeWidth={2.5} dot={false} connectNulls />
                            <Line type="monotone" dataKey={`${year - 1}`} stroke={color} strokeWidth={1.5} dot={false} strokeDasharray="5 3" connectNulls opacity={0.5} />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            <div style={s.card}>
              <p style={s.cardTitle}>Letzte Aktivitäten</p>
              {data.players.map((player, pi) => {
                const color = pi === 0 ? P1_COLOR : P2_COLOR;
                const lastRides = [...player.activities].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
                return (
                  <div key={String(player.id)} style={{ marginBottom: 16 }}>
                    <p style={{ color, fontSize: 13, fontWeight: 700, marginBottom: 8 }}>{player.name}</p>
                    {lastRides.map((r, i) => (
                      <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #1e2235", fontSize: 13 }}>
                        <span style={{ color: "#aaa" }}>{r.date.substring(5)} – {r.name}</span>
                        <span style={{ color: "#fff", fontWeight: 600 }}>{r.km} km</span>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>

            <button style={{ width: "100%", padding: 16, borderRadius: 12, border: "none", background: "#1e2235", color: "#fff", fontWeight: 700, fontSize: 15, cursor: "pointer" }} onClick={loadData}>
              🔄 Aktualisieren
            </button>
          </>
        ) : (
          <div style={{ textAlign: "center", padding: "60px 0", color: "#888" }}>
            <p>Keine Daten verfügbar.</p>
          </div>
        )}
      </div>
    </div>
  );
}
