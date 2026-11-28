import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { GoogleOAuthProvider } from '@react-oauth/google'
import { Capacitor } from '@capacitor/core'
import './index.css'
import App from './App.jsx'

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'https://notesapp-t4yc.onrender.com').replace(/\/+$/, '');

// Route all API calls directly to live Render backend with Auth token when running inside Native App
if (Capacitor.isNativePlatform()) {
  const originalFetch = window.fetch;
  window.fetch = function(resource, init) {
    let finalUrl = resource;
    const isBackendApi = typeof resource === 'string' && (resource.startsWith('/api/') || resource.includes(API_BASE_URL));

    if (typeof resource === 'string' && resource.startsWith('/api/')) {
      finalUrl = `${API_BASE_URL}${resource}`;
    }
    
    // Only attach Backend Authorization token for our NoteShare API, NEVER for third-party Cloudflare R2 / S3 presigned URLs or CDNs
    if (isBackendApi) {
      const token = localStorage.getItem('token');
      const newInit = init ? { ...init } : {};
      const headers = new Headers(init?.headers || {});
      
      if (token && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      
      newInit.headers = headers;
      return originalFetch.call(this, finalUrl, newInit);
    }
    
    return originalFetch.call(this, finalUrl, init);
  };
}

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';

// Register PWA Service Worker on web browsers (Capacitor bundles assets natively)
if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service Worker registration failed:', err);
    });
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      <App />
    </GoogleOAuthProvider>
  </StrictMode>,
)
