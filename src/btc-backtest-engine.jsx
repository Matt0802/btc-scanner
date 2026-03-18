import { useState, useEffect, useCallback } from "react";
import { BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, LineChart, Line, ReferenceLine, Area, AreaChart } from "recharts";

// ─── Technical Analysis Engine (identical to live tool) ──────────────────────
const TA = {
  sma(data, period) {
    const result = [];
    for (let i = 0; i < data.length; i++) {
      if (i < period - 1) { result.push(null); continue; }
      const slice = data.slice(i - period + 1, i + 1);
      result.push(slice.reduce((a, b) => a + b, 0) / period);
    }
    return result;
  },
  ema(data, period) {
    const k = 2 / (period + 1);
    const result = [data[0]];
    for (let i = 1; i < data.length; i++) result.push(data[i] * k + result[i - 1] * (1 - k));
    return result;
  },
  rsi(closes, period = 14) {
    const gains = [], losses = [];
    for (let i = 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      gains.push(diff > 0 ? diff : 0);
      losses.push(diff < 0 ? Math.abs(diff) : 0);
    }
    const result = [null];
    let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
    let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = 0; i < gains.length; i++) {
      if (i < period) { result.push(null); continue; }
      if (i === period) {
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        result.push(100 - 100 / (1 + rs));
      } else {
        avgGain = (avgGain * (period - 1) + gains[i]) / period;
        avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        result.push(100 - 100 / (1 + rs));
      }
    }
    return result;
  },
  macd(closes, fast = 12, slow = 26, signal = 9) {
    const emaFast = TA.ema(closes, fast);
    const emaSlow = TA.ema(closes, slow);
    const macdLine = emaFast.map((v, i) => v - emaSlow[i]);
    const signalLine = TA.ema(macdLine, signal);
    const histogram = macdLine.map((v, i) => v - signalLine[i]);
    return { macdLine, signalLine, histogram };
  },
  bollingerBands(closes, period = 20, stdDev = 2) {
    const sma = TA.sma(closes, period);
    return sma.map((mean, i) => {
      if (mean === null) return { upper: null, middle: null, lower: null };
      const slice = closes.slice(Math.max(0, i - period + 1), i + 1);
      const variance = slice.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / slice.length;
      const sd = Math.sqrt(variance);
      return { upper: mean + stdDev * sd, middle: mean, lower: mean - stdDev * sd };
    });
  },
  momentum(closes, period = 10) {
    return closes.map((v, i) => i < period ? null : ((v - closes[i - period]) / closes[i - period]) * 100);
  },
  stochastic(closes, highs, lows, period = 14, smoothK = 3) {
    const rawK = closes.map((c, i) => {
      if (i < period - 1) return null;
      const hSlice = highs.slice(i - period + 1, i + 1);
      const lSlice = lows.slice(i - period + 1, i + 1);
      const hh = Math.max(...hSlice);
      const ll = Math.min(...lSlice);
      return hh === ll ? 50 : ((c - ll) / (hh - ll)) * 100;
    });
    return TA.sma(rawK.map(v => v ?? 50), smoothK);
  },
  detectPatterns(closes) {
    const patterns = [];
    const len = closes.length;
    if (len < 5) return patterns;
    const recent = closes.slice(-30);
    let minIdx1 = -1, minIdx2 = -1, minVal = Infinity;
    for (let i = 2; i < recent.length - 2; i++) {
      if (recent[i] < recent[i - 1] && recent[i] < recent[i - 2] && recent[i] < recent[i + 1] && recent[i] < recent[i + 2]) {
        if (recent[i] < minVal) { minIdx2 = minIdx1; minIdx1 = i; minVal = recent[i]; }
      }
    }
    if (minIdx1 > 0 && minIdx2 > 0 && Math.abs(recent[minIdx1] - recent[minIdx2]) / recent[minIdx1] < 0.005)
      patterns.push({ type: "Double Bottom", signal: "BULLISH", confidence: 72 });
    const last5 = closes.slice(-5);
    const allUp = last5.every((v, i) => i === 0 || v >= last5[i - 1]);
    const allDown = last5.every((v, i) => i === 0 || v <= last5[i - 1]);
    if (allUp) patterns.push({ type: "Strong Uptrend (5-bar)", signal: "BULLISH", confidence: 65 });
    if (allDown) patterns.push({ type: "Strong Downtrend (5-bar)", signal: "BEARISH", confidence: 65 });
    const sma20 = TA.sma(closes, 20);
    const lastSma = sma20[sma20.length - 1];
    const lastClose = closes[closes.length - 1];
    if (lastSma && lastClose) {
      const deviation = ((lastClose - lastSma) / lastSma) * 100;
      if (deviation > 0.3) patterns.push({ type: "Overbought (vs SMA20)", signal: "BEARISH", confidence: 58 });
      if (deviation < -0.3) patterns.push({ type: "Oversold (vs SMA20)", signal: "BULLISH", confidence: 58 });
    }
    return patterns;
  }
};

function computeSignal(closes, highs, lows, volumes) {
  if (closes.length < 30) return { direction: "NEUTRAL", confidence: 0, signals: [], score: 0, rawScore: 0 };
  const rsi = TA.rsi(closes);
  const macd = TA.macd(closes);
  const bb = TA.bollingerBands(closes);
  const mom = TA.momentum(closes, 5);
  const stoch = TA.stochastic(closes, highs, lows);
  const patterns = TA.detectPatterns(closes);

  const lastRsi = rsi[rsi.length - 1];
  const lastMacd = macd.histogram[macd.histogram.length - 1];
  const prevMacd = macd.histogram[macd.histogram.length - 2];
  const lastBB = bb[bb.length - 1];
  const lastMom = mom[mom.length - 1];
  const lastStoch = stoch[stoch.length - 1];
  const lastClose = closes[closes.length - 1];

  const signals = [];
  let score = 0;

  if (lastRsi !== null) {
    if (lastRsi < 30) { score += 2; signals.push({ name: "RSI Oversold", bias: "UP" }); }
    else if (lastRsi > 70) { score -= 2; signals.push({ name: "RSI Overbought", bias: "DOWN" }); }
    else if (lastRsi < 45) { score += 1; signals.push({ name: "RSI Lean Bull", bias: "UP" }); }
    else if (lastRsi > 55) { score -= 1; signals.push({ name: "RSI Lean Bear", bias: "DOWN" }); }
  }
  if (lastMacd !== null && prevMacd !== null) {
    if (lastMacd > 0 && prevMacd <= 0) { score += 3; signals.push({ name: "MACD Bull Cross", bias: "UP" }); }
    else if (lastMacd < 0 && prevMacd >= 0) { score -= 3; signals.push({ name: "MACD Bear Cross", bias: "DOWN" }); }
    else if (lastMacd > prevMacd) { score += 1; signals.push({ name: "MACD Rising", bias: "UP" }); }
    else { score -= 1; signals.push({ name: "MACD Falling", bias: "DOWN" }); }
  }
  if (lastBB.upper && lastClose) {
    if (lastClose >= lastBB.upper) { score -= 2; signals.push({ name: "Upper BB", bias: "DOWN" }); }
    else if (lastClose <= lastBB.lower) { score += 2; signals.push({ name: "Lower BB", bias: "UP" }); }
  }
  if (lastMom !== null) {
    if (lastMom > 0.1) { score += 1; signals.push({ name: "+Momentum", bias: "UP" }); }
    else if (lastMom < -0.1) { score -= 1; signals.push({ name: "-Momentum", bias: "DOWN" }); }
  }
  if (lastStoch !== null) {
    if (lastStoch < 20) { score += 2; signals.push({ name: "Stoch Oversold", bias: "UP" }); }
    else if (lastStoch > 80) { score -= 2; signals.push({ name: "Stoch Overbought", bias: "DOWN" }); }
  }
  patterns.forEach(p => {
    score += p.signal === "BULLISH" ? 2 : -2;
    signals.push({ name: p.type, bias: p.signal === "BULLISH" ? "UP" : "DOWN" });
  });

  const maxScore = 15;
  const normScore = Math.max(-1, Math.min(1, score / maxScore));
  const confidence = Math.min(95, Math.abs(normScore) * 100);
  const direction = normScore > 0.1 ? "UP" : normScore < -0.1 ? "DOWN" : "NEUTRAL";
  return { direction, confidence: Math.round(confidence), signals, score: normScore, rawScore: score, rsi: lastRsi, macd: lastMacd, stoch: lastStoch, momentum: lastMom };
}

// ─── Main Component ──────────────────────────────────────────────────────────
export default function Backtester() {
  const [status, setStatus] = useState("idle");
  const [results, setResults] = useState(null);
  const [error, setError] = useState(null);
  const [minConf, setMinConf] = useState(60);
  const [windowCount, setWindowCount] = useState(50);
  const [lookback, setLookback] = useState(120);
  const [stakeSize, setStakeSize] = useState(10);
  const [feeRate, setFeeRate] = useState(1.56);

  const runBacktest = useCallback(async () => {
    setStatus("loading");
    setError(null);
    setResults(null);

    try {
      // We need: (windowCount * 15) + lookback minutes of 1m candles
      const totalCandles = windowCount * 15 + lookback + 30; // extra buffer
      const endTime = Date.now();
      const startTime = endTime - totalCandles * 60 * 1000;

      setStatus("fetching");

      // Fetch from Binance klines API (1m candles, max 1000 per request)
      let allCandles = [];
      let fetchStart = startTime;
      let attempts = 0;

      while (allCandles.length < totalCandles && attempts < 5) {
        attempts++;
        const limit = Math.min(1000, totalCandles - allCandles.length + 10);
        const url = `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&startTime=${fetchStart}&limit=${limit}`;

        let response;
        try {
          response = await fetch(url);
        } catch (fetchErr) {
          // If Binance is blocked, try a proxy or fallback
          throw new Error("NETWORK_BLOCKED");
        }

        if (!response.ok) throw new Error(`Binance API error: ${response.status}`);
        const data = await response.json();
        if (data.length === 0) break;

        const parsed = data.map(c => ({
          openTime: c[0],
          open: parseFloat(c[1]),
          high: parseFloat(c[2]),
          low: parseFloat(c[3]),
          close: parseFloat(c[4]),
          volume: parseFloat(c[5]),
          closeTime: c[6],
        }));

        allCandles = allCandles.concat(parsed);
        fetchStart = parsed[parsed.length - 1].closeTime + 1;

        if (data.length < limit) break;
      }

      if (allCandles.length < lookback + 15) {
        throw new Error(`Only fetched ${allCandles.length} candles, need at least ${lookback + 15}`);
      }

      setStatus("analysing");

      // Divide into 15-minute windows from the END of the data
      const backtestResults = [];
      const totalAvailable = allCandles.length;

      // Work backwards: window i covers candles from (end - (i+1)*15) to (end - i*15)
      for (let w = 0; w < windowCount; w++) {
        const windowEndIdx = totalAvailable - w * 15;
        const windowStartIdx = windowEndIdx - 15;
        const lookbackEndIdx = windowStartIdx; // signal computed using data BEFORE the window
        const lookbackStartIdx = Math.max(0, lookbackEndIdx - lookback);

        if (lookbackStartIdx >= lookbackEndIdx || windowStartIdx < 0 || windowEndIdx > totalAvailable) break;

        // Data available to the signal engine (before window opens)
        const priorCandles = allCandles.slice(lookbackStartIdx, lookbackEndIdx);
        const closes = priorCandles.map(c => c.close);
        const highs = priorCandles.map(c => c.high);
        const lows = priorCandles.map(c => c.low);
        const volumes = priorCandles.map(c => c.volume);

        // Compute signal
        const signal = computeSignal(closes, highs, lows, volumes);

        // Actual outcome in the 15-minute window
        const windowCandles = allCandles.slice(windowStartIdx, windowEndIdx);
        if (windowCandles.length === 0) continue;

        const windowOpen = windowCandles[0].open;
        const windowClose = windowCandles[windowCandles.length - 1].close;
        const actualDirection = windowClose >= windowOpen ? "UP" : "DOWN";
        const priceChange = windowClose - windowOpen;
        const pctChange = ((windowClose - windowOpen) / windowOpen) * 100;

        const meetsThreshold = signal.confidence >= minConf;
        const predicted = meetsThreshold ? signal.direction : "SKIP";
        const correct = predicted === "SKIP" ? null : predicted === actualDirection;

        // P&L calc: on Polymarket, buy at implied probability. If correct, payout $1 per share.
        // Simplified: if confidence is X%, market price ~50¢, you pay 50¢ and win $1 or lose 50¢
        // More realistic: assume you buy at ~50¢ (even odds), fee applies
        const fee = stakeSize * (feeRate / 100);
        let pnl = 0;
        if (predicted !== "SKIP") {
          if (correct) {
            pnl = stakeSize - fee; // win the stake minus fees
          } else {
            pnl = -stakeSize - fee; // lose stake plus fees
          }
        }

        const windowTime = new Date(windowCandles[0].openTime);

        backtestResults.unshift({
          index: w,
          windowTime,
          timeLabel: windowTime.toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit", hour12: false }),
          dateLabel: windowTime.toLocaleDateString("en-AU", { day: "2-digit", month: "short" }),
          windowOpen: windowOpen.toFixed(2),
          windowClose: windowClose.toFixed(2),
          priceChange: priceChange.toFixed(2),
          pctChange,
          actualDirection,
          predicted,
          confidence: signal.confidence,
          rawScore: signal.rawScore,
          correct,
          pnl,
          signalCount: signal.signals.length,
          rsi: signal.rsi,
          macd: signal.macd,
          signals: signal.signals
        });
      }

      // Compute summary stats
      const traded = backtestResults.filter(r => r.predicted !== "SKIP");
      const wins = traded.filter(r => r.correct === true);
      const losses = traded.filter(r => r.correct === false);
      const skipped = backtestResults.filter(r => r.predicted === "SKIP");
      const totalPnl = traded.reduce((sum, r) => sum + r.pnl, 0);
      const winRate = traded.length > 0 ? (wins.length / traded.length) * 100 : 0;

      // Cumulative P&L for chart
      let cumPnl = 0;
      const cumPnlData = backtestResults.map(r => {
        cumPnl += r.pnl;
        return { ...r, cumPnl };
      });

      // Streak analysis
      let maxWinStreak = 0, maxLoseStreak = 0, curWin = 0, curLose = 0;
      traded.forEach(r => {
        if (r.correct) { curWin++; curLose = 0; maxWinStreak = Math.max(maxWinStreak, curWin); }
        else { curLose++; curWin = 0; maxLoseStreak = Math.max(maxLoseStreak, curLose); }
      });

      // Confidence bracket analysis
      const brackets = [
        { label: "60-70%", min: 60, max: 70 },
        { label: "70-80%", min: 70, max: 80 },
        { label: "80-90%", min: 80, max: 90 },
        { label: "90%+", min: 90, max: 100 },
      ];
      const bracketStats = brackets.map(b => {
        const inBracket = traded.filter(r => r.confidence >= b.min && r.confidence < (b.max === 100 ? 101 : b.max));
        const bracketWins = inBracket.filter(r => r.correct);
        return {
          ...b,
          total: inBracket.length,
          wins: bracketWins.length,
          winRate: inBracket.length > 0 ? ((bracketWins.length / inBracket.length) * 100).toFixed(1) : "—"
        };
      });

      setResults({
        trades: cumPnlData,
        totalTrades: traded.length,
        wins: wins.length,
        losses: losses.length,
        skipped: skipped.length,
        winRate,
        totalPnl,
        maxWinStreak,
        maxLoseStreak,
        bracketStats,
        avgConfidence: traded.length > 0 ? traded.reduce((s, r) => s + r.confidence, 0) / traded.length : 0,
        totalWindows: backtestResults.length,
        dataSource: `Binance BTC/USDT 1m (${allCandles.length} candles)`,
        timeRange: `${new Date(allCandles[0].openTime).toLocaleString("en-AU")} → ${new Date(allCandles[allCandles.length - 1].openTime).toLocaleString("en-AU")}`
      });

      setStatus("done");
    } catch (err) {
      if (err.message === "NETWORK_BLOCKED") {
        setError("Binance API is not reachable from this environment. The code is ready — run it locally or in a browser to fetch live data.");
      } else {
        setError(err.message);
      }
      setStatus("error");
    }
  }, [windowCount, lookback, minConf, stakeSize, feeRate]);

  const s = results;
  const statColor = (val, good = true) => val > 0 ? (good ? "#00e676" : "#ff1744") : val < 0 ? (good ? "#ff1744" : "#00e676") : "#ffa726";

  return (
    <div style={{
      background: "#080c14", minHeight: "100vh", color: "#ccd6f6",
      fontFamily: "'JetBrains Mono', 'Fira Code', monospace", padding: "20px 24px"
    }}>
      <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700;800&display=swap" rel="stylesheet" />

      {/* Header */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
          <span style={{ fontSize: 28, fontWeight: 800, background: "linear-gradient(135deg, #f7931a, #ffb347)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>₿</span>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: -0.5, color: "#e6f1ff" }}>BACKTEST ENGINE</h1>
        </div>
        <p style={{ margin: 0, fontSize: 11, color: "#4a5568", letterSpacing: 1 }}>
          SIGNAL ENGINE vs REAL BTC DATA — LAST {windowCount} × 15-MIN WINDOWS
        </p>
      </div>

      {/* Config Panel */}
      <div style={{
        background: "linear-gradient(135deg, #0d1117, #161b22)", border: "1px solid #21262d",
        borderRadius: 12, padding: 20, marginBottom: 20
      }}>
        <div style={{ fontSize: 10, color: "#4a5568", letterSpacing: 2, marginBottom: 14 }}>BACKTEST PARAMETERS</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 16, alignItems: "end" }}>
          {[
            { label: "Min Confidence %", value: minConf, set: setMinConf, min: 0, max: 95, step: 5 },
            { label: "15-min Windows", value: windowCount, set: setWindowCount, min: 10, max: 100, step: 10 },
            { label: "Lookback Candles", value: lookback, set: setLookback, min: 60, max: 200, step: 10 },
            { label: "Stake Size ($)", value: stakeSize, set: setStakeSize, min: 1, max: 100, step: 1 },
            { label: "Fee Rate (%)", value: feeRate, set: setFeeRate, min: 0, max: 5, step: 0.1 },
          ].map(p => (
            <div key={p.label}>
              <div style={{ fontSize: 10, color: "#8892b0", letterSpacing: 1, marginBottom: 6 }}>{p.label}</div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="range" min={p.min} max={p.max} step={p.step} value={p.value}
                  onChange={e => p.set(Number(e.target.value))}
                  style={{ flex: 1, accentColor: "#f7931a" }}
                />
                <span style={{
                  background: "#0d1117", border: "1px solid #30363d", borderRadius: 6,
                  padding: "4px 10px", fontSize: 13, fontWeight: 700, color: "#f7931a", minWidth: 48, textAlign: "center"
                }}>{p.value}</span>
              </div>
            </div>
          ))}
          <div style={{ display: "flex", alignItems: "end" }}>
            <button
              onClick={runBacktest}
              disabled={status === "loading" || status === "fetching" || status === "analysing"}
              style={{
                background: status === "loading" || status === "fetching" || status === "analysing"
                  ? "#21262d" : "linear-gradient(135deg, #f7931a, #e8820e)",
                border: "none", color: "#fff", padding: "12px 28px", borderRadius: 10,
                cursor: status === "loading" ? "not-allowed" : "pointer",
                fontSize: 13, fontWeight: 800, letterSpacing: 1,
                fontFamily: "'JetBrains Mono', monospace", width: "100%"
              }}
            >
              {status === "fetching" ? "⏳ FETCHING BINANCE DATA..." :
               status === "analysing" ? "⚡ RUNNING SIGNALS..." :
               status === "loading" ? "LOADING..." :
               "▶ RUN BACKTEST"}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div style={{
          background: "#ff174412", border: "1px solid #ff174433", borderRadius: 10,
          padding: 16, marginBottom: 20, fontSize: 12, color: "#ff6b6b", lineHeight: 1.7
        }}>
          <strong>Error:</strong> {error}
          <div style={{ marginTop: 8, color: "#8892b0" }}>
            Tip: If running inside Claude, the artifact can't reach external APIs. Copy this code into a local React project to run against live Binance data.
          </div>
        </div>
      )}

      {/* Results */}
      {s && (
        <>
          {/* Summary Cards */}
          <div style={{
            display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
            gap: 12, marginBottom: 20
          }}>
            {[
              { label: "WIN RATE", value: `${s.winRate.toFixed(1)}%`, color: s.winRate >= 55 ? "#00e676" : s.winRate >= 50 ? "#ffa726" : "#ff1744" },
              { label: "TOTAL P&L", value: `$${s.totalPnl.toFixed(2)}`, color: statColor(s.totalPnl) },
              { label: "WINS / LOSSES", value: `${s.wins} / ${s.losses}`, color: s.wins > s.losses ? "#00e676" : "#ff1744" },
              { label: "TRADED", value: `${s.totalTrades} of ${s.totalWindows}`, color: "#06b6d4" },
              { label: "SKIPPED", value: s.skipped, color: "#ffa726" },
              { label: "AVG CONFIDENCE", value: `${s.avgConfidence.toFixed(1)}%`, color: "#a855f7" },
              { label: "BEST STREAK", value: `${s.maxWinStreak}W / ${s.maxLoseStreak}L`, color: "#06b6d4" },
              { label: "ROI", value: `${s.totalTrades > 0 ? ((s.totalPnl / (s.totalTrades * stakeSize)) * 100).toFixed(1) : 0}%`, color: statColor(s.totalPnl) },
            ].map(c => (
              <div key={c.label} style={{
                background: "linear-gradient(135deg, #0d1117, #161b22)",
                border: `1px solid ${c.color}22`, borderRadius: 10, padding: "14px 16px",
                position: "relative", overflow: "hidden"
              }}>
                <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: c.color, opacity: 0.5 }} />
                <div style={{ fontSize: 9, color: "#4a5568", letterSpacing: 1.5, marginBottom: 6 }}>{c.label}</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: c.color }}>{c.value}</div>
              </div>
            ))}
          </div>

          {/* Cumulative P&L Chart */}
          <div style={{
            background: "linear-gradient(135deg, #0d1117, #161b22)",
            border: "1px solid #21262d", borderRadius: 12, padding: "16px 16px 8px 0", marginBottom: 16
          }}>
            <div style={{ fontSize: 10, color: "#4a5568", letterSpacing: 2, marginBottom: 8, paddingLeft: 16 }}>
              CUMULATIVE P&L (${stakeSize} STAKE, {feeRate}% FEE)
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={s.trades}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a1a2e" />
                <XAxis dataKey="timeLabel" tick={{ fill: "#4a5568", fontSize: 9 }} interval={Math.floor(s.trades.length / 8)} />
                <YAxis tick={{ fill: "#4a5568", fontSize: 9 }} tickFormatter={v => `$${v}`} width={55} />
                <Tooltip
                  contentStyle={{ background: "#0d1117", border: "1px solid #21262d", borderRadius: 8, fontSize: 11, fontFamily: "'JetBrains Mono', monospace" }}
                  formatter={(val) => [`$${val.toFixed(2)}`, "Cumulative P&L"]}
                  labelFormatter={(l, payload) => payload?.[0]?.payload?.dateLabel + " " + l}
                />
                <ReferenceLine y={0} stroke="#30363d" strokeWidth={2} />
                <defs>
                  <linearGradient id="pnlGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#00e676" stopOpacity={0.3} />
                    <stop offset="50%" stopColor="#00e676" stopOpacity={0} />
                    <stop offset="50%" stopColor="#ff1744" stopOpacity={0} />
                    <stop offset="100%" stopColor="#ff1744" stopOpacity={0.3} />
                  </linearGradient>
                </defs>
                <Area type="monotone" dataKey="cumPnl" stroke={s.totalPnl >= 0 ? "#00e676" : "#ff1744"} fill="url(#pnlGrad)" strokeWidth={2} dot={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Win/Loss per trade */}
          <div style={{
            background: "linear-gradient(135deg, #0d1117, #161b22)",
            border: "1px solid #21262d", borderRadius: 12, padding: "16px 16px 8px 0", marginBottom: 16
          }}>
            <div style={{ fontSize: 10, color: "#4a5568", letterSpacing: 2, marginBottom: 8, paddingLeft: 16 }}>
              INDIVIDUAL TRADE RESULTS (GREEN = WIN, RED = LOSS, GREY = SKIP)
            </div>
            <ResponsiveContainer width="100%" height={160}>
              <BarChart data={s.trades}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a1a2e" />
                <XAxis dataKey="timeLabel" tick={{ fill: "#4a5568", fontSize: 8 }} interval={Math.floor(s.trades.length / 10)} />
                <YAxis tick={{ fill: "#4a5568", fontSize: 9 }} tickFormatter={v => `$${v}`} width={50} />
                <Tooltip
                  contentStyle={{ background: "#0d1117", border: "1px solid #21262d", borderRadius: 8, fontSize: 11, fontFamily: "'JetBrains Mono', monospace" }}
                  formatter={(val, name, props) => {
                    const d = props.payload;
                    return [`$${val.toFixed(2)} | Predicted: ${d.predicted} | Actual: ${d.actualDirection} | Conf: ${d.confidence}%`, "P&L"];
                  }}
                />
                <ReferenceLine y={0} stroke="#30363d" />
                <Bar dataKey="pnl" radius={[3, 3, 0, 0]}>
                  {s.trades.map((d, i) => (
                    <Cell key={i} fill={d.predicted === "SKIP" ? "#30363d" : d.correct ? "#00e67688" : "#ff174488"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Confidence Bracket Analysis + Price Change Distribution */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
            <div style={{
              background: "linear-gradient(135deg, #0d1117, #161b22)",
              border: "1px solid #21262d", borderRadius: 12, padding: 20
            }}>
              <div style={{ fontSize: 10, color: "#4a5568", letterSpacing: 2, marginBottom: 14 }}>WIN RATE BY CONFIDENCE BRACKET</div>
              {s.bracketStats.map(b => (
                <div key={b.label} style={{ marginBottom: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginBottom: 4 }}>
                    <span style={{ color: "#8892b0" }}>{b.label}</span>
                    <span style={{ color: b.total > 0 && parseFloat(b.winRate) >= 55 ? "#00e676" : b.total > 0 && parseFloat(b.winRate) >= 50 ? "#ffa726" : b.total > 0 ? "#ff1744" : "#4a5568" }}>
                      {b.winRate}% ({b.wins}/{b.total})
                    </span>
                  </div>
                  <div style={{ background: "#1a1a2e", borderRadius: 4, height: 6, overflow: "hidden" }}>
                    <div style={{
                      width: b.total > 0 ? `${b.winRate}%` : "0%",
                      height: "100%",
                      background: b.total > 0 && parseFloat(b.winRate) >= 55 ? "#00e676" : "#ffa726",
                      borderRadius: 4, transition: "width 0.5s"
                    }} />
                  </div>
                </div>
              ))}
              <div style={{ marginTop: 16, fontSize: 10, color: "#4a5568", lineHeight: 1.6 }}>
                {s.winRate >= 55 ? "✅ Signal engine showing edge above 55%. Higher confidence brackets should outperform." :
                 s.winRate >= 50 ? "⚠️ Marginal edge — fees may eat profits. Only trade highest confidence signals." :
                 "❌ Below 50% — signal engine not profitable at these settings. Try adjusting parameters."}
              </div>
            </div>

            {/* Trade Log */}
            <div style={{
              background: "linear-gradient(135deg, #0d1117, #161b22)",
              border: "1px solid #21262d", borderRadius: 12, padding: 20, maxHeight: 300, overflowY: "auto"
            }}>
              <div style={{ fontSize: 10, color: "#4a5568", letterSpacing: 2, marginBottom: 10 }}>TRADE LOG (RECENT FIRST)</div>
              <div style={{ fontSize: 9, display: "grid", gridTemplateColumns: "55px 38px 38px 38px 60px", gap: 4, color: "#4a5568", marginBottom: 6, paddingBottom: 6, borderBottom: "1px solid #1a1a2e" }}>
                <span>TIME</span><span>PRED</span><span>REAL</span><span>CONF</span><span>P&L</span>
              </div>
              {[...s.trades].reverse().map((t, i) => (
                <div key={i} style={{
                  fontSize: 10, display: "grid", gridTemplateColumns: "55px 38px 38px 38px 60px", gap: 4,
                  padding: "3px 0", borderBottom: "1px solid #0d111788",
                  opacity: t.predicted === "SKIP" ? 0.4 : 1
                }}>
                  <span style={{ color: "#8892b0" }}>{t.timeLabel}</span>
                  <span style={{ color: t.predicted === "UP" ? "#00e676" : t.predicted === "DOWN" ? "#ff1744" : "#4a5568", fontWeight: 700 }}>
                    {t.predicted === "SKIP" ? "—" : t.predicted === "UP" ? "↑" : "↓"}
                  </span>
                  <span style={{ color: t.actualDirection === "UP" ? "#00e676" : "#ff1744", fontWeight: 700 }}>
                    {t.actualDirection === "UP" ? "↑" : "↓"}
                  </span>
                  <span style={{ color: "#8892b0" }}>{t.confidence}%</span>
                  <span style={{ color: t.pnl > 0 ? "#00e676" : t.pnl < 0 ? "#ff1744" : "#4a5568", fontWeight: 600 }}>
                    {t.pnl === 0 ? "—" : (t.pnl > 0 ? "+" : "") + "$" + t.pnl.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Data Source */}
          <div style={{
            background: "#06b6d408", border: "1px solid #06b6d422", borderRadius: 8,
            padding: 12, marginBottom: 12, fontSize: 10, color: "#06b6d4", lineHeight: 1.6
          }}>
            <strong>Data:</strong> {s.dataSource}<br />
            <strong>Range:</strong> {s.timeRange}<br />
            <strong>Method:</strong> For each 15-min window, the signal engine analyses the preceding {lookback} × 1m candles.
            Only predictions with ≥{minConf}% confidence are traded. All others are skipped (no position).
          </div>
        </>
      )}

      {/* Idle state prompt */}
      {status === "idle" && (
        <div style={{
          textAlign: "center", padding: "60px 20px", color: "#4a5568"
        }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>⚡</div>
          <div style={{ fontSize: 14, fontWeight: 600, color: "#8892b0", marginBottom: 8 }}>Configure parameters above and hit RUN BACKTEST</div>
          <div style={{ fontSize: 11, maxWidth: 500, margin: "0 auto", lineHeight: 1.7 }}>
            Fetches real 1-minute BTC/USDT candles from Binance, then replays the signal engine
            across {windowCount} historical 15-minute windows. Only trades when confidence exceeds {minConf}%.
          </div>
        </div>
      )}

      {/* Disclaimer */}
      <div style={{
        marginTop: 16, padding: 14, background: "#ff174408",
        border: "1px solid #ff174422", borderRadius: 8,
        fontSize: 10, color: "#ff6b6b", lineHeight: 1.6, textAlign: "center"
      }}>
        ⚠ BACKTEST DISCLAIMER: Past performance does not predict future results. Backtests suffer from lookahead bias, survivorship bias, and
        do not account for slippage, latency, or order book depth. Real trading on Polymarket/Kalshi involves additional risks including
        HFT competition and variable liquidity. This is an educational tool, not financial advice.
      </div>
    </div>
  );
}
