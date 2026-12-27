import * as Notifications from 'expo-notifications';
import { Linking, Platform } from 'react-native';

import type {
  NotificationGateway,
  NotificationKind,
  NotificationPermissionState,
} from '@/features/notifications/data/notification-gateway';
import { morningBriefingIdPrefix } from '@/features/notifications/domain/morning-briefing';
import { getDeviceLocale } from '@/localization/device-locale';
import { getMessages } from '@/localization/messages';

// Every kuyara notification carries this prefix, so cancel-all still covers alerts a
// previous build scheduled. The morning briefing lives inside the same namespace, one
// segment deeper, and that segment is how a tapped response names its kind.
const weatherAlertIdentifierPrefix = 'weather-alert:';
const morningBriefingIdentifierPrefix = `${weatherAlertIdentifierPrefix}${morningBriefingIdPrefix}`;
const weatherAlertChannelId = 'weather-alerts';

function notificationKind(identifier: string): NotificationKind {
  return identifier.startsWith(morningBriefingIdentifierPrefix)
    ? 'morning_briefing'
    : 'weather_alert';
}

try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
} catch {
  // SDK failures stay inside this adapter.
}

function mapPermission(
  permission: Notifications.NotificationPermissionsStatus,
): NotificationPermissionState {
  if (permission.granted) {
    return { kind: 'granted' };
  }
  if (permission.status === 'undetermined') {
    return { kind: 'undetermined' };
  }
  return { kind: 'denied', canRequestAgain: permission.canAskAgain };
}

const failedPermission = (): NotificationPermissionState => ({ kind: 'unknown' });

export class ExpoNotificationGateway implements NotificationGateway {
  private weatherAlertChannelReady = false;

  getPermissionState(): Promise<NotificationPermissionState> {
    return Notifications.getPermissionsAsync().then(mapPermission).catch(failedPermission);
  }

  requestPermission(): Promise<NotificationPermissionState> {
    return Notifications.requestPermissionsAsync().then(mapPermission).catch(failedPermission);
  }

  async openApplicationSettings(): Promise<void> {
    try {
      await Linking.openSettings();
    } catch {
      return;
    }
  }

  // A superseded alert that is still pending would fire against the newer plan, so the
  // caller has to learn that the cancellation did not happen rather than plan over it.
  async cancelScheduledWeatherAlerts(kind?: NotificationKind): Promise<boolean> {
    try {
      const requests = await Notifications.getAllScheduledNotificationsAsync();
      let cancelled = true;
      for (const request of requests) {
        if (!request.identifier.startsWith(weatherAlertIdentifierPrefix)) continue;
        if (kind && notificationKind(request.identifier) !== kind) continue;
        try {
          await Notifications.cancelScheduledNotificationAsync(request.identifier);
        } catch {
          cancelled = false;
        }
      }
      return cancelled;
    } catch {
      return false;
    }
  }

  async scheduleWeatherAlert(request: Readonly<{
    identifier: string;
    fireAt: string;
    title: string;
    body: string;
  }>): Promise<boolean> {
    try {
      if (Platform.OS === 'android' && !this.weatherAlertChannelReady) {
        await Notifications.setNotificationChannelAsync(weatherAlertChannelId, {
          name: getMessages(getDeviceLocale()).notifications.title,
          // The rule skips the module that declares the enum: no line of its build starts with `export`.
          // eslint-disable-next-line import/namespace
          importance: Notifications.AndroidImportance.DEFAULT,
          sound: null,
        });
        this.weatherAlertChannelReady = true;
      }

      await Notifications.scheduleNotificationAsync({
        identifier: `${weatherAlertIdentifierPrefix}${request.identifier}`,
        content: {
          title: request.title,
          body: request.body,
          // Both kinds arrive visible with the default sound (ADR 0004); stated here rather
          // than left to the OS default. Android sound belongs to the channel.
          ...(Platform.OS === 'ios'
            ? { interruptionLevel: 'active' as const, sound: 'default' as const }
            : {}),
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(request.fireAt),
          ...(Platform.OS === 'android' ? { channelId: weatherAlertChannelId } : {}),
        },
      });
      return true;
    } catch {
      return false;
    }
  }

  subscribeToResponses(listener: (kind: NotificationKind) => void): () => void {
    // The listener runs first, while the stored response is still readable, and every
    // delivered tap is cleared afterwards so a later subscription cannot replay it.
    const deliverResponse = (response: Notifications.NotificationResponse) => {
      listener(notificationKind(response.notification.request.identifier));
      try {
        Notifications.clearLastNotificationResponse();
      } catch {
        // Nothing stored to clear on this native module.
      }
    };

    try {
      const subscription = Notifications
        .addNotificationResponseReceivedListener(deliverResponse);
      // A tap that launched the app is emitted before any JS listener exists, so the
      // response the native module kept is the only record of it.
      try {
        const last = Notifications.getLastNotificationResponse();
        if (last) deliverResponse(last);
      } catch {
        // No stored response to read: the warm path is unaffected.
      }
      return () => {
        try {
          subscription.remove();
        } catch {
          return;
        }
      };
    } catch {
      return () => undefined;
    }
  }
}
