import { createRoot } from 'react-dom/client';
import '../../../src/index.css';
import { ThemeContext } from '../../../src/lib/themeContext';
import { DialogProvider } from '../../../src/components/DialogProvider';
import Dashboard from '../../../src/pages/Dashboard';
const session = { user: { id: 'u1', email: 'student@example.com', user_metadata: { username: 'Avi' } } };
createRoot(document.getElementById('root')).render(
  <ThemeContext.Provider value={{ theme: 'light', toggleTheme: () => {}, bgType: 'none', setBgType() {}, bgColor: '#fff', setBgColor() {} }}>
    <DialogProvider><Dashboard session={session} /></DialogProvider>
  </ThemeContext.Provider>
);
