import { createContext, useContext, useState, type ReactNode } from "react"

// Scenes from github.com/0kzh/glisse/tree/91ea5e9/site/src/backdrops.
const backgrounds = [
  { value: "black", label: "Black", image: null },
  { value: "white", label: "White", image: null },
  { value: "ventura", label: "Ventura", image: "/backdrops/ventura.webp" },
  { value: "sonoma", label: "Sonoma", image: "/backdrops/sonoma.webp" },
  { value: "ipad", label: "iPadOS 26", image: "/backdrops/ipad.webp" },
  { value: "sky", label: "Sky", image: "/backdrops/sky.webp" },
  { value: "plain", label: "Plain", image: null },
] as const

type Background = (typeof backgrounds)[number]
type Theme = "light" | "dark"
type ThemeBackgrounds = Record<Theme, Background>
const themeKey = "klados-theme"
const backgroundKey = "klados-background"
const AppearanceContext = createContext<{
  theme: Theme
  selectedBackgrounds: ThemeBackgrounds
  chooseTheme(value: Theme): void
  chooseBackground(theme: Theme, value: string): void
} | null>(null)

export const backgroundOptions = backgrounds.map(({ value, label }) => ({ value, label }))

export function initialTheme(): Theme {
  const saved = localStorage.getItem(themeKey)
  if (saved === "dark" || saved === "light") return saved
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

function backgroundFor(value: string | null): Background {
  return backgrounds.find((background) => background.value === value) ?? backgrounds[0]
}

export function SiteBackdrop({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(initialTheme)
  const [selectedBackgrounds, setSelectedBackgrounds] = useState<ThemeBackgrounds>(() => {
    const previous = localStorage.getItem(backgroundKey)
    return {
      light: backgroundFor(localStorage.getItem(`${backgroundKey}-light`) ?? previous),
      dark: backgroundFor(localStorage.getItem(`${backgroundKey}-dark`) ?? previous),
    }
  })
  const background = selectedBackgrounds[theme]

  function chooseTheme(value: Theme) {
    localStorage.setItem(themeKey, value)
    document.documentElement.dataset.theme = value
    setTheme(value)
  }
  function chooseBackground(mode: Theme, value: string) {
    const next = backgroundFor(value)
    localStorage.setItem(`${backgroundKey}-${mode}`, next.value)
    setSelectedBackgrounds((current) => ({ ...current, [mode]: next }))
  }

  return <AppearanceContext.Provider value={{ theme, selectedBackgrounds, chooseTheme, chooseBackground }}>
    <div data-glisse-refraction={background.image ? undefined : "off"}>
      <div className="site-backdrop" data-background={background.value} aria-hidden="true">
        {background.image && <img data-glisse-backdrop="" src={background.image} alt="" draggable={false} />}
      </div>
      {children}
    </div>
  </AppearanceContext.Provider>
}

export function useAppearance() {
  const appearance = useContext(AppearanceContext)
  if (!appearance) throw new Error("useAppearance requires SiteBackdrop")
  return appearance
}
