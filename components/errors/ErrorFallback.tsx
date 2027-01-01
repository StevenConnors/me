import React from 'react';

export function ErrorFallback({ reset, showHome = false }: { reset: () => void; showHome?: boolean }) {
  return (
    <main style={{ margin: '12vh auto 0', padding: '1rem', maxWidth: '34rem', fontFamily: 'system-ui, sans-serif', color: '#212529' }}>
      <h1 style={{ fontSize: '2rem', fontWeight: 300 }}>Something went wrong</h1>
      <p>The page ran into a problem. Please try again.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '1rem', marginTop: '1.5rem' }}>
        <button type="button" onClick={reset} style={{ padding: '0.5rem 1rem', border: '1px solid #212529', borderRadius: '0.25rem', cursor: 'pointer' }}>
          Try again
        </button>
        {showHome && <a href="/" style={{ textDecoration: 'underline' }}>Go home</a>}
      </div>
    </main>
  );
}
