import AsyncStorage from '@react-native-async-storage/async-storage';
import { themes, type ThemeId } from '../constants/theme';

const KEY = 'kirox_theme_v1';

export async function loadThemeId(): Promise<ThemeId> {
  try {
    const stored = await AsyncStorage.getItem(KEY);
    if (stored && stored in themes) return stored as ThemeId;
  } catch {}
  return 'dark';
}

export async function saveThemeId(id: ThemeId): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, id);
  } catch {}
}
