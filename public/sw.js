// Пуш приходит сюда даже когда вкладки нет — это единственный способ показать
// уведомление закрытому сайту.
self.addEventListener("push", (event) => {
  if (!event.data) return;
  let payload;
  try {
    payload = event.data.json();
  } catch {
    payload = { title: "Horeca.tech", body: event.data.text() || "", url: "/" };
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || "Horeca.tech", {
      body: payload.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: payload.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      // Уже открытую вкладку не дублируем, а переводим на нужный адрес.
      for (const client of list) {
        if ("focus" in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
