/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/app.html'],
  theme: {
    extend: {
      colors: {
        navy: { DEFAULT: '#112A56', hover: '#0B1D3D', light: '#1E4282' },
        brandteal: { DEFAULT: '#008A8E', hover: '#006E71' },
        accent: '#0EA5E9',
      },
      fontFamily: { sans: ['Inter', 'IBM Plex Sans Arabic', 'system-ui', 'sans-serif'] },
    },
  },
  plugins: [],
};
