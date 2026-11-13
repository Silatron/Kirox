import { Pressable, GestureResponderEvent } from 'react-native';
import * as Haptics from 'expo-haptics';

// Accepts any props so it is compatible with Expo Router / React Navigation tab button
export default function HapticTab(props: any) {
  const handlePressIn = (ev: GestureResponderEvent) => {
    if (process.env.EXPO_OS === 'ios') {
      // Soft haptic feedback when pressing down on tabs
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    props.onPressIn?.(ev);
  };

  return (
    <Pressable
      {...props}
      onPressIn={handlePressIn}
      style={props.style}
    >
      {props.children}
    </Pressable>
  );
}
