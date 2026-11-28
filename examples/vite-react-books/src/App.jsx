import { useEffect, useState } from 'react';

// The API base URL comes from the environment. No .env file is needed in demo mode.
const API_URL = import.meta.env.VITE_API_URL ?? '';

// "?view=error" loads /books/error so the error screen can be checked.
const path = new URLSearchParams(location.search).get('view') === 'error' ? '/books/error' : '/books';

export function App() {
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}${path}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Request failed with status ${res.status}`);
        return res.json();
      })
      .then((books) => !cancelled && setState({ status: 'done', books }))
      .catch((err) => !cancelled && setState({ status: 'error', message: err.message }));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main>
      <h1>Books</h1>
      {state.status === 'loading' && <p data-testid="loading">Loading…</p>}
      {state.status === 'error' && <p data-testid="error" role="alert">Something went wrong: {state.message}</p>}
      {state.status === 'done' && state.books.length === 0 && <p data-testid="empty">No books yet.</p>}
      {state.status === 'done' && state.books.length > 0 && (
        <ul data-testid="books">
          {state.books.map((b) => (
            <li key={b.id}>{b.title}</li>
          ))}
        </ul>
      )}
    </main>
  );
}
