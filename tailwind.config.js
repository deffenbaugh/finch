/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        sp: {
          blue: "#1f5fa8",
          navy: "#163e6e",
          ribbon: "#eef2f7",
          border: "#c9d3df",
          select: "#cfe3fb",
        },
      },
      fontSize: { xxs: "10px" },
    },
  },
  plugins: [],
};
