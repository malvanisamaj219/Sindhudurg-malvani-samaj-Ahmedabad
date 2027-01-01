const CACHE_NAME = 'smmt-portal-v14-modular';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/01-firebase-sync.js',
  './js/02-auth-roles.js',
  './js/03-member-portal.js',
  './js/04-state-navigation.js',
  './js/05-directory-committees.js',
  './js/06-registrations-lani.js',
  './js/07-donations-regfees.js',
  './js/08-receipts-whatsapp.js',
  './js/09-budget-hisheb.js',
  './js/10-backup-print-excel.js',
  './js/11-trust-audit-sammelans.js',
  './js/12-trust-pro-suite.js',
  './js/13-archive-init.js',
  './assets/logo.png',
  './manifest.json'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {}));
});

self.addEventListener('fetch', (e) => {
  e.respondWith(
    caches.match(e.request).then((res) => res || fetch(e.request))
  );
});
