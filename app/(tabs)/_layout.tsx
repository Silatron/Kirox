import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Animated, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import HapticTab from '../../components/haptic-tab';
import { useTheme } from '../../contexts/ThemeContext';

// Theme-specific emoji per tab — only defined for fun/character themes
const THEME_ICONS: Record<string, Record<string, string>> = {
  arni:    { index: '🏠', calendar: '📋', health: '💪', lifestyle: '🏋️', messages: '🧠', settings: '⚙️' },
  minions: { index: '🍌', calendar: '📅', health: '💛', lifestyle: '😁', messages: '👁️', settings: '🔧' },
  kombat:  { index: '⚔️', calendar: '🗡️', health: '🩸', lifestyle: '🥊', messages: '💀', settings: '⚙️' },
  matrix:  { index: '💊', calendar: '🖥️', health: '🔬', lifestyle: '🌐', messages: '👾', settings: '🕶️' },
  ocean:   { index: '🏡', calendar: '🗓️', health: '🐠', lifestyle: '🌊', messages: '🐙', settings: '🐚' },
  barbie:  { index: '🏠', calendar: '💅', health: '💗', lifestyle: '👛', messages: '💋', settings: '✨' },
};

function AnimatedEmojiIcon({ emoji, focused }: { emoji: string; focused: boolean }) {
  const scale = useRef(new Animated.Value(1)).current;
  const wasAnim = useRef(false);

  useEffect(() => {
    if (focused && !wasAnim.current) {
      wasAnim.current = true;
      Animated.sequence([
        Animated.spring(scale, { toValue: 1.4, useNativeDriver: true, speed: 28, bounciness: 16 }),
        Animated.spring(scale, { toValue: 1.0, useNativeDriver: true, speed: 20, bounciness: 6 }),
      ]).start(() => { wasAnim.current = false; });
    }
  }, [focused, scale]);

  return (
    <Animated.Text style={{ fontSize: 22, transform: [{ scale }] }}>
      {emoji}
    </Animated.Text>
  );
}

type IoniconsName = React.ComponentProps<typeof Ionicons>['name'];

function HapticTabBarButton(props: any) {
  return <HapticTab {...props} />;
}

export default function TabLayout() {
  const { theme, themeId } = useTheme();
  const insets = useSafeAreaInsets();
  const emojiSet = THEME_ICONS[themeId] ?? null;
  const isLight = theme.id === 'light';

  // Safe-area-aware tab bar sizing — prevents overlap with gesture nav bar
  const bottomPad = Math.max(insets.bottom, Platform.OS === 'android' ? 10 : 4) + 4;
  const tabHeight = (Platform.OS === 'android' ? 52 : 48) + bottomPad;

  function tabIcon(outline: IoniconsName, filled: IoniconsName, tabName: string) {
    function TabBarIcon({ color, size, focused }: { color: string; size: number; focused: boolean }) {
      const emoji = emojiSet?.[tabName];
      if (emoji) return <AnimatedEmojiIcon emoji={emoji} focused={focused} />;
      return <Ionicons name={focused ? filled : outline} size={size} color={color} />;
    }
    TabBarIcon.displayName = `${tabName}TabBarIcon`;
    return TabBarIcon;
  }

  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        tabBarActiveTintColor: theme.tabActive,
        tabBarInactiveTintColor: theme.subtle,
        tabBarLabelStyle: { fontSize: 10, fontWeight: '800', letterSpacing: 0.3 },
        tabBarStyle: {
          backgroundColor: theme.tabBar,
          borderTopColor: theme.tabBarBorder,
          borderTopWidth: 0.5,
          height: tabHeight,
          paddingBottom: bottomPad,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: isLight ? 0.06 : 0.28,
          shadowRadius: isLight ? 12 : 10,
          elevation: isLight ? 12 : 8,
        },
        headerStyle: { backgroundColor: theme.bg },
        headerTintColor: theme.text,
        headerShadowVisible: false,
        tabBarButton: HapticTabBarButton,
      }}
    >
      <Tabs.Screen name="index"     options={{ title: 'Home',      tabBarIcon: tabIcon('home-outline', 'home', 'index') }} />
      <Tabs.Screen name="workout"   options={{ title: 'Workout',   headerShown: false, tabBarIcon: tabIcon('barbell-outline', 'barbell', 'workout') }} />
      <Tabs.Screen name="nutrition" options={{ title: 'Nutrition', headerShown: false, tabBarIcon: tabIcon('restaurant-outline', 'restaurant', 'nutrition') }} />
      <Tabs.Screen name="trainer"   options={{ title: 'AI Trainer', headerShown: false, tabBarIcon: tabIcon('chatbubbles-outline', 'chatbubbles', 'trainer') }} />
      <Tabs.Screen name="calendar"  options={{ title: 'Planner',   headerShown: false, tabBarIcon: tabIcon('calendar-outline', 'calendar', 'calendar') }} />
      <Tabs.Screen name="health"    options={{ href: null, headerShown: false }} />
      <Tabs.Screen name="lifestyle" options={{ href: null, headerShown: false }} />
      <Tabs.Screen name="messages"  options={{ href: null, headerShown: false }} />
      <Tabs.Screen name="settings"  options={{ title: 'Settings', headerShown: false, tabBarIcon: tabIcon('settings-outline', 'settings', 'settings') }} />
      <Tabs.Screen name="profile"   options={{ href: null, headerShown: false }} />
      <Tabs.Screen name="shopping"  options={{ href: null, headerShown: false }} />
    </Tabs>
  );
}
