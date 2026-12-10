import React from 'react';
import { createRoot } from 'react-dom/client';
import { FoundItApp } from './foundit/App';
import './foundit/styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <FoundItApp />
  </React.StrictMode>,
);
