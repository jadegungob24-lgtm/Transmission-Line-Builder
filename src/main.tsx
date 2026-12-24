import { createRoot } from 'react-dom/client';
import App from './App';
import { startCloud } from './core/cloud';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-700.css';
import './styles.css';
import './workspace.css';

createRoot(document.getElementById('root')!).render(<App />);
void startCloud();
