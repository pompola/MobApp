import * as Notifications from 'expo-notifications';
import { Stack } from 'expo-router';
import { LogBox } from 'react-native';

import { DatabaseGate } from '../components/DatabaseGate';
import { DatabaseProvider } from '../context/DatabaseContext';

LogBox.ignoreLogs([
  '[expo-notifications] Push notifications (remote notifications) are unavailable in Expo Go on Android',
  '`expo-notifications` functionality is not fully supported in Expo Go',
]);

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export default function RootLayout() {
  return (
    <DatabaseProvider>
      <DatabaseGate>
        <Stack>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen
            name="marker/[id]"
            options={{
              title: 'Детали места',
              headerBackTitle: 'Карта',
            }}
          />
        </Stack>
      </DatabaseGate>
    </DatabaseProvider>
  );
}
