import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { StyleProp, TouchableOpacity, ViewStyle } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';

// Small back chip for screens that open full-screen without a header.
// Goes back if there's somewhere to go, otherwise home.
export default function BackButton({ style }: { style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { theme } = useTheme();
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
      style={[
        {
          width: 38,
          height: 38,
          borderRadius: 12,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.card,
          borderWidth: 1,
          borderColor: theme.border,
          marginBottom: 8,
        },
        style,
      ]}
    >
      <Ionicons name="chevron-back" size={22} color={theme.text} />
    </TouchableOpacity>
  );
}
