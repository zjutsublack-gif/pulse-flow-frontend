import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { recoverUpdatedDeployment } from './lib/deploymentRecovery';

window.addEventListener('vite:preloadError', () => {
  void recoverUpdatedDeployment();
});

createRoot(document.getElementById('root')!).render(<App />);
