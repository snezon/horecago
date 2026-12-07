import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-inter)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Monaco", "Consolas", "monospace"],
      },
      colors: {
        // Единая нейтральная монохромная палитра Horeca.tech (без зеленоватого оттенка)
        ink: {
          50: "#FAFAFB",
          100: "#F4F4F5",
          200: "#E4E4E7",
          300: "#D4D4D8",
          400: "#A1A1AA",
          500: "#71717A",
          600: "#52525B",
          700: "#3F3F46",
          800: "#27272A",
          900: "#111111",
          950: "#09090B",
        },
        // Единый брендовый акцент Horeca.tech — индиго (согласован с .btn-accent и новыми экранами)
        accent: {
          50: "#EEF2FF",
          100: "#E0E7FF",
          200: "#C7D2FE",
          300: "#A5B4FC",
          400: "#818CF8",
          500: "#4F46E5",
          600: "#4338CA",
          700: "#3730A3",
        },
        // Акцент экономии, роста и подтверждённых проверок
        mint: {
          50: "#ECFDF5",
          100: "#D1FAE5",
          200: "#A7F3D0",
          300: "#6EE7B7",
          500: "#10B981",
          700: "#047857",
          900: "#064E3B",
        },
        // Сигнал аномалий / экстрастаффа / рисков СБ
        signal: {
          50: "#FFF1F2",
          100: "#FFE4E6",
          200: "#FECDD3",
          500: "#E5484D",
          600: "#DC2626",
          700: "#B91C1C",
        },
      },
      boxShadow: {
        pill: "0 8px 30px -8px rgb(19 23 21 / 0.10), 0 1px 2px 0 rgb(19 23 21 / 0.05)",
        card: "0 1px 2px 0 rgb(19 23 21 / 0.03), 0 4px 16px -6px rgb(19 23 21 / 0.05)",
        "card-hover": "0 10px 28px -8px rgb(19 23 21 / 0.10), 0 2px 6px -1px rgb(19 23 21 / 0.04)",
      },
    },
  },
  plugins: [],
};
export default config;
