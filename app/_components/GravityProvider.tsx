"use client";

import { ThemeProvider, configure } from "@gravity-ui/uikit";

configure({ lang: "ru" });

export function GravityProvider({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider theme="light" rootClassName="g-root g-root_theme_light">
      {children}
    </ThemeProvider>
  );
}
