import { useEffect, useState } from 'react';
import App from '../App';
import {
  APP_NAVIGATE_EVENT,
  resolveAppRoute,
  type AppRoute,
} from '../utils/appRoute';
import { LegalPage } from './LegalPage';

function readRoute(): AppRoute {
  if (typeof window === 'undefined') return 'app';
  return resolveAppRoute(window.location.pathname);
}

export function AppRouter() {
  const [route, setRoute] = useState<AppRoute>(readRoute);

  useEffect(() => {
    const syncRoute = () => setRoute(readRoute());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener(APP_NAVIGATE_EVENT, syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener(APP_NAVIGATE_EVENT, syncRoute);
    };
  }, []);

  if (route === 'privacy' || route === 'terms') {
    return <LegalPage page={route} />;
  }

  return <App />;
}

export default AppRouter;

