import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

// Apply the theme before first paint (no inline script, to satisfy the CSP).
let saved: string | null = null;
try { saved = localStorage.getItem('theme'); } catch { /* private mode */ }
document.documentElement.dataset.theme = saved ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
