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
        'gcal-popover': '0 4px 16px rgba(0,0,0,0.14), 0 1px 4px rgba(0,0,0,0.08)',
      },
    },
  },
  plugins: [],
};

