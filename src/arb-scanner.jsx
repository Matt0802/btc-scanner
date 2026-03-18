import { useState, useEffect, useCallback, useRef } from "react";

// ─── Arbitrage Math Engine ───────────────────────────────────────────────────
function decimalToImplied(decimal) {
  return decimal > 0 ? (1 / decimal) * 100 : 0;
}

function findArbitrageOpportunities(events) {
  const opportunities = [];

  for (const event of events) {
    if (!event.bookmakers || event.bookmakers.length < 2) continue;

    for (const market of ["h2h", "spreads", "totals"]) {
      // Collect best odds for each outcome across all bookmakers
      const outcomeMap = {};

      for (const bm of event.bookmakers) {
        const mkt = bm.markets.find(m => m.key === market);
        if (!mkt) continue;

        for (const outcome of mkt.outcomes) {
          const key = `${outcome.name}${outcome.point != null ? `_${outcome.point}` : ""}`;
          if (!outcomeMap[key] || outcome.price > outcomeMap[key].price) {
            outcomeMap[key] = {
              name: outcome.name,
              point: outcome.point,
              price: outcome.price,
              bookmaker: bm.title,
              bookmakerKey: bm.key,
              lastUpdate: bm.last_update
            };
          }
        }
      }

      const outcomes = Object.values(outcomeMap);

      // Need exactly 2 outcomes for h2h (or 2-way), or handle 3-way
      if (outcomes.length < 2) continue;

      // Check for 2-way arb
      if (outcomes.length === 2) {
        const impliedTotal = (1 / outcomes[0].price) + (1 / outcomes[1].price);
        if (impliedTotal < 1) {
          const margin = (1 - impliedTotal) * 100;
          const totalStake = 100;
          const stakes = outcomes.map(o => (totalStake * (1 / o.price)) / impliedTotal);
          const payouts = outcomes.map((o, i) => stakes[i] * o.price);
          const guaranteedProfit = Math.min(...payouts) - totalStake;

          opportunities.push({
            event,
            market: market === "h2h" ? "Moneyline" : market === "spreads" ? "Spread" : "Totals",
            outcomes,
            impliedTotal: impliedTotal * 100,
            margin,
            stakes,
            payouts,
            guaranteedProfit,
            roi: (guaranteedProfit / totalStake) * 100,
            timestamp: new Date()
          });
        }
      }

      // 3-way arb (e.g., soccer with draw)
      if (outcomes.length === 3) {
        const impliedTotal = outcomes.reduce((sum, o) => sum + (1 / o.price), 0);
        if (impliedTotal < 1) {
          const margin = (1 - impliedTotal) * 100;
          const totalStake = 100;
          const stakes = outcomes.map(o => (totalStake * (1 / o.price)) / impliedTotal);
          const payouts = outcomes.map((o, i) => stakes[i] * o.price);
          const guaranteedProfit = Math.min(...payouts) - totalStake;

          opportunities.push({
            event,
            market: "Moneyline (3-way)",
            outcomes,
            impliedTotal: impliedTotal * 100,
            margin,
            stakes,
            payouts,
            guaranteedProfit,
            roi: (guaranteedProfit / totalStake) * 100,
            timestamp: new Date()
          });
        }
      }
    }
  }

  return opportunities.sort((a, b) => b.roi - a.roi);
}

// Find near-arbs (close to profitable, worth watching)
function findNearArbs(events, threshold = 103) {
  const nearArbs = [];

  for (const event of events) {
    if (!event.bookmakers || event.bookmakers.length < 2) continue;

    for (const market of ["h2h", "spreads", "totals"]) {
      const outcomeMap = {};
      for (const bm of event.bookmakers) {
        const mkt = bm.markets.find(m => m.key === market);
        if (!mkt) continue;
        for (const outcome of mkt.outcomes) {
          const key = `${outcome.name}${outcome.point != null ? `_${outcome.point}` : ""}`;
          if (!outcomeMap[key] || outcome.price > outcomeMap[key].price) {
            outcomeMap[key] = { name: outcome.name, point: outcome.point, price: outcome.price, bookmaker: bm.title };
          }
        }
      }
      const outcomes = Object.values(outcomeMap);
      if (outcomes.length < 2) continue;

      const impliedTotal = outcomes.reduce((sum, o) => sum + (1 / o.price), 0) * 100;
      if (impliedTotal >= 100 && impliedTotal < threshold) {
        nearArbs.push({
          event,
          market: market === "h2h" ? "Moneyline" : market === "spreads" ? "Spread" : "Totals",
          outcomes,
          impliedTotal,
          gap: impliedTotal - 100
        });
      }
    }
  }

  return nearArbs.sort((a, b) => a.impliedTotal - b.impliedTotal);
}

// ─── Odds Comparison Table Generator ─────────────────────────────────────────
function buildOddsComparison(event) {
  if (!event.bookmakers) return [];
  const rows = [];
  const market = event.bookmakers[0]?.markets?.find(m => m.key === "h2h");
  if (!market) return [];

  const outcomeNames = market.outcomes.map(o => o.name);

  for (const bm of event.bookmakers) {
    const mkt = bm.markets.find(m => m.key === "h2h");
    if (!mkt) continue;
    const row = { bookmaker: bm.title };
    for (const o of mkt.outcomes) {
      row[o.name] = o.price;
    }
    rows.push(row);
  }

  return { rows, outcomeNames };
}

// ─── Sports Config ───────────────────────────────────────────────────────────
const GROUP_ICONS = {
  "Aussie Rules": "🏉", "Rugby League": "🏉", "Rugby Union": "🏉",
  "Cricket": "🏏", "Soccer": "⚽", "Basketball": "🏀",
  "American Football": "🏈", "Ice Hockey": "🏒", "Baseball": "⚾",
  "Mixed Martial Arts": "🥊", "Boxing": "🥊", "Tennis": "🎾",
  "Golf": "⛳", "Lacrosse": "🥍", "Handball": "🤾", "Politics": "🏛️",
};

// Priority order for Australian users — Aussie sports first
const GROUP_PRIORITY = [
  "Aussie Rules", "Rugby League", "Rugby Union", "Cricket",
  "Soccer", "Basketball", "American Football", "Baseball",
  "Ice Hockey", "Mixed Martial Arts", "Boxing", "Tennis",
  "Golf", "Lacrosse", "Handball", "Politics"
];

// AU-relevant sport keys get boosted to the top within their group
const AU_PRIORITY_KEYS = [
  "aussierules_afl", "rugbyleague_nrl", "rugbyleague_nrl_state_of_origin",
  "cricket_big_bash", "cricket_test_match", "cricket_odi", "cricket_international_t20",
  "cricket_ipl", "cricket_icc_world_cup", "cricket_icc_trophy", "cricket_t20_world_cup",
  "cricket_psl", "cricket_caribbean_premier_league", "cricket_the_hundred", "cricket_t20_blast",
  "cricket_asia_cup", "cricket_icc_world_cup_womens",
  "soccer_australia_aleague", "basketball_nbl",
];

function sortSports(sports) {
  return sports.sort((a, b) => {
    const gA = GROUP_PRIORITY.indexOf(a.group);
    const gB = GROUP_PRIORITY.indexOf(b.group);
    const groupA = gA >= 0 ? gA : 99;
    const groupB = gB >= 0 ? gB : 99;
    if (groupA !== groupB) return groupA - groupB;
    const auA = AU_PRIORITY_KEYS.includes(a.key) ? 0 : 1;
    const auB = AU_PRIORITY_KEYS.includes(b.key) ? 0 : 1;
    if (auA !== auB) return auA - auB;
    return a.title.localeCompare(b.title);
  });
}

// Fallback list if API sports fetch fails
const FALLBACK_SPORTS = [
  { key: "upcoming", title: "All Upcoming", group: "Featured", active: true },
  { key: "aussierules_afl", title: "AFL", group: "Aussie Rules", active: true },
  { key: "rugbyleague_nrl", title: "NRL", group: "Rugby League", active: true },
  { key: "rugbyleague_nrl_state_of_origin", title: "NRL State of Origin", group: "Rugby League", active: true },
  { key: "rugbyunion_six_nations", title: "Six Nations", group: "Rugby Union", active: true },
  { key: "cricket_big_bash", title: "Big Bash", group: "Cricket", active: true },
  { key: "cricket_test_match", title: "Test Matches", group: "Cricket", active: true },
  { key: "cricket_odi", title: "ODI", group: "Cricket", active: true },
  { key: "cricket_international_t20", title: "T20 International", group: "Cricket", active: true },
  { key: "cricket_ipl", title: "IPL", group: "Cricket", active: true },
  { key: "cricket_icc_world_cup", title: "ICC World Cup", group: "Cricket", active: true },
  { key: "cricket_icc_trophy", title: "ICC Champions Trophy", group: "Cricket", active: true },
  { key: "cricket_t20_world_cup", title: "T20 World Cup", group: "Cricket", active: true },
  { key: "cricket_psl", title: "PSL", group: "Cricket", active: true },
  { key: "cricket_caribbean_premier_league", title: "Caribbean PL", group: "Cricket", active: true },
  { key: "cricket_the_hundred", title: "The Hundred", group: "Cricket", active: true },
  { key: "cricket_t20_blast", title: "T20 Blast", group: "Cricket", active: true },
  { key: "cricket_asia_cup", title: "Asia Cup", group: "Cricket", active: true },
  { key: "cricket_icc_world_cup_womens", title: "ICC Women's WC", group: "Cricket", active: true },
  { key: "soccer_australia_aleague", title: "A-League", group: "Soccer", active: true },
  { key: "soccer_epl", title: "EPL", group: "Soccer", active: true },
  { key: "soccer_spain_la_liga", title: "La Liga", group: "Soccer", active: true },
  { key: "soccer_germany_bundesliga", title: "Bundesliga", group: "Soccer", active: true },
  { key: "soccer_italy_serie_a", title: "Serie A", group: "Soccer", active: true },
  { key: "soccer_france_ligue_one", title: "Ligue 1", group: "Soccer", active: true },
  { key: "soccer_uefa_champs_league", title: "UCL", group: "Soccer", active: true },
  { key: "soccer_uefa_europa_league", title: "Europa League", group: "Soccer", active: true },
  { key: "soccer_uefa_europa_conference_league", title: "Conference League", group: "Soccer", active: true },
  { key: "soccer_efl_champ", title: "Championship", group: "Soccer", active: true },
  { key: "soccer_fa_cup", title: "FA Cup", group: "Soccer", active: true },
  { key: "soccer_usa_mls", title: "MLS", group: "Soccer", active: true },
  { key: "soccer_brazil_campeonato", title: "Brasileirão", group: "Soccer", active: true },
  { key: "soccer_netherlands_eredivisie", title: "Eredivisie", group: "Soccer", active: true },
  { key: "soccer_portugal_primeira_liga", title: "Primeira Liga", group: "Soccer", active: true },
  { key: "soccer_spl", title: "Scottish PL", group: "Soccer", active: true },
  { key: "soccer_turkey_super_league", title: "Turkey Super", group: "Soccer", active: true },
  { key: "soccer_mexico_ligamx", title: "Liga MX", group: "Soccer", active: true },
  { key: "soccer_argentina_primera_division", title: "Argentina Primera", group: "Soccer", active: true },
  { key: "soccer_japan_j_league", title: "J League", group: "Soccer", active: true },
  { key: "soccer_korea_kleague1", title: "K League", group: "Soccer", active: true },
  { key: "soccer_denmark_superliga", title: "Denmark Superliga", group: "Soccer", active: true },
  { key: "soccer_belgium_first_div", title: "Belgium First", group: "Soccer", active: true },
  { key: "soccer_switzerland_superleague", title: "Swiss Super", group: "Soccer", active: true },
  { key: "soccer_sweden_allsvenskan", title: "Allsvenskan", group: "Soccer", active: true },
  { key: "soccer_norway_eliteserien", title: "Eliteserien", group: "Soccer", active: true },
  { key: "soccer_poland_ekstraklasa", title: "Ekstraklasa", group: "Soccer", active: true },
  { key: "soccer_greece_super_league", title: "Greece Super", group: "Soccer", active: true },
  { key: "soccer_austria_bundesliga", title: "Austrian BL", group: "Soccer", active: true },
  { key: "soccer_chile_campeonato", title: "Chile Primera", group: "Soccer", active: true },
  { key: "soccer_china_superleague", title: "China Super", group: "Soccer", active: true },
  { key: "soccer_finland_veikkausliiga", title: "Veikkausliiga", group: "Soccer", active: true },
  { key: "soccer_league_of_ireland", title: "League of Ireland", group: "Soccer", active: true },
  { key: "soccer_russia_premier_league", title: "Russia PL", group: "Soccer", active: true },
  { key: "soccer_spain_segunda_division", title: "La Liga 2", group: "Soccer", active: true },
  { key: "soccer_germany_bundesliga2", title: "Bundesliga 2", group: "Soccer", active: true },
  { key: "soccer_germany_liga3", title: "3. Liga", group: "Soccer", active: true },
  { key: "soccer_italy_serie_b", title: "Serie B", group: "Soccer", active: true },
  { key: "soccer_france_ligue_two", title: "Ligue 2", group: "Soccer", active: true },
  { key: "soccer_brazil_serie_b", title: "Brasileirão B", group: "Soccer", active: true },
  { key: "soccer_england_league1", title: "League One", group: "Soccer", active: true },
  { key: "soccer_england_league2", title: "League Two", group: "Soccer", active: true },
  { key: "soccer_england_efl_cup", title: "EFL Cup", group: "Soccer", active: true },
  { key: "soccer_sweden_superettan", title: "Superettan", group: "Soccer", active: true },
  { key: "soccer_uefa_nations_league", title: "Nations League", group: "Soccer", active: true },
  { key: "soccer_conmebol_copa_libertadores", title: "Copa Libertadores", group: "Soccer", active: true },
  { key: "soccer_conmebol_copa_sudamericana", title: "Copa Sudamericana", group: "Soccer", active: true },
  { key: "soccer_fifa_world_cup", title: "FIFA World Cup", group: "Soccer", active: true },
  { key: "soccer_fifa_club_world_cup", title: "Club World Cup", group: "Soccer", active: true },
  { key: "soccer_concacaf_leagues_cup", title: "Leagues Cup", group: "Soccer", active: true },
  { key: "basketball_nba", title: "NBA", group: "Basketball", active: true },
  { key: "basketball_nbl", title: "NBL (Australia)", group: "Basketball", active: true },
  { key: "basketball_wnba", title: "WNBA", group: "Basketball", active: true },
  { key: "basketball_ncaab", title: "NCAAB", group: "Basketball", active: true },
  { key: "basketball_wncaab", title: "WNCAAB", group: "Basketball", active: true },
  { key: "basketball_euroleague", title: "Euroleague", group: "Basketball", active: true },
  { key: "basketball_nba_championship_winner", title: "NBA Championship", group: "Basketball", active: true },
  { key: "americanfootball_nfl", title: "NFL", group: "American Football", active: true },
  { key: "americanfootball_ncaaf", title: "NCAAF", group: "American Football", active: true },
  { key: "americanfootball_cfl", title: "CFL", group: "American Football", active: true },
  { key: "americanfootball_ufl", title: "UFL", group: "American Football", active: true },
  { key: "americanfootball_nfl_super_bowl_winner", title: "Super Bowl Winner", group: "American Football", active: true },
  { key: "baseball_mlb", title: "MLB", group: "Baseball", active: true },
  { key: "baseball_mlb_preseason", title: "MLB Preseason", group: "Baseball", active: true },
  { key: "baseball_mlb_world_series_winner", title: "World Series Winner", group: "Baseball", active: true },
  { key: "baseball_ncaa", title: "NCAA Baseball", group: "Baseball", active: true },
  { key: "baseball_npb", title: "NPB (Japan)", group: "Baseball", active: true },
  { key: "baseball_kbo", title: "KBO (Korea)", group: "Baseball", active: true },
  { key: "baseball_milb", title: "Minor League", group: "Baseball", active: true },
  { key: "icehockey_nhl", title: "NHL", group: "Ice Hockey", active: true },
  { key: "icehockey_ahl", title: "AHL", group: "Ice Hockey", active: true },
  { key: "icehockey_nhl_championship_winner", title: "Stanley Cup Winner", group: "Ice Hockey", active: true },
  { key: "icehockey_sweden_hockey_league", title: "SHL", group: "Ice Hockey", active: true },
  { key: "icehockey_liiga", title: "Finnish Liiga", group: "Ice Hockey", active: true },
  { key: "mma_mixed_martial_arts", title: "UFC / MMA", group: "Mixed Martial Arts", active: true },
  { key: "boxing_boxing", title: "Boxing", group: "Boxing", active: true },
  { key: "tennis_atp_aus_open_singles", title: "ATP Aus Open", group: "Tennis", active: true },
  { key: "tennis_atp_french_open", title: "ATP French Open", group: "Tennis", active: true },
  { key: "tennis_atp_wimbledon", title: "ATP Wimbledon", group: "Tennis", active: true },
  { key: "tennis_atp_us_open", title: "ATP US Open", group: "Tennis", active: true },
  { key: "tennis_atp_indian_wells", title: "ATP Indian Wells", group: "Tennis", active: true },
  { key: "tennis_atp_miami_open", title: "ATP Miami", group: "Tennis", active: true },
  { key: "tennis_atp_monte_carlo_masters", title: "ATP Monte Carlo", group: "Tennis", active: true },
  { key: "tennis_atp_madrid_open", title: "ATP Madrid", group: "Tennis", active: true },
  { key: "tennis_atp_italian_open", title: "ATP Italian Open", group: "Tennis", active: true },
  { key: "tennis_atp_canadian_open", title: "ATP Canadian", group: "Tennis", active: true },
  { key: "tennis_atp_cincinnati_open", title: "ATP Cincinnati", group: "Tennis", active: true },
  { key: "tennis_atp_shanghai_masters", title: "ATP Shanghai", group: "Tennis", active: true },
  { key: "tennis_atp_paris_masters", title: "ATP Paris", group: "Tennis", active: true },
  { key: "tennis_atp_china_open", title: "ATP China", group: "Tennis", active: true },
  { key: "tennis_atp_qatar_open", title: "ATP Qatar", group: "Tennis", active: true },
  { key: "tennis_atp_dubai", title: "ATP Dubai", group: "Tennis", active: true },
  { key: "tennis_wta_aus_open_singles", title: "WTA Aus Open", group: "Tennis", active: true },
  { key: "tennis_wta_french_open", title: "WTA French Open", group: "Tennis", active: true },
  { key: "tennis_wta_wimbledon", title: "WTA Wimbledon", group: "Tennis", active: true },
  { key: "tennis_wta_us_open", title: "WTA US Open", group: "Tennis", active: true },
  { key: "tennis_wta_indian_wells", title: "WTA Indian Wells", group: "Tennis", active: true },
  { key: "tennis_wta_miami_open", title: "WTA Miami", group: "Tennis", active: true },
  { key: "tennis_wta_madrid_open", title: "WTA Madrid", group: "Tennis", active: true },
  { key: "tennis_wta_italian_open", title: "WTA Italian", group: "Tennis", active: true },
  { key: "tennis_wta_canadian_open", title: "WTA Canadian", group: "Tennis", active: true },
  { key: "tennis_wta_cincinnati_open", title: "WTA Cincinnati", group: "Tennis", active: true },
  { key: "tennis_wta_china_open", title: "WTA China", group: "Tennis", active: true },
  { key: "tennis_wta_qatar_open", title: "WTA Qatar", group: "Tennis", active: true },
  { key: "tennis_wta_dubai", title: "WTA Dubai", group: "Tennis", active: true },
  { key: "tennis_wta_wuhan_open", title: "WTA Wuhan", group: "Tennis", active: true },
  { key: "golf_masters_tournament_winner", title: "Masters", group: "Golf", active: true },
  { key: "golf_pga_championship_winner", title: "PGA Championship", group: "Golf", active: true },
  { key: "golf_the_open_championship_winner", title: "The Open", group: "Golf", active: true },
  { key: "golf_us_open_winner", title: "US Open", group: "Golf", active: true },
  { key: "lacrosse_pll", title: "PLL", group: "Lacrosse", active: true },
  { key: "lacrosse_ncaa", title: "NCAA Lacrosse", group: "Lacrosse", active: true },
  { key: "handball_germany_bundesliga", title: "Handball BL", group: "Handball", active: true },
  { key: "politics_us_presidential_election_winner", title: "US Election", group: "Politics", active: true },
];

const BOOKMAKER_COLORS = {
  "Sportsbet": "#22d3ee", "TAB": "#f472b6", "Ladbrokes": "#ef4444",
  "Neds": "#fbbf24", "Betfair": "#facc15", "PointsBet": "#f87171",
  "Bet365": "#38bdf8", "Unibet": "#a78bfa", "BlueBet": "#3b82f6",
  "PlayUp": "#10b981", "TopSport": "#fb923c", "BetRight": "#4ade80",
  "Palmerbet": "#c084fc", "Dabble": "#34d399", "Betr": "#60a5fa",
  "Boombet": "#e879f9", "default": "#64748b"
};

function bmColor(name) {
  return BOOKMAKER_COLORS[name] || BOOKMAKER_COLORS.default;
}

// ─── Components ──────────────────────────────────────────────────────────────

function ArbCard({ arb, stakeBase, onExpand, expanded }) {
  const scaledStakes = arb.stakes.map(s => (s / 100) * stakeBase);
  const scaledPayouts = arb.payouts.map(p => (p / 100) * stakeBase);
  const scaledProfit = (arb.guaranteedProfit / 100) * stakeBase;

  return (
    <div style={{
      background: "linear-gradient(135deg, #0a1a0a, #0f2910)",
      border: `1px solid ${arb.roi > 3 ? "#00e676" : arb.roi > 1 ? "#66bb6a" : "#2e7d32"}55`,
      borderRadius: 14, padding: 20, marginBottom: 12, cursor: "pointer",
      position: "relative", overflow: "hidden", transition: "all 0.2s"
    }} onClick={onExpand}>
      {/* Profit badge */}
      <div style={{
        position: "absolute", top: 14, right: 14,
        background: "linear-gradient(135deg, #00e676, #00c853)", color: "#000",
        padding: "6px 14px", borderRadius: 20, fontSize: 14, fontWeight: 800,
        fontFamily: "'JetBrains Mono', monospace"
      }}>+{arb.roi.toFixed(2)}% ROI</div>

      <div style={{ fontSize: 10, color: "#66bb6a", letterSpacing: 2, marginBottom: 6 }}>
        {arb.market.toUpperCase()} ARBITRAGE
      </div>

      <div style={{ fontSize: 16, fontWeight: 700, color: "#e8f5e9", marginBottom: 4, fontFamily: "'JetBrains Mono', monospace", paddingRight: 110 }}>
        {arb.event.home_team} vs {arb.event.away_team}
      </div>

      <div style={{ fontSize: 11, color: "#4a7c4a", marginBottom: 14 }}>
        {arb.event.sport_title} · {new Date(arb.event.commence_time).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
      </div>

      {/* Outcome cards */}
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${arb.outcomes.length}, 1fr)`, gap: 10, marginBottom: 12 }}>
        {arb.outcomes.map((o, i) => (
          <div key={i} style={{
            background: "#071207", border: "1px solid #1b5e20", borderRadius: 10, padding: 12, textAlign: "center"
          }}>
            <div style={{ fontSize: 9, color: "#66bb6a", letterSpacing: 1, marginBottom: 4 }}>{o.name}{o.point != null ? ` (${o.point > 0 ? "+" : ""}${o.point})` : ""}</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: "#a5d6a7", fontFamily: "'JetBrains Mono', monospace" }}>{o.price.toFixed(2)}</div>
            <div style={{ fontSize: 10, color: bmColor(o.bookmaker), fontWeight: 600, marginTop: 4 }}>{o.bookmaker}</div>
            <div style={{ marginTop: 8, borderTop: "1px solid #1b5e20", paddingTop: 8 }}>
              <div style={{ fontSize: 9, color: "#4a7c4a" }}>STAKE</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#81c784", fontFamily: "'JetBrains Mono', monospace" }}>
                ${scaledStakes[i].toFixed(2)}
              </div>
              <div style={{ fontSize: 9, color: "#4a7c4a", marginTop: 4 }}>PAYOUT</div>
              <div style={{ fontSize: 12, color: "#a5d6a7", fontFamily: "'JetBrains Mono', monospace" }}>
                ${scaledPayouts[i].toFixed(2)}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, fontFamily: "'JetBrains Mono', monospace" }}>
        <span style={{ color: "#4a7c4a" }}>Total Implied: {arb.impliedTotal.toFixed(2)}%</span>
        <span style={{ color: "#00e676", fontWeight: 700 }}>Guaranteed Profit: ${scaledProfit.toFixed(2)}</span>
      </div>

      {/* Expanded detail */}
      {expanded && (
        <div style={{ marginTop: 16, borderTop: "1px solid #1b5e20", paddingTop: 16 }}>
          <div style={{ fontSize: 10, color: "#66bb6a", letterSpacing: 2, marginBottom: 10 }}>FULL ODDS COMPARISON</div>
          {(() => {
            const comp = buildOddsComparison(arb.event);
            if (!comp.rows) return null;
            return (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11, fontFamily: "'JetBrains Mono', monospace" }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: "left", padding: "6px 8px", color: "#4a7c4a", borderBottom: "1px solid #1b5e20" }}>Bookmaker</th>
                      {comp.outcomeNames.map(n => (
                        <th key={n} style={{ textAlign: "center", padding: "6px 8px", color: "#4a7c4a", borderBottom: "1px solid #1b5e20" }}>{n}</th>
                      ))}
                      <th style={{ textAlign: "center", padding: "6px 8px", color: "#4a7c4a", borderBottom: "1px solid #1b5e20" }}>Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comp.rows.map((row, i) => {
                      const impliedSum = comp.outcomeNames.reduce((s, n) => s + (row[n] ? 1 / row[n] : 0), 0) * 100;
                      return (
                        <tr key={i} style={{ borderBottom: "1px solid #0a1a0a" }}>
                          <td style={{ padding: "6px 8px", color: bmColor(row.bookmaker), fontWeight: 600 }}>{row.bookmaker}</td>
                          {comp.outcomeNames.map(n => {
                            const isBest = arb.outcomes.some(o => o.name === n && o.bookmaker === row.bookmaker);
                            return (
                              <td key={n} style={{
                                textAlign: "center", padding: "6px 8px",
                                color: isBest ? "#00e676" : "#a5d6a7",
                                fontWeight: isBest ? 800 : 400,
                                background: isBest ? "#00e67612" : "transparent"
                              }}>
                                {row[n]?.toFixed(2) ?? "—"}
                              </td>
                            );
                          })}
                          <td style={{ textAlign: "center", padding: "6px 8px", color: impliedSum < 100 ? "#00e676" : "#4a7c4a" }}>
                            {impliedSum.toFixed(1)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}

function NearArbCard({ arb }) {
  return (
    <div style={{
      background: "linear-gradient(135deg, #1a1500, #291f00)", border: "1px solid #5d4e0033",
      borderRadius: 10, padding: 14, marginBottom: 8
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, color: "#ffe082", fontFamily: "'JetBrains Mono', monospace" }}>
            {arb.event.home_team} vs {arb.event.away_team}
          </div>
          <div style={{ fontSize: 10, color: "#8d7c3a", marginTop: 2 }}>{arb.market} · {arb.event.sport_title}</div>
        </div>
        <div style={{
          background: "#ffab0022", color: "#ffab00", padding: "4px 10px", borderRadius: 12,
          fontSize: 11, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace"
        }}>{arb.impliedTotal.toFixed(1)}%</div>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        {arb.outcomes.map((o, i) => (
          <div key={i} style={{ fontSize: 10, color: "#ffe082", fontFamily: "'JetBrains Mono', monospace" }}>
            {o.name}: <span style={{ fontWeight: 700 }}>{o.price.toFixed(2)}</span>
            <span style={{ color: bmColor(o.bookmaker), fontSize: 9 }}> ({o.bookmaker})</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Main App ────────────────────────────────────────────────────────────────
export default function ArbitrageScanner() {
  const [apiKey, setApiKey] = useState(() => {
    try { return window.localStorage?.getItem("odds_api_key") || ""; } catch { return ""; }
  });
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [sport, setSport] = useState("upcoming");
  const [events, setEvents] = useState([]);
  const [arbs, setArbs] = useState([]);
  const [nearArbs, setNearArbs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [lastScan, setLastScan] = useState(null);
  const [stakeBase, setStakeBase] = useState(100);
  const [expandedArb, setExpandedArb] = useState(null);
  const [quotaUsed, setQuotaUsed] = useState(null);
  const [quotaRemaining, setQuotaRemaining] = useState(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [historicalArbs, setHistoricalArbs] = useState([]);
  const [availableSports, setAvailableSports] = useState([]);
  const [sportsLoading, setSportsLoading] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState({"Featured": true, "Aussie Rules": true, "Rugby League": true, "Cricket": true});
  const [sportSearch, setSportSearch] = useState("");
  const intervalRef = useRef(null);

  // Fetch all available sports from the API
  const fetchSports = useCallback(async () => {
    if (!apiKey) return;
    setSportsLoading(true);
    try {
      const res = await fetch(`https://api.the-odds-api.com/v4/sports/?apiKey=${apiKey}`);
      if (res.ok) {
        const data = await res.json();
        const active = data.filter(s => s.active);
        const sorted = sortSports(active);
        const withUpcoming = [{ key: "upcoming", title: "All Upcoming", group: "Featured", active: true }, ...sorted];
        setAvailableSports(withUpcoming);
      }
    } catch (e) { console.error("Sports fetch failed:", e); }
    setSportsLoading(false);
  }, [apiKey]);

  useEffect(() => {
    if (apiKey) fetchSports();
    else setAvailableSports(sortSports([...FALLBACK_SPORTS]));
  }, [apiKey, fetchSports]);

  // Use available sports or fallback
  const displaySports = availableSports.length > 0 ? availableSports : FALLBACK_SPORTS;
  const filteredSports = sportSearch
    ? displaySports.filter(s => s.title.toLowerCase().includes(sportSearch.toLowerCase()) || s.group.toLowerCase().includes(sportSearch.toLowerCase()))
    : displaySports;

  // Group sports
  const groupedSports = {};
  for (const s of filteredSports) {
    const g = s.group || "Other";
    if (!groupedSports[g]) groupedSports[g] = [];
    groupedSports[g].push(s);
  }

  const fetchOdds = useCallback(async () => {
    if (!apiKey) { setShowKeyInput(true); return; }
    setLoading(true);
    setError(null);

    try {
      const sportKey = sport === "upcoming" ? "upcoming" : sport;
      const endpoint = sport === "upcoming"
        ? `https://api.the-odds-api.com/v4/sports/upcoming/odds/?apiKey=${apiKey}&regions=au&markets=h2h,spreads,totals&oddsFormat=decimal&dateFormat=iso`
        : `https://api.the-odds-api.com/v4/sports/${sportKey}/odds/?apiKey=${apiKey}&regions=au&markets=h2h,spreads,totals&oddsFormat=decimal&dateFormat=iso`;

      const res = await fetch(endpoint);
      if (!res.ok) {
        if (res.status === 401) throw new Error("Invalid API key. Check your key at the-odds-api.com");
        if (res.status === 429) throw new Error("API rate limit exceeded. Wait a moment and try again.");
        throw new Error(`API error: ${res.status}`);
      }

      const remaining = res.headers.get("x-requests-remaining");
      const used = res.headers.get("x-requests-used");
      if (remaining) setQuotaRemaining(remaining);
      if (used) setQuotaUsed(used);

      const data = await res.json();
      setEvents(data);

      const foundArbs = findArbitrageOpportunities(data);
      setArbs(foundArbs);
      setNearArbs(findNearArbs(data, 102));

      if (foundArbs.length > 0) {
        setHistoricalArbs(prev => [
          ...prev.slice(-50),
          ...foundArbs.map(a => ({
            time: new Date(),
            roi: a.roi,
            event: `${a.event.home_team} vs ${a.event.away_team}`,
            market: a.market,
            sport: a.event.sport_title
          }))
        ]);
      }

      setLastScan(new Date());
      setScanCount(prev => prev + 1);
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  }, [apiKey, sport]);

  useEffect(() => {
    if (autoRefresh && apiKey) {
      intervalRef.current = setInterval(fetchOdds, 60000);
    }
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [autoRefresh, fetchOdds, apiKey]);

  const saveKey = (key) => {
    setApiKey(key);
    try { window.localStorage?.setItem("odds_api_key", key); } catch {}
    setShowKeyInput(false);
  };

  const totalEvents = events.length;
  const totalBookmakers = new Set(events.flatMap(e => (e.bookmakers || []).map(b => b.title))).size;

  return (
    <div style={{
      background: "#060a06", minHeight: "100vh", color: "#c9d6c9",
      fontFamily: "'JetBrains Mono', 'Fira Code', monospace", padding: "20px 24px"
    }}>
      <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700;800&display=swap" rel="stylesheet" />
      <style>{`@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } } @keyframes glow { 0%, 100% { box-shadow: 0 0 5px #00e67633; } 50% { box-shadow: 0 0 20px #00e67666; } }`}</style>

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20, flexWrap: "wrap", gap: 12 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 30, fontWeight: 800, background: "linear-gradient(135deg, #00e676, #69f0ae)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>⚡</span>
            <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: -0.5, color: "#e8f5e9" }}>ARBITRAGE SCANNER</h1>
          </div>
          <p style={{ margin: "4px 0 0 0", fontSize: 11, color: "#3a5c3a", letterSpacing: 1 }}>
            MULTI-SPORTSBOOK ODDS COMPARISON + ARB DETECTION — AUSTRALIAN BOOKS ONLY
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {quotaRemaining && (
            <span style={{ fontSize: 10, color: "#4a7c4a", background: "#0a1a0a", padding: "6px 12px", borderRadius: 6, border: "1px solid #1b5e20" }}>
              API Quota: {quotaRemaining} left
            </span>
          )}
          <button onClick={() => setShowKeyInput(!showKeyInput)} style={{
            background: "#0a1a0a", border: "1px solid #1b5e20", color: apiKey ? "#66bb6a" : "#ff6b6b",
            padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontSize: 10, fontWeight: 700,
            fontFamily: "'JetBrains Mono', monospace"
          }}>{apiKey ? "🔑 KEY SET" : "🔑 SET API KEY"}</button>
        </div>
      </div>

      {/* API Key Input */}
      {showKeyInput && (
        <div style={{
          background: "#0a1a0a", border: "1px solid #1b5e20", borderRadius: 12,
          padding: 20, marginBottom: 20
        }}>
          <div style={{ fontSize: 12, color: "#a5d6a7", marginBottom: 8, fontWeight: 600 }}>
            The Odds API Key
          </div>
          <div style={{ fontSize: 11, color: "#4a7c4a", marginBottom: 14, lineHeight: 1.7 }}>
            Get a free API key at <span style={{ color: "#69f0ae", fontWeight: 600 }}>the-odds-api.com</span> — the free tier gives you 500 requests/month which is plenty for scanning.
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              placeholder="Paste your API key here..."
              defaultValue={apiKey}
              id="apiKeyInput"
              style={{
                flex: 1, background: "#071207", border: "1px solid #1b5e20", borderRadius: 8,
                padding: "10px 14px", color: "#a5d6a7", fontSize: 13, fontFamily: "'JetBrains Mono', monospace",
                outline: "none"
              }}
            />
            <button onClick={() => {
              const input = document.getElementById("apiKeyInput");
              if (input?.value) saveKey(input.value.trim());
            }} style={{
              background: "linear-gradient(135deg, #00e676, #00c853)", border: "none", color: "#000",
              padding: "10px 20px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 800,
              fontFamily: "'JetBrains Mono', monospace"
            }}>SAVE</button>
          </div>
        </div>
      )}

      {/* Sport Selector — Grouped + Searchable */}
      <div style={{
        background: "linear-gradient(135deg, #071207, #0f1f0f)", border: "1px solid #1b5e20",
        borderRadius: 12, padding: 16, marginBottom: 16
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <div style={{ fontSize: 10, color: "#4a7c4a", letterSpacing: 2 }}>
            SELECT SPORT ({displaySports.length} available{sportsLoading ? " — loading..." : ""})
          </div>
          <input
            type="text" placeholder="Search sports..." value={sportSearch}
            onChange={e => setSportSearch(e.target.value)}
            style={{
              background: "#0a1a0a", border: "1px solid #1b5e20", borderRadius: 6,
              padding: "6px 12px", color: "#a5d6a7", fontSize: 11, width: 180,
              fontFamily: "'JetBrains Mono', monospace", outline: "none"
            }}
          />
        </div>
        {Object.entries(groupedSports).map(([group, sports]) => (
          <div key={group} style={{ marginBottom: 4 }}>
            <div
              onClick={() => setExpandedGroups(prev => ({ ...prev, [group]: !prev[group] }))}
              style={{
                display: "flex", alignItems: "center", gap: 6, padding: "6px 8px",
                cursor: "pointer", borderRadius: 6, fontSize: 11, fontWeight: 700,
                color: expandedGroups[group] ? "#69f0ae" : "#4a7c4a",
                background: expandedGroups[group] ? "#00c85308" : "transparent"
              }}
            >
              <span style={{ fontSize: 10, transition: "transform 0.2s", transform: expandedGroups[group] ? "rotate(90deg)" : "rotate(0)" }}>▶</span>
              <span>{GROUP_ICONS[group] || "📌"}</span>
              <span>{group}</span>
              <span style={{ fontSize: 9, color: "#3a5c3a", marginLeft: 4 }}>({sports.length})</span>
            </div>
            {expandedGroups[group] && (
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", padding: "4px 0 4px 24px" }}>
                {sports.map(s => (
                  <button key={s.key} onClick={() => setSport(s.key)} style={{
                    background: sport === s.key ? "#00c853" : "#0a1a0a",
                    border: `1px solid ${sport === s.key ? "#00c853" : "#1b5e2066"}`,
                    color: sport === s.key ? "#000" : "#66bb6a",
                    padding: "4px 10px", borderRadius: 6, cursor: "pointer",
                    fontSize: 10, fontWeight: sport === s.key ? 800 : 400,
                    fontFamily: "'JetBrains Mono', monospace", whiteSpace: "nowrap"
                  }}>{s.title}</button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Action Bar */}
      <div style={{
        display: "flex", gap: 10, marginBottom: 20, alignItems: "center", flexWrap: "wrap"
      }}>
        <button onClick={fetchOdds} disabled={loading || !apiKey} style={{
          background: loading ? "#1b5e20" : "linear-gradient(135deg, #00e676, #00c853)",
          border: "none", color: loading ? "#66bb6a" : "#000", padding: "12px 28px", borderRadius: 10,
          cursor: loading ? "not-allowed" : "pointer", fontSize: 13, fontWeight: 800,
          fontFamily: "'JetBrains Mono', monospace", letterSpacing: 1
        }}>{loading ? "⏳ SCANNING..." : "🔍 SCAN SELECTED"}</button>

        <button onClick={async () => {
          if (!apiKey || loading) return;
          setLoading(true); setError(null);
          let allEvents = [];
          const sportsToScan = displaySports.filter(s => s.key !== "upcoming" && s.active);
          let scanned = 0;
          for (const sp of sportsToScan) {
            try {
              const url = `https://api.the-odds-api.com/v4/sports/${sp.key}/odds/?apiKey=${apiKey}&regions=au&markets=h2h,spreads,totals&oddsFormat=decimal&dateFormat=iso`;
              const r = await fetch(url);
              if (r.ok) {
                const d = await r.json();
                allEvents = allEvents.concat(d);
                const rem = r.headers.get("x-requests-remaining");
                if (rem) setQuotaRemaining(rem);
              }
              scanned++;
            } catch {}
          }
          // Deduplicate by event id
          const seen = new Set();
          const unique = allEvents.filter(e => { if (seen.has(e.id)) return false; seen.add(e.id); return true; });
          setEvents(unique);
          setArbs(findArbitrageOpportunities(unique));
          setNearArbs(findNearArbs(unique, 102));
          setLastScan(new Date());
          setScanCount(prev => prev + 1);
          setLoading(false);
        }} disabled={loading || !apiKey} style={{
          background: loading ? "#1b5e20" : "linear-gradient(135deg, #ffab00, #ff8f00)",
          border: "none", color: loading ? "#66bb6a" : "#000", padding: "12px 20px", borderRadius: 10,
          cursor: loading ? "not-allowed" : "pointer", fontSize: 12, fontWeight: 800,
          fontFamily: "'JetBrains Mono', monospace", letterSpacing: 1
        }}>🌐 SCAN ALL SPORTS</button>

        <button onClick={() => setAutoRefresh(!autoRefresh)} style={{
          background: autoRefresh ? "#00c85322" : "#0a1a0a",
          border: `1px solid ${autoRefresh ? "#00c853" : "#1b5e20"}`,
          color: autoRefresh ? "#00e676" : "#4a7c4a",
          padding: "10px 16px", borderRadius: 8, cursor: "pointer",
          fontSize: 11, fontWeight: 600, fontFamily: "'JetBrains Mono', monospace",
          display: "flex", alignItems: "center", gap: 6
        }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: autoRefresh ? "#00e676" : "#2e7d32", animation: autoRefresh ? "pulse 1.5s infinite" : "none" }} />
          {autoRefresh ? "AUTO (60s)" : "AUTO OFF"}
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 10, color: "#4a7c4a" }}>STAKE $</span>
          <input
            type="number" value={stakeBase}
            onChange={e => setStakeBase(Math.max(1, Number(e.target.value)))}
            style={{
              background: "#071207", border: "1px solid #1b5e20", borderRadius: 6,
              padding: "8px 12px", color: "#a5d6a7", fontSize: 13, fontWeight: 700,
              width: 80, fontFamily: "'JetBrains Mono', monospace", outline: "none", textAlign: "center"
            }}
          />
        </div>

        {lastScan && (
          <span style={{ fontSize: 10, color: "#3a5c3a" }}>
            Last scan: {lastScan.toLocaleTimeString("en-AU")} · {totalEvents} events · {totalBookmakers} AU books · Scan #{scanCount}
          </span>
        )}
        <span style={{ fontSize: 9, color: "#3a5c3a", background: "#0a1a0a", padding: "4px 8px", borderRadius: 4 }}>
          ⚠ SCAN ALL uses ~{displaySports.filter(s => s.key !== "upcoming").length * 3} quota (3 markets × {displaySports.filter(s => s.key !== "upcoming").length} sports)
        </span>
      </div>

      {error && (
        <div style={{ background: "#ff174412", border: "1px solid #ff174433", borderRadius: 10, padding: 14, marginBottom: 16, fontSize: 12, color: "#ff6b6b" }}>
          {error}
        </div>
      )}

      {/* Stats Bar */}
      {events.length > 0 && (
        <div style={{
          display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
          gap: 10, marginBottom: 20
        }}>
          {[
            { label: "ARBS FOUND", value: arbs.length, color: arbs.length > 0 ? "#00e676" : "#4a7c4a", glow: arbs.length > 0 },
            { label: "BEST ROI", value: arbs.length > 0 ? `+${arbs[0].roi.toFixed(2)}%` : "—", color: arbs.length > 0 ? "#00e676" : "#4a7c4a" },
            { label: "NEAR ARBS", value: nearArbs.length, color: nearArbs.length > 0 ? "#ffab00" : "#4a7c4a" },
            { label: "EVENTS", value: totalEvents, color: "#42a5f5" },
            { label: "BOOKMAKERS", value: totalBookmakers, color: "#ce93d8" },
            { label: "BEST PROFIT", value: arbs.length > 0 ? `$${((arbs[0].guaranteedProfit / 100) * stakeBase).toFixed(2)}` : "—", color: arbs.length > 0 ? "#00e676" : "#4a7c4a" },
          ].map(s => (
            <div key={s.label} style={{
              background: "linear-gradient(135deg, #071207, #0f1f0f)",
              border: `1px solid ${s.color}33`, borderRadius: 10, padding: "12px 14px",
              position: "relative", overflow: "hidden",
              animation: s.glow ? "glow 2s infinite" : "none"
            }}>
              <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: s.color, opacity: 0.5 }} />
              <div style={{ fontSize: 9, color: "#3a5c3a", letterSpacing: 1.5, marginBottom: 4 }}>{s.label}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: s.color, fontFamily: "'JetBrains Mono', monospace" }}>{s.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Arbitrage Opportunities */}
      {arbs.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 12, color: "#69f0ae", letterSpacing: 2, marginBottom: 14, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#00e676", animation: "pulse 1s infinite" }} />
            LIVE ARBITRAGE OPPORTUNITIES ({arbs.length})
          </div>
          {arbs.map((arb, i) => (
            <ArbCard
              key={i} arb={arb} stakeBase={stakeBase}
              expanded={expandedArb === i}
              onExpand={() => setExpandedArb(expandedArb === i ? null : i)}
            />
          ))}
        </div>
      )}

      {/* Near Arbs */}
      {nearArbs.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 12, color: "#ffab00", letterSpacing: 2, marginBottom: 14, fontWeight: 700 }}>
            ⚠ NEAR-ARBITRAGE ({nearArbs.length}) — WITHIN 2% OF PROFITABLE
          </div>
          <div style={{ maxHeight: 400, overflowY: "auto" }}>
            {nearArbs.slice(0, 20).map((arb, i) => <NearArbCard key={i} arb={arb} />)}
          </div>
        </div>
      )}

      {/* Empty State */}
      {events.length > 0 && arbs.length === 0 && !loading && (
        <div style={{
          textAlign: "center", padding: "50px 20px",
          background: "linear-gradient(135deg, #071207, #0f1f0f)",
          border: "1px solid #1b5e20", borderRadius: 12, marginBottom: 20
        }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>🔍</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: "#66bb6a", marginBottom: 8 }}>No Arbitrage Found</div>
          <div style={{ fontSize: 12, color: "#4a7c4a", maxWidth: 500, margin: "0 auto", lineHeight: 1.7 }}>
            Scanned {totalEvents} events across {totalBookmakers} Australian bookmakers — no guaranteed-profit opportunities right now.
            {nearArbs.length > 0 ? ` Found ${nearArbs.length} near-arbs worth watching.` : ""} Arbs appear and vanish quickly — try enabling auto-refresh or scanning different sports.
          </div>
        </div>
      )}

      {/* Historical Arbs */}
      {historicalArbs.length > 0 && (
        <div style={{
          background: "linear-gradient(135deg, #071207, #0f1f0f)",
          border: "1px solid #1b5e20", borderRadius: 12, padding: 20, marginBottom: 20
        }}>
          <div style={{ fontSize: 10, color: "#3a5c3a", letterSpacing: 2, marginBottom: 12 }}>ARB HISTORY (THIS SESSION)</div>
          <div style={{ maxHeight: 200, overflowY: "auto" }}>
            {[...historicalArbs].reverse().map((h, i) => (
              <div key={i} style={{
                display: "flex", justifyContent: "space-between", padding: "6px 0",
                borderBottom: "1px solid #0a1a0a", fontSize: 11
              }}>
                <span style={{ color: "#66bb6a" }}>{h.event}</span>
                <span style={{ color: "#4a7c4a" }}>{h.sport} · {h.market}</span>
                <span style={{ color: "#00e676", fontWeight: 700 }}>+{h.roi.toFixed(2)}%</span>
                <span style={{ color: "#3a5c3a" }}>{h.time.toLocaleTimeString("en-AU")}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Initial State */}
      {events.length === 0 && !loading && (
        <div style={{ textAlign: "center", padding: "60px 20px" }}>
          <div style={{ fontSize: 56, marginBottom: 20 }}>⚡</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: "#66bb6a", marginBottom: 12 }}>Ready to Scan</div>
          <div style={{ fontSize: 12, color: "#4a7c4a", maxWidth: 600, margin: "0 auto", lineHeight: 1.8 }}>
            {apiKey
              ? "Select a sport above and hit SCAN FOR ARBS. The scanner compares odds across Australian bookmakers (Sportsbet, TAB, Ladbrokes, Neds, PointsBet, Bet365, Betfair, BlueBet, Unibet, TopSport, etc.) and flags any combination where you can bet both sides for a guaranteed profit."
              : "Set your API key first (free at the-odds-api.com), then select a sport and scan."
            }
          </div>

          {/* How it works */}
          <div style={{
            marginTop: 30, textAlign: "left", maxWidth: 700, margin: "30px auto 0",
            background: "#071207", border: "1px solid #1b5e20", borderRadius: 12, padding: 24
          }}>
            <div style={{ fontSize: 12, color: "#69f0ae", letterSpacing: 2, marginBottom: 16, fontWeight: 700 }}>HOW ARBITRAGE WORKS</div>
            <div style={{ fontSize: 11, color: "#81c784", lineHeight: 2 }}>
              <div><span style={{ color: "#00e676", fontWeight: 700 }}>1.</span> Different bookmakers set different odds on the same event</div>
              <div><span style={{ color: "#00e676", fontWeight: 700 }}>2.</span> When the combined implied probability drops below 100%, an arb exists</div>
              <div><span style={{ color: "#00e676", fontWeight: 700 }}>3.</span> You bet on ALL outcomes across different books with calculated stakes</div>
              <div><span style={{ color: "#00e676", fontWeight: 700 }}>4.</span> No matter who wins, you make a guaranteed profit</div>
            </div>
            <div style={{ marginTop: 16, fontSize: 11, color: "#4a7c4a", lineHeight: 1.7 }}>
              <strong style={{ color: "#ffab00" }}>Example:</strong> Sportsbet has Team X at 2.20, Ladbrokes has Team Y at 2.10.
              Combined implied = (1/2.20 + 1/2.10) = 93.1%. That's 6.9% below 100% = guaranteed profit.
              Stake $47.62 on X at Sportsbet, $52.38 on Y at Ladbrokes. Either way you collect ~$104.76 on a $100 total stake.
            </div>
          </div>

          <div style={{
            marginTop: 20, background: "#071207", border: "1px solid #1b5e20", borderRadius: 12, padding: 24,
            maxWidth: 700, margin: "20px auto 0", textAlign: "left"
          }}>
            <div style={{ fontSize: 12, color: "#69f0ae", letterSpacing: 2, marginBottom: 16, fontWeight: 700 }}>GET YOUR FREE API KEY</div>
            <div style={{ fontSize: 11, color: "#81c784", lineHeight: 2 }}>
              <div><span style={{ color: "#00e676", fontWeight: 700 }}>1.</span> Go to <span style={{ color: "#69f0ae" }}>the-odds-api.com</span></div>
              <div><span style={{ color: "#00e676", fontWeight: 700 }}>2.</span> Sign up for a free account (no credit card needed)</div>
              <div><span style={{ color: "#00e676", fontWeight: 700 }}>3.</span> Copy your API key from the dashboard</div>
              <div><span style={{ color: "#00e676", fontWeight: 700 }}>4.</span> Paste it using the 🔑 button above</div>
              <div><span style={{ color: "#00e676", fontWeight: 700 }}>5.</span> Free tier = 500 requests/month (each scan = 1 request)</div>
            </div>
          </div>
        </div>
      )}

      {/* Disclaimer */}
      <div style={{
        marginTop: 20, padding: 14, background: "#ff174408", border: "1px solid #ff174422",
        borderRadius: 8, fontSize: 10, color: "#ff6b6b", lineHeight: 1.6, textAlign: "center"
      }}>
        ⚠ DISCLAIMER: Arbitrage opportunities are fleeting and odds can change between detection and placement. Account for bet limits, different stake rules, and potential voided bets. Some bookmakers restrict or ban arb bettors. Sports betting in Australia is legal for those 18+. This tool is for educational purposes and does not constitute financial advice.
      </div>
    </div>
  );
}
