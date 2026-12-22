"""PB-13 & PB-14 browser tests with a deterministic Maps SDK and application HTTP fixture."""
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
  window.pb14MapsScripts = [];
  window.pb14Map = null;
  window.pb14MapOptions = null;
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
    window.pb14MapsScripts.push(node.src);
    const callback = new URL(node.src).searchParams.get('callback');
    const finish = () => {
      if (sessionStorage.getItem('pb13-maps-mode') === 'invalid') {
        window.gm_authFailure();
        return;
      }
      class MapDouble {
        constructor(element, options) {
          this.listeners = {};
          this.options = options;
          window.pb14Map = this;
          window.pb14MapOptions = options;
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
EXPECTED_DIRECTIONS = "https://www.google.com/maps/dir/?api=1&destination=10.7735%2C106.6590"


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


async def fill(browser, name, image, address="", category="cafe"):
    await poll(browser, "document.querySelector('#proposal-name')", "proposal form", 20)
    await input_text(browser, "#proposal-name", name)
    await browser.evaluate(f"document.querySelector('#proposal-category').value = {json.dumps(category)}")
    if address:
        await input_text(browser, "#proposal-address", address)
    doc = await browser.send("DOM.getDocument")
    chosen = await browser.send("DOM.querySelector", {"nodeId": doc["root"]["nodeId"], "selector": "#proposal-images"})
    await browser.send("DOM.setFileInputFiles", {"nodeId": chosen["nodeId"], "files": [str(image)]})
    await poll(browser, "document.querySelector('#proposal-images').files.length === 1", "one actual upload file is selected")


async def check_place_content(browser):
    await poll(browser,
               "document.querySelector('#place-name')?.textContent === 'Café từ SE347'"
               " && document.querySelector('#place-address')?.textContent.includes('268 Lý Thường Kiệt')"
               " && document.querySelector('#place-rating')?.textContent.includes('4,25/5')"
               " && document.querySelector('#place-reviews')?.textContent.includes('Đánh giá từ dữ liệu ứng dụng')"
               f" && document.querySelector('#place-directions')?.getAttribute('href') === {json.dumps(EXPECTED_DIRECTIONS)}",
               "Place shows application name, address, R, Review and Directions URL", 20)
    assert await browser.evaluate(
        "window.pb13GpsReads === 0"
        " && document.querySelector('#place-directions')?.textContent.includes('Chỉ đường')"
        " && document.querySelector('#place-directions')?.getAttribute('target') === '_blank'"
        " && (document.querySelector('#place-directions')?.getAttribute('rel') || '').includes('noopener')"
        " && (document.querySelector('#place-directions')?.getAttribute('rel') || '').includes('noreferrer')"
        " && window.pb14MapsScripts.every(src => new URL(src).searchParams.get('libraries') === 'marker')"
    ), "Place detail must never request GPS or Google Places and must expose a safe Directions link"


async def check_place_ready_pin(browser, expected_loads=1):
    await check_place_content(browser)
    await poll(browser,
               "document.querySelector('#place-map-canvas')?.getAttribute('aria-busy') === 'false'"
               " && !document.querySelector('#place-map-canvas')?.hidden"
               " && window.pb13Marker?.map === window.pb14Map",
               "Place detail renders the read-only pin on Google Maps", 20)
    assert await browser.evaluate(
        f"window.pb13MapsLoads === {expected_loads}"
        " && window.pb14MapOptions?.center?.lat === 10.7735"
        " && window.pb14MapOptions?.center?.lng === 106.659"
        " && window.pb14MapOptions?.clickableIcons === false"
        " && window.pb13Marker?.gmpDraggable === false"
        " && window.pb13Marker?.position?.lat === 10.7735"
        " && window.pb13Marker?.position?.lng === 106.659"
        " && window.pb13Marker?.title === 'Café từ SE347'"
        " && !window.pb14Map?.listeners?.click"
        " && document.querySelector('#place-coordinates')?.textContent.includes('10.7735, 106.6590')"
    ), "Read-only pin must stay fixed at the confirmed Place coordinates"
    await click(browser, "#pb13-test-map")
    assert await browser.evaluate(
        "window.pb13Marker?.position?.lat === 10.7735 && window.pb13Marker?.position?.lng === 106.659"
    ), "Clicking the read-only Place map must not move the confirmed pin"


async def check_place_fallback(browser, *, retryable):
    await check_place_content(browser)
    await poll(browser,
               "document.querySelector('#place-map-fallback')?.textContent.includes('Không tải được Google Maps')"
               " && document.querySelector('#place-map-fallback-address')?.textContent.includes('268 Lý Thường Kiệt')"
               " && document.querySelector('#place-map-canvas')?.hidden === true",
               "Place detail shows map error fallback and text address without losing Place data", 20)
    has_retry = await browser.evaluate("Boolean(document.querySelector('#place-map-retry'))")
    assert has_retry is retryable, f"Expected retry button={retryable}, got {has_retry}"


async def run(browser):
    await browser.send("Page.addScriptToEvaluateOnNewDocument", {"source": MAPS_DOUBLE})
    await navigate(browser, "/places/place-test", "#place-name")
    await check_place_ready_pin(browser, expected_loads=1)
    reads = [r for r in control("/__test/state")["requests"] if r["path"].startswith("/api/places/")]
    read_paths = {r["path"] for r in reads}
    assert len(reads) == 4 and read_paths == {
        "/api/places/place-test",
        "/api/places/place-test/rating",
        "/api/places/place-test/attributes",
        "/api/places/place-test/posts",
    } and all(r["viewer"] == "guest" for r in reads), reads
    await click(browser, "#place-load-more-reviews")
    await poll(browser, "document.querySelector('#place-reviews')?.textContent.includes('Đánh giá cũ 20')",
               "load the next page of reviews")
    assert await browser.evaluate("window.pb13MapsLoads === 1 && window.pb13Marker?.map === window.pb14Map && window.pb13GpsReads === 0"), \
        "Paginating reviews must not reload Maps or trigger geolocation"
    print("PASS PB-14 AC1/AC2/AC4 guest sees read-only Place pin, exact Directions URL and app reviews without GPS", flush=True)

    await browser.evaluate("sessionStorage.setItem('pb13-maps-mode', 'network-error')")
    await navigate(browser, "/places/place-test", "#place-map-fallback")
    await check_place_fallback(browser, retryable=True)
    await click(browser, "#place-map-retry")
    await check_place_ready_pin(browser, expected_loads=2)
    await browser.evaluate("sessionStorage.removeItem('pb13-maps-mode')")
    print("PASS PB-14 AC3 transient Maps error preserves Place content/address and recovers on retry", flush=True)

    await navigate(browser, "/places", "#place-search-input")
    await poll(browser, "document.querySelectorAll('#place-search-results [data-place-id]').length === 10"
               " && document.querySelector('#place-search-page')?.textContent === 'Trang 1/2'",
               "guest sees the first page of approved Places", 20)
    await input_text(browser, "#place-search-input", "ca phe soc")
    await click(browser, "#place-search-submit")
    await poll(browser, "location.search === '?q=ca+phe+soc'"
               " && [...document.querySelectorAll('#place-search-results [data-place-id]')].map(e => e.dataset.placeId).join() === 'place-soc,place-soc-closed'"
               " && document.querySelector('#place-search-results').textContent.includes('Tạm đóng cửa')",
               "accent-insensitive name search keeps each branch", 20)
    await input_text(browser, "#place-search-input", "Lê Lợi")
    await click(browser, "#place-search-submit")
    await poll(browser, "[...document.querySelectorAll('#place-search-results [data-place-id]')].map(e => e.dataset.placeId).join() === 'place-soc'",
               "address search returns the branch at that address", 20)
    await input_text(browser, "#place-search-input", "yên tĩnh")
    await click(browser, "#place-search-submit")
    await poll(browser, "document.querySelector('#place-search-empty')?.textContent.includes('yên tĩnh')"
               " && !document.querySelector('#place-search-results')", "no match shows a clear empty state", 20)
    await input_text(browser, "#place-search-input", "highlands")
    await click(browser, "#place-search-submit")
    await poll(browser, "document.querySelector('#place-search-page')?.textContent === 'Trang 1/2'", "first results page", 20)
    first_page = await browser.evaluate("[...document.querySelectorAll('#place-search-results [data-place-id]')].map(e => e.dataset.placeId)")
    await click(browser, "#place-search-next")
    await poll(browser, "location.search === '?q=highlands&page=1' && document.querySelector('#place-search-page')?.textContent === 'Trang 2/2'"
               " && document.querySelector('#place-search-next').disabled", "second results page", 20)
    second_page = await browser.evaluate("[...document.querySelectorAll('#place-search-results [data-place-id]')].map(e => e.dataset.placeId)")
    assert len(first_page) == 10 and len(second_page) == 2 and not set(first_page) & set(second_page), (first_page, second_page)
    await input_text(browser, "#place-search-input", "CAFE TU SE347")
    await click(browser, "#place-search-submit")
    await poll(browser, "document.querySelector('[data-place-id=\"place-test\"] a')", "search result for the test Place", 20)
    await click(browser, '[data-place-id="place-test"] a')
    await poll(browser, "location.pathname === '/places/place-test'", "result opens its own branch ID", 20)
    await check_place_content(browser)
    searches = [r for r in control("/__test/state")["requests"] if r["path"] == "/api/places"]
    assert searches and all(r["viewer"] == "guest" for r in searches)
    print("PASS PB-25 guest searches Places by name or address with accents, empty state and stable pages", flush=True)

    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await poll(browser, 'document.querySelector("#login-password").type === "text"', "login controls hydrated", 20)
    await input_text(browser, "#login-email", "son@example.test")
    await input_text(browser, "#login-password", "Passw0rd!test")
    await click(browser, ".login-submit")
    await poll(browser, "location.pathname === '/' && document.querySelector('.profile-name')", "authenticated shell", 30)
    await click(browser, '#navMenu a[href="/place-proposals/new"]')
    await poll(browser, "location.pathname === '/place-proposals/new' && document.querySelector('#proposal-name')", "proposal form opened from main navigation", 20)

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
        await poll(browser, "(() => { const t = document.querySelector('#proposal-error')?.textContent || ''; return t.includes('tạm gián đoạn') || t.includes('Đường truyền gián đoạn'); })()", "retryable proposal failure")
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
        await click(browser, '#navMenu a[href="/"]')
        await poll(browser, "location.pathname === '/'", "return to the feed in the same document", 20)
        await click(browser, '#navMenu a[href="/place-proposals/new"]')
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
        await check_place_fallback(browser, retryable=False)
        assert await browser.evaluate("window.pb13MapsLoads === 1 && window.pb13GpsReads === 0")
        await navigate(browser, "/place-proposals/new", "#proposal-map-fallback")
        await poll(browser, "document.querySelector('#proposal-map-fallback') && window.pb13MapsLoads === 1", "an invalid Maps key shows the address fallback", 20)
        assert await browser.evaluate(
            "!Array.from(document.querySelectorAll('button')).some(button => button.textContent.includes('Thử tải lại bản đồ'))"
        ), "an invalid key has no misleading retry action"
        await fill(browser, "Quán chỉ có địa chỉ", image, address="123 Nguyễn Huệ", category="restaurant-food")
        await click(browser, '#place-proposal-form button[type=submit]')
        await poll(browser, "document.querySelector('#proposal-saved')", "address-only proposal is accepted", 20)
        body = control("/__test/state")["proposals"][-1]["body"]
        assert body["address"] == "123 Nguyễn Huệ" and body["primaryCategoryId"] == "restaurant-food"
        assert "latitude" not in body and "longitude" not in body
        print("PASS PB-14 AC3 & PB-13 Maps authentication failure preserves Place content and address-only submission", flush=True)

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
