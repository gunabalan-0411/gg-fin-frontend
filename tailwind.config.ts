import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
    "./node_modules/@tremor/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Geist", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["Geist Mono", "ui-monospace", "SF Mono", "Menlo", "monospace"],
      },
      colors: {
        border:      "hsl(var(--border))",
        input:       "hsl(var(--input))",
        ring:        "hsl(var(--ring))",
        background:  "hsl(var(--background))",
        foreground:  "hsl(var(--foreground))",
        primary: {
          DEFAULT:    "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT:    "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT:    "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT:    "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        destructive: {
          DEFAULT:    "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        card: {
          DEFAULT:    "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        popover: {
          DEFAULT:    "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        // Riso Garden semantic roles (values in src/index.css, switch with light / dark)
        positive: {
          tint:  "rgb(var(--positive-tint) / <alpha-value>)",
          line:  "rgb(var(--positive-line) / <alpha-value>)",
          solid: "rgb(var(--positive-solid) / <alpha-value>)",
          ink:   "rgb(var(--positive-ink) / <alpha-value>)",
        },
        negative: {
          tint:  "rgb(var(--negative-tint) / <alpha-value>)",
          line:  "rgb(var(--negative-line) / <alpha-value>)",
          solid: "rgb(var(--negative-solid) / <alpha-value>)",
          ink:   "rgb(var(--negative-ink) / <alpha-value>)",
        },
        neutral: {
          tint:  "rgb(var(--neutral-tint) / <alpha-value>)",
          line:  "rgb(var(--neutral-line) / <alpha-value>)",
          solid: "rgb(var(--neutral-solid) / <alpha-value>)",
          ink:   "rgb(var(--neutral-ink) / <alpha-value>)",
        },
        "on-solid": "rgb(var(--on-solid) / <alpha-value>)",
      },
      borderRadius: {
        lg:  "var(--radius)",
        md:  "calc(var(--radius) - 2px)",
        sm:  "calc(var(--radius) - 4px)",
        xl:  "calc(var(--radius) + 4px)",
        "2xl": "calc(var(--radius) + 8px)",
      },
      boxShadow: {
        sm:  "0 1px 0 hsl(var(--foreground)/.04), 0 1px 2px hsl(var(--foreground)/.04)",
        DEFAULT: "0 1px 0 hsl(var(--foreground)/.04), 0 4px 14px hsl(var(--foreground)/.06)",
        lg:  "0 12px 40px hsl(var(--foreground)/.10)",
      },
    },
  },
  plugins: [],
};

export default config;
