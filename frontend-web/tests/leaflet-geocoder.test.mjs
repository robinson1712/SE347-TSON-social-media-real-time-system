import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createGeocodeRateLimiter, resolveClientIp } from '../src/lib/geocode-rate-limit.ts';
import {
  HCMC_GEOCODE_BIAS,
  buildPhotonSearchParams,
  candidateMatchesDistrict,
  createLeafletGeocoderClient,
  detectCandidateProvince,
  detectVietnamProvince,
  extractAddressParts,
  formatPhotonAddress,
  isPointInVietnam,
  matchGeocodeCandidate,
  parseGeocodeProxyResponse,
  parsePhotonFeatures,
  shouldApplyHcmcBias,
} from '../src/lib/leaflet-geocoder.ts';

test('formatPhotonAddress deduplicates overlapping street/district parts cleanly in NFC and keeps structured street/houseNumber', () => {
  const formatted = formatPhotonAddress({
    name: 'Trường ĐH Khoa học Tự nhiên',
    housenumber: '227',
    street: 'Nguyễn Văn Cừ',
    district: 'Quận 5',
    city: 'Thành phố Hồ Chí Minh',
    countrycode: 'VN',
  });
  assert.equal(formatted.mainText, 'Trường ĐH Khoa học Tự nhiên');
  assert.equal(formatted.description, 'Trường ĐH Khoa học Tự nhiên, 227 Nguyễn Văn Cừ, Quận 5, Thành phố Hồ Chí Minh');
  assert.equal(formatted.secondaryText, '227 Nguyễn Văn Cừ, Quận 5, Thành phố Hồ Chí Minh');
  assert.equal(formatted.street, 'Nguyễn Văn Cừ');
  assert.equal(formatted.houseNumber, '227');
});

test('parsePhotonFeatures filters strictly to Vietnam bounding box and VN countrycode', () => {
  const items = parsePhotonFeatures({
    features: [
      {
        geometry: { coordinates: [106.6820152, 10.7626203] },
        properties: {
          osm_type: 'W',
          osm_id: 12345,
          name: 'ĐH KHTN',
          housenumber: '227',
          street: 'Nguyễn Văn Cừ',
          district: 'Quận 5',
          city: 'TP.HCM',
          countrycode: 'VN',
        },
      },
      {
        geometry: { coordinates: [2.3522, 48.8566] },
        properties: {
          osm_type: 'N',
          osm_id: 99999,
          name: 'Paris',
          countrycode: 'FR',
        },
      },
      {
        geometry: { coordinates: [104.92, 11.55] },
        properties: {
          osm_type: 'N',
          osm_id: 88888,
          name: 'Phnom Penh',
          countrycode: 'KH',
        },
      },
    ],
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].point.latitude, 10.7626203);
  assert.equal(items[0].point.longitude, 106.6820152);
  assert.equal(items[0].street, 'Nguyễn Văn Cừ');
  assert.equal(items[0].houseNumber, '227');
  assert.match(items[0].placeId, /^osm:W:12345:/);
  assert.equal(isPointInVietnam({ latitude: 10.7769, longitude: 106.7009 }), true);
  assert.equal(isPointInVietnam({ latitude: 48.8566, longitude: 2.3522 }), false);
});

test('parseGeocodeProxyResponse validates payload shape strictly', () => {
  assert.equal(parseGeocodeProxyResponse(null), null);
  assert.equal(parseGeocodeProxyResponse({ status: 'ERROR', items: [] }), null);
  assert.deepEqual(parseGeocodeProxyResponse({ status: 'ZERO_RESULTS', items: [] }), {
    status: 'ZERO_RESULTS',
    items: [],
  });
});

test('PR #266 review: rejects unrelated Photon fuzzy hit for fake address and returns ambiguous suggestions when house number mismatches', async () => {
  assert.deepEqual(extractAddressParts('99999 Đường Không Có Thật'), {
    houseNumber: '99999',
    hasRoadPrefix: true,
    streetPhrase: 'khong co that',
    streetTokens: ['khong', 'co', 'that'],
    areaTokens: [],
    requestedDistrict: null,
    requestedProvince: null,
  });
  assert.deepEqual(extractAddressParts('123 Nguyễn Văn Cừ, Quận 5'), {
    houseNumber: '123',
    hasRoadPrefix: false,
    streetPhrase: 'nguyen van cu',
    streetTokens: ['nguyen', 'van', 'cu'],
    areaTokens: [],
    requestedDistrict: 'quan 5',
    requestedProvince: null,
  });

  // Case 1: Real Photon response for "99999 Đường Không Có Thật" -> Tan Son Nhat police station must be rejected as zero_results
  const fakeAddressCandidate = {
    placeId: 'osm:W:tsn',
    description: 'Đồn Công an Cảng hàng không quốc tế Tân Sơn Nhất, Đường A75, Tân Sơn Hòa, Thành phố Hồ Chí Minh',
    mainText: 'Đồn Công an Cảng hàng không quốc tế Tân Sơn Nhất',
    secondaryText: 'Đường A75, Tân Sơn Hòa, Thành phố Hồ Chí Minh',
    street: 'Đường A75',
    point: { latitude: 10.8185, longitude: 106.6588 },
  };
  assert.equal(matchGeocodeCandidate('99999 Đường Không Có Thật', fakeAddressCandidate), 'mismatch');

  // Case 2: Real Photon response for "123 Nguyễn Văn Cừ, Quận 5" -> "Hẻm 53 Nguyễn Văn Cừ" matches street only (house number 123 != 53)
  const hem53Candidate = {
    placeId: 'osm:W:hem53',
    description: 'Hẻm 53 Nguyễn Văn Cừ, Chợ Quán, Thành phố Hồ Chí Minh',
    mainText: 'Hẻm 53 Nguyễn Văn Cừ',
    secondaryText: 'Chợ Quán, Thành phố Hồ Chí Minh',
    point: { latitude: 10.7554, longitude: 106.6853 },
  };
  const unrelatedStreetCandidate = {
    placeId: 'osm:W:nvt',
    description: 'Thuế cơ sở 13, 145/5 Hẻm 145 Nguyễn Văn Trỗi, Phú Nhuận, Thành phố Hồ Chí Minh',
    mainText: 'Thuế cơ sở 13',
    secondaryText: '145/5 Hẻm 145 Nguyễn Văn Trỗi, Phú Nhuận, Thành phố Hồ Chí Minh',
    street: 'Hẻm 145 Nguyễn Văn Trỗi',
    houseNumber: '145/5',
    point: { latitude: 10.7942, longitude: 106.6762 },
  };
  assert.equal(matchGeocodeCandidate('123 Nguyễn Văn Cừ, Quận 5', hem53Candidate), 'street_only');
  assert.equal(matchGeocodeCandidate('123 Nguyễn Văn Cừ, Quận 5', unrelatedStreetCandidate), 'mismatch');

  // Exact match examples: matching house number + street, alley number in mainText, or landmark without number
  const exact227 = {
    placeId: 'osm:W:227',
    description: 'ĐH KHTN, 227 Nguyễn Văn Cừ, Chợ Quán, Thành phố Hồ Chí Minh',
    mainText: 'ĐH KHTN',
    secondaryText: '227 Nguyễn Văn Cừ, Chợ Quán, Thành phố Hồ Chí Minh',
    street: 'Nguyễn Văn Cừ',
    houseNumber: '227',
    point: { latitude: 10.76262, longitude: 106.682015 },
  };
  const exactHem88 = {
    placeId: 'osm:W:88',
    description: 'Hẻm 88 Võ Văn Ngân, Thủ Đức, Thành phố Hồ Chí Minh',
    mainText: 'Hẻm 88 Võ Văn Ngân',
    secondaryText: 'Thủ Đức, Thành phố Hồ Chí Minh',
    point: { latitude: 10.85031, longitude: 106.75986 },
  };
  const exactLandmark = {
    placeId: 'osm:W:bt',
    description: 'Chợ Bến Thành, Lê Lợi, Bến Thành, Thành phố Hồ Chí Minh',
    mainText: 'Chợ Bến Thành',
    secondaryText: 'Lê Lợi, Bến Thành, Thành phố Hồ Chí Minh',
    street: 'Lê Lợi',
    point: { latitude: 10.7726, longitude: 106.6992 },
  };
  assert.equal(matchGeocodeCandidate('227 Nguyễn Văn Cừ, Quận 5', exact227), 'exact');
  assert.equal(matchGeocodeCandidate('88 Võ Văn Ngân, Thủ Đức', exactHem88), 'exact');
  assert.equal(matchGeocodeCandidate('Chợ Bến Thành', exactLandmark), 'exact');

  // Verify end-to-end client behavior on both reviewer cases
  const client = createLeafletGeocoderClient({
    fetchImpl: async url => {
      const q = new URL(String(url), 'http://localhost').searchParams.get('q') || '';
      if (q.includes('Không Có Thật')) {
        return { ok: true, status: 200, async json() { return { status: 'OK', items: [fakeAddressCandidate] }; } };
      }
      if (q.includes('123 Nguyễn Văn Cừ')) {
        return {
          ok: true,
          status: 200,
          async json() { return { status: 'OK', items: [hem53Candidate, unrelatedStreetCandidate] }; },
        };
      }
      return { ok: true, status: 200, async json() { return { status: 'OK', items: [exact227] }; } };
    },
  });

  assert.deepEqual(await client.geocodeAddress('99999 Đường Không Có Thật'), {
    ok: false,
    reason: 'zero_results',
  });

  const ambiguous = await client.geocodeAddress('123 Nguyễn Văn Cừ, Quận 5');
  assert.equal(ambiguous.ok, false);
  if (!ambiguous.ok && ambiguous.reason === 'ambiguous') {
    assert.equal(ambiguous.suggestions.length, 1, 'filters out unrelated Nguyễn Văn Trỗi');
    assert.equal(ambiguous.suggestions[0].placeId, 'osm:W:hem53');
    // User can explicitly pick the suggested item afterwards
    const confirmed = await client.selectPrediction('osm:W:hem53');
    assert.equal(confirmed.ok, true);
  } else {
    assert.fail('Expected ambiguous outcome for mismatched house number');
  }
});

test('createLeafletGeocoderClient handles suggestions, cached selectPrediction, reverseGeocode, and unavailable', async () => {
  const calls = [];
  const fakeFetch = async url => {
    calls.push(String(url));
    const parsed = new URL(String(url), 'http://localhost');
    const mode = parsed.searchParams.get('mode');
    const q = parsed.searchParams.get('q') || '';
    if (q.includes('offline')) {
      return { ok: false, status: 503, async json() { return { error: 'down' }; } };
    }
    if (mode === 'reverse') {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            status: 'OK',
            items: [{
              placeId: 'osm:W:1:10.776900,106.700900',
              description: '15 Lý Tự Trọng, Quận 1, TP.HCM',
              mainText: '15 Lý Tự Trọng',
              secondaryText: 'Quận 1, TP.HCM',
              street: 'Lý Tự Trọng',
              houseNumber: '15',
              point: { latitude: 10.7769, longitude: 106.7009 },
            }],
          };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          status: 'OK',
          items: [{
            placeId: 'osm:W:227:10.762620,106.682015',
            description: '227 Nguyễn Văn Cừ, Quận 5, TP.HCM',
            mainText: '227 Nguyễn Văn Cừ',
            secondaryText: 'Quận 5, TP.HCM',
            street: 'Nguyễn Văn Cừ',
            houseNumber: '227',
            point: { latitude: 10.76262, longitude: 106.682015 },
          }],
        };
      },
    };
  };

  const client = createLeafletGeocoderClient({ fetchImpl: fakeFetch });

  assert.deepEqual(await client.getSuggestions('12'), []);
  assert.equal(calls.length, 0);

  const suggestions = await client.getSuggestions('227 Nguyễn Văn Cừ');
  assert.equal(suggestions.length, 1);
  const fetchCountAfterSuggest = calls.length;

  const picked = await client.selectPrediction(suggestions[0].placeId);
  assert.deepEqual(picked, {
    ok: true,
    point: { latitude: 10.76262, longitude: 106.682015 },
    formattedAddress: '227 Nguyễn Văn Cừ, Quận 5, TP.HCM',
  });
  assert.equal(calls.length, fetchCountAfterSuggest);

  const found = await client.geocodeAddress('227 Nguyễn Văn Cừ, Quận 5');
  assert.equal(found.ok, true);

  const down = await client.geocodeAddress('offline address');
  assert.deepEqual(down, { ok: false, reason: 'unavailable' });

  const reversed = await client.reverseGeocode({ latitude: 10.7769, longitude: 106.7009 });
  assert.equal(reversed, '15 Lý Tự Trọng, Quận 1, TP.HCM');
});

test('createGeocodeRateLimiter enforces per-IP and global sliding-window limits and resolves client IP safely', () => {
  const limiter = createGeocodeRateLimiter({ windowMs: 10_000, perClientLimit: 2, globalLimit: 3 });

  assert.deepEqual(limiter.consume('1.1.1.1', 1000), { allowed: true });
  assert.deepEqual(limiter.consume('1.1.1.1', 2000), { allowed: true });
  // 3rd hit from same IP blocked by perClientLimit
  const ipBlocked = limiter.consume('1.1.1.1', 3000);
  assert.equal(ipBlocked.allowed, false);
  if (!ipBlocked.allowed) assert.equal(ipBlocked.retryAfterSeconds, 8);

  // Another IP gets the 3rd global slot
  assert.deepEqual(limiter.consume('2.2.2.2', 4000), { allowed: true });
  // 4th global slot blocked even for a fresh IP
  const globalBlocked = limiter.consume('3.3.3.3', 5000);
  assert.equal(globalBlocked.allowed, false);

  // After window expires, requests are allowed again
  assert.deepEqual(limiter.consume('1.1.1.1', 12_000), { allowed: true });

  assert.equal(resolveClientIp(new Headers({ 'x-real-ip': '203.0.113.5' })), '203.0.113.5');
  assert.equal(resolveClientIp(new Headers({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1' })), '198.51.100.7');
  assert.equal(resolveClientIp(new Headers()), 'unknown');
});

test('PR #266 round-2 review: enforces structured city/state province match (Huế vs Đồng Nai, Hà Nội vs Bánh mì Hà Nội in HCMC)', async () => {
  assert.equal(detectVietnamProvince('Huế'), 'hue');
  assert.equal(detectVietnamProvince('Hà Nội'), 'ha-noi');
  assert.equal(detectVietnamProvince('Thành phố Hồ Chí Minh'), 'ho-chi-minh');

  // Case 1: "Lê Lợi, Huế" must NOT auto-pin to "Nguyễn Huệ 1, Xã Gia Kiệm, Lê Lợi, Đồng Nai"
  // (here "Lê Lợi" is only a hamlet/city name, not the street -> mismatch / zero_results).
  const dongNaiCandidate = {
    placeId: 'osm:N:dongnai',
    description: 'Nguyễn Huệ 1, Xã Gia Kiệm, Lê Lợi, Thành phố Đồng Nai',
    mainText: 'Nguyễn Huệ 1',
    secondaryText: 'Xã Gia Kiệm, Lê Lợi, Thành phố Đồng Nai',
    city: 'Lê Lợi',
    state: 'Thành phố Đồng Nai',
    point: { latitude: 11.012, longitude: 107.123 },
  };
  assert.equal(detectCandidateProvince(dongNaiCandidate), 'dong-nai');
  assert.equal(matchGeocodeCandidate('Lê Lợi, Huế', dongNaiCandidate), 'mismatch');

  // Same street name "Lê Lợi" in a wrong province must return street_only (ambiguous), not exact.
  const leLoiWrongProvince = {
    placeId: 'osm:N:leloi-hcm',
    description: 'Đường Lê Lợi, Bến Thành, Thành phố Hồ Chí Minh',
    mainText: 'Đường Lê Lợi',
    secondaryText: 'Bến Thành, Thành phố Hồ Chí Minh',
    street: 'Đường Lê Lợi',
    district: 'Bến Thành',
    city: 'Thành phố Hồ Chí Minh',
    point: { latitude: 10.7731, longitude: 106.7002 },
  };
  assert.equal(matchGeocodeCandidate('Lê Lợi, Huế', leLoiWrongProvince), 'street_only');

  // Case 2: "Nguyễn Trãi, Hà Nội" must NOT auto-pin to "Bánh mì Hà Nội, 563A Nguyen Trai Street" in HCMC
  // even though "Hà Nội" appears inside the shop name!
  const banhMiHaNoiInHcmc = {
    placeId: 'osm:N:bmhn',
    description: 'Bánh mì Hà Nội, 563A Đường Nguyễn Trãi, An Đông, Thành phố Hồ Chí Minh',
    mainText: 'Bánh mì Hà Nội',
    secondaryText: '563A Đường Nguyễn Trãi, An Đông, Thành phố Hồ Chí Minh',
    street: 'Đường Nguyễn Trãi',
    houseNumber: '563A',
    district: 'An Đông',
    city: 'Thành phố Hồ Chí Minh',
    point: { latitude: 10.754, longitude: 106.669 },
  };
  assert.equal(detectCandidateProvince(banhMiHaNoiInHcmc), 'ho-chi-minh');
  assert.equal(matchGeocodeCandidate('Nguyễn Trãi, Hà Nội', banhMiHaNoiInHcmc), 'street_only');

  const clientWrongProvince = createLeafletGeocoderClient({
    fetchImpl: async url => {
      const q = new URL(String(url), 'http://localhost').searchParams.get('q') || '';
      if (q.includes('Huế')) {
        return {
          ok: true,
          status: 200,
          async json() { return { status: 'OK', items: [dongNaiCandidate, leLoiWrongProvince] }; },
        };
      }
      return { ok: true, status: 200, async json() { return { status: 'OK', items: [banhMiHaNoiInHcmc] }; } };
    },
  });

  const hueOutcome = await clientWrongProvince.geocodeAddress('Lê Lợi, Huế');
  assert.equal(hueOutcome.ok, false);
  assert.equal(hueOutcome.reason, 'ambiguous');
  if (!hueOutcome.ok && hueOutcome.reason === 'ambiguous') {
    assert.equal(hueOutcome.suggestions.length, 1, 'drops Đồng Nai hamlet whose street is not Lê Lợi');
    assert.equal(hueOutcome.suggestions[0].placeId, 'osm:N:leloi-hcm');
  }

  const hnOutcome = await clientWrongProvince.geocodeAddress('Nguyễn Trãi, Hà Nội');
  assert.equal(hnOutcome.ok, false);
  assert.equal(hnOutcome.reason, 'ambiguous');
});

test('PR #266 round-2 review: supports comma-less address, Đ. prefix, English OSM name suggestions, and HTTP 429 rate_limited', async () => {
  const exact227 = {
    placeId: 'osm:W:227',
    description: 'ĐH KHTN, 227 Nguyễn Văn Cừ, Chợ Quán, Ho Chi Minh City',
    mainText: 'ĐH KHTN',
    secondaryText: '227 Nguyễn Văn Cừ, Chợ Quán, Ho Chi Minh City',
    street: 'Nguyễn Văn Cừ',
    houseNumber: '227',
    district: 'Chợ Quán',
    city: 'Ho Chi Minh City',
    point: { latitude: 10.76262, longitude: 106.682015 },
  };
  assert.equal(matchGeocodeCandidate('227 Nguyễn Văn Cừ Quận 5', exact227), 'exact');
  assert.equal(matchGeocodeCandidate('227 Đ. Nguyễn Văn Cừ, Quận 5', exact227), 'exact');

  // "1 Công xã Paris, Quận 1" when Photon returns English "Paris Commune Square" -> partial_token (ambiguous suggestions, NOT zero_results)
  const englishParisSquare = {
    placeId: 'osm:W:paris',
    description: 'Saigon Notre-Dame Basilica, 1 Paris Commune Square, District 1, Ho Chi Minh City',
    mainText: 'Saigon Notre-Dame Basilica',
    secondaryText: '1 Paris Commune Square, District 1, Ho Chi Minh City',
    street: 'Paris Commune Square',
    houseNumber: '1',
    district: 'District 1',
    city: 'Ho Chi Minh City',
    point: { latitude: 10.7798, longitude: 106.699 },
  };
  assert.equal(matchGeocodeCandidate('1 Công xã Paris, Quận 1', englishParisSquare), 'partial_token');

  // HTTP 429 from /geocode must map to rate_limited (NOT unavailable)
  const limitedClient = createLeafletGeocoderClient({
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      headers: new Headers({ 'Retry-After': '12' }),
      async json() { return { error: 'Too many geocoding requests' }; },
    }),
  });
  assert.deepEqual(await limitedClient.geocodeAddress('227 Nguyễn Văn Cừ, Quận 5'), {
    ok: false,
    reason: 'rate_limited',
    retryAfterSeconds: 12,
  });
});

test('PR #266 round-3 review: route bias inspects area only (Điện Biên Phủ, Quận 1 & Xa lộ Hà Nội keep HCMC bias)', async () => {
  // 1. "Điện Biên Phủ, Quận 1" must NOT be classified as Điện Biên province; route keeps HCMC lat/lon bias.
  const dbpQ1 = extractAddressParts('Điện Biên Phủ, Quận 1');
  assert.equal(dbpQ1.streetPhrase, 'dien bien phu');
  assert.equal(dbpQ1.requestedProvince, null);
  assert.equal(dbpQ1.requestedDistrict, 'quan 1');
  assert.equal(shouldApplyHcmcBias('Điện Biên Phủ, Quận 1'), true);

  const dbpQ1Params = buildPhotonSearchParams('Điện Biên Phủ, Quận 1', 5);
  assert.equal(dbpQ1Params.get('lat'), String(HCMC_GEOCODE_BIAS.lat));
  assert.equal(dbpQ1Params.get('lon'), String(HCMC_GEOCODE_BIAS.lon));

  // Verify the /geocode route delegates query bias to buildPhotonSearchParams instead of scanning full query with detectVietnamProvince.
  const routeSource = readFileSync(new URL('../src/app/geocode/route.ts', import.meta.url), 'utf8');
  assert.match(routeSource, /\bbuildPhotonSearchParams\(/);
  assert.doesNotMatch(routeSource, /\bdetectVietnamProvince\(/);

  // Explicit province in area segment ("Điện Biên Phủ, Điện Biên", "Lê Lợi, Huế", "Nguyễn Trãi, Hà Nội") drops HCMC bias.
  for (const nonHcmcQuery of ['Điện Biên Phủ, Điện Biên', 'Lê Lợi, Huế', 'Nguyễn Trãi, Hà Nội', 'Đường Hải Phòng, Đà Nẵng']) {
    assert.equal(shouldApplyHcmcBias(nonHcmcQuery), false, `expected no HCMC bias for ${nonHcmcQuery}`);
    const params = buildPhotonSearchParams(nonHcmcQuery, 5);
    assert.equal(params.get('lat'), null, `lat must be omitted for ${nonHcmcQuery}`);
    assert.equal(params.get('lon'), null, `lon must be omitted for ${nonHcmcQuery}`);
  }

  // 2. "Xa lộ Hà Nội" (no comma) must NOT be split into street "xa lo" + province "ha-noi".
  const xlhn = extractAddressParts('Xa lộ Hà Nội');
  assert.equal(xlhn.streetPhrase, 'xa lo ha noi');
  assert.equal(xlhn.requestedProvince, null);
  assert.equal(xlhn.requestedDistrict, null);
  assert.equal(shouldApplyHcmcBias('Xa lộ Hà Nội'), true);
  const xlhnParams = buildPhotonSearchParams('Xa lộ Hà Nội', 5);
  assert.equal(xlhnParams.get('lat'), String(HCMC_GEOCODE_BIAS.lat));
  assert.equal(xlhnParams.get('lon'), String(HCMC_GEOCODE_BIAS.lon));

  const xaLoHaNoiHcmc = {
    placeId: 'osm:W:xlhn',
    description: 'Xa lộ Hà Nội, Linh Xuân, Thành phố Hồ Chí Minh',
    mainText: 'Xa lộ Hà Nội',
    secondaryText: 'Linh Xuân, Thành phố Hồ Chí Minh',
    district: 'Linh Xuân',
    city: 'Thành phố Hồ Chí Minh',
    point: { latitude: 10.8496, longitude: 106.7742 },
  };
  assert.equal(matchGeocodeCandidate('Xa lộ Hà Nội', xaLoHaNoiHcmc), 'exact');

  const xlhnClient = createLeafletGeocoderClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() { return { status: 'OK', items: [xaLoHaNoiHcmc] }; },
    }),
  });
  const xlhnOutcome = await xlhnClient.geocodeAddress('Xa lộ Hà Nội');
  assert.equal(xlhnOutcome.ok, true);
  if (xlhnOutcome.ok) {
    assert.equal(xlhnOutcome.formattedAddress, 'Xa lộ Hà Nội, Linh Xuân, Thành phố Hồ Chí Minh');
  }

  // Live Photon edge case: OSM Vietnam sometimes uses Icelandic Eth Ð (U+00D0) in "Đường Ðiện Biên Phủ".
  const dbpHcmcWithEth = {
    placeId: 'osm:N:dbp-hcmc',
    description: 'TOPZONE 191 ĐIỆN BIÊN PHỦ, 191 Đường Ðiện Biên Phủ, Xuân Hòa, Hồ Chí Minh City',
    mainText: 'TOPZONE 191 ĐIỆN BIÊN PHỦ',
    secondaryText: '191 Đường Ðiện Biên Phủ, Xuân Hòa, Hồ Chí Minh City',
    street: 'Đường \u00D0iện Biên Phủ',
    houseNumber: '191',
    district: 'Xuân Hòa',
    city: 'Hồ Chí Minh City',
    state: 'Hồ Chí Minh',
    point: { latitude: 10.7863, longitude: 106.6938 },
  };
  const dbpHueQuanSo1 = {
    placeId: 'osm:N:dbp-hue',
    description: 'Quan So 1, Điện Biên Phủ, Thuận Hóa, Huế',
    mainText: 'Quan So 1',
    secondaryText: 'Điện Biên Phủ, Thuận Hóa, Huế',
    street: 'Điện Biên Phủ',
    district: 'Thuận Hóa',
    city: 'Huế',
    point: { latitude: 16.458, longitude: 107.5808 },
  };
  assert.equal(matchGeocodeCandidate('191 Điện Biên Phủ, Quận 3', dbpHcmcWithEth), 'exact');

  // "Điện Biên Phủ, Quận 1" must never auto-pin to Huế; when Photon returns Xuân Hòa + Huế, HCMC ranks first as suggestion.
  const dbpClient = createLeafletGeocoderClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() { return { status: 'OK', items: [dbpHueQuanSo1, dbpHcmcWithEth] }; },
    }),
  });
  const dbpQ1Outcome = await dbpClient.geocodeAddress('Điện Biên Phủ, Quận 1');
  assert.equal(dbpQ1Outcome.ok, false);
  assert.equal(dbpQ1Outcome.reason, 'ambiguous');
  if (!dbpQ1Outcome.ok && dbpQ1Outcome.reason === 'ambiguous') {
    assert.equal(dbpQ1Outcome.suggestions[0].placeId, 'osm:N:dbp-hcmc');
  }
});

test('PR #266 round-3 review: district mismatch without house number returns ambiguous instead of pinning 25km away', async () => {
  const binhDuongCandidate = {
    placeId: 'osm:W:dbp-bd',
    description: 'Điện Biên Phủ, Bình Dương, Ho Chi Minh City',
    mainText: 'Điện Biên Phủ',
    secondaryText: 'Bình Dương, Ho Chi Minh City',
    district: 'Bình Dương',
    city: 'Ho Chi Minh City',
    point: { latitude: 11.0135, longitude: 106.6881 },
  };
  const binhThanhSpaCandidate = {
    placeId: 'osm:N:dbp-bt-spa',
    description: 'TriN Spa - Bình Thạnh, 602/43c Hẻm 602 Điện Biên Phủ, Thạnh Mỹ Tây, Thành phố Hồ Chí Minh',
    mainText: 'TriN Spa - Bình Thạnh',
    secondaryText: '602/43c Hẻm 602 Điện Biên Phủ, Thạnh Mỹ Tây, Thành phố Hồ Chí Minh',
    street: 'Hẻm 602 Điện Biên Phủ',
    houseNumber: '602/43c',
    district: 'Thạnh Mỹ Tây',
    city: 'Thành phố Hồ Chí Minh',
    point: { latitude: 10.7973, longitude: 106.7173 },
  };
  const exactBinhThanhCandidate = {
    placeId: 'osm:W:dbp-bt',
    description: 'Đường Điện Biên Phủ, Bình Thạnh, Thành phố Hồ Chí Minh',
    mainText: 'Đường Điện Biên Phủ',
    secondaryText: 'Bình Thạnh, Thành phố Hồ Chí Minh',
    street: 'Đường Điện Biên Phủ',
    district: 'Bình Thạnh',
    city: 'Thành phố Hồ Chí Minh',
    point: { latitude: 10.8012, longitude: 106.7115 },
  };

  assert.equal(candidateMatchesDistrict(binhDuongCandidate, 'binh thanh'), false);
  assert.equal(candidateMatchesDistrict(exactBinhThanhCandidate, 'binh thanh'), true);
  assert.equal(matchGeocodeCandidate('Điện Biên Phủ, Bình Thạnh', binhDuongCandidate), 'street_only');
  assert.equal(matchGeocodeCandidate('Điện Biên Phủ, Bình Thạnh', exactBinhThanhCandidate), 'exact');

  // When Photon only returns Bình Dương (25km away) + Thạnh Mỹ Tây POI, return ambiguous and rank Bình Thạnh POI above Bình Dương.
  const client = createLeafletGeocoderClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() { return { status: 'OK', items: [binhDuongCandidate, binhThanhSpaCandidate] }; },
    }),
  });
  const outcome = await client.geocodeAddress('Điện Biên Phủ, Bình Thạnh');
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reason, 'ambiguous');
  if (!outcome.ok && outcome.reason === 'ambiguous') {
    assert.equal(outcome.suggestions[0].placeId, 'osm:N:dbp-bt-spa');
  }

  // Merged post-2025 OSM province in district ("Bình Dương, Ho Chi Minh City") still matches explicit "Điện Biên Phủ, Bình Dương".
  assert.equal(matchGeocodeCandidate('Điện Biên Phủ, Bình Dương', binhDuongCandidate), 'exact');
});

test('PR #266 round-3 review: handles Vietnamese road/province collisions, numbered roads, and province admin wrappers', () => {
  // Street named after a province ("Đường Đồng Nai, Quận 10") keeps HCMC bias and rejects unrelated roads in Đồng Nai province.
  assert.equal(shouldApplyHcmcBias('Đường Đồng Nai, Quận 10'), true);
  const militaryDongNai = {
    placeId: 'osm:N:dn-mil',
    description: 'Bộ chỉ huy Quân sự Thành phố Đồng Nai, 1622B Đường Nguyễn Ái Quốc, Tam Hiệp, Đồng Nai',
    mainText: 'Bộ chỉ huy Quân sự Thành phố Đồng Nai',
    secondaryText: '1622B Đường Nguyễn Ái Quốc, Tam Hiệp, Đồng Nai',
    street: 'Đường Nguyễn Ái Quốc',
    houseNumber: '1622B',
    district: 'Tam Hiệp',
    city: 'Đồng Nai',
    state: 'Thành phố Đồng Nai',
    point: { latitude: 10.9601, longitude: 106.8321 },
  };
  assert.equal(matchGeocodeCandidate('Đường Đồng Nai, Quận 10', militaryDongNai), 'mismatch');

  // Comma-less road/landmark names containing admin words must remain intact.
  assert.equal(extractAddressParts('1 Công xã Paris').streetPhrase, 'cong xa paris');
  assert.equal(extractAddressParts('1 Công xã Paris').houseNumber, '1');
  assert.equal(extractAddressParts('123 Đường Tỉnh lộ 10').streetPhrase, 'tinh lo 10');
  assert.equal(extractAddressParts('123 Đường Tỉnh lộ 10').houseNumber, '123');
  assert.equal(extractAddressParts('Chợ Tỉnh lộ 10').streetPhrase, 'cho tinh lo 10');
  assert.equal(extractAddressParts('Chợ Tỉnh lộ 10').requestedDistrict, null);
  assert.equal(extractAddressParts('Đường số 7 Quận 7').streetPhrase, '7');
  assert.equal(extractAddressParts('Đường số 7 Quận 7').requestedDistrict, 'quan 7');
  assert.equal(extractAddressParts('123 Nguyễn Thị Thập Phường Bình Thuận Quận 7').requestedProvince, null);
  assert.equal(extractAddressParts('123 Nguyễn Thị Thập Phường Bình Thuận Quận 7').requestedDistrict, 'quan 7');
  assert.equal(extractAddressParts('Cầu Sài Gòn').streetPhrase, 'cau sai gon');
  assert.equal(extractAddressParts('3/2, Quận 10').streetPhrase, '3/2');
  assert.equal(extractAddressParts('3/2, Quận 10').houseNumber, null);
  assert.equal(extractAddressParts('3/2, Quận 10').requestedDistrict, 'quan 10');

  // Admin wrappers like "TP. Nha Trang", "Thành phố Vũng Tàu", "Tỉnh Bình Định", "Thành phố Vinh", "Thành phố Điện Biên Phủ"
  // must not leak into requestedDistrict.
  assert.equal(extractAddressParts('Trần Phú, TP. Nha Trang').requestedProvince, 'khanh-hoa');
  assert.equal(extractAddressParts('Trần Phú, TP. Nha Trang').requestedDistrict, null);
  assert.equal(extractAddressParts('Hùng Vương, Tỉnh Bình Định').requestedProvince, 'binh-dinh');
  assert.equal(extractAddressParts('Hùng Vương, Tỉnh Bình Định').requestedDistrict, null);
  assert.equal(extractAddressParts('Trần Phú, Thành phố Vinh').requestedProvince, 'nghe-an');
  assert.equal(extractAddressParts('Trần Phú, Thành phố Vinh').requestedDistrict, null);
  assert.equal(shouldApplyHcmcBias('Trần Phú, Thành phố Vinh'), false);
  assert.equal(extractAddressParts('Võ Nguyên Giáp, Thành phố Điện Biên Phủ, Điện Biên').requestedProvince, 'dien-bien');
  assert.equal(extractAddressParts('Võ Nguyên Giáp, Thành phố Điện Biên Phủ, Điện Biên').requestedDistrict, null);
  assert.equal(extractAddressParts('Xa lộ Hà Nội, TP. Thủ Đức').requestedDistrict, 'thu duc');
  assert.equal(extractAddressParts('227 Nguyễn Văn Cừ Q.5').requestedDistrict, 'quan 5');

  // Red-team regression guards:
  // 1. Diacritic-distinct street words ("Phương", "Phượng", "Huyền", "Quán", "Tình") must never split as admin prefixes.
  assert.equal(extractAddressParts('Phố Phương Mai').streetPhrase, 'phuong mai');
  assert.equal(extractAddressParts('Đường Phượng Hoàng').streetPhrase, 'phuong hoang');
  assert.equal(extractAddressParts('Đường Huyền Trân Công Chúa').streetPhrase, 'huyen tran cong chua');
  assert.equal(extractAddressParts('30 Huyền Trân Công Chúa').streetPhrase, 'huyen tran cong chua');
  assert.equal(extractAddressParts('30 Huyền Trân Công Chúa').houseNumber, '30');
  assert.equal(extractAddressParts('Đường Quán Thánh').streetPhrase, 'quan thanh');
  assert.equal(extractAddressParts('Phố Quán Sứ').streetPhrase, 'quan su');
  assert.equal(extractAddressParts('Cầu Tình Yêu').streetPhrase, 'cau tinh yeu');

  // 2. Wards named after provinces must not hijack requestedProvince; right-to-left province wins.
  assert.equal(extractAddressParts('123 Nguyễn Thị Thập, Phường Bình Thuận, Quận 7').requestedProvince, null);
  assert.equal(shouldApplyHcmcBias('123 Nguyễn Thị Thập, Phường Bình Thuận, Quận 7'), true);
  assert.equal(extractAddressParts('219 Lý Thường Kiệt, Phường Phú Thọ, Quận 11').requestedProvince, null);
  assert.equal(extractAddressParts('100 Ký Con, Phường Nguyễn Thái Bình, Quận 1').requestedProvince, null);
  assert.equal(extractAddressParts('100 Đường ABC, Phường Hòa Bình, Thái Bình').requestedProvince, 'thai-binh');
  assert.equal(extractAddressParts('100 Đường ABC, Phường Điện Biên, Thanh Hóa').requestedProvince, 'thanh-hoa');

  // 3. Abbreviated named districts ("Q. Bình Thạnh", "H. Bình Chánh") and trailing postal codes.
  assert.equal(extractAddressParts('Điện Biên Phủ, Q. Bình Thạnh').requestedDistrict, 'binh thanh');
  assert.equal(extractAddressParts('Nguyễn Văn Linh, H. Bình Chánh').requestedDistrict, 'binh chanh');
  assert.equal(extractAddressParts('Điện Biên Phủ, Bình Thạnh, 700000, Việt Nam').requestedDistrict, 'binh thanh');

  // 4. Single-token street ("Phố Huế") must never false-match "Đường Nguyễn Huệ".
  const nguyenHueHcmc = {
    placeId: 'osm:W:nguyenhue',
    description: 'Đường Nguyễn Huệ, Bến Nghé, Thành phố Hồ Chí Minh',
    mainText: 'Đường Nguyễn Huệ',
    secondaryText: 'Bến Nghé, Thành phố Hồ Chí Minh',
    street: 'Đường Nguyễn Huệ',
    district: 'Bến Nghé',
    city: 'Thành phố Hồ Chí Minh',
    point: { latitude: 10.774, longitude: 106.703 },
  };
  const phoHueHanoi = {
    placeId: 'osm:W:phohue',
    description: 'Phố Huế, Hai Bà Trưng, Thành phố Hà Nội',
    mainText: 'Phố Huế',
    secondaryText: 'Hai Bà Trưng, Thành phố Hà Nội',
    street: 'Phố Huế',
    district: 'Hai Bà Trưng',
    city: 'Thành phố Hà Nội',
    point: { latitude: 21.012, longitude: 105.851 },
  };
  assert.equal(matchGeocodeCandidate('Phố Huế', nguyenHueHcmc), 'mismatch');
  assert.equal(matchGeocodeCandidate('Phố Huế', phoHueHanoi), 'exact');
});
