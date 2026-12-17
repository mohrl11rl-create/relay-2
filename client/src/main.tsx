import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { applyAppearance, loadAppearance } from './lib/appearance';
import './index.css';

// Apply saved appearance before first paint (no inline script, to satisfy the CSP).
applyAppearance(loadAppearance());

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
