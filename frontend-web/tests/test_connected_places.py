"""PB-13 browser tests with a deterministic Maps SDK and application HTTP fixture."""
import base64
import json
from pathlib import Path
import tempfile

from test_connected_posts import BASE_URL, control
from test_next import click, input_text, poll


MAPS_DOUBLE = r"""
(() => {
  window.pb13MapsLoads = 0;
  window.pb13GpsReads = 0;
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    get() { window.pb13GpsReads++; throw new Error('Place did not need GPS'); },
  });
  const timeout = window.setTimeout;
  window.setTimeout = (callback, delay, ...args) => timeout(
    callback, delay === 12000 && sessionStorage.getItem('pb13-maps-mode') === 'slow' && !window.pb13Retrying ? 100 : delay, ...args,
  );
  const append = HTMLHeadElement.prototype.appendChild;
  const point = (lat, lng) => ({lat: () => lat, lng: () => lng});
  HTMLHeadElement.prototype.appendChild = function(node) {
    if (!(node instanceof HTMLScriptElement) || !node.src.startsWith('https://maps.googleapis.com/maps/api/js?')) {
      return append.call(this, node);
    }
    window.pb13MapsLoads++;
    const callback = new URL(node.src).searchParams.get('callback');
    const finish = () => {
      if (sessionStorage.getItem('pb13-maps-mode') === 'invalid') {
        window.gm_authFailure();
        return;
      }
      class MapDouble {
        constructor(element) {
          this.listeners = {};
          for (const [id, text, action] of [
            ['pb13-test-map', 'Chọn vị trí thử', () => this.listeners.click?.({latLng: point(10.71, 106.61)})],
            ['pb13-test-drag', 'Kéo ghim thử', () => {
              const marker = window.pb13Marker;
              if (!marker?.map || !marker.gmpDraggable) throw new Error('Expected a draggable marker on the map');
              marker.position = point(10.77351234, 106.65987654);
              marker.dispatchEvent(new Event('gmp-dragend'));
            }],
          ]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.id = id;
            button.textContent = text;
            button.addEventListener('click', action);
            element.appendChild(button);
          }
        }
        addListener(name, listener) {
          this.listeners[name] = listener;
          if (name === 'tilesloaded') queueMicrotask(() => this.listeners[name]?.({}));
          return { remove: () => delete this.listeners[name] };
        }
        getCenter() { return point(10.7, 106.6); }
        getMapCapabilities() { return {isAdvancedMarkersAvailable: true}; }
      }
      class MarkerDouble extends EventTarget {
        constructor(options) { super(); Object.assign(this, options); window.pb13Marker = this; }
      }
      window.google = { maps: { Map: MapDouble, marker: { AdvancedMarkerElement: MarkerDouble } } };
      window[callback]();
    };
    const mode = sessionStorage.getItem('pb13-maps-mode');
    if (mode === 'slow') window.pb13FinishMaps = finish;
    else if (mode === 'network-error' && window.pb13MapsLoads === 1) {
      queueMicrotask(() => node.dispatchEvent(new Event('error')));
    } else queueMicrotask(finish);
    return node;
  };
})();
"""

PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNioAAAAASUVORK5CYII="


async def navigate(browser, route, selector):
    previous_document = await browser.evaluate("performance.timeOrigin")
    await browser.send("Page.navigate", {"url": BASE_URL + route})
    await poll(
        browser,
        f"performance.timeOrigin !== {json.dumps(previous_document)}"
        f" && location.pathname === {json.dumps(route)}"
        f" && document.querySelector({json.dumps(selector)}) !== null",
        "open " + route,
        timeout=30,
    )


async def fill(browser, name, image, address=""):
    await poll(browser, "document.querySelector('#proposal-name')", "proposal form", 20)
    await input_text(browser, "#proposal-name", name)
    await browser.evaluate("document.querySelector('#proposal-category').value = 'cafe'")
    if address:
        await input_text(browser, "#proposal-address", address)
    doc = await browser.send("DOM.getDocument")
    chosen = await browser.send("DOM.querySelector", {"nodeId": doc["root"]["nodeId"], "selector": "#proposal-images"})
    await browser.send("DOM.setFileInputFiles", {"nodeId": chosen["nodeId"], "files": [str(image)]})
    await poll(browser, "document.querySelector('#proposal-images').files.length === 1", "one actual upload file is selected")


async def check_place(browser):
    await poll(browser,
               "document.querySelector('#place-name')?.textContent === 'Café từ SE347'"
               " && document.querySelector('#place-address')?.textContent.includes('268 Lý Thường Kiệt')"
               " && document.querySelector('#place-rating')?.textContent.includes('4,25/5')"
               " && document.querySelector('#place-reviews')?.textContent.includes('Đánh giá từ dữ liệu ứng dụng')",
               "Place shows application name, address, R and Review", 20)
    assert await browser.evaluate("window.pb13MapsLoads === 0 && window.pb13GpsReads === 0")


async def run(browser):
    await browser.send("Page.addScriptToEvaluateOnNewDocument", {"source": MAPS_DOUBLE})
    await navigate(browser, "/places/place-test", "#place-name")
    await check_place(browser)
    reads = [r for r in control("/__test/state")["requests"] if r["path"].startswith("/api/places/")]
    assert len(reads) == 3 and all(r["viewer"] == "guest" for r in reads)
    await click(browser, "#place-load-more-reviews")
    await poll(browser, "document.querySelector('#place-reviews')?.textContent.includes('Đánh giá cũ 20')",
               "load the next page of reviews")
    print("PASS guest reads Place and paginates app reviews without loading Maps or requesting GPS", flush=True)

    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await poll(browser, 'document.querySelector("#login-password").type === "text"', "login controls hydrated", 20)
    await input_text(browser, "#login-email", "son@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "location.pathname === '/' && document.querySelector('.profile-name')", "authenticated shell", 30)
    await navigate(browser, "/explore", 'a[href="/place-proposals/new"]')
    await poll(browser, "!document.querySelector('#mainContent > [role=\"status\"]')", "explore data settled before clicking proposal link", 20)
    await click(browser, 'a[href="/place-proposals/new"]')
    await poll(browser, "location.pathname === '/place-proposals/new' && document.querySelector('#proposal-name')", "proposal form opened from Explore", 20)

    with tempfile.TemporaryDirectory(prefix="pb13-photo-") as folder:
        image = Path(folder) / "place.png"
        image.write_bytes(base64.b64decode(PNG))
        await fill(browser, "Café đã kéo ghim", image)
        await poll(browser, "document.querySelector('#pb13-test-map') && document.querySelector('[aria-label=\"Bản đồ chọn vị trí\"]').getAttribute('aria-busy') === 'false'", "Maps script and draggable marker loaded", 20)
        await click(browser, "#pb13-test-map")
        await poll(browser, "document.querySelector('#proposal-selected-pin')?.textContent.includes('10.710000')", "click selects initial pin")
        await click(browser, "#pb13-test-drag")
        await poll(browser, "document.querySelector('#proposal-selected-pin')?.textContent.includes('10.773512')", "drag updates pin")
        control("/__test/fail-next", {"path": "/api/place-proposals", "method": "POST", "message": "Đường truyền gián đoạn"})
        await click(browser, '#place-proposal-form button[type=submit]')
        await poll(browser, "document.querySelector('#proposal-error')?.textContent.includes('Đường truyền gián đoạn')", "retryable proposal failure")
        await click(browser, '#place-proposal-form button[type=submit]')
        await poll(browser, "document.querySelector('#proposal-saved')", "retry sends the proposal", 20)
        state = control("/__test/state")
        writes = [r for r in state["requests"] if r["path"] == "/api/place-proposals"]
        assert len(writes) == 2 and writes[0]["idempotencyKey"] == writes[1]["idempotencyKey"]
        assert len(state["uploads"]) == 1 and len(state["proposals"]) == 1
        assert writes[1]["body"]["latitude"] == 10.77351234 and writes[1]["body"]["longitude"] == 106.65987654
        print("PASS final drag coordinates, uploaded image ID and identical retry key", flush=True)

        await browser.evaluate("sessionStorage.setItem('pb13-maps-mode', 'slow')")
        await navigate(browser, "/place-proposals/new", "#proposal-map-fallback")
        await click(browser, '#navMenu a[href="/explore"]')
        await poll(browser, "location.pathname === '/explore' && document.querySelector('a[href=\"/place-proposals/new\"]')",
                   "return to Explore in the same document", 20)
        await click(browser, 'a[href="/place-proposals/new"]')
        await poll(browser, "location.pathname === '/place-proposals/new' && document.querySelector('#proposal-map-fallback')",
                   "reopen the form while the first script is still pending", 20)
        await browser.evaluate("window.pb13Retrying = true")
        await click(browser, "#proposal-map-retry")
        await poll(browser, "!document.querySelector('#proposal-map-fallback')", "retry starts another map attempt")
        await browser.evaluate("window.pb13FinishMaps()")
        await poll(browser, "window.pb13MapsLoads === 1 && document.querySelector('#pb13-test-map')",
                   "retry reuses the in-flight SDK and restores the map")
        print("PASS retry waits for the same slow SDK across form visits", flush=True)

        await browser.evaluate("sessionStorage.setItem('pb13-maps-mode', 'network-error')")
        await navigate(browser, "/place-proposals/new", "#proposal-map-retry")
        await fill(browser, "Café thử lại bản đồ", image, address="123 Nguyễn Huệ")
        await click(browser, "#proposal-map-retry")
        await poll(browser, "window.pb13MapsLoads === 2 && document.querySelector('#pb13-test-map')",
                   "retry loads a new SDK after a definitive network failure")
        assert await browser.evaluate(
            "document.querySelector('#proposal-name').value === 'Café thử lại bản đồ'"
            " && document.querySelector('#proposal-address').value === '123 Nguyễn Huệ'"
            " && document.querySelector('#proposal-images').files.length === 1"
        ), "retry preserves the proposal form"
        print("PASS retry recovers from a network error without clearing the form", flush=True)

        await browser.evaluate("sessionStorage.setItem('pb13-maps-mode', 'invalid')")
        await navigate(browser, "/places/place-test", "#place-name")
        await check_place(browser)
        await navigate(browser, "/place-proposals/new", "#proposal-map-fallback")
        await poll(browser, "document.querySelector('#proposal-map-fallback') && window.pb13MapsLoads === 1", "an invalid Maps key shows the address fallback", 20)
        assert await browser.evaluate(
            "!Array.from(document.querySelectorAll('button')).some(button => button.textContent.includes('Thử tải lại bản đồ'))"
        ), "an invalid key has no misleading retry action"
        await fill(browser, "Café chỉ có địa chỉ", image, address="123 Nguyễn Huệ")
        await click(browser, '#place-proposal-form button[type=submit]')
        await poll(browser, "document.querySelector('#proposal-saved')", "address-only proposal is accepted", 20)
        body = control("/__test/state")["proposals"][-1]["body"]
        assert body["address"] == "123 Nguyễn Huệ" and "latitude" not in body and "longitude" not in body
        print("PASS Maps authentication failure preserves Place content and address-only submission", flush=True)

        await navigate(browser, "/place-proposals/new", "#proposal-name")
        await fill(browser, "Đề xuất khi đổi phiên", image, address="123 Nguyễn Huệ")
        await browser.evaluate("""
            (() => {
                const fetchBefore = window.fetch;
                window.fetch = (url, options) => {
                    if (String(url).includes('/api/place-proposals') && options?.method === 'POST') {
                        const key = 'vibesocial.signed-out.user-1';
                        const marker = crypto.randomUUID();
                        localStorage.setItem(key, marker);
                        window.dispatchEvent(new StorageEvent('storage', {key, newValue: marker}));
                        return Promise.resolve(new Response('{}'));
                    }
                    return fetchBefore(url, options);
                };
            })()
        """)
        await click(browser, '#place-proposal-form button[type=submit]')
        await poll(browser, "location.pathname === '/login' && document.querySelector('.toast')?.textContent.includes('Phiên đăng nhập đã thay đổi')",
                   "session-change notice remains visible after returning to login", 20)
        print("PASS proposal interruption is reported after cross-tab sign-out", flush=True)
