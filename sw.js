const CACHE_NAME = 'workstack-shell-1.11.0';

function isInScope(url) {
  const scope = new URL(self.registration.scope);
  return url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
}

// Push data is untrusted. Only Workstack's known hash routes may be opened.
function notificationDestination(value) {
  const scope = new URL(self.registration.scope);
  try {
    const url = new URL(typeof value === 'string' ? value : '', scope);
    if (
      !isInScope(url) ||
      url.pathname !== scope.pathname ||
      !/^#\/(?:financial-settings|expenses|savings|loans|goals|notifications|processes|notification-center|amor)(?:\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/i.test(
        url.hash,
      )
    ) {
      throw new Error('Invalid notification destination');
    }
    url.search = '';
    return url.toString();
  } catch {
    return new URL('#/notification-center', scope).toString();
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll([
          new URL('./', self.registration.scope).toString(),
          new URL('./manifest.webmanifest', self.registration.scope).toString(),
          new URL('./workstack-icon.svg', self.registration.scope).toString(),
          new URL(
            './workstack-icon-192.png',
            self.registration.scope,
          ).toString(),
          new URL(
            './workstack-icon-512.png',
            self.registration.scope,
          ).toString(),
          new URL(
            './workstack-icon-180.png',
            self.registration.scope,
          ).toString(),
        ]),
      ),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key.startsWith('workstack-shell-') && key !== CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      ),
  );
  self.clients.claim();
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data?.json() ?? {};
  } catch {
    /* use safe defaults */
  }
  const title =
    typeof payload.title === 'string'
      ? payload.title.slice(0, 160)
      : 'Workstack';
  const options = {
    body:
      typeof payload.body === 'string'
        ? payload.body.slice(0, 1000)
        : 'Abre Workstack para consultar tus alertas.',
    icon: new URL(
      './workstack-icon-192.png',
      self.registration.scope,
    ).toString(),
    badge: new URL('./workstack-icon.svg', self.registration.scope).toString(),
    data: {
      url: notificationDestination(payload.url),
      notificationId: payload.notificationId,
    },
  };
  if (payload.kind === 'amor') {
    const notificationId =
      typeof payload.notificationId === 'string' &&
      /^[0-9a-f-]{36}$/i.test(payload.notificationId)
        ? payload.notificationId
        : null;
    event.waitUntil(
      (async () => {
        const openClients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        const visibleAmorClient = openClients.find((client) => {
          if (client.visibilityState !== 'visible') return false;
          try {
            const url = new URL(client.url);
            return isInScope(url) && url.hash === '#/amor';
          } catch {
            return false;
          }
        });
        if (visibleAmorClient) {
          if (notificationId) {
            visibleAmorClient.postMessage({
              type: 'workstack-amor-notification',
              notificationId,
            });
          }
          return;
        }
        await self.registration.showNotification('Workstack', {
          body: 'Tienes una alerta. Abre Workstack para consultar los detalles.',
          icon: new URL(
            './workstack-icon-192.png',
            self.registration.scope,
          ).toString(),
          badge: new URL(
            './workstack-icon.svg',
            self.registration.scope,
          ).toString(),
          tag: notificationId ? `amor:${notificationId}` : 'amor-alert',
          data: {
            url: notificationDestination('#/amor'),
            notificationId,
          },
        });
      })(),
    );
    return;
  }
  if (typeof payload.notificationId === 'string')
    options.tag = payload.notificationId;
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      if (
        Number.isSafeInteger(payload.unreadCount) &&
        payload.unreadCount >= 0 &&
        'setAppBadge' in self.navigator
      ) {
        try {
          await self.navigator.setAppBadge(payload.unreadCount);
        } catch {
          /* optional platform feature */
        }
      }
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'revoke-amor-notifications') return;
  event.waitUntil(
    self.registration.getNotifications().then((notifications) => {
      for (const notification of notifications) {
        if (
          notification.tag.startsWith('amor:') ||
          notification.tag === 'amor-alert'
        )
          notification.close();
      }
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destination = new URL(
    notificationDestination(event.notification.data?.url),
  );
  const id = event.notification.data?.notificationId;
  if (typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id))
    destination.searchParams.set('notification', id);
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const existing = clients.find((client) => {
        try {
          return isInScope(new URL(client.url)) && 'focus' in client;
        } catch {
          return false;
        }
      });
      if (existing) {
        const navigated = await existing.navigate(destination.toString());
        if (navigated) return navigated.focus();
      }
      return self.clients.openWindow(destination.toString());
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !isInScope(new URL(request.url))) return;
  if (
    new URL(request.url).pathname.includes(
      '/storage/v1/object/authenticated/amor-private/',
    )
  ) {
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(
          async () =>
            (await caches.match(request)) ??
            caches.match(new URL('./', self.registration.scope)),
        ),
    );
    return;
  }
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ??
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
