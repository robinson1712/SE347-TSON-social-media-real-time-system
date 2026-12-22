"""Independent User/Admin sessions against aligned SE214-22 / SE214-28 / OpenAPI PB-02 fixture."""
import base64
from contextlib import asynccontextmanager
import json
import tempfile
from pathlib import Path
from browser_checks import SCREENSHOTS

from run_connected import chrome, control
from test_connected_screens import navigate, server_check
from test_next import check, click, input_text, poll, select_option, submit, viewport

PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
LEGACY_KEYS = ("requestId", "category", "image", "coordinates")

FAKE_PROPOSAL_MAPS_SCRIPT = r'''(() => {
  class FakeMap {
    constructor(element, options) {
      this.element = element;
      this.options = options;
      this.center = options.center || { lat: 10.7769, lng: 106.7009 };
      this.zoom = options.zoom ?? 14;
      this.listeners = {};
      window.__proposalFakeMap = this;
      window.__placeFakeMap = this;
    }
    setCenter(center) { this.center = center; }
    panTo(center) { this.center = center; }
    setZoom(zoom) { this.zoom = zoom; }
    getZoom() { return this.zoom; }
    getCenter() { return { lat: () => this.center.lat, lng: () => this.center.lng }; }
    addListener(name, cb) {
      (this.listeners[name] ??= []).push(cb);
      return { remove: () => { this.listeners[name] = (this.listeners[name] || []).filter(f => f !== cb); } };
    }
    __emit(name, payload) {
      for (const cb of [...(this.listeners[name] || [])]) cb(payload);
    }
  }
  class FakeMarker {
    constructor(options) {
      Object.assign(this, options);
      this.listeners = {};
      window.__proposalFakeMarker = this;
      window.__placeFakeMarker = this;
    }
    addListener(name, cb) {
      (this.listeners[name] ??= []).push(cb);
      return { remove: () => { this.listeners[name] = (this.listeners[name] || []).filter(f => f !== cb); } };
    }
    __emit(name, payload) {
      for (const cb of [...(this.listeners[name] || [])]) cb(payload);
    }
  }
  class FakeGeocoder {
    geocode(req, cb) {
      let res = [];
      let status = 'ZERO_RESULTS';
      if (req?.address && !/gibberish|asdf|zzzz/i.test(req.address)) {
        res = [{ formatted_address: req.address, geometry: { location: { lat: () => 10.7769, lng: () => 106.7009 } } }];
        status = 'OK';
      }
      if (cb) { cb(res, status); return; }
      return Promise.resolve({ results: res });
    }
  }
  class FakeAutocompleteService {
    getPlacePredictions(req, cb) {
      if (cb) { cb([], 'ZERO_RESULTS'); return; }
      return Promise.resolve({ predictions: [] });
    }
  }
  window.__installFakeGoogleMaps = () => {
    window.__blockFakeMaps = false;
    window.google = {
      maps: {
        event: { trigger() {} },
        Geocoder: FakeGeocoder,
        places: { AutocompleteService: FakeAutocompleteService },
        importLibrary: async name => {
          if (name === 'maps') return { Map: FakeMap };
          if (name === 'marker') return { AdvancedMarkerElement: FakeMarker };
          if (name === 'geocoding') return { Geocoder: FakeGeocoder };
          if (name === 'places') return { AutocompleteService: FakeAutocompleteService };
          return {};
        },
      },
    };
  };
  if (!window.__blockFakeMaps) window.__installFakeGoogleMaps();
})();'''


async def install_fake_maps(browser):
    await browser.send("Page.addScriptToEvaluateOnNewDocument", {"source": FAKE_PROPOSAL_MAPS_SCRIPT})
    await browser.evaluate(FAKE_PROPOSAL_MAPS_SCRIPT)


async def block_maps(browser):
    await browser.send("Network.enable")
    await browser.send("Network.setCacheDisabled", {"cacheDisabled": True})
    await browser.send(
        "Network.setBlockedURLs",
        {
            "urls": [
                "*://*.tile.openstreetmap.fr/*",
                "*://*.tile.openstreetmap.org/*",
                "*://*.basemaps.cartocdn.com/*",
                "*://maps.googleapis.com/*",
                "*://maps.gstatic.com/*",
            ]
        },
    )
    await browser.evaluate("window.__blockFakeMaps = true; delete window.google;")


async def unblock_maps(browser):
    await browser.send("Network.enable")
    await browser.send(
        "Network.setBlockedURLs",
        {
            "urls": [
                "*://maps.googleapis.com/*",
                "*://maps.gstatic.com/*",
            ]
        },
    )
    await browser.send("Network.setCacheDisabled", {"cacheDisabled": False})
    await browser.evaluate("if (typeof window.__installFakeGoogleMaps === 'function') window.__installFakeGoogleMaps();")


async def wait_picker_ready(browser, label="Google Maps location picker ready"):
    await poll(
        browser,
        '''(() => {
          const canvas = document.querySelector('[data-testid="proposal-map-canvas"]');
          return canvas?.getAttribute("aria-busy") === "false"
            && canvas?.dataset.mapReady === "true"
            && canvas?.dataset.mapProvider === "google"
            && window.__proposalFakeMap !== undefined;
        })()''',
        label,
    )


async def read_picker_coords(browser):
    raw = await browser.evaluate('''(() => {
      const canvas = document.querySelector('[data-testid="proposal-map-canvas"]');
      if (canvas?.dataset.mapLat !== undefined && canvas?.dataset.mapLng !== undefined) {
        return { lat_str: canvas.dataset.mapLat, lng_str: canvas.dataset.mapLng };
      }
      const text = document.querySelector('[data-selected-location]')?.textContent || '';
      const match = text.match(/(-?\\d+(?:\\.\\d+)?),\\s*(-?\\d+(?:\\.\\d+)?)/);
      return match ? { lat_str: match[1], lng_str: match[2] } : null;
    })()''')
    assert raw is not None, "Expected selected coordinates in proposal picker"
    return {
        "lat": float(raw["lat_str"]),
        "lng": float(raw["lng_str"]),
        "lat_str": raw["lat_str"],
        "lng_str": raw["lng_str"],
    }


async def click_leaflet_map(browser, rx=0.45, ry=0.55):
    lat = round(10.7769 + (0.5 - ry) * 0.04, 6)
    lng = round(106.7009 + (rx - 0.5) * 0.04, 6)
    ok = await browser.evaluate(f'''(() => {{
      if (!window.__proposalFakeMap) return false;
      window.__proposalFakeMap.__emit('click', {{ latLng: {{ lat: () => {lat}, lng: () => {lng} }} }});
      return true;
    }})()''')
    assert ok, "Google Maps picker instance not found"
    await poll(
        browser,
        'document.querySelector("[data-selected-location]")?.dataset.selectedLocation === "true" && window.__proposalFakeMarker?.map !== null && window.__proposalFakeMarker?.gmpDraggable === true',
        "Google Maps click placed draggable marker",
    )
    return await read_picker_coords(browser)


async def drag_leaflet_marker(browser, dx=80, dy=-35):
    ok = await browser.evaluate(f'''(() => {{
      const m = window.__proposalFakeMarker;
      if (!m || !m.position) return false;
      const curLat = typeof m.position.lat === 'function' ? m.position.lat() : m.position.lat;
      const curLng = typeof m.position.lng === 'function' ? m.position.lng() : m.position.lng;
      const nextLat = Number((curLat - ({dy}) * 0.0002).toFixed(6));
      const nextLng = Number((curLng + ({dx}) * 0.0002).toFixed(6));
      m.position = {{ lat: nextLat, lng: nextLng }};
      m.__emit('dragend');
      return true;
    }})()''')
    assert ok, "Draggable Google Maps marker not found"


async def login(browser, email):
    await navigate(browser, "/login", "#login-email")
    await click(browser, '[aria-label="Hiện mật khẩu"]')
    await check(browser, 'document.querySelector("#login-password").type === "text"', "login controls hydrated")
    await input_text(browser, "#login-email", email)
    await input_text(browser, "#login-password", "Passw0rd!test")
    await submit(browser, ".login-form")
    await poll(browser, "location.pathname === '/' && document.querySelector('.nav-item')", "account login", timeout=30)
    from connected_ui_helpers import switch_locale
    await switch_locale(browser, "en")


async def set_image(browser, image, *, valid=True):
    document = await browser.send("DOM.getDocument")
    selected = await browser.send("DOM.querySelector", {
        "nodeId": document["root"]["nodeId"],
        "selector": 'input[aria-label="Proposal image"]',
    })
    assert selected["nodeId"], "Proposal image input exists in the real form"
    await browser.send("DOM.setFileInputFiles", {"nodeId": selected["nodeId"], "files": [str(image)]})
    if valid:
        await poll(
            browser,
            '''document.querySelector('input[aria-label="Proposal image"]').files.length === 1 && document.querySelector('img[alt="Selected place"]')?.naturalWidth === 1''',
            "real PNG selected and decoded",
        )
        await check(
            browser,
            '''document.querySelector('img[alt="Selected place"]').getAttribute('src')?.startsWith('blob:') && !document.querySelector('img[src^="/api/media/"]')''',
            "form preview uses local blob ObjectURL, never raw /api/media/ URL",
        )
    else:
        await poll(browser, '''document.querySelector('[data-form="place-proposal"] > [role="alert"]')?.textContent.includes("Select a valid")''', "browser rejects header-only PNG decoding")
        await check(browser, '''!document.querySelector('img[alt="Selected place"]') && document.querySelector('input[aria-label="Proposal image"]').files.length === 0''', "undecodable image never becomes the selected File or preview")


async def fill(browser, image, name, address, category="cafe"):
    await set_image(browser, image)
    await input_text(browser, '[name="name"]', name)
    await select_option(browser, '[name="primaryCategoryId"]', category)
    await check(browser, f'document.querySelector(\'[name="primaryCategoryId"]\').value === {json.dumps(category)}', f"V3 category {category} selected")
    await input_text(browser, '[name="address"]', address)


async def assert_draft(browser, name="Branch B", address="Street address for B", category="cafe", pin=None):
    await check(
        browser,
        f'''document.querySelector('[name="name"]').value === {json.dumps(name)} && document.querySelector('[name="primaryCategoryId"]').value === {json.dumps(category)} && document.querySelector('[name="address"]').value === {json.dumps(address)} && document.querySelector('input[aria-label="Proposal image"]').files.length === 1 && Boolean(document.querySelector('img[alt="Selected place"]')?.getAttribute('src')?.startsWith('blob:')) && !document.querySelector('img[src^="/api/media/"]')''',
        "image File, blob preview, name, V3 category and address retained",
    )
    if pin:
        expected_pin = f"{pin['lat_str']}, {pin['lng_str']}"
        await check(browser, f'document.querySelector("[data-selected-location]")?.textContent.includes({json.dumps(expected_pin)})', "exact dragged pin retained")


async def key(browser, name, code):
    for event in ("keyDown", "keyUp"):
        await browser.send("Input.dispatchKeyEvent", {"type": event, "key": name, "code": name, "windowsVirtualKeyCode": code, **({"text": "\r", "unmodifiedText": "\r"} if name == "Enter" and event == "keyDown" else {})})


@asynccontextmanager
async def admin_profile():
    async with chrome() as browser:
        try:
            yield browser
        except Exception:
            SCREENSHOTS.mkdir(parents=True, exist_ok=True)
            await browser.capture(SCREENSHOTS / "connected_FAIL_proposals_admin.png")
            print("Admin failure UI: " + str(await browser.evaluate("document.querySelector('[data-proposal-id]')?.innerText")), flush=True)
            raise


async def authenticated_http(browser, path, body=None, *, headers=None, raw_body=None):
    """Use the session obtained by this profile's real UI login, without exposing tokens."""
    method = "GET" if body is None and raw_body is None else "POST"
    extra_headers = json.dumps(headers or {})
    if raw_body is not None:
        body_part = "body: " + json.dumps(raw_body)
    elif body is not None:
        body_part = "body: " + json.dumps(json.dumps(body))
    else:
        body_part = ""
    return await browser.evaluate('''(async () => {
      const session = JSON.parse(sessionStorage.getItem('vibesocial.session.v1'));
      const headers = Object.assign({ Authorization: 'Bearer ' + session.accessToken, 'Content-Type': 'application/json' }, %s);
      const response = await fetch(%s, { method: %s, headers, %s });
      return { status: response.status, payload: await response.json() };
    })()''' % (extra_headers, json.dumps(path), json.dumps(method), body_part))


def assert_flat_payload(body):
    for legacy in LEGACY_KEYS:
        assert legacy not in body, f"Unexpected legacy key {legacy!r} in {body}"


def assert_flat_pending_view(view, expected_body):
    assert_flat_payload(view)
    assert view["status"] == "PENDING", view
    assert "placeId" not in view, view
    assert view["name"] == expected_body["name"], view
    assert view["primaryCategoryId"] == expected_body["primaryCategoryId"], view
    assert view["imageIds"] == expected_body["imageIds"], view
    if "address" in expected_body:
        assert view.get("address") == expected_body["address"], view
    else:
        assert "address" not in view, view
    if "latitude" in expected_body:
        assert view.get("latitude") == expected_body["latitude"] and view.get("longitude") == expected_body["longitude"], view
    else:
        assert "latitude" not in view and "longitude" not in view, view


def decisions(state, pid):
    return [r for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/place-proposals/" + pid + "/decision"]


async def open_admin(browser, proposal_view):
    await input_text(browser, '[name="proposalId"]', proposal_view["id"])
    await submit(browser, '[data-form="proposal-lookup"]')
    await poll(browser, 'document.querySelector("[data-proposal-id]")?.dataset.proposalId === ' + json.dumps(proposal_view["id"]), "Admin authoritative GET " + proposal_view["id"])
    result = await authenticated_http(browser, "/api/place-proposals/" + proposal_view["id"])
    assert result["status"] == 200 and result["payload"]["data"] == proposal_view, result
    category_en = {"cafe": "Café", "restaurant-food": "Restaurant/Food", "fashion-store": "Fashion Store"}
    for field in ("name", "primaryCategoryId", "address", "status", "placeId", "latitude", "longitude"):
        value = proposal_view.get(field)
        if field == "status":
            await check(browser, f'document.querySelector(\'[data-field="status"]\')?.dataset.status === {json.dumps(str(value))}', "Admin displays actual status")
            continue
        if field == "primaryCategoryId":
            expected = category_en.get(str(value), str(value))
        else:
            expected = str(value) if value is not None else "Not provided" if field in ("latitude", "longitude") else "None"
        await check(browser, f'document.querySelector(\'[data-field="{field}"]\').textContent === {json.dumps(expected)}', "Admin displays actual " + field)
    await poll(
        browser,
        '''Boolean(document.querySelector('[data-proposal-id] img')?.getAttribute('src')?.startsWith('blob:')) && document.querySelector('[data-proposal-id] img').naturalWidth === 1''',
        "Admin SecureImage resolves protected media as blob URL and decodes",
    )
    await check(browser, '''!document.querySelector('img[src^="/api/media/"]')''', "Admin renders no raw /api/media/ img src")
    state = control("/__test/state")
    for media_id in proposal_view["imageIds"]:
        assert any(r["method"] == "GET" and r["path"] == f"/api/media/{media_id}" and r["status"] == 200 for r in state["requests"]), f"Expected GET /api/media/{media_id}"
    expected_inputs = {
        "address": proposal_view.get("address", ""),
        "latitude": "" if "latitude" not in proposal_view else str(proposal_view["latitude"]),
        "longitude": "" if "longitude" not in proposal_view else str(proposal_view["longitude"]),
    }
    for field, expected in expected_inputs.items():
        await check(browser, f'document.querySelector(\'[name="{field}"]\').value === {json.dumps(expected)}', "Admin location prefill " + field)


async def approved(browser, original_view, expected_location):
    await poll(browser, 'document.querySelector(\'[data-field="status"]\')?.dataset.status === "APPROVED" && document.querySelector(\'[data-field="placeId"]\')?.textContent.startsWith("place-")', "Admin confirms APPROVED and linked Place ID")
    result = await authenticated_http(browser, "/api/place-proposals/" + original_view["id"])
    assert result["status"] == 200, result
    saved = result["payload"]["data"]
    state = control("/__test/state")
    places = [p for p in state["places"] if p["proposalId"] == original_view["id"]]
    assert len(places) == 1 and places[0]["id"] == saved["placeId"], (places, saved)
    for field in ("address", "latitude", "longitude"):
        assert saved[field] == places[0][field] == expected_location[field], (field, saved, places[0], expected_location)
    assert saved["status"] == "APPROVED"
    for field in ("name", "primaryCategoryId", "imageIds"):
        assert saved[field] == original_view[field] == places[0][field], (field, saved, original_view, places[0])
    await check(browser, 'document.querySelector(\'[data-field="placeId"]\').textContent === ' + json.dumps(saved["placeId"]), "UI shows exact linked Place ID")
    for field in ("address", "latitude", "longitude"):
        await check(browser, f'document.querySelector(\'[data-field="{field}"]\').textContent === {json.dumps(str(expected_location[field]))}', "UI shows authoritative approved " + field)
    return state


async def check_proposal_layout(browser):
    """#272: photo requirement and 10 MB limit stay readable; no clipping or overflow at 1440/390, light/dark."""
    from connected_ui_helpers import set_theme
    import os
    shots = os.environ.get("SHOT_DIR")
    for width, height in ((390, 844), (1440, 900)):
        for theme in ("light", "dark"):
            await viewport(browser, width, height)
            await set_theme(browser, theme)
            await check(browser, '''(() => {
              const box = document.querySelector('label[for="proposal-image"]').parentElement;
              const hint = [...box.querySelectorAll('p')].find(p => p.textContent.includes('10 MB'));
              return Boolean(hint) && hint.scrollWidth <= hint.clientWidth && hint.getBoundingClientRect().height > 0
                && /JPEG/.test(hint.textContent) && document.documentElement.scrollWidth <= window.innerWidth;
            })()''', f"photo requirement and 10 MB limit readable, no overflow at {width}x{height} {theme}")
            await check(browser, '''(() => {
              const t = document.querySelector('#proposal-location, [data-form="place-proposal"]').textContent;
              return !t.includes('Search an address') || document.querySelector('[data-testid="proposal-map-canvas"]')?.dataset.mapProvider === 'google';
            })()''', "pin guidance matches provider")
            if shots:
                os.makedirs(shots, exist_ok=True)
                await browser.capture(__import__("pathlib").Path(shots) / f"proposal_{width}_{theme}.png")
    await viewport(browser, 1440, 900)
    await set_theme(browser, "light")


async def run(browser):
    with tempfile.TemporaryDirectory(prefix="connected-proposal-") as folder:
        image = Path(folder) / "tiny.png"
        image.write_bytes(base64.b64decode(PNG))
        header_only = Path(folder) / "header-only.png"
        header_only.write_bytes(image.read_bytes()[:8])

        await install_fake_maps(browser)
        await login(browser, "son@example.test")
        await check(browser, '''Boolean(document.querySelector('.nav-item[href="/proposals"]'))''', "fixture preview nav entry enabled")
        await check(browser, '''!document.querySelector('a[href="/proposals/admin"]')''', "group ADMIN alone has no system Admin link")
        await navigate(browser, "/proposals/admin", '[role="alert"]')
        await poll(browser, '''document.querySelector('[role="alert"]')?.textContent.includes("System ADMIN")''', "direct Admin route rejects authenticated USER despite group ADMIN")
        assert not any(r["path"] == "/api/place-proposals" and r["method"] == "GET" for r in control("/__test/state")["requests"])

        # Google Maps location picker loads cleanly without auto-selecting initial center.
        await navigate(browser, "/proposals", '[data-form="place-proposal"]')
        await check(browser, 'document.querySelector("[data-form=place-proposal]") !== null', "authenticated proposal form opens")
        await wait_picker_ready(browser, "Google Maps proposal picker is ready")
        await check(browser, 'document.querySelector("[data-selected-location]").dataset.selectedLocation === "false" && document.querySelector(\'[data-testid="proposal-map-canvas"]\')?.dataset.mapProvider === "google"', "opening Google Maps picker does not choose initial center")
        await check_proposal_layout(browser)
        await set_image(browser, header_only, valid=False)
        assert not control("/__test/state")["uploads"], "invalid browser selection must not upload media"

        # AT-41 (A -> drag B immediate submit), injected 422, close/reopen, tile unavailability error -> Retry recovery.
        await fill(browser, image, "Branch B", "Street address for B")
        pin_a = await click_leaflet_map(browser, 0.45, 0.55)
        await check(browser, f'document.querySelector("[data-selected-location]").textContent.includes({json.dumps(pin_a["lat_str"] + ", " + pin_a["lng_str"])})', "A committed before drag")
        control("/__test/fail-next", {"path": "/api/place-proposals", "method": "POST", "status": 422, "message": "Proposal save rejected"})
        await drag_leaflet_marker(browser, 80, -35)
        await browser.evaluate('document.querySelector(\'[data-form="place-proposal"]\').requestSubmit()')
        await poll(browser, '''document.querySelector('[data-form="place-proposal"] > [role="alert"]')?.textContent.includes("Proposal save rejected")''', "known 422 rejection is visible")
        pin_b = await read_picker_coords(browser)
        assert pin_b["lat"] != pin_a["lat"] or pin_b["lng"] != pin_a["lng"], (pin_a, pin_b)
        await assert_draft(browser, pin=pin_b)
        await check(browser, '''['name', 'primaryCategoryId', 'address', 'image'].every(n => !document.querySelector('[name="' + n + '"]').disabled)''', "known 422 keeps draft editable")
        state = await server_check(lambda state: any(r["path"] == "/api/place-proposals" and r["status"] == 422 for r in state["requests"]), "actual HTTP 422 before write")
        assert not state["placeProposals"], "failed create must not mutate proposal state"
        upload_req = next(r for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/media/upload")
        assert upload_req["body"]["purpose"] == "POST", upload_req
        media = state["uploads"][-1]
        assert media["purpose"] == "POST" and media["url"] == f'/api/media/{media["id"]}/content/tiny.png', media
        rejected = next(r for r in state["requests"] if r["path"] == "/api/place-proposals" and r["status"] == 422)
        assert rejected["headers"]["idempotencyKey"], rejected
        assert_flat_payload(rejected["body"])
        assert rejected["body"]["latitude"] == pin_b["lat"] and rejected["body"]["longitude"] == pin_b["lng"], ("immediate submit must use flat B", rejected["body"], pin_b)

        # Close/reopen picker retains draft and dragged pin B.
        await click(browser, '[data-action="toggle-proposal-map"]')
        await check(browser, '''!document.querySelector('[aria-label="Proposal location map"]')''', "picker closed")
        await click(browser, '[data-action="toggle-proposal-map"]')
        await wait_picker_ready(browser, "picker reopened")
        await assert_draft(browser, pin=pin_b)

        # Google Maps outage triggers accessible alert + Retry map button, preserves draft & B, and recovers on Retry.
        await click(browser, '[data-action="toggle-proposal-map"]')
        await block_maps(browser)
        await click(browser, '[data-action="toggle-proposal-map"]')
        await poll(
            browser,
            '''document.querySelector('[aria-label="Proposal location picker"] [role="alert"]')?.textContent.includes("Unable to load Google Maps") && [...document.querySelectorAll('[aria-label="Proposal location picker"] button')].some(b => b.textContent.includes("Retry map"))''',
            "Google Maps failure shows accessible error alert and Retry button",
            timeout=15,
        )
        await assert_draft(browser, pin=pin_b)
        await unblock_maps(browser)
        await browser.evaluate('''[...document.querySelectorAll('[aria-label="Proposal location picker"] button')].find(b => b.textContent.includes("Retry map")).click()''')
        await wait_picker_ready(browser, "Retry map recovers interactive Google Maps picker")
        await check(browser, 'document.querySelector(\'[aria-label="Proposal location picker"] [role="alert"]\') === null', "Retry map clears error alert")
        await assert_draft(browser, pin=pin_b)

        # Retry submit succeeds 201 with same Idempotency-Key and exact flat B.
        await submit(browser, '[data-form="place-proposal"]')
        state = await server_check(lambda state: len(state["placeProposals"]) == 1, "retry creates exactly one proposal")
        creates = [r for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/place-proposals"]
        assert len(creates) == 2 and creates[0]["headers"]["idempotencyKey"] == creates[1]["headers"]["idempotencyKey"], creates
        assert creates[0]["body"] == creates[1]["body"], "422 retry keeps the exact flat draft"
        sent = creates[-1]["body"]
        assert_flat_payload(sent)
        assert sent == {
            "name": "Branch B",
            "primaryCategoryId": "cafe",
            "imageIds": [media["id"]],
            "address": "Street address for B",
            "latitude": pin_b["lat"],
            "longitude": pin_b["lng"],
        }, sent
        proposal_state = state["placeProposals"][0]
        assert proposal_state["status"] == "PENDING" and proposal_state["placeId"] is None
        proposal_read = await authenticated_http(browser, "/api/place-proposals/" + proposal_state["id"])
        assert proposal_read["status"] == 200, proposal_read
        proposal = proposal_read["payload"]["data"]
        assert_flat_pending_view(proposal, sent)
        await poll(browser, '''document.querySelector('[name="name"]').value === "" && document.querySelector('[name="primaryCategoryId"]').value === "" && document.querySelector('input[aria-label="Proposal image"]').files.length === 0 && document.querySelector('[data-selected-location]').dataset.selectedLocation === "false"''', "draft clears only after confirmation")

        # Uncertain create outcome (NO /mine!): hide map for address-only submission, real fixture persists 201, response corrupted -> lock draft -> replay 503 -> 409 conflict HTTP check -> replay cached 201.
        await click(browser, '[data-action="toggle-proposal-map"]')
        await fill(browser, image, "Uncertain preview", "Known local address")
        await browser.evaluate('''(() => {
          const original = window.fetch;
          window.fetch = async (...args) => {
            const response = await original(...args);
            if (String(args[0]).endsWith('/api/place-proposals') && args[1]?.method === 'POST') {
              window.fetch = original;
              return new Response('invalid JSON', { status: 201 });
            }
            return response;
          };
        })()''')
        await submit(browser, '[data-form="place-proposal"]')
        await poll(browser, '''document.querySelector('[data-form="place-proposal"] > [role="alert"]')?.textContent.includes("draft is preserved")''', "invalid successful response is uncertain")
        await assert_draft(browser, "Uncertain preview", "Known local address", pin=False)
        await check(browser, '''['name', 'primaryCategoryId', 'address', 'image'].every(n => document.querySelector('[name="' + n + '"]').disabled) && !document.querySelector('[data-action="submit-proposal"]').disabled''', "uncertain create locks all inputs while keeping retry enabled")

        # Injected 503 on replay keeps draft locked and reuses EXACT frozen Idempotency-Key & body.
        control("/__test/fail-next", {"path": "/api/place-proposals", "method": "POST", "status": 503, "message": "Replay temporarily unavailable"})
        await submit(browser, '[data-form="place-proposal"]')
        await server_check(lambda state: any(r["path"] == "/api/place-proposals" and r["body"].get("name") == "Uncertain preview" and r["status"] == 503 for r in state["requests"]), "replay receives actual HTTP 503")
        await poll(browser, '''document.querySelector('[data-form="place-proposal"] > [role="alert"]')?.textContent.includes("draft is preserved") && document.querySelector('[name="name"]').disabled && !document.querySelector('[data-action="submit-proposal"]').disabled''', "replay 503 keeps draft locked")
        await assert_draft(browser, "Uncertain preview", "Known local address", pin=False)

        # Injected 429 on replay also cannot unlock or settle an already-uncertain create.
        control("/__test/fail-next", {"path": "/api/place-proposals", "method": "POST", "status": 429, "message": "Replay rate limited"})
        await submit(browser, '[data-form="place-proposal"]')
        await server_check(lambda state: any(r["path"] == "/api/place-proposals" and r["body"].get("name") == "Uncertain preview" and r["status"] == 429 for r in state["requests"]), "replay receives actual HTTP 429")
        await poll(browser, '''document.querySelector('[data-form="place-proposal"] > [role="alert"]')?.textContent.includes("draft is preserved") && document.querySelector('[name="name"]').disabled''', "replay 429 keeps draft locked")
        await check(browser, '''['name', 'primaryCategoryId', 'address', 'image'].every(n => document.querySelector('[name="' + n + '"]').disabled)''', "all unresolved fields remain locked after ambiguous replay")

        # Direct HTTP: same Idempotency-Key with a DIFFERENT body returns 409 without mutating state.
        state = control("/__test/state")
        uncertain_reqs = [r for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/place-proposals" and r["body"].get("name") == "Uncertain preview"]
        assert len(uncertain_reqs) == 3 and [r["status"] for r in uncertain_reqs] == [201, 503, 429], uncertain_reqs
        frozen_key = uncertain_reqs[0]["headers"]["idempotencyKey"]
        frozen_body = uncertain_reqs[0]["body"]
        assert frozen_key and all(r["headers"]["idempotencyKey"] == frozen_key and r["body"] == frozen_body for r in uncertain_reqs), uncertain_reqs
        count_before_409 = len(state["placeProposals"])
        conflict_key_resp = await authenticated_http(
            browser,
            "/api/place-proposals",
            {**frozen_body, "name": "Different body same key"},
            headers={"Idempotency-Key": frozen_key},
        )
        assert conflict_key_resp["status"] == 409, conflict_key_resp
        assert len(control("/__test/state")["placeProposals"]) == count_before_409, "409 idempotency conflict must not mutate state"

        # Page reload preserves pending Idempotency-Key & payload per account in sessionStorage without duplicating on resubmit.
        assert json.loads(await browser.evaluate('window.sessionStorage.getItem("vibesocial.proposal.pending.user-1")'))["key"] == frozen_key
        previous_origin = await browser.evaluate("performance.timeOrigin")
        await browser.send("Page.reload")
        await poll(
            browser,
            f'''performance.timeOrigin !== {json.dumps(previous_origin)} && document.querySelector('[name="name"]')?.value === "Uncertain preview"''',
            "page reload restores pending proposal draft and Idempotency-Key from sessionStorage",
        )
        await check(
            browser,
            f'''document.querySelector('[name="primaryCategoryId"]').value === "cafe" && document.querySelector('[name="address"]').value === "Known local address" && ['name', 'primaryCategoryId', 'address', 'image'].every(n => document.querySelector('[name="' + n + '"]').disabled) && !document.querySelector('[data-action="submit-proposal"]').disabled && document.querySelector('[data-action="submit-proposal"]').textContent === "Retry with same request key" && document.querySelector('[data-preserved-media]')?.dataset.preservedMedia === {json.dumps(frozen_body["imageIds"][0])}''',
            "reloaded uncertain draft preserves locked inputs, Retry label, and uploaded media reference",
        )

        # Next explicit submit replays exact frozen Idempotency-Key & body -> backend returns cached 201 snapshot and clears draft!
        await submit(browser, '[data-form="place-proposal"]')
        await poll(browser, '''document.querySelector('[name="name"]').value === "" && !document.querySelector('[name="name"]').disabled''', "idempotent replay confirms cached 201 and clears draft")
        await check(browser, 'window.sessionStorage.getItem("vibesocial.proposal.pending.user-1") === null', "confirmed create clears pending request storage")
        state = control("/__test/state")
        assert not any(r["path"] == "/api/place-proposals/mine" for r in state["requests"]), "NO /mine calls allowed"
        uncertain_reqs = [r for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/place-proposals" and r["body"].get("name") == "Uncertain preview"]
        assert len(uncertain_reqs) == 4 and [r["status"] for r in uncertain_reqs] == [201, 503, 429, 201], uncertain_reqs
        assert all(r["headers"]["idempotencyKey"] == frozen_key and r["body"] == frozen_body for r in uncertain_reqs), uncertain_reqs
        uncertain_proposals = [p for p in state["placeProposals"] if p["name"] == "Uncertain preview"]
        assert len(uncertain_proposals) == 1, "idempotent replay confirms original write without a duplicate proposal"
        uncertain_read = await authenticated_http(browser, "/api/place-proposals/" + uncertain_proposals[0]["id"])
        assert uncertain_read["status"] == 200
        uncertain_view = uncertain_read["payload"]["data"]
        assert_flat_pending_view(uncertain_view, frozen_body)

        # Remove pin works both when map is hidden and after map error, omitting cleared coordinates on address-only submit.
        await wait_picker_ready(browser, "Leaflet picker ready after reload")
        await browser.evaluate('''[...document.querySelectorAll('[aria-label="Proposal location picker"] button')].find(b => b.textContent.includes("Place pin at map center")).click()''')
        await poll(browser, 'document.querySelector("[data-selected-location]").dataset.selectedLocation === "true" && Boolean(document.querySelector(\'[data-action="remove-proposal-pin"]\'))', "Remove pin appears once pin is placed")
        await click(browser, '[data-action="toggle-proposal-map"]')
        await check(browser, '''!document.querySelector('[aria-label="Proposal location map"]') && Boolean(document.querySelector('[data-action="remove-proposal-pin"]'))''', "Remove pin remains available when map is hidden")
        await click(browser, '[data-action="remove-proposal-pin"]')
        await poll(browser, '''document.querySelector("[data-selected-location]").dataset.selectedLocation === "false" && !document.querySelector('[data-action="remove-proposal-pin"]')''', "Remove pin clears coordinates while map is hidden")
        await click(browser, '[data-action="toggle-proposal-map"]')
        await wait_picker_ready(browser, "map reopens ready")
        await click_leaflet_map(browser, 0.5, 0.5)
        await click(browser, '[data-action="toggle-proposal-map"]')
        await block_maps(browser)
        await click(browser, '[data-action="toggle-proposal-map"]')
        await poll(browser, '''document.querySelector('[aria-label="Proposal location picker"] [role="alert"]')?.textContent.includes("Unable to load Google Maps") && Boolean(document.querySelector('[data-action="remove-proposal-pin"]'))''', "Remove pin stays available after Google Maps error", timeout=15)
        await click(browser, '[data-action="remove-proposal-pin"]')
        await poll(browser, '''document.querySelector("[data-selected-location]").dataset.selectedLocation === "false"''', "Remove pin clears stale pin after map error")
        await click(browser, '[data-action="toggle-proposal-map"]')
        await unblock_maps(browser)
        await fill(browser, image, "Pin removed after error", "99 Fallback Ave")
        await submit(browser, '[data-form="place-proposal"]')
        state = await server_check(lambda s: any(p["name"] == "Pin removed after error" for p in s["placeProposals"]), "pin-removed address-only proposal created")
        removed_req = next(r["body"] for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/place-proposals" and r["body"].get("name") == "Pin removed after error")
        assert_flat_payload(removed_req)
        assert "latitude" not in removed_req and "longitude" not in removed_req and removed_req["address"] == "99 Fallback Ave", removed_req
        removed_pin_view = (await authenticated_http(browser, "/api/place-proposals/" + next(p["id"] for p in state["placeProposals"] if p["name"] == "Pin removed after error")))["payload"]["data"]
        tiny_coord_create = await authenticated_http(
            browser,
            "/api/place-proposals",
            {
                "name": "Tiny coord place",
                "primaryCategoryId": "cafe",
                "imageIds": list(uncertain_view["imageIds"]),
                "address": "1e-7 Corner",
                "latitude": 1e-7,
                "longitude": -1e-8,
            },
            headers={"Idempotency-Key": "tiny-coord-prefill"},
        )
        assert tiny_coord_create["status"] == 201, tiny_coord_create
        tiny_coord_view = tiny_coord_create["payload"]["data"]

        # Reload while POST is in flight -> retry gets deterministic 422 -> unlocks form & clears storage so user can replace image.
        replacement_image = Path(folder) / "replacement.png"
        replacement_image.write_bytes(base64.b64decode(PNG))
        async with chrome() as reload_422:
            await block_maps(reload_422)
            await login(reload_422, "son@example.test")
            await navigate(reload_422, "/proposals", '[data-form="place-proposal"]')
            await fill(reload_422, image, "Reload 422 recovery", "88 Recovery St")
            await reload_422.evaluate('''(() => {
              const original = window.fetch;
              window.fetch = (...args) => {
                if (String(args[0]).endsWith('/api/place-proposals') && args[1]?.method === 'POST') {
                  return new Promise(() => {});
                }
                return original(...args);
              };
            })()''')
            await submit(reload_422, '[data-form="place-proposal"]')
            await poll(reload_422, 'Boolean(window.sessionStorage.getItem("vibesocial.proposal.pending.user-1"))', "in-flight POST persisted pending key/body before reload")
            saved_pending = json.loads(await reload_422.evaluate('window.sessionStorage.getItem("vibesocial.proposal.pending.user-1")'))
            first_key = saved_pending["key"]
            first_media_id = saved_pending["body"]["imageIds"][0]

            prev_origin = await reload_422.evaluate("performance.timeOrigin")
            await reload_422.send("Page.reload")
            await poll(
                reload_422,
                f'''performance.timeOrigin !== {json.dumps(prev_origin)} && document.querySelector('[name="name"]')?.value === "Reload 422 recovery"''',
                "reloaded page while POST was pending recovers locked draft",
            )
            await check(
                reload_422,
                f'''document.querySelector('[name="image"]').disabled && document.querySelector('[data-preserved-media]')?.dataset.preservedMedia === {json.dumps(first_media_id)}''',
                "image input is locked before retry after mid-flight reload",
            )

            control("/__test/fail-next", {"path": "/api/place-proposals", "method": "POST", "status": 422, "message": "Uploaded image is no longer valid"})
            await submit(reload_422, '[data-form="place-proposal"]')
            await poll(
                reload_422,
                '''document.querySelector('[data-form="place-proposal"] > [role="alert"]')?.textContent.includes("Uploaded image is no longer valid") && !document.querySelector('[name="image"]').disabled''',
                "deterministic 422 replay unlocks image picker and editable draft",
            )
            await check(
                reload_422,
                '''['name', 'primaryCategoryId', 'address', 'image'].every(n => !document.querySelector('[name="' + n + '"]').disabled) && document.querySelector('[data-action="submit-proposal"]').textContent === "Submit proposal" && window.sessionStorage.getItem("vibesocial.proposal.pending.user-1") === null''',
                "deterministic 422 clears pending storage so subsequent reloads cannot re-lock",
            )

            await set_image(reload_422, replacement_image)
            await submit(reload_422, '[data-form="place-proposal"]')
            state = await server_check(lambda s: any(p["name"] == "Reload 422 recovery" for p in s["placeProposals"]), "resubmitted proposal with replacement image succeeds")
            reqs = [r for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/place-proposals" and r["body"].get("name") == "Reload 422 recovery"]
            assert len(reqs) == 2 and [r["status"] for r in reqs] == [422, 201], reqs
            assert reqs[0]["headers"]["idempotencyKey"] == first_key and reqs[0]["body"]["imageIds"] == [first_media_id], reqs
            assert reqs[1]["headers"]["idempotencyKey"] != first_key and reqs[1]["body"]["imageIds"] != [first_media_id], reqs
            reload_422_view = (await authenticated_http(reload_422, "/api/place-proposals/" + next(p["id"] for p in state["placeProposals"] if p["name"] == "Reload 422 recovery")))["payload"]["data"]

        # AT-41 pin-only: blank address -> payload and saved proposal OMIT address, preserve exact picked coordinates.
        async with chrome() as pin_only:
            await install_fake_maps(pin_only)
            await login(pin_only, "son@example.test")
            await navigate(pin_only, "/proposals", '[data-form="place-proposal"]')
            await wait_picker_ready(pin_only, "pin-only Google Maps picker ready")
            await fill(pin_only, image, "Pin-only 12 34", "")
            pin_only_coords = await click_leaflet_map(pin_only, 0.6, 0.55)
            await submit(pin_only, '[data-form="place-proposal"]')
            state = await server_check(lambda state: any(p["name"] == "Pin-only 12 34" for p in state["placeProposals"]), "pin-only proposal saved")
            saved_state = next(p for p in state["placeProposals"] if p["name"] == "Pin-only 12 34")
            sent_pin = next(r["body"] for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/place-proposals" and r["body"].get("name") == "Pin-only 12 34")
            assert_flat_payload(sent_pin)
            assert "address" not in sent_pin, sent_pin
            assert sent_pin["latitude"] == pin_only_coords["lat"] and sent_pin["longitude"] == pin_only_coords["lng"] and sent_pin["primaryCategoryId"] == "cafe", sent_pin
            saved_read = await authenticated_http(pin_only, "/api/place-proposals/" + saved_state["id"])
            assert saved_read["status"] == 200, saved_read
            saved = saved_read["payload"]["data"]
            assert "address" not in saved, saved
            assert saved["latitude"] == pin_only_coords["lat"] and saved["longitude"] == pin_only_coords["lng"], saved
            assert_flat_pending_view(saved, sent_pin)

        # AT-45 Maps blocked from start (friend@example.test): address-only omits latitude & longitude; author=200, outsider=404, Admin=200.
        async with chrome() as no_maps:
            await block_maps(no_maps)
            await login(no_maps, "friend@example.test")
            await navigate(no_maps, "/proposals", '[data-form="place-proposal"]')
            await poll(no_maps, 'document.querySelector(\'[aria-label="Proposal location picker"] [role="alert"]\')?.textContent.includes("Unable to load Google Maps")', "address fallback when Google Maps is unavailable", timeout=15)
            await input_text(no_maps, '[name="name"]', "Address-only place")
            await select_option(no_maps, '[name="primaryCategoryId"]', "restaurant-food")
            await submit(no_maps, '[data-form="place-proposal"]')
            await check(no_maps, '''document.querySelector('[data-form="place-proposal"] > [role="alert"]')?.textContent.includes("Select a place image")''', "missing image rejected locally")
            await set_image(no_maps, image)
            await input_text(no_maps, '[name="address"]', "   ")
            await submit(no_maps, '[data-form="place-proposal"]')
            await check(no_maps, '''document.querySelector('[data-form="place-proposal"] > [role="alert"]')?.textContent.includes("Enter a street address")''', "whitespace address without a pin rejected locally")
            await input_text(no_maps, '[name="address"]', "42 Sample Road")
            await submit(no_maps, '[data-form="place-proposal"]')
            state = await server_check(lambda state: any(p["name"] == "Address-only place" for p in state["placeProposals"]), "address-only proposal created")
            address_only_state = next(p for p in state["placeProposals"] if p["name"] == "Address-only place")
            assert address_only_state["proposerId"] == "user-2" and address_only_state["address"] == "42 Sample Road"
            assert address_only_state["latitude"] is None and address_only_state["longitude"] is None
            address_req = next(r for r in state["requests"] if r["method"] == "POST" and r["path"] == "/api/place-proposals" and r["body"].get("name") == "Address-only place")
            assert address_req["headers"]["idempotencyKey"], address_req
            assert_flat_payload(address_req["body"])
            assert "latitude" not in address_req["body"] and "longitude" not in address_req["body"], address_req["body"]
            assert address_req["body"]["address"] == "42 Sample Road" and address_req["body"]["primaryCategoryId"] == "restaurant-food"
            assert address_req["body"]["imageIds"] == [state["uploads"][-1]["id"]]

            author_read = await authenticated_http(no_maps, "/api/place-proposals/" + address_only_state["id"])
            assert author_read["status"] == 200, author_read
            address_only = author_read["payload"]["data"]
            assert "latitude" not in address_only and "longitude" not in address_only, address_only
            assert_flat_pending_view(address_only, address_req["body"])

            outsider_read = await authenticated_http(browser, "/api/place-proposals/" + address_only["id"])
            assert outsider_read["status"] == 404, outsider_read

            conflict_create = await authenticated_http(
                no_maps,
                "/api/place-proposals",
                {
                    "name": "Competing Admin decision",
                    "primaryCategoryId": "fashion-store",
                    "imageIds": list(address_only["imageIds"]),
                    "address": "42 Sample Road",
                },
                headers={"Idempotency-Key": "final-wave-conflict"},
            )
            assert conflict_create["status"] == 201, conflict_create
            conflict = conflict_create["payload"]["data"]

            long_name_create = await authenticated_http(
                no_maps,
                "/api/place-proposals",
                {
                    "name": "Long Multi-Word Place Name 1234567890abcdef1234567890abcdef1234567890abcdef",
                    "primaryCategoryId": "cafe",
                    "imageIds": list(address_only["imageIds"]),
                    "address": "42 Sample Road",
                },
                headers={"Idempotency-Key": "mobile-wrap-check"},
            )
            assert long_name_create["status"] == 201, long_name_create

            async with admin_profile() as admin:
                await block_maps(admin)
                await login(admin, "admin@example.test")
                admin_read = await authenticated_http(admin, "/api/place-proposals/" + address_only["id"])
                assert admin_read["status"] == 200 and admin_read["payload"]["data"] == address_only, admin_read

                await poll(admin, '''Boolean(document.querySelector('a[href="/proposals/admin"]'))''', "auth/me system ADMIN grants preview link")
                await navigate(admin, "/proposals/admin", '[name="proposalId"]')
                await poll(admin, '''!document.querySelector('[name="proposalId"]').disabled''', "Admin pending list loaded")
                state = control("/__test/state")
                assert any(
                    r["method"] == "GET" and r["path"] == "/api/place-proposals" and r["query"] == {"page": "0", "size": "20"} and r["status"] == 200
                    for r in state["requests"]
                ), "Admin queue must load via GET /api/place-proposals?page=0&size=20"
                await check(admin, f'Boolean(document.querySelector(\'[data-proposal="{address_only["id"]}"]\'))', "pending list includes exact User-created ID")
                await open_admin(admin, address_only)
                SCREENSHOTS.mkdir(parents=True, exist_ok=True)
                await admin.capture(SCREENSHOTS / "connected_proposals_admin_pending.png")
                try:
                    await admin.send("Emulation.setDeviceMetricsOverride", {"width": 375, "height": 812, "deviceScaleFactor": 1, "mobile": True})
                    await check(
                        admin,
                        '''(() => { const item = document.querySelector('[data-proposal="' + %s + '"]'); const dds = [...document.querySelectorAll('dd[data-field]')]; return window.innerWidth === 375 && document.documentElement.scrollWidth <= window.innerWidth && Boolean(item) && getComputedStyle(item).overflowWrap === "anywhere" && item.getBoundingClientRect().right <= window.innerWidth && dds.length > 0 && dds.every(dd => getComputedStyle(dd).overflowWrap === "anywhere"); })()'''
                        % json.dumps(long_name_create["payload"]["data"]["id"]),
                        "Admin mobile 375px queue wraps unbreakable 48-char token without horizontal overflow",
                    )
                finally:
                    await admin.send("Emulation.setDeviceMetricsOverride", {"width": 1440, "height": 900, "deviceScaleFactor": 1, "mobile": False})
                await check(admin, '''!document.querySelector('script[src*="maps.googleapis.com"]') && !document.querySelector('.leaflet-container')''', "Admin approval needs no map SDK")

                # Direct HTTP negative checks on decision: USER 403, missing location 422, swapped (106.69, 10.77) 422, raw 1e400 422, raw NaN 400.
                path = "/api/place-proposals/" + address_only["id"] + "/decision"
                negatives = [
                    (no_maps, {"decision": "APPROVE", "location": {"address": "42 Sample Road", "latitude": 0, "longitude": 34}}, None, 403, "neg-user-403"),
                    (admin, {"decision": "APPROVE"}, None, 422, "neg-missing-loc"),
                    (admin, {"decision": "APPROVE", "location": {"address": "42 Sample Road", "latitude": 106.69, "longitude": 10.77}}, None, 422, "neg-swapped"),
                    (admin, None, '{"decision":"APPROVE","location":{"address":"42 Sample Road","latitude":1e400,"longitude":34}}', 422, "neg-overflow"),
                    (admin, None, '{"decision":"APPROVE","location":{"address":"42 Sample Road","latitude":NaN,"longitude":34}}', 400, "neg-nan"),
                ]
                for actor, body, raw_body, expected_status, idem in negatives:
                    result = await authenticated_http(actor, path, body, headers={"Idempotency-Key": idem}, raw_body=raw_body)
                    assert result["status"] == expected_status, (idem, result)
                    reread = await authenticated_http(admin, "/api/place-proposals/" + address_only["id"])
                    assert reread["status"] == 200 and reread["payload"]["data"] == address_only, (idem, reread)
                    assert control("/__test/state")["places"] == [], f"negative decision {idem} must leave Places untouched"

                # Keyboard navigation: address prefilled "42 Sample Road", Tab -> latitude "0" -> Enter blocked -> Tab longitude "34" -> Tab approve -> Enter.
                before = len(decisions(control("/__test/state"), address_only["id"]))
                await submit(admin, '[data-form="proposal-decision"]')
                await poll(admin, 'document.querySelector("[role=alert]")?.textContent.includes("both latitude and longitude")', "blank pair rejected accessibly")
                await admin.evaluate('document.querySelector("[name=address]").focus()')
                await check(admin, 'document.activeElement.name === "address" && document.activeElement.value === "42 Sample Road"', "address prefilled and focused")
                await key(admin, "Tab", 9)
                await check(admin, 'document.activeElement.name === "latitude"', "Tab reaches labeled latitude input")
                await admin.send("Input.insertText", {"text": "0"})
                await key(admin, "Enter", 13)
                await poll(admin, 'document.querySelector("[name=latitude]").value === "0"', "keyboard enters zero latitude")
                assert len(decisions(control("/__test/state"), address_only["id"])) == before, "blank/half pairs never reach decision API"
                await key(admin, "Tab", 9)
                await check(admin, 'document.activeElement.name === "longitude"', "Tab reaches labeled longitude input")
                await admin.send("Input.insertText", {"text": "34"})
                control("/__test/fail-next", {"path": path, "method": "POST", "status": 422, "message": "Known decision rejection"})
                await key(admin, "Tab", 9)
                await check(admin, 'document.activeElement.name === "areaId"', "Tab reaches optional area selector")
                await key(admin, "Tab", 9)
                await check(admin, 'document.activeElement.name === "priceLevel"', "Tab reaches optional price level selector")
                await key(admin, "Tab", 9)
                await check(admin, 'document.activeElement.dataset.action === "approve-proposal"', "Tab reaches explicit approval action")
                await key(admin, "Enter", 13)
                await poll(admin, 'document.querySelector("[role=alert]")?.textContent.includes("Known decision rejection")', "known 422 failure keeps location editable")
                await check(admin, 'document.querySelector("[name=address]").value === "42 Sample Road" && document.querySelector("[name=latitude]").value === "0" && document.querySelector("[name=longitude]").value === "34"', "all 3 fields retained after 422")

                # Synchronous double-submit with after-write 502 + delayMs=1000 sends ONE POST with Idempotency-Key + location, reconciles via GET.
                control("/__test/fail-next", {"path": path, "method": "POST", "phase": "after-write", "response": "status", "status": 502, "delayMs": 1000})
                await admin.evaluate('''(() => { const form = document.querySelector('[data-form="proposal-decision"]'); form.requestSubmit(); form.requestSubmit(); })()''')
                await check(admin, 'document.querySelector("[data-action=approve-proposal]").disabled', "approval locks synchronously while response pending")
                expected_addr_loc = {"address": "42 Sample Road", "latitude": 0, "longitude": 34}
                state = await approved(admin, address_only, expected_addr_loc)
                await admin.capture(SCREENSHOTS / "connected_proposals_admin_approved_zero.png")
                records = decisions(state, address_only["id"])
                assert len(records) == before + 2 and [r["status"] for r in records[-2:]] == [422, 502], records
                assert records[-1]["headers"]["idempotencyKey"] == records[-2]["headers"]["idempotencyKey"], records[-2:]
                assert records[-1]["committed"] and records[-1]["body"] == {"decision": "APPROVE", "location": expected_addr_loc}, records[-1]
                assert any(r["method"] == "GET" and r["path"] == path.removesuffix("/decision") for r in state["requests"][state["requests"].index(records[-1]) + 1:]), "proxy5xx recovery reads exact ID"

                # Pin-only (12, 34): address starts empty "", Admin enters "78 Pin-Only Lane" by keyboard, after-write drop reconciles via GET.
                await open_admin(admin, saved)
                await admin.evaluate('document.querySelector("[name=address]").focus()')
                await admin.send("Input.insertText", {"text": "78 Pin-Only Lane"})
                await check(admin, 'document.querySelector("[name=address]").value === "78 Pin-Only Lane"', "Admin enters missing address by keyboard")
                pin_path = "/api/place-proposals/" + saved["id"] + "/decision"
                control("/__test/fail-next", {"path": pin_path, "method": "POST", "phase": "after-write", "response": "drop"})
                await submit(admin, '[data-form="proposal-decision"]')
                pin_loc = {"address": "78 Pin-Only Lane", "latitude": pin_only_coords["lat"], "longitude": pin_only_coords["lng"]}
                state = await approved(admin, saved, pin_loc)
                pin_records = decisions(state, saved["id"])
                assert len(pin_records) == 1 and pin_records[0]["committed"] and pin_records[0]["response"] == "drop", pin_records
                assert pin_records[0]["headers"]["idempotencyKey"] and pin_records[0]["body"] == {"decision": "APPROVE", "location": pin_loc}, pin_records[0]

                # Branch B (10.77, 106.69): after-write invalid-json + GET 503 -> unresolved & inputs locked -> clicking "Read decision result" performs GET-only.
                await open_admin(admin, proposal)
                b_path = "/api/place-proposals/" + proposal["id"] + "/decision"
                control("/__test/fail-next", {"path": b_path, "method": "POST", "phase": "after-write", "response": "invalid-json"})
                control("/__test/fail-next", {"path": b_path.removesuffix("/decision"), "method": "GET", "status": 503, "message": "Decision read unavailable"})
                await submit(admin, '[data-form="proposal-decision"]')
                await poll(admin, 'document.querySelector("[role=alert]")?.textContent.includes("Decision unresolved")', "invalid successful response and failed GET keep unresolved state")
                await check(
                    admin,
                    '''document.querySelector("[name=address]").disabled && document.querySelector("[name=latitude]").disabled && document.querySelector("[name=longitude]").disabled && document.querySelector('[data-field="status"]')?.dataset.status === "PENDING" && document.querySelector('[data-action="approve-proposal"]').textContent === "Read decision result"''',
                    "unresolved UI locks all location fields and offers Read decision result",
                )
                await admin.capture(SCREENSHOTS / "connected_proposals_admin_unresolved.png")
                assert len(decisions(control("/__test/state"), proposal["id"])) == 1
                await click(admin, '[data-action="approve-proposal"]')
                b_loc = {"address": "Street address for B", "latitude": pin_b["lat"], "longitude": pin_b["lng"]}
                state = await approved(admin, proposal, b_loc)
                b_records = decisions(state, proposal["id"])
                assert len(b_records) == 1 and b_records[0]["committed"] and b_records[0]["response"] == "invalid-json", b_records
                assert b_records[0]["headers"]["idempotencyKey"] and b_records[0]["body"] == {"decision": "APPROVE", "location": b_loc}, b_records[0]

                # Pre-write 502 on Uncertain preview proposal -> reconciles PENDING -> explicit retry approves with 1 Place.
                await open_admin(admin, uncertain_view)
                await input_text(admin, '[name="latitude"]', "12")
                await input_text(admin, '[name="longitude"]', "34")
                unc_path = "/api/place-proposals/" + uncertain_view["id"] + "/decision"
                control("/__test/fail-next", {"path": unc_path, "method": "POST", "status": 502, "message": "Rejected before write"})
                await submit(admin, '[data-form="proposal-decision"]')
                await poll(
                    admin,
                    'document.querySelector("[data-action=approve-proposal]")?.textContent === "Approve verified location" && [...document.querySelectorAll("[role=status]")].some(n => n.textContent.includes("Still pending"))',
                    "authoritative PENDING permits explicit retry",
                )
                state = control("/__test/state")
                assert len(decisions(state, uncertain_view["id"])) == 1 and not any(p["proposalId"] == uncertain_view["id"] for p in state["places"])
                await submit(admin, '[data-form="proposal-decision"]')
                unc_loc = {"address": "Known local address", "latitude": 12, "longitude": 34}
                state = await approved(admin, uncertain_view, unc_loc)
                unc_records = decisions(state, uncertain_view["id"])
                assert len(unc_records) == 2 and [r["status"] for r in unc_records] == [502, 200], unc_records
                assert unc_records[0]["headers"]["idempotencyKey"] == unc_records[1]["headers"]["idempotencyKey"], unc_records

                # Competing Admin decision with DIFFERENT winning location -> open UI gets 409, reconciles via GET to winning location, disables approve, never repeats POST.
                await open_admin(admin, conflict)
                await input_text(admin, '[name="latitude"]', "0")
                await input_text(admin, '[name="longitude"]', "34")
                conflict_path = "/api/place-proposals/" + conflict["id"] + "/decision"
                winner_loc = {"address": "Winner Street 99", "latitude": 12, "longitude": 56}
                winner = await authenticated_http(
                    admin,
                    conflict_path,
                    {"decision": "APPROVE", "location": winner_loc},
                    headers={"Idempotency-Key": "competing-winner-key"},
                )
                assert winner["status"] == 200, winner
                await submit(admin, '[data-form="proposal-decision"]')
                state = await approved(admin, conflict, winner_loc)
                conflict_records = decisions(state, conflict["id"])
                assert len(conflict_records) == 2 and [r["status"] for r in conflict_records] == [200, 409], conflict_records
                assert conflict_records[1]["body"] == {"decision": "APPROVE", "location": {"address": "42 Sample Road", "latitude": 0, "longitude": 34}}, conflict_records[1]
                assert any(r["method"] == "GET" and r["path"] == conflict_path.removesuffix("/decision") for r in state["requests"][state["requests"].index(conflict_records[1]) + 1:]), "409 recovery reads the same proposal ID"
                await check(
                    admin,
                    '''document.querySelector('[data-action="approve-proposal"]').disabled && !document.querySelector('[name="address"]') && !document.querySelector('[name="latitude"]') && !document.querySelector('[name="longitude"]')''',
                    "conflict removes stale approval inputs and shows winning state",
                )
                await submit(admin, '[data-form="proposal-decision"]')
                assert len(decisions(control("/__test/state"), conflict["id"])) == 2, "recovered APPROVED never repeats POST"
                await admin.capture(SCREENSHOTS / "connected_proposals_admin_conflict_approved.png")

                # Approve pin-removed proposal after verifying cleared coordinates remained omitted.
                await open_admin(admin, removed_pin_view)
                await input_text(admin, '[name="latitude"]', "10.75")
                await input_text(admin, '[name="longitude"]', "106.66")
                await submit(admin, '[data-form="proposal-decision"]')
                await approved(admin, removed_pin_view, {"address": "99 Fallback Ave", "latitude": 10.75, "longitude": 106.66})

                # Admin accepts prefilled scientific-notation coordinates (1e-7, -1e-8) without re-typing.
                await input_text(admin, '[name="proposalId"]', tiny_coord_view["id"])
                await submit(admin, '[data-form="proposal-lookup"]')
                await poll(admin, 'document.querySelector("[data-proposal-id]")?.dataset.proposalId === ' + json.dumps(tiny_coord_view["id"]), "Admin opens scientific-notation proposal")
                await check(
                    admin,
                    'document.querySelector(\'[name="latitude"]\').value === "1e-7" && document.querySelector(\'[name="longitude"]\').value === "-1e-8"',
                    "Admin prefills scientific-notation coordinates cleanly",
                )
                await submit(admin, '[data-form="proposal-decision"]')
                await poll(admin, 'document.querySelector(\'[data-field="status"]\')?.dataset.status === "APPROVED" && document.querySelector(\'[data-field="placeId"]\')?.textContent.startsWith("place-")', "Admin approves prefilled scientific-notation coordinates without re-typing")
                tiny_saved = (await authenticated_http(admin, "/api/place-proposals/" + tiny_coord_view["id"]))["payload"]["data"]
                assert tiny_saved["status"] == "APPROVED" and tiny_saved["latitude"] == 1e-7 and tiny_saved["longitude"] == -1e-8, tiny_saved

                await open_admin(admin, reload_422_view)
                await input_text(admin, '[name="latitude"]', "10.76")
                await input_text(admin, '[name="longitude"]', "106.68")
                await submit(admin, '[data-form="proposal-decision"]')
                await approved(admin, reload_422_view, {"address": "88 Recovery St", "latitude": 10.76, "longitude": 106.68})

        state = control("/__test/state")
        proposals = state["placeProposals"]
        places = state["places"]
        requests = [
            {
                "method": r["method"],
                "path": r["path"],
                "query": r.get("query"),
                "headers": r.get("headers"),
                "status": r["status"],
                "body": r["body"],
                "committed": r.get("committed"),
                "response": r.get("response"),
            }
            for r in state["requests"]
            if r["path"].startswith("/api/place-proposals")
        ]
        print("Proposal fixture audit: " + json.dumps({
            "proposals": proposals,
            "places": places,
            "requests": requests,
        }, ensure_ascii=False), flush=True)
        assert len(proposals) == 9, proposals
        assert sum(1 for p in proposals if p.get("status") == "APPROVED") == 8, proposals
        assert [p.get("id") for p in proposals if p.get("status") == "PENDING"] == [long_name_create["payload"]["data"]["id"]], proposals
        assert len(places) == 8, places
        assert not any(r.get("path") == "/api/place-proposals/mine" for r in requests), "NO /mine calls allowed across full suite"
