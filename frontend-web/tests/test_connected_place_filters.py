"""Connected Chrome E2E tests for /places discovery & filters."""
import json

from run_connected import control
from test_connected_places import GEO_COUNTER_SCRIPT, block_maps, login
from test_next import BASE_URL, check, click, input_text, poll, submit, viewport


async def authed_post(browser, path, body):
    return await browser.evaluate(
        '''(async () => {
          const session = JSON.parse(sessionStorage.getItem('vibesocial.session.v1'));
          const response = await fetch(%s, {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + session.accessToken,
              'Content-Type': 'application/json',
              'Idempotency-Key': 'e2e-' + Math.random().toString(36).slice(2),
            },
            body: %s,
          });
          return { status: response.status, payload: await response.json() };
        })()''' % (json.dumps(path), json.dumps(json.dumps(body)))
    )


async def check_viewport_theme_locale(browser, width, height, theme, locale_btn):
    from connected_ui_helpers import set_theme, switch_locale
    expected_lang = "en" if locale_btn == "locale-en" else "vi"
    await switch_locale(browser, expected_lang)
    await viewport(browser, width, height)
    await set_theme(browser, theme)
    expected_label = "Places" if expected_lang == "en" else "Địa điểm"
    expected_cat = "All" if expected_lang == "en" else "Tất cả"
    await poll(browser, f'document.body.textContent.includes({json.dumps(expected_label)}) && document.querySelector(\'[data-testid="place-filter-category-all"]\')?.textContent?.includes({json.dumps(expected_cat)})', f"localized filter UI ({expected_lang}) at {width}x{height}")
    await check(
        browser,
        'document.documentElement.scrollWidth <= window.innerWidth',
        f"zero horizontal overflow on /places at {width}x{height} ({theme}/{expected_lang})",
    )


def seed_discovery_places():
    places = [
        {
            "place": {
                "id": "hl-loi",
                "name": "Highlands Coffee",
                "primaryCategoryId": "cafe",
                "secondaryCategoryIds": ["bakery", "study"],
                "businessStatus": "ACTIVE",
                "recordStatus": "ACTIVE",
                "priceLevel": "MODERATE",
                "areaId": "hcm-quan-1",
                "location": {
                    "address": "86 Lê Lợi, Quận 1, TP.HCM",
                    "latitude": 10.77,
                    "longitude": 106.7,
                },
            },
            "posts": [],
            "rating": {"placeId": "hl-loi", "rating": 4.0, "nReview": 2, "summaryVersion": 1},
            "attributes": {
                "advantages": [
                    {"attributeId": "drink-quality", "name": "Chất lượng đồ uống", "averageScore": 4.6, "respondents": 4, "positiveRatio": 0.75},
                    {"attributeId": "quiet-space", "name": "Không gian yên tĩnh", "averageScore": 3.5, "respondents": 2, "positiveRatio": 0.5},
                ],
                "disadvantages": [],
                "hasMore": False,
            },
            "amenities": ["wifi", "parking", "power-outlets"],
        },
        {
            "place": {
                "id": "hl-hue",
                "name": "Highlands Coffee",
                "primaryCategoryId": "cafe",
                "secondaryCategoryIds": [],
                "businessStatus": "ACTIVE",
                "recordStatus": "ACTIVE",
                "priceLevel": "UPSCALE",
                "areaId": "hcm-quan-1",
                "location": {
                    "address": "12 Nguyễn Huệ, Quận 1, TP.HCM",
                    "latitude": 10.774,
                    "longitude": 106.703,
                },
            },
            "posts": [],
            "rating": {"placeId": "hl-hue", "rating": 4.25, "nReview": 2, "summaryVersion": 1},
            "attributes": {
                "advantages": [
                    {"attributeId": "drink-quality", "name": "Chất lượng đồ uống", "averageScore": 4.8, "respondents": 5, "positiveRatio": 0.8},
                    {"attributeId": "quiet-space", "name": "Không gian yên tĩnh", "averageScore": 4.5, "respondents": 4, "positiveRatio": 0.75},
                ],
                "disadvantages": [],
                "hasMore": False,
            },
            "amenities": ["wifi", "air-conditioning"],
        },
        {
            "place": {
                "id": "muoi",
                "name": "Cà Phê Muối Chú Long",
                "primaryCategoryId": "cafe",
                "secondaryCategoryIds": [],
                "businessStatus": "TEMPORARILY_CLOSED",
                "recordStatus": "ACTIVE",
                "priceLevel": "BUDGET",
                "areaId": "dl-da-lat",
                "location": {
                    "address": "25 Đường 3 Tháng 2, Đà Lạt",
                    "latitude": None,
                    "longitude": None,
                },
            },
            "posts": [],
            "rating": {"placeId": "muoi", "rating": 4.6, "nReview": 5, "summaryVersion": 1},
            "attributes": {
                "advantages": [
                    {"attributeId": "drink-quality", "name": "Chất lượng đồ uống", "averageScore": 4.4, "respondents": 3, "positiveRatio": 0.67},
                ],
                "disadvantages": [
                    {"attributeId": "quiet-space", "name": "Không gian yên tĩnh", "averageScore": 2.1, "respondents": 4, "negativeRatio": 0.75},
                ],
                "hasMore": False,
            },
            "amenities": ["wifi", "parking", "takeaway"],
        },
        {
            "place": {
                "id": "pho",
                "name": "Phở Thìn 13 Lò Đúc",
                "primaryCategoryId": "restaurant-food",
                "secondaryCategoryIds": [],
                "businessStatus": "ACTIVE",
                "recordStatus": "ACTIVE",
                "priceLevel": None,
                "areaId": "hn-hai-ba-trung",
                "location": {
                    "address": "13 Lò Đúc, Hai Bà Trưng, Hà Nội",
                    "latitude": None,
                    "longitude": None,
                },
            },
            "posts": [],
            "rating": {"placeId": "pho", "rating": 3.4, "nReview": 3, "summaryVersion": 1},
            "attributes": {
                "advantages": [
                    {"attributeId": "food-quality", "name": "Chất lượng món ăn", "averageScore": 4.5, "respondents": 5, "positiveRatio": 0.8},
                ],
                "disadvantages": [],
                "hasMore": False,
            },
            "amenities": ["air-conditioning", "delivery"],
        },
        {
            "place": {
                "id": "archived",
                "name": "Cà Phê Muối lưu trữ",
                "primaryCategoryId": "cafe",
                "secondaryCategoryIds": [],
                "businessStatus": "ACTIVE",
                "recordStatus": "ARCHIVED",
                "priceLevel": "BUDGET",
                "areaId": "hcm-quan-1",
                "location": {
                    "address": "Đà Lạt",
                    "latitude": None,
                    "longitude": None,
                },
            },
            "posts": [],
            "rating": {"placeId": "archived", "rating": 5.0, "nReview": 4, "summaryVersion": 1},
            "attributes": {
                "advantages": [
                    {"attributeId": "drink-quality", "name": "Chất lượng đồ uống", "averageScore": 5.0, "respondents": 4, "positiveRatio": 1.0},
                ],
                "disadvantages": [],
                "hasMore": False,
            },
            "amenities": ["wifi", "parking"],
        },
    ]
    for payload in places:
        res = control("/__test/seed-place", payload)
        assert res["data"]["seeded"] == payload["place"]["id"]


async def run(browser):
    seed_discovery_places()

    # Guest access to /places stays on /places, renders places without /proposals CTA, and makes zero geolocation calls.
    await browser.send("Page.addScriptToEvaluateOnNewDocument", {"source": GEO_COUNTER_SCRIPT})
    await block_maps(browser)
    await browser.send("Page.navigate", {"url": f"{BASE_URL}/places"})
    await poll(
        browser,
        '''location.pathname === "/places"
           && document.querySelector('[data-testid="place-discovery-summary"]') !== null
           && document.querySelector('[data-testid="place-card-hl-loi"]') !== null
           && document.querySelector('[data-testid="place-card-archived"]') === null''',
        "guest can browse /places without login redirect",
        timeout=15,
    )
    await check(
        browser,
        'document.querySelector(\'[data-testid="place-discovery-propose-cta"]\') === null && document.querySelector(\'a[href="/proposals"]\') === null && window.__geoCalls === 0',
        "guest on /places hides /proposals CTA and makes zero geolocation calls",
    )
    # Auth-only routes like /proposals must still redirect guests to /login.
    await browser.send("Page.navigate", {"url": f"{BASE_URL}/proposals"})
    await poll(
        browser,
        'location.pathname === "/login" && document.querySelector("#login-email") !== null',
        "guest on /proposals redirects to /login",
        timeout=15,
    )
    await check(browser, "window.__geoCalls === 0", "guest redirect from /proposals makes zero geolocation calls")

    # Authenticated E2E journey starting on browser passed into run().
    await viewport(browser, 1440, 900)
    await login(browser, "son@example.test")

    # Seed a PUBLIC SHARE post on `pho` containing "yên tĩnh" to prove post content never leaks into place search.
    post_res = await authed_post(
        browser,
        "/api/posts",
        {
            "postType": "SHARE",
            "visibility": "PUBLIC",
            "placeId": "pho",
            "content": "Không gian yên tĩnh bí mật trong bài viết",
        },
    )
    assert post_res["status"] == 201, f"expected 201 for share post, got {post_res}"

    await poll(
        browser,
        'document.querySelector(\'[data-testid="spatial-explore-places-link"]\')?.getAttribute("href") === "/places"',
        "SpatialMapRail renders /places CTA link on /",
    )
    await click(browser, 'nav#navMenu a[href="/places"]')
    await poll(
        browser,
        'location.pathname === "/places" && document.querySelector(\'[data-testid="place-discovery-summary"]\') !== null',
        "navigated to /places via AppShell nav",
        timeout=15,
    )

    await poll(
        browser,
        '''(() => {
          const cards = [...document.querySelectorAll('[data-testid^="place-card-"]:not([data-testid^="place-card-view-"]):not([data-testid^="place-card-rating-"]):not([data-testid^="place-card-status-"]):not([data-testid^="place-card-directions-"]):not([data-testid^="place-card-price-"]):not([data-testid^="place-card-area-"]):not([data-testid^="place-card-cover-"])')];
          return cards.length === 4
            && document.querySelector('[data-testid="place-card-hl-loi"]') !== null
            && document.querySelector('[data-testid="place-card-hl-hue"]') !== null
            && document.querySelector('[data-testid="place-card-muoi"]') !== null
            && document.querySelector('[data-testid="place-card-pho"]') !== null
            && document.querySelector('[data-testid="place-card-archived"]') === null
            && document.querySelector('[data-testid="place-card-price-hl-loi"]') !== null
            && document.querySelector('[data-testid="place-card-area-hl-loi"]') !== null
            && document.querySelector('[data-testid="place-card-price-pho"]') === null
            && document.querySelector('[data-testid="place-card-area-pho"]') !== null;
        })()''',
        "initial /places shows 4 ACTIVE places, excludes ARCHIVED, and renders non-null price/area badges",
    )
    await check(
        browser,
        'document.querySelectorAll(\'script[src*="maps.googleapis.com"]\').length === 0 && window.__geoCalls === 0',
        "zero Google Maps script tags or geolocation calls on /places",
    )
    await poll(
        browser,
        '''(() => {
          const attrChip = document.querySelector('[data-testid="place-filter-attr-drink-quality"]');
          const amenityChip = document.querySelector('[data-testid="place-filter-amenity-wifi"]');
          const priceChip = document.querySelector('[data-testid="place-filter-price-BUDGET"]');
          const areaChip = document.querySelector('[data-testid="place-filter-area-hcm-quan-1"]');
          return document.querySelector('[data-testid="place-filter-upcoming-seams"]') === null
            && Boolean(attrChip && !attrChip.disabled && amenityChip && !amenityChip.disabled && priceChip && !priceChip.disabled && areaChip && !areaChip.disabled)
            && document.querySelectorAll('[data-testid^="place-filter-amenity-"]').length === 10
            && document.querySelectorAll('[data-testid^="place-filter-price-"]:not([data-testid="place-filter-price-group"])').length === 4
            && document.querySelectorAll('[data-testid^="place-filter-area-"]:not([data-testid="place-filter-area-group"])').length === 13;
        })()''',
        "interactive attribute, amenity, price, and area chips rendered",
    )

    # Expand progressive-disclosure advanced filters panel before clicking inner chips
    await browser.evaluate('const d = document.querySelector(\'[data-testid="place-advanced-filters"]\'); if (d) d.open = true;')

    # Attribute filter (`drink-quality`) -> 3 places (`hl-loi`, `hl-hue`, `muoi`), excludes `pho` & `archived`.
    await click(browser, '[data-testid="place-filter-attr-drink-quality"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-filter-attr-drink-quality"]')?.getAttribute('aria-pressed') === 'true'
           && document.querySelector('[data-testid="place-filter-remove-attr-drink-quality"]') !== null
           && document.querySelector('[data-testid="place-card-hl-loi"]') !== null
           && document.querySelector('[data-testid="place-card-hl-hue"]') !== null
           && document.querySelector('[data-testid="place-card-muoi"]') !== null
           && document.querySelector('[data-testid="place-card-pho"]') === null
           && document.querySelector('[data-testid="place-card-archived"]') === null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes('3')''',
        "attributeIds=drink-quality narrows list to 3 places with active pill",
    )

    # Add `quiet-space` -> narrows to ONLY `hl-hue` (`hl-loi` 50% tie excluded, `muoi` disadvantage excluded).
    await click(browser, '[data-testid="place-filter-attr-quiet-space"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-filter-remove-attr-quiet-space"]') !== null
           && document.querySelector('[data-testid="place-card-hl-hue"]') !== null
           && document.querySelector('[data-testid="place-card-hl-loi"]') === null
           && document.querySelector('[data-testid="place-card-muoi"]') === null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes('1')''',
        "attributeIds=drink-quality+quiet-space narrows to hl-hue only",
    )

    # Remove `quiet-space` pill -> restores 3 places; then clear attributes.
    await click(browser, '[data-testid="place-filter-remove-attr-quiet-space"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-filter-remove-attr-quiet-space"]') === null
           && document.querySelector('[data-testid="place-card-hl-loi"]') !== null
           && document.querySelector('[data-testid="place-card-muoi"]') !== null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes('3')''',
        "removing quiet-space pill restores 3 drink-quality places",
    )
    await click(browser, '[data-testid="place-filter-clear"]')
    await poll(
        browser,
        'document.querySelector(\'[data-testid="place-discovery-summary"]\')?.innerText.includes("4")',
        "clear restores 4 ACTIVE places before amenity flow",
    )

    # Amenity filters (`wifi` + `parking`) -> `hl-loi` & `muoi` (`hl-hue` lacks parking, `archived` excluded).
    await click(browser, '[data-testid="place-filter-amenity-wifi"]')
    await click(browser, '[data-testid="place-filter-amenity-parking"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-filter-amenity-wifi"]')?.getAttribute('aria-pressed') === 'true'
           && document.querySelector('[data-testid="place-filter-amenity-parking"]')?.getAttribute('aria-pressed') === 'true'
           && document.querySelector('[data-testid="place-card-hl-loi"]') !== null
           && document.querySelector('[data-testid="place-card-muoi"]') !== null
           && document.querySelector('[data-testid="place-card-hl-hue"]') === null
           && document.querySelector('[data-testid="place-card-archived"]') === null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes('2')''',
        "amenityIds=wifi+parking narrows list to hl-loi and muoi",
    )

    # Combine with category=cafe + minRating=4.5 -> only `muoi` (4.6)
    await click(browser, '[data-testid="place-filter-category-cafe"]')
    await click(browser, '[data-testid="place-filter-rating-4.5"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-filter-category-cafe"]')?.getAttribute('aria-pressed') === 'true'
           && document.querySelector('[data-testid="place-filter-rating-4.5"]')?.getAttribute('aria-pressed') === 'true'
           && document.querySelector('[data-testid="place-card-muoi"]') !== null
           && document.querySelector('[data-testid="place-card-hl-loi"]') === null
           && document.querySelector('[data-testid="place-card-hl-hue"]') === null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes('1')''',
        "combined category + minRating + amenityIds narrows list to muoi",
    )

    # Clear all filters
    await click(browser, '[data-testid="place-filter-clear"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-filter-active-pills"]') === null
           && document.querySelector('[data-testid="place-card-pho"]') !== null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes("4")''',
        "clear all restores all 4 ACTIVE places and removes active pills",
    )

    # Price & Area filters (`priceLevels=BUDGET,MODERATE` -> `hl-loi`, `muoi`; `areaIds=hcm-quan-1` -> `hl-loi`; + 7-way combine + empty)
    await click(browser, '[data-testid="place-filter-price-BUDGET"]')
    await click(browser, '[data-testid="place-filter-price-MODERATE"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-filter-remove-price-BUDGET"]') !== null
           && document.querySelector('[data-testid="place-filter-remove-price-MODERATE"]') !== null
           && document.querySelector('[data-testid="place-card-hl-loi"]') !== null
           && document.querySelector('[data-testid="place-card-muoi"]') !== null
           && document.querySelector('[data-testid="place-card-hl-hue"]') === null
           && document.querySelector('[data-testid="place-card-pho"]') === null
           && document.querySelector('[data-testid="place-card-archived"]') === null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes("2")''',
        "priceLevels=BUDGET+MODERATE narrows list to hl-loi and muoi",
    )
    await click(browser, '[data-testid="place-filter-area-hcm-quan-1"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-filter-remove-area-hcm-quan-1"]') !== null
           && document.querySelector('[data-testid="place-card-hl-loi"]') !== null
           && document.querySelector('[data-testid="place-card-muoi"]') === null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes("1")''',
        "adding areaIds=hcm-quan-1 narrows list to hl-loi only",
    )
    await click(browser, '[data-testid="place-filter-price-UPSCALE"]')
    await click(browser, '[data-testid="place-filter-category-cafe"]')
    await click(browser, '[data-testid="place-filter-rating-4"]')
    await click(browser, '[data-testid="place-filter-attr-drink-quality"]')
    await click(browser, '[data-testid="place-filter-amenity-wifi"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-card-hl-loi"]') !== null
           && document.querySelector('[data-testid="place-card-hl-hue"]') !== null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes("2")''',
        "7-way combined filters return hl-loi and hl-hue",
    )
    await click(browser, '[data-testid="place-filter-remove-price-BUDGET"]')
    await click(browser, '[data-testid="place-filter-remove-area-hcm-quan-1"]')
    await click(browser, '[data-testid="place-filter-area-hn-hai-ba-trung"]')
    await poll(
        browser,
        'document.querySelector(\'[data-testid="place-discovery-empty"]\') !== null',
        "mismatched areaIds yields empty state",
    )
    await click(browser, '[data-testid="place-filter-clear"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-filter-active-pills"]') === null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes("4")''',
        "clear after price/area flow restores 4 ACTIVE places",
    )

    # Keyword query from post content ("yên tĩnh") must return empty state (zero post-content leakage)
    await input_text(browser, '[data-testid="place-filter-search"]', 'yên tĩnh')
    await submit(browser, '[data-testid="place-filter-form"]')
    await poll(
        browser,
        'document.querySelector(\'[data-testid="place-discovery-empty"]\') !== null && document.querySelector(\'[data-testid="place-discovery-empty-clear"]\') !== null',
        "post-content keyword yields empty discovery state",
    )
    await click(browser, '[data-testid="place-discovery-empty-clear"]')
    await poll(
        browser,
        'document.querySelector(\'[data-testid="place-card-pho"]\') !== null && document.querySelector(\'[data-testid="place-discovery-summary"]\')?.innerText.includes("4")',
        "empty-state clear button restores 4 places",
    )

    # Vietnamese folded query ("da lat") returns ONLY active `muoi`, never `archived`
    await input_text(browser, '[data-testid="place-filter-search"]', 'da lat')
    await submit(browser, '[data-testid="place-filter-form"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-card-muoi"]') !== null
           && document.querySelector('[data-testid="place-card-archived"]') === null
           && document.querySelector('[data-testid="place-card-hl-loi"]') === null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes('1')''',
        "folded Vietnamese keyword 'da lat' finds only active muoi",
    )
    await click(browser, '[data-testid="place-filter-search-clear"]')
    await poll(
        browser,
        'document.querySelector(\'[data-testid="place-discovery-summary"]\')?.innerText.includes("4")',
        "search input clear button restores 4 places",
    )

    # Client-side validation guard (>10 unique keywords)
    await input_text(browser, '[data-testid="place-filter-search"]', 'w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11')
    await poll(
        browser,
        'document.querySelector(\'[data-testid="place-filter-validation"]\') !== null && document.querySelector(\'[data-testid="place-filter-submit"]\')?.disabled === true',
        "client validation blocks >10 keyword submission",
    )
    await click(browser, '[data-testid="place-filter-search-clear"]')
    await poll(
        browser,
        'document.querySelector(\'[data-testid="place-filter-validation"]\') === null && document.querySelector(\'[data-testid="place-discovery-summary"]\')?.innerText.includes("4")',
        "clearing invalid input clears alert and restores results",
    )

    # Error & retry recovery path (simulated 503 on amenity-filtered query; raw 5xx text must be sanitized)
    control("/__test/fail-next", {"method": "GET", "path": "/api/places", "status": 503, "message": "Amenity filter service is temporarily unavailable"})
    await click(browser, '[data-testid="place-filter-amenity-wifi"]')
    await poll(
        browser,
        '''(() => {
          const retry = document.querySelector('[data-testid="place-discovery-retry"]');
          const alert = retry?.closest('[role="alert"]');
          return Boolean(retry && alert && alert.textContent.trim().length > 0 && !alert.textContent.includes("Amenity filter service is temporarily unavailable"));
        })()''',
        "failed amenity-filtered /api/places request shows sanitized 503 alert and retry button",
    )
    await click(browser, '[data-testid="place-discovery-retry"]')
    await poll(
        browser,
        '''document.querySelector('[data-testid="place-discovery-retry"]') === null
           && document.querySelector('[data-testid="place-card-muoi"]') !== null
           && document.querySelector('[data-testid="place-card-hl-hue"]') !== null
           && document.querySelector('[data-testid="place-card-hl-loi"]') !== null
           && document.querySelector('[data-testid="place-discovery-summary"]')?.innerText.includes('3')''',
        "retry recovers /api/places?amenityIds=wifi with 3 matching places",
    )
    await click(browser, '[data-testid="place-filter-clear"]')
    await poll(
        browser,
        'document.querySelector(\'[data-testid="place-discovery-summary"]\')?.innerText.includes("4")',
        "clear after retry restores 4 places",
    )

    # Navigate to /places/hl-loi and back via detail-back-link
    await click(browser, '[data-testid="place-card-view-hl-loi"]')
    await poll(
        browser,
        '''location.pathname === "/places/hl-loi"
           && document.querySelector('[data-testid="detail-back-link"]')?.getAttribute("href") === "/places"
           && document.querySelector('[data-testid="place-detail-price"]') !== null
           && document.querySelector('[data-testid="place-detail-area"]') !== null''',
        "card click opens /places/hl-loi with backHref=/places and price/area badges",
        timeout=15,
    )
    await click(browser, '[data-testid="detail-back-link"]')
    await poll(
        browser,
        'location.pathname === "/places" && document.querySelector(\'[data-testid="place-discovery-summary"]\') !== null',
        "detail-back-link returns to /places",
        timeout=15,
    )

    # Responsive & bilingual / theme verification across desktop, mobile, and narrow 320px viewports
    await check_viewport_theme_locale(browser, 1440, 900, "dark", "locale-en")
    await check_viewport_theme_locale(browser, 375, 812, "light", "locale-vi")
    await check_viewport_theme_locale(browser, 320, 640, "dark", "locale-en")

    # Verify live /api/amenities, /api/areas, multi-value filters in queryAll, zero unsupported params, and zero geolocation.
    state = control("/__test/state")
    amenity_requests = [req for req in state["requests"] if req["method"] == "GET" and req["path"] == "/api/amenities"]
    assert any(req["status"] == 200 for req in amenity_requests), f"expected 200 GET /api/amenities: {amenity_requests}"
    area_requests = [req for req in state["requests"] if req["method"] == "GET" and req["path"] == "/api/areas"]
    assert any(req["status"] == 200 for req in area_requests), f"expected 200 GET /api/areas: {area_requests}"
    place_requests = [req for req in state["requests"] if req["method"] == "GET" and req["path"] == "/api/places"]
    assert place_requests, "expected recorded GET /api/places requests"
    assert any(len(req["queryAll"].get("attributeIds", [])) >= 2 for req in place_requests), f"expected multi attributeIds: {place_requests}"
    assert any(len(req["queryAll"].get("amenityIds", [])) >= 2 for req in place_requests), f"expected multi amenityIds: {place_requests}"
    assert any(
        req["queryAll"].get("minPriceLevel") == ["1"] and req["queryAll"].get("maxPriceLevel") == ["2"]
        for req in place_requests
    ), f"expected minPriceLevel/maxPriceLevel range: {place_requests}"
    assert any(len(req["queryAll"].get("areaId", [])) == 1 for req in place_requests), f"expected areaId: {place_requests}"
    forbidden_p1 = {"minPrice", "maxPrice", "priceRange", "priceLevel", "area", "district", "radius"}
    assert all(forbidden_p1.isdisjoint(req["queryAll"].keys()) for req in place_requests), f"unsupported params leaked: {place_requests}"
    assert any(req["query"].get("q") == "da lat" for req in place_requests), f"expected q=da lat request: {place_requests}"
    await check(browser, "window.__geoCalls === 0", "entire discovery journey made zero geolocation calls")
