const CACHE_NAME = 'co-ganh-v12';
const CORE_ASSETS = [
  './',
  './index.html'
];

// Cài đặt Service Worker & lưu sẵn giao diện cốt lõi để chạy khi mất mạng
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
});

// Kích hoạt phiên bản mới & dọn dẹp bộ nhớ đệm của các phiên bản cũ
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((oldName) => caches.delete(oldName))
      )
    ).then(() => self.clients.claim())
  );
});

// Nhận lệnh cập nhật ngay lập tức từ người dùng trong ứng dụng
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Chiến lược tải tài nguyên: ưu tiên lấy nhanh từ cache, cập nhật ngầm khi có mạng, không lỗi khi offline
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Chỉ cache tài nguyên cùng tên miền (GitHub Pages)
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cachedResponse) => {
        const networkFetch = fetch(req)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const clone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
            }
            return networkResponse;
          })
          .catch(() => null);

        // Nếu mất mạng và là yêu cầu mở trang, luôn trả về index.html đã cache
        if (req.mode === 'navigate') {
          return cachedResponse || networkFetch || caches.match('./index.html');
        }

        return cachedResponse || networkFetch;
      })
    );
  }
});
