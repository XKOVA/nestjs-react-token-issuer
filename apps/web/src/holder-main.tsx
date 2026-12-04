import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { NotificationsProvider } from './components/Notifications.js';
import { DemoTourProvider } from './components/DemoTour.js';
import { HolderApp } from './holder/App.js';
import './style.css';
import './experience.css';
import './tour.css';
import './holder/style.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <NotificationsProvider>
      <DemoTourProvider scope="sandbox">
        <HolderApp />
      </DemoTourProvider>
    </NotificationsProvider>
  </StrictMode>,
);
