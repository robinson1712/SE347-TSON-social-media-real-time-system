"""Connected browser tests for SE214-24 /places/[id] (AT-42, AT-43, AT-45, AT-46)."""
from run_connected import chrome, control
from test_connected_screens import navigate
from test_next import check, click, input_text, poll, submit

GEO_COUNTER_SCRIPT = r'''(() => {
  window.__geoCalls = 0;
  try {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition() { window.__geoCalls += 1; },
        watchPosition() { window.__geoCalls += 1; return 1; },
        clearWatch() {},
      },
    });
  } catch {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition = () => { window.__geoCalls += 1; };
      navigator.geolocation.watchPosition = () => { window.__geoCalls += 1; return 1; };
    }
  }
})();'''

FAKE_PLACE_MAPS_SCRIPT = r'''(() => {
  class FakeMap {
    constructor(element, options) {
      this.element = element;
      this.options = options;
      this.center = options.center;
      window.__placeFakeMap = this;
    }
    setCenter(center) { this.center = center; }
    panTo(center) { this.center = center; }
    getCenter() { return { lat: () => this.center.lat, lng: () => this.center.lng }; }
    addListener() { return { remove() {} }; }
  }
  class FakeMarker {
    constructor(options) {
      Object.assign(this, options);
      window.__placeFakeMarker = this;
    }
    addListener() { return { remove() {} }; }
  }
  window.google = {
    maps: {
      event: { trigger() {} },
      importLibrary: async name =>
        name === 'maps' ? { Map: FakeMap } : name === 'marker' ? { AdvancedMarkerElement: FakeMarker } : {},
    },
  };
})();'''


async def block_maps(browser):
    await browser.send("Network.enable")
    await browser.send("Network.setCacheDisabled", {"cacheDisabled": True})
    await browser.send(
        "Network.setBlockedURLs",
        {
            "urls": [
                "*://maps.googleapis.com/*",
                "*://maps.gstatic.com/*",
            ]
        },
    )


async def login(browser, email):
    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await check(browser, 'document.querySelector("#login-password").type === "text"', "login controls hydrated")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", "account login", timeout=30)


async def run(browser):
    control(
        "/__test/seed-place",
        {
            "place": {
                "id": "place-1",
                "name": "Cà phê Góc Sân",
                "primaryCategoryId": "cafe",
                "secondaryCategoryIds": [],
                "businessStatus": "ACTIVE",
                "recordStatus": "ACTIVE",
                "location": {
                    "address": "227 Nguyễn Văn Cừ, Q.5, TP.HCM",
                    "latitude": 10.7735,
                    "longitude": 106.659,
                },
            },
            "posts": [
                {
                    "postId": "rev-public-1",
                    "postType": "REVIEW",
                    "visibility": "PUBLIC",
                    "placeId": "place-1",
                    "authorId": "user-2",
                    "content": "Cà phê rang mộc rất thơm",
                    "publishedAt": "2026-11-22T09:00:00Z",
                    "mediaUrls": [],
                    "review": {"authorScore": 5},
                },
                {
                    "postId": "rev-friends-1",
                    "postType": "REVIEW",
                    "visibility": "FRIENDS",
                    "placeId": "place-1",
                    "authorId": "user-2",
                    "content": "Không gian yên tĩnh, phù hợp học nhóm",
                    "publishedAt": "2026-11-22T10:00:00Z",
                    "mediaUrls": [],
                    "review": {"authorScore": 4},
                },
            ],
            "rating": {
                "placeId": "place-1",
                "rating": 4.5,
                "nReview": 2,
                "summaryVersion": 1,
            },
        },
    )

    # Scenario 1: Guest AT-46 + AT-42 + AT-43 (Google Maps)
    await browser.send(
        "Page.addScriptToEvaluateOnNewDocument",
        {"source": GEO_COUNTER_SCRIPT + "\n" + FAKE_PLACE_MAPS_SCRIPT},
    )
    await navigate(browser, "/places/place-1", '[data-testid="place-directions-link"]')
    await poll(
        browser,
        '''(() => {
          const canvas = document.querySelector('[data-testid="place-map-canvas"]');
          return canvas?.dataset.mapReady === 'true'
            && canvas?.dataset.mapProvider === 'google'
            && window.__placeFakeMarker !== undefined;
        })()''',
        "AT-42 read-only Google Maps marker rendered",
    )
    await check(browser, "location.pathname === '/places/place-1'", "AT-46 guest stays on /places/place-1 without login redirect")
    await check(browser, "window.__geoCalls === 0", "AT-46 zero navigator.geolocation calls for guest")
    await check(
        browser,
        '''(() => {
          const canvas = document.querySelector('[data-testid="place-map-canvas"]');
          return canvas?.dataset.mapLat === '10.7735'
            && canvas?.dataset.mapLng === '106.659'
            && canvas?.dataset.markerLat === '10.7735'
            && canvas?.dataset.markerLng === '106.659'
            && canvas?.dataset.mapDraggable === 'false'
            && window.__placeFakeMarker?.position?.lat === 10.7735
            && window.__placeFakeMarker?.position?.lng === 106.659
            && window.__placeFakeMarker?.gmpDraggable === false;
        })()''',
        "AT-42 non-draggable Google Maps marker placed at exact saved coordinates",
    )
    await check(
        browser,
        '''(() => {
          const link = document.querySelector('[data-testid="place-directions-link"]');
          return link?.getAttribute('href') === 'https://www.google.com/maps/dir/?api=1&destination=10.7735%2C106.659'
            && link?.getAttribute('target') === '_blank'
            && link?.getAttribute('rel') === 'noopener noreferrer';
        })()''',
        "AT-43 directions link uses exact Google Maps destination URL in new tab",
    )
    await poll(
        browser,
        "document.body.innerText.includes('4.5') && document.body.innerText.includes('Người dùng ẩn danh')",
        "SE214 rating and anonymous friends review rendered for guest",
    )
    await check(
        browser,
        "document.body.innerText.includes('Cà phê Góc Sân') && document.body.innerText.includes('227 Nguyễn Văn Cừ, Q.5, TP.HCM') && document.body.innerText.includes('Không gian yên tĩnh, phù hợp học nhóm')",
        "SE214 place metadata and review content rendered for guest",
    )
    await check(
        browser,
        "document.querySelectorAll('a[href^=\"/profile/\"]').length === 0",
        "Guest place page renders zero /profile/ links",
    )
    state = control("/__test/state")
    place_requests = [r for r in state["requests"] if r["path"] == "/api/places/place-1" and r["method"] == "GET"]
    assert place_requests and all(r.get("actor") is None for r in place_requests), f"Guest request sent auth: {place_requests}"

    # Scenario 2: Maps failure fallback AT-45
    async with chrome() as fallback_browser:
        await fallback_browser.send("Page.addScriptToEvaluateOnNewDocument", {"source": GEO_COUNTER_SCRIPT})
        await block_maps(fallback_browser)
        await navigate(fallback_browser, "/places/place-1", '[data-testid="place-directions-link"]')
        await poll(
            fallback_browser,
            "document.querySelector('[aria-label=\"Bản đồ địa điểm\"] [role=\"alert\"]') !== null",
            "AT-45 accessible map error alert rendered when Google Maps fails",
        )
        await poll(
            fallback_browser,
            "document.body.innerText.includes('4.5') && document.body.innerText.includes('Người dùng ẩn danh')",
            "AT-45 SE214 rating and reviews remain visible during map fallback",
        )
        await check(
            fallback_browser,
            "document.body.innerText.includes('Cà phê Góc Sân') && document.body.innerText.includes('227 Nguyễn Văn Cừ, Q.5, TP.HCM') && document.querySelector('[data-testid=\"place-directions-link\"]')?.getAttribute('href') === 'https://www.google.com/maps/dir/?api=1&destination=10.7735%2C106.659' && window.__geoCalls === 0",
            "AT-45 place info and directions link remain usable when Google Maps fails",
        )

    # Scenario 3: Authenticated Friend view
    async with chrome() as friend_browser:
        await friend_browser.send(
            "Page.addScriptToEvaluateOnNewDocument",
            {"source": GEO_COUNTER_SCRIPT + "\n" + FAKE_PLACE_MAPS_SCRIPT},
        )
        await login(friend_browser, "son@example.test")
        await navigate(friend_browser, "/places/place-1", '[data-testid="place-directions-link"]')
        await poll(
            friend_browser,
            "document.querySelector('nav#navMenu') !== null && document.body.innerText.includes('Không gian yên tĩnh, phù hợp học nhóm')",
            "Authenticated friend view renders inside AppShell with reviews",
        )
        await check(
            friend_browser,
            "document.body.innerText.includes('Bạn Kiểm Thử') && !document.body.innerText.includes('Người dùng ẩn danh') && window.__geoCalls === 0",
            "Authenticated friend sees full author name instead of anonymous placeholder",
        )

    # Scenario 4: Missing Place 404
    async with chrome() as missing_browser:
        await missing_browser.send("Page.addScriptToEvaluateOnNewDocument", {"source": GEO_COUNTER_SCRIPT})
        await navigate(missing_browser, "/places/does-not-exist", "#mainContent")
        await poll(
            missing_browser,
            "document.body.innerText.includes('Không tìm thấy địa điểm')",
            "Missing place renders clean not-found empty state",
        )

    # Scenario 5: Coordinate-less legacy place (latitude: null, longitude: null)
    control(
        "/__test/seed-place",
        {
            "place": {
                "id": "place-no-pin",
                "name": "Quán Cũ Chưa Ghim",
                "primaryCategoryId": "restaurant-food",
                "secondaryCategoryIds": [],
                "businessStatus": "ACTIVE",
                "recordStatus": "ACTIVE",
                "location": {
                    "address": "12 Lê Lợi, Q.1, TP.HCM",
                    "latitude": None,
                    "longitude": None,
                },
            },
            "posts": [],
            "rating": {"placeId": "place-no-pin", "rating": None, "nReview": 0, "summaryVersion": 1},
        },
    )
    async with chrome() as legacy_browser:
        await legacy_browser.send("Page.addScriptToEvaluateOnNewDocument", {"source": GEO_COUNTER_SCRIPT})
        await navigate(legacy_browser, "/places/place-no-pin", "#mainContent")
        await poll(
            legacy_browser,
            "document.body.innerText.includes('Quán Cũ Chưa Ghim') && document.body.innerText.includes('chưa có tọa độ')",
            "Coordinate-less legacy place renders address and no-pin notice",
        )
        await check(
            legacy_browser,
            "document.querySelector('[data-testid=\"place-directions-link\"]') === null && document.querySelector('[role=\"alert\"]') === null && window.__geoCalls === 0",
            "Coordinate-less place omits Directions link, emits zero alerts, and makes zero geolocation calls",
        )
