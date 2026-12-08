
import * as Notifications from 'expo-notifications';
import type { Marker } from '../types';

class NotificationManager {
  private activeNotifications = new Map<number, string>();
  private pendingNotifications = new Set<number>();

  async requestPermissions(): Promise<boolean> {
    const current = await Notifications.getPermissionsAsync();

    if (current.granted) {
      return true;
    }

    const requested = await Notifications.requestPermissionsAsync();
    return requested.granted;
  }

  async showNotification(marker: Marker): Promise<void> {
    if (
      this.activeNotifications.has(marker.id) ||
      this.pendingNotifications.has(marker.id)
    ) {
      return;
    }

    this.pendingNotifications.add(marker.id);

    try {
      const notificationId = await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Вы рядом с сохранённым местом',
          body: `Вы приблизились к месту «${marker.name}».`,
          data: { markerId: marker.id },
        },
        trigger: null,
      });

      this.activeNotifications.set(marker.id, notificationId);
    } finally {
      this.pendingNotifications.delete(marker.id);
    }
  }

  async removeNotification(markerId: number): Promise<void> {
    const notificationId = this.activeNotifications.get(markerId);

    if (!notificationId) {
      return;
    }

    try {
      await Notifications.dismissNotificationAsync(notificationId);
      await Notifications.cancelScheduledNotificationAsync(notificationId);
    } finally {
      this.activeNotifications.delete(markerId);
    }
  }

  async clearAll(): Promise<void> {
    const markerIds = Array.from(this.activeNotifications.keys());

    await Promise.all(
      markerIds.map((id) => this.removeNotification(id))
    );
  }
}

export const notificationManager = new NotificationManager();
