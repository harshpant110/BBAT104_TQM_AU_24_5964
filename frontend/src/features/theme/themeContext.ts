import { createContext } from 'react'

export type AppearanceMode = 'dark' | 'light'
export type AccentTheme = 'orange' | 'ocean' | 'forest' | 'violet' | 'rose'

export interface ThemeContextValue {
  mode: AppearanceMode
  setMode: (mode: AppearanceMode) => void
  toggleMode: () => void
  accent: AccentTheme
  setAccent: (accent: AccentTheme) => void
}

export const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  setMode: () => {},
  toggleMode: () => {},
  accent: 'orange',
  setAccent: () => {},
})
