/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Google Sans"', 'Roboto', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        gcal: {
          shell: '#f8fafd',
          surface: '#ffffff',
          surfaceAlt: '#f0f4f9',
          hover: '#e8edf5',
          border: '#e0e3e7',
          borderLight: '#eceff3',
          blue: '#0b57d0',
          blueBright: '#1a73e8',
          blueTint: '#d3e3fd',
          text: '#1f1f1f',
          textMuted: '#444746',
          textSubtle: '#747775',
          red: '#ea4335',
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

