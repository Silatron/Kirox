import * as Notifications from 'expo-notifications';
import { Stack, useRouter, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../contexts/ThemeContext';
import { handleAuthStateChange } from '../lib/authLifecycle';
import { setupNotifications } from '../lib/notificationService';
import { initProactiveCoach, runProactiveCoachCheck } from '../lib/proactiveCoach';
import { supabase } from '../lib/supabase';
import { initWeeklyReviewReminder } from '../lib/weeklyReviewReminder';

// Sets notification handler + Android channels (kirox_reminders + alarm)
setupNotifications();

export default function RootLayout() {
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      handleAuthStateChange(event, session);
      const inTabs = segments[0] === '(tabs)';
      if (!session && inTabs) {
        router.replace('/');
      }
    });
    return () => subscription.unsubscribe();
  }, [segments]);

  useEffect(() => {
    (async () => {
      const { status } = await Notifications.getPermissionsAsync();
      if (status === 'granted') {
        initProactiveCoach();
        setTimeout(() => runProactiveCoachCheck(), 5000);
        initWeeklyReviewReminder();
      } else if (status === 'undetermined') {
        const { status: asked } = await Notifications.requestPermissionsAsync();
        if (asked === 'granted') {
          initProactiveCoach();
          setTimeout(() => runProactiveCoachCheck(), 5000);
          initWeeklyReviewReminder();
        }
      }
      // If denied, skip silently — user can enable in system settings
    })();
  }, []);

  return (
    <ThemeProvider>
    <SafeAreaProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="clock" />
        <Stack.Screen name="todo" />
        <Stack.Screen name="tasks" />
        <Stack.Screen name="habits" />
        <Stack.Screen name="goals" />
        <Stack.Screen name="review" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="bodyscan" />
        <Stack.Screen name="livecoach" />
        <Stack.Screen name="kiosk" />
        <Stack.Screen name="morning" />
        <Stack.Screen name="progress" />
      </Stack>
    </SafeAreaProvider>
    </ThemeProvider>
  );
}
