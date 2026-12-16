/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Google Sans"', 'Roboto', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        gcal: {
          shell: 'rgb(var(--gcal-shell) / <alpha-value>)',
          surface: 'rgb(var(--gcal-surface) / <alpha-value>)',
          elevated: 'rgb(var(--gcal-elevated) / <alpha-value>)',
          surfaceAlt: 'rgb(var(--gcal-surface-alt) / <alpha-value>)',
          hover: 'rgb(var(--gcal-hover) / <alpha-value>)',
          border: 'rgb(var(--gcal-border) / <alpha-value>)',
          borderLight: 'rgb(var(--gcal-border-light) / <alpha-value>)',
          blue: 'rgb(var(--gcal-blue) / <alpha-value>)',
          blueBright: 'rgb(var(--gcal-blue-bright) / <alpha-value>)',
          blueTint: 'rgb(var(--gcal-blue-tint) / <alpha-value>)',
          onBlue: 'rgb(var(--gcal-on-blue) / <alpha-value>)',
          selectedBg: 'rgb(var(--gcal-selected-bg) / <alpha-value>)',
          selectedText: 'rgb(var(--gcal-selected-text) / <alpha-value>)',
          text: 'rgb(var(--gcal-text) / <alpha-value>)',
          textMuted: 'rgb(var(--gcal-text-muted) / <alpha-value>)',
          textSubtle: 'rgb(var(--gcal-text-subtle) / <alpha-value>)',
          red: 'rgb(var(--gcal-red) / <alpha-value>)',
          green: 'rgb(var(--gcal-green) / <alpha-value>)',
          greenBg: 'rgb(var(--gcal-green-bg) / <alpha-value>)',
          todayBg: 'rgb(var(--gcal-today-bg) / <alpha-value>)',
          subtleTint: 'rgb(var(--gcal-subtle-tint) / <alpha-value>)',
        },
      },
      boxShadow: {
        'gcal-fab': '0 1px 3px 0 rgba(60,64,67,0.3), 0 4px 8px 3px rgba(60,64,67,0.15)',
        'gcal-popover':
          '0 24px 38px 3px rgba(0,0,0,0.14), 0 9px 46px 8px rgba(0,0,0,0.12), 0 11px 15px -7px rgba(0,0,0,0.2)',
        'gcal-event':
          '0 1px 2px 0 rgba(60,64,67,0.18), 0 1px 3px 1px rgba(60,64,67,0.1)',
        'gcal-event-active':
          '0 6px 10px 0 rgba(0,0,0,0.14), 0 1px 18px 0 rgba(0,0,0,0.12), 0 3px 5px -1px rgba(0,0,0,0.2)',
      },
    },
  },
  plugins: [],
};
