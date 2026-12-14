# PWA Installation Guide

The `website/` app is a Progressive Web App (PWA) with a complete Web App Manifest (`/manifest.json`), Service Worker (`/service-worker.js`), and multi-resolution PNG/SVG icons.

## Chrome (Desktop & Android)
1. Open the deployed HTTPS site in Google Chrome.
2. Click the **Install App** button in the top-right header (or open Chrome's menu -> **Install TG Downloader Pro**).
3. Confirm installation. The app launches in standalone mode without browser tabs, and downloaded files continue to be managed natively by Chrome's Download Manager.

## Safari (iPhone & iPad)
1. Open the deployed HTTPS site in Safari.
2. Tap the **Install App** button in the header (or tap Safari's **Share** button).
3. Select **Add to Home Screen**.

## Browser Download Behavior Note
Service workers intentionally bypass `/api/download/*/file` streams so Chrome handles large transfers natively to disk without buffering files into browser memory.
