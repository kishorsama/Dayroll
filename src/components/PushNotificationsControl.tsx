import { useEffect, useState } from 'react';
import { Bell, BellOff, Loader2 } from 'lucide-react';
import {
  disablePushNotifications,
  enablePushNotifications,
  getDefaultDevicePushState,
  getDevicePushState,
  type DevicePushState,
} from '../utils/pushNotifications';

interface PushNotificationsControlProps {
  isCloudAuthenticated: boolean;
  variant?: 'card' | 'compact';
}

export function PushNotificationsControl({
  isCloudAuthenticated,
  variant = 'card',
}: PushNotificationsControlProps) {
  const [pushState, setPushState] = useState<DevicePushState>(getDefaultDevicePushState);
  const [loading, setLoading] = useState(isCloudAuthenticated);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isCloudAuthenticated) {
      setLoading(false);
      setError(null);
      setPushState((prev) => ({ ...prev, subscribed: false, subscriptionCount: 0 }));
      return;
    }

    let cancelled = false;
    setLoading(true);
    void getDevicePushState().then((next) => {
      if (cancelled) return;
      setPushState(next);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isCloudAuthenticated]);

  // Hide compact banner in Rooms when server hasn't configured VAPID yet
  if (variant === 'compact' && !loading && !pushState.serverEnabled) {
    return null;
  }

  const canToggle =
    isCloudAuthenticated &&
    !loading &&
    !busy &&
    pushState.serverEnabled &&
    pushState.supported &&
    !pushState.iosInstallRequired &&
    pushState.permission !== 'denied';

  const handleToggle = async () => {
    if (!canToggle) return;
    setError(null);
    setBusy(true);
    try {
      const result = pushState.subscribed
        ? await disablePushNotifications(pushState)
        : await enablePushNotifications(pushState);
      setPushState(result.state);
      if (!result.ok) {
        setError(result.error);
      }
    } finally {
      setBusy(false);
    }
  };

  let subtitle: string;
  if (!isCloudAuthenticated) {
    subtitle = 'Sign in to Cloud Sync to get room request alerts on this device';
  } else if (loading) {
    subtitle = 'Checking device notification status…';
  } else if (!pushState.serverEnabled) {
    subtitle = 'Not configured on this server yet';
  } else if (pushState.iosInstallRequired) {
    subtitle = 'Install Dayroll to your Home Screen on iOS to enable alerts';
  } else if (!pushState.supported) {
    subtitle = 'Not supported in this browser';
  } else if (pushState.permission === 'denied') {
    subtitle = 'Blocked in browser settings — allow notifications to enable';
  } else if (pushState.subscribed) {
    subtitle = `On for this device · ${pushState.subscriptionCount}/${pushState.maxDevices} devices enabled`;
  } else {
    subtitle = `Get alerts for join requests, acceptances, and declines (up to ${pushState.maxDevices} devices)`;
  }

  const containerClass =
    variant === 'compact'
      ? 'px-3.5 py-2.5 rounded-2xl border border-gcal-borderLight bg-gcal-shell/55 flex flex-col gap-1.5'
      : 'p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 flex flex-col gap-2';

  const Icon = pushState.subscribed ? Bell : BellOff;

  return (
    <div className={containerClass}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Icon
            className={`w-4 h-4 mt-0.5 shrink-0 ${
              pushState.subscribed ? 'text-gcal-blue' : 'text-gcal-textMuted'
            }`}
          />
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-gcal-text leading-tight">
              Device notifications
            </div>
            <div className="text-[11px] text-gcal-textSubtle leading-snug mt-0.5">
              {subtitle}
            </div>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={pushState.subscribed}
          aria-label="Toggle device notifications"
          disabled={!canToggle}
          onClick={() => void handleToggle()}
          className={`relative w-11 h-6 rounded-full shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-gcal-blue/40 disabled:opacity-50 ${
            pushState.subscribed
              ? 'bg-gcal-blue'
              : 'bg-gcal-border dark:bg-white/20'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm flex items-center justify-center transition-transform ${
              pushState.subscribed ? 'translate-x-5' : 'translate-x-0'
            }`}
          >
            {(busy || loading) && (
              <Loader2 className="w-3 h-3 animate-spin text-gcal-textMuted" />
            )}
          </span>
        </button>
      </div>

      {error && (
        <p className="text-[11px] font-medium text-red-600 dark:text-red-400 pl-6">
          {error}
        </p>
      )}
    </div>
  );
}

