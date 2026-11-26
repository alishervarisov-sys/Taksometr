import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

// Android packages the panel locally and handles its requests in WebViewClient.
// A browser worker would bypass that embedded copy on later navigations.
const isAndroidWebView = /; wv\)|\bWebView\b/i.test(navigator.userAgent);
if (!isAndroidWebView && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/admin-sw.js', { scope: '/', updateViaCache: 'none' })
      .catch(error => console.warn('ZaKi Admin installation support unavailable', error));
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
