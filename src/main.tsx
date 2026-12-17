import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import AppRouter from './components/AppRouter';
import { initPwaInstallMonitor } from './utils/pwaInstall';
import './index.css';

initPwaInstallMonitor();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppRouter />
  </StrictMode>
);

