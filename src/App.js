import React, { useState } from 'react';
import BTCPatternDashboard from './btc-pattern-tool';
import Backtester from './btc-backtest-engine';
import ArbitrageScanner from './arb-scanner';

function App() {
  const [view, setView] = useState('arb');

  return (
    <div>
      <div style={{
        display: 'flex', gap: 8, padding: '12px 24px',
        background: '#080c14', borderBottom: '1px solid #21262d'
      }}>
        {[
          ['arb', 'ARB SCANNER'],
          ['live', 'BTC SCANNER'],
          ['backtest', 'BTC BACKTEST']
        ].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setView(key)}
            style={{
              background: view === key ? '#00c853' : '#21262d',
              color: view === key ? '#000' : '#8892b0',
              border: 'none', padding: '8px 20px', borderRadius: 8,
              cursor: 'pointer', fontWeight: 700, fontSize: 12,
              fontFamily: 'monospace'
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {view === 'arb' && <ArbitrageScanner />}
      {view === 'live' && <BTCPatternDashboard />}
      {view === 'backtest' && <Backtester />}
    </div>
  );
}

export default App;