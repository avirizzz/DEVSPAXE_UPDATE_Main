import { createContext } from 'react';

// Theme + background settings, provided by App. Lives in its own file so
// App.jsx exports only components (keeps React Fast Refresh working).
export const ThemeContext = createContext();
