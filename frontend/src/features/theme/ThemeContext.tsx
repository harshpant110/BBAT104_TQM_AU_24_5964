import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  ThemeContext,
  type AccentTheme,
  type AppearanceMode,
} from './themeContext'

const ACCENTS: AccentTheme[] = [
  'orange',
  'ocean',
  'forest',
  'violet',
  'rose',
]

function getInitialMode(): AppearanceMode {
  try {
    const saved = window.sessionStorage.getItem('serviceos-mode')
    if (saved === 'light' || saved === 'dark') return saved

    // Migrate the previous single theme setting.
    const legacy = window.sessionStorage.getItem('serviceos-theme')
    return legacy === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function getInitialAccent(): AccentTheme {
  try {
    const saved = window.sessionStorage.getItem('serviceos-accent')
    if (saved && ACCENTS.includes(saved as AccentTheme)) {
      return saved as AccentTheme
    }

    // Preserve an existing custom accent from the previous implementation.
    const legacy = window.sessionStorage.getItem('serviceos-theme')
    if (legacy && ACCENTS.includes(legacy as AccentTheme)) {
      return legacy as AccentTheme
    }

    return 'orange'
  } catch {
    return 'orange'
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<AppearanceMode>(getInitialMode)
  const [accent, setAccent] = useState<AccentTheme>(getInitialAccent)

  useEffect(() => {
    const root = document.documentElement
    root.dataset.mode = mode
    root.dataset.accent = accent

    try {
      window.sessionStorage.setItem('serviceos-mode', mode)
      window.sessionStorage.setItem('serviceos-accent', accent)
    } catch {
      // The current session still works if storage is unavailable.
    }
  }, [mode, accent])

  const toggleMode = useCallback(() => {
    setMode((current) => current === 'dark' ? 'light' : 'dark')
  }, [])

  const value = useMemo(
    () => ({ mode, setMode, toggleMode, accent, setAccent }),
    [mode, toggleMode, accent],
  )

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  )
}
