import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

// Feedback toolbar (Agentation), development only: click an element, write
// what should change, and the note goes to `agentation-mcp` on port 4747,
// where a coding agent reads it. `npm run dev` starts that server. The
// built dashboard never loads it.
const Feedback = import.meta.env.DEV
  ? lazy(async () => ({ default: (await import('agentation')).Agentation }))
  : undefined;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    {Feedback && (
      <Suspense>
        <Feedback endpoint={`http://${location.hostname}:4747`} />
      </Suspense>
    )}
  </StrictMode>,
);
