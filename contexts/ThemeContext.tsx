import React, { createContext, useContext, useEffect, useState } from 'react';
import { themes, type AppTheme, type ThemeId } from '../constants/theme';
import { loadThemeId, saveThemeId } from '../lib/themeStore';

type ThemeContextValue = {
  theme: AppTheme;
  themeId: ThemeId;
  setThemeId: (id: ThemeId) => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  theme: themes.dark,
  themeId: 'dark',
  setThemeId: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeId, setThemeIdState] = useState<ThemeId>('dark');

  useEffect(() => {
    loadThemeId().then(id => setThemeIdState(id));
  }, []);

  const setThemeId = async (id: ThemeId) => {
    setThemeIdState(id);
    await saveThemeId(id);
  };

  return (
    <ThemeContext.Provider value={{ theme: themes[themeId], themeId, setThemeId }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
