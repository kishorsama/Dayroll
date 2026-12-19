import { useEffect, useState } from 'react';
import App from '../App';
import { initAnalytics, trackAcquisition, trackPageView, trackSignUp } from '../utils/analytics';
import {
  captureReferralArrival,
  clearStoredReferralCode,
  consumeGoogleNewSignupFlag,
  getStoredReferralCode,
} from '../utils/referral';
import {
  APP_NAVIGATE_EVENT,
  buildRoomInvitePath,
  buildSharePath,
  navigateApp,
  parseInviteCodeFromPath,
  parseShareCodeFromPath,
  resolveAppRoute,
  type AppRoute,
} from '../utils/appRoute';
import { LegalPage } from './LegalPage';
import { RoomInvitePage } from './RoomInvitePage';
import { ShareSetupPage } from './ShareSetupPage';

const POST_AUTH_INTENT_KEY = 'dayroll_post_auth_intent';

function readRouteState(): {
  route: AppRoute;
  inviteCode: string | null;
  shareCode: string | null;
} {
  if (typeof window === 'undefined') {
    return { route: 'app', inviteCode: null, shareCode: null };
  }
  const route = resolveAppRoute(window.location.pathname);
  const inviteCode =
    route === 'invite' ? parseInviteCodeFromPath(window.location.pathname) : null;
  const shareCode =
    route === 'share' ? parseShareCodeFromPath(window.location.pathname) : null;
  return { route, inviteCode, shareCode };
}

const ROUTE_PAGE_META: Record<AppRoute, { path: string; title: string }> = {
  app: { path: '/', title: 'Dayroll' },
  privacy: { path: '/privacy', title: 'Privacy Policy — Dayroll' },
  terms: { path: '/terms', title: 'Terms of Service — Dayroll' },
  invite: { path: '/invite', title: 'Room Invite — Dayroll' },
  share: { path: '/share', title: 'Shared Setup — Dayroll' },
};

export function AppRouter() {
  const [{ route, inviteCode, shareCode }, setRouteState] = useState(readRouteState);

  useEffect(() => {
    initAnalytics();
    const isNewGoogleSignup = consumeGoogleNewSignupFlag();
    if (isNewGoogleSignup) {
      const refCode = getStoredReferralCode();
      trackSignUp('google', refCode);
      clearStoredReferralCode();
      return;
    }
    const arrival = captureReferralArrival();
    if (arrival) {
      trackAcquisition(arrival);
    }
  }, []);

  // Restore /invite/:code or /share/:code after Google OAuth redirects back to "/"
  useEffect(() => {
    if (typeof window === 'undefined' || route !== 'app') return;
    try {
      const intent = sessionStorage.getItem(POST_AUTH_INTENT_KEY);
      if (intent && intent.startsWith('invite:')) {
        const code = intent.slice('invite:'.length).trim();
        sessionStorage.removeItem(POST_AUTH_INTENT_KEY);
        if (code) {
          navigateApp(buildRoomInvitePath(code));
        }
      } else if (intent && intent.startsWith('share:')) {
        const code = intent.slice('share:'.length).trim();
        sessionStorage.removeItem(POST_AUTH_INTENT_KEY);
        if (code) {
          navigateApp(buildSharePath(code));
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [route]);

  useEffect(() => {
    const meta = ROUTE_PAGE_META[route];
    trackPageView(meta.path, meta.title);
  }, [route]);

  useEffect(() => {
    const syncRoute = () => setRouteState(readRouteState());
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

  if (route === 'invite' && inviteCode) {
    return <RoomInvitePage inviteCode={inviteCode} />;
  }

  if (route === 'share' && shareCode) {
    return <ShareSetupPage shareCode={shareCode} />;
  }

  return <App />;
}

export default AppRouter;
