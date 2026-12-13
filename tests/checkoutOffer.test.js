import assert from 'node:assert/strict'
import { before, after, beforeEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'
import {
  normalizeCheckoutOffer, getCheckoutOfferBucket, pickCheckoutArm, armByKey, getCheckoutOfferArm, canOfferAddon, getAddonMode,
  readAddonModeOverride,
  addonLine, qtyArmAsQtyOffer, qtyArmCheckout, getHostPricing, checkoutOfferOrderParts, readCheckoutOfferOrder,
  checkoutOfferEventProperties, rememberCheckoutArm, recallCheckoutArm, rememberAddonDecision, recallAddonDecision,
  resolveCheckoutArm, resetRememberedCheckoutArms
} from '../src/utils/checkoutOffer.js'
import { getCheckoutPricing, getQtyOfferBucket, qtyOfferUnitPrice } from '../src/utils/qtyOffer.js'

const addon = (overrides = {}) => ({
  product_id: 5512, sku_id: '5512001', price: 5000, list_price: 7500,
  name_fr: 'Porte-clés anti-stress', image: 'https://img.example/a.jpg', design: 1, video: null, ...overrides
})
const video = (overrides = {}) => ({
  url: 'https://videos.example/page-videos/BRSP000082/7366bbf9d2ea.mp4',
  poster: 'https://videos.example/page-videos/BRSP000082/7366bbf9d2ea.jpg',
  width: 406, height: 720, duration_ms: 10900, ...overrides
})
const tiers = (pct2 = 10, pct3 = 20) => [{ qty: 2, pct: pct2 }, { qty: 3, pct: pct3 }]
const none = (key, weight) => ({ key, weight, kind: 'none' })
const addonArm = (key, weight, overrides = {}, available = true) => ({ key, weight, kind: 'addon', available, addon: addon(overrides) })
const qtyArm = (key, weight, pct2, pct3) => ({ key, weight, kind: 'qty', tiers: tiers(pct2, pct3) })
// The contract's example: 34 % control, 33 % add-on, 33 % quantity discounts.
const offer = (overrides = {}) => ({ id: 12, active: true, arms: [none('A', 34), addonArm('B', 33), qtyArm('C', 33)], ...overrides })
const withArms = (...arms) => offer({ arms })
// One arm takes every device.
const only = (arm) => withArms({ ...arm, key: 'A', weight: 100 })
const devices = Array.from({ length: 10000 }, (_, i) => `device_${i.toString(16)}-${(i * 7919).toString(36)}`)
const mem = () => {
  const data = new Map()
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) }
}

beforeEach(() => resetRememberedCheckoutArms())

// ------------------------------------------------------------------ payload

test('a well-formed payload is kept, with only the contract\'s fields', () => {
  assert.deepEqual(normalizeCheckoutOffer(offer()), offer())
  assert.deepEqual(normalizeCheckoutOffer(offer({ active: false })), offer({ active: false }))
  // 1 to 5 arms, weights 0 and 100, a picture that is null, the price limits, every design
  assert.deepEqual(normalizeCheckoutOffer(only(none('A', 100))), only(none('A', 100)))
  const five = withArms(none('A', 0), addonArm('B', 100, { image: null, price: 100, list_price: 100, design: 10 }),
    qtyArm('C', 0, 0, 60), addonArm('D', 0, { price: 1000000, list_price: 1000000, sku_id: 's'.repeat(64), name_fr: 'n'.repeat(200) }), none('E', 0))
  assert.deepEqual(normalizeCheckoutOffer(five), five)
  // unknown fields are dropped; a field of another kind may only be an empty one
  const noisy = normalizeCheckoutOffer({ ...offer(), note: 'x', arms: [
    { ...none('A', 34), addon: null, tiers: null, available: null, label: 'control' },
    { ...addonArm('B', 33), tiers: null, addon: { ...addon(), stock: 4 } },
    { ...qtyArm('C', 33), addon: null }
  ] })
  assert.deepEqual(noisy, offer())
  // normalizing twice changes nothing
  assert.deepEqual(normalizeCheckoutOffer(normalizeCheckoutOffer(offer())), offer())
})

test('`available` is product-api\'s boolean and counts as false when it is missing', () => {
  const missing = withArms(none('A', 50), { key: 'B', weight: 50, kind: 'addon', addon: addon() })
  assert.equal(normalizeCheckoutOffer(missing).arms[1].available, false)
  assert.equal(normalizeCheckoutOffer(withArms(none('A', 50), addonArm('B', 50, {}, false))).arms[1].available, false)
  assert.equal(normalizeCheckoutOffer(withArms(none('A', 50), addonArm('B', 50, {}, true))).arms[1].available, true)
  for (const value of [1, 0, 'true', null, {}]) {
    assert.equal(normalizeCheckoutOffer(withArms(none('A', 50), addonArm('B', 50, {}, value))), null, JSON.stringify(value))
  }
})

test('the add-on\'s video is optional: a usable one is kept, anything else is null and the offer stays valid', () => {
  const withVideo = (value) => withArms(none('A', 50), addonArm('B', 50, { video: value }))
  const videoOf = (payload) => normalizeCheckoutOffer(payload).arms[1].addon.video
  assert.deepEqual(videoOf(withVideo(video())), video())
  assert.deepEqual(normalizeCheckoutOffer(withVideo(video())), withVideo(video()))
  // a poster, a size or a length that is unknown
  assert.deepEqual(videoOf(withVideo(video({ poster: null, width: null, height: null, duration_ms: null }))),
    { url: video().url, poster: null, width: null, height: null, duration_ms: null })
  assert.deepEqual(videoOf(withVideo({ url: video().url, extra: 1 })), { url: video().url, poster: null, width: null, height: null, duration_ms: null })
  // no video at all: the payload of before this field existed
  const { video: _none, ...oldAddon } = addon()
  const old = withArms(none('A', 50), { key: 'B', weight: 50, kind: 'addon', available: true, addon: oldAddon })
  assert.equal(videoOf(old), null)
  assert.deepEqual(normalizeCheckoutOffer(old), withArms(none('A', 50), addonArm('B', 50)))
  // an unusable video never costs the offer
  for (const value of [undefined, null, '', 'https://videos.example/v.mp4', 7, true, [], [video()], {},
    video({ url: 'http://videos.example/v.mp4' }), video({ url: '//videos.example/v.mp4' }), video({ url: '' }), video({ url: null }),
    video({ url: 'https://videos.example/a b.mp4' }), video({ url: 7 }), video({ poster: 'http://videos.example/v.jpg' }), video({ poster: '' }),
    video({ poster: 7 }), video({ width: '406' }), video({ width: -1 }), video({ width: 406.5 }), video({ height: true }),
    video({ duration_ms: '10900' }), video({ duration_ms: -5 }), video({ duration_ms: 10.9 })]) {
    const normalized = normalizeCheckoutOffer(withVideo(value))
    assert.notEqual(normalized, null, JSON.stringify(value))
    assert.equal(normalized.arms[1].addon.video, null, JSON.stringify(value))
    assert.deepEqual(normalized, withArms(none('A', 50), addonArm('B', 50)), JSON.stringify(value))
    assert.equal(pickCheckoutArm(withVideo(value), 'device_abc').id, 12)
  }
  // the video changes nothing about the line that is ordered
  assert.deepEqual(addonLine(armByKey(withVideo(video()), 'B')), { product_id: '5512', sku_id: '5512001', quantity: 1, unit_price: 5000, total_price: 5000 })
})

test('anything malformed means no offer for the whole payload', () => {
  const badAddon = (overrides) => withArms(none('A', 50), addonArm('B', 50, overrides))
  const badTiers = (value) => withArms(none('A', 50), { key: 'B', weight: 50, kind: 'qty', tiers: value })
  const bad = [
    undefined, null, 'x', 7, true, [], {}, JSON.stringify(offer()),
    // id and active
    offer({ id: 0 }), offer({ id: -1 }), offer({ id: '12' }), offer({ id: 1.5 }), offer({ id: true }), offer({ id: null }),
    offer({ active: 1 }), offer({ active: 'true' }), offer({ active: null }), offer({ active: undefined }),
    // arms: 1..5, keys A, B, C… in order without gaps
    offer({ arms: undefined }), offer({ arms: [] }), offer({ arms: {} }), offer({ arms: 'A' }),
    withArms(none('A', 20), none('B', 20), none('C', 20), none('D', 20), none('E', 10), none('F', 10)),
    withArms(none('B', 100)), withArms(none('A', 50), none('C', 50)), withArms(none('B', 50), none('A', 50)),
    withArms(none('A', 50), none('A', 50)), withArms(none('a', 100)), withArms(none(1, 100)), withArms(null),
    withArms(none('A', 50), 'B'), withArms({ weight: 100, kind: 'none' }),
    // weights: ints 0..100 that sum to exactly 100
    withArms(none('A', 50), none('B', 49)), withArms(none('A', 50), none('B', 51)), withArms(none('A', 99)),
    withArms(none('A', 101), none('B', -1)), withArms(none('A', '100')), withArms(none('A', 99.5), none('B', 0.5)),
    withArms(none('A', true), none('B', 99)), withArms(none('A', null), none('B', 100)), withArms(none('A', undefined), none('B', 100)),
    // kinds
    withArms({ key: 'A', weight: 100 }), withArms({ key: 'A', weight: 100, kind: 'gift' }), withArms({ key: 'A', weight: 100, kind: null }),
    withArms({ ...none('A', 100), addon: addon() }), withArms({ ...none('A', 100), tiers: tiers() }),
    withArms(none('A', 50), { ...addonArm('B', 50), tiers: tiers() }), withArms(none('A', 50), { ...qtyArm('B', 50), addon: addon() }),
    // add-on fields
    withArms(none('A', 50), { key: 'B', weight: 50, kind: 'addon', available: true }),
    withArms(none('A', 50), { key: 'B', weight: 50, kind: 'addon', available: true, addon: null }),
    withArms(none('A', 50), { key: 'B', weight: 50, kind: 'addon', available: true, addon: [] }),
    badAddon({ product_id: 0 }), badAddon({ product_id: -5 }), badAddon({ product_id: '5512' }), badAddon({ product_id: true }), badAddon({ product_id: 5512.5 }),
    badAddon({ sku_id: '' }), badAddon({ sku_id: '   ' }), badAddon({ sku_id: 5512001 }), badAddon({ sku_id: null }), badAddon({ sku_id: 's'.repeat(65) }),
    badAddon({ price: 0 }), badAddon({ price: 50 }), badAddon({ price: 5050 }), badAddon({ price: 1000100 }), badAddon({ price: '5000' }), badAddon({ price: true }),
    badAddon({ price: 5000.5 }), badAddon({ list_price: 4900 }), badAddon({ list_price: '7500' }), badAddon({ list_price: null }), badAddon({ list_price: true }),
    badAddon({ name_fr: '' }), badAddon({ name_fr: '  ' }), badAddon({ name_fr: 'n'.repeat(201) }), badAddon({ name_fr: 12 }), badAddon({ name_fr: null }),
    badAddon({ image: 'http://img.example/a.jpg' }), badAddon({ image: '/a.jpg' }), badAddon({ image: '' }), badAddon({ image: 7 }), badAddon({ image: undefined }),
    badAddon({ image: 'https://img.example/a b.jpg' }),
    badAddon({ design: 0 }), badAddon({ design: 11 }), badAddon({ design: '1' }), badAddon({ design: 1.5 }), badAddon({ design: true }), badAddon({ design: null }),
    // quantity tiers: exactly qty 2 and qty 3, pct int 0..60
    badTiers(undefined), badTiers([]), badTiers([{ qty: 2, pct: 10 }]), badTiers([...tiers(), { qty: 4, pct: 30 }]),
    badTiers([{ qty: 3, pct: 20 }, { qty: 2, pct: 10 }]), badTiers([{ qty: '2', pct: 10 }, { qty: 3, pct: 20 }]),
    badTiers(tiers(61, 20)), badTiers(tiers(10, -1)), badTiers(tiers('10', 20)), badTiers(tiers(true, 20)), badTiers(tiers(10.5, 20)),
    badTiers([null, { qty: 3, pct: 20 }]), badTiers({ 0: { qty: 2, pct: 10 }, 1: { qty: 3, pct: 20 }, length: 2 })
  ]
  assert.ok(bad.length >= 12)
  for (const value of bad) {
    assert.equal(normalizeCheckoutOffer(value), null, JSON.stringify(value))
    assert.equal(pickCheckoutArm(value, 'device_abc'), null, JSON.stringify(value))
    assert.equal(armByKey(value, 'A'), null, JSON.stringify(value))
  }
})

// ------------------------------------------------------------------ arm

test('the bucket is FNV-1a 32-bit over co:id:deviceId, modulo 100', () => {
  // Independent arithmetic (BigInt, no Math.imul) of the same hash.
  const reference = (text) => {
    let hash = 0x811c9dc5n
    for (let i = 0; i < text.length; i += 1) hash = ((hash ^ BigInt(text.charCodeAt(i))) * 0x01000193n) & 0xffffffffn
    return Number(hash % 100n)
  }
  for (const device of devices.slice(0, 300)) {
    for (const id of [1, 12, 4096]) assert.equal(getCheckoutOfferBucket(id, device), reference(`co:${id}:${device}`))
  }
  assert.equal(getCheckoutOfferBucket(12, 'device_abc'), 83)
  assert.equal(getCheckoutOfferBucket(1, 'device_abc'), 49)
  assert.equal(getCheckoutOfferBucket(12, 'device_8f3c1c0e-4a61-4b7e-9d43-0f2f5d6a7b10'), 8)
  // its own salt: not the qty offer's bucket, and another test moves the device
  const sameAsQtyOffer = devices.slice(0, 500).filter((d) => getCheckoutOfferBucket(1, d) === getQtyOfferBucket(1, d)).length
  assert.ok(sameAsQtyOffer < 30, `${sameAsQtyOffer} of 500 devices share the qty offer bucket`)
  const moved = devices.slice(0, 500).filter((d) => getCheckoutOfferBucket(1, d) !== getCheckoutOfferBucket(2, d)).length
  assert.ok(moved > 450, `only ${moved} of 500 devices changed bucket between tests`)
})

test('no bucket and no arm without a usable test id or device id', () => {
  for (const [id, device] of [[0, 'device_a'], [-1, 'device_a'], ['1', 'device_a'], [1.5, 'device_a'], [1, ''], [1, '   '], [1, null], [1, undefined], [1, 7]]) {
    assert.equal(getCheckoutOfferBucket(id, device), null)
  }
  assert.equal(pickCheckoutArm(offer(), ''), null)
  assert.equal(pickCheckoutArm(offer()), null)
  assert.equal(pickCheckoutArm(), null)
})

test('10 000 devices land within 2 points of the weights, always in the same arm', () => {
  const count = (payload) => {
    const counts = {}
    for (const device of devices) {
      const pick = pickCheckoutArm(payload, device)
      assert.deepEqual(Object.keys(pick), ['id', 'arm', 'bucket'])
      assert.equal(pick.id, payload.id)
      assert.equal(pick.bucket, getCheckoutOfferBucket(payload.id, device))
      counts[pick.arm] = (counts[pick.arm] || 0) + 1
    }
    return counts
  }
  const counts = count(offer())
  for (const [key, weight] of [['A', 34], ['B', 33], ['C', 33]]) {
    const share = (counts[key] / devices.length) * 100
    assert.ok(Math.abs(share - weight) <= 2, `arm ${key}: ${share.toFixed(2)} % for a weight of ${weight}`)
  }
  assert.deepEqual(count(offer()), counts)
  // five arms
  const five = offer({ id: 7, arms: [none('A', 10), addonArm('B', 20), qtyArm('C', 30), addonArm('D', 25, { design: 4 }), none('E', 15)] })
  const fiveCounts = count(five)
  for (const arm of five.arms) {
    const share = (fiveCounts[arm.key] / devices.length) * 100
    assert.ok(Math.abs(share - arm.weight) <= 2, `arm ${arm.key}: ${share.toFixed(2)} % for a weight of ${arm.weight}`)
  }
})

test('the arm is the first one whose cumulative weight is above the bucket', () => {
  const payload = withArms(none('A', 34), addonArm('B', 33), qtyArm('C', 33))
  for (const device of devices.slice(0, 400)) {
    const { arm, bucket } = pickCheckoutArm(payload, device)
    assert.equal(arm, bucket < 34 ? 'A' : bucket < 67 ? 'B' : 'C')
  }
  const armsOf = (payload) => new Set(devices.slice(0, 2000).map((d) => pickCheckoutArm(payload, d).arm))
  // weight 0 never gets a device, weight 100 gets them all, wherever the arm stands
  assert.deepEqual([...armsOf(withArms(none('A', 0), addonArm('B', 100)))], ['B'])
  assert.deepEqual([...armsOf(withArms(none('A', 100), addonArm('B', 0)))], ['A'])
  assert.deepEqual([...armsOf(withArms(none('A', 0), addonArm('B', 0), qtyArm('C', 100)))], ['C'])
  assert.deepEqual([...armsOf(withArms(none('A', 0), addonArm('B', 100), qtyArm('C', 0)))], ['B'])
  assert.deepEqual([...armsOf(withArms(none('A', 50), addonArm('B', 0), qtyArm('C', 50)))].sort(), ['A', 'C'])
  assert.deepEqual([...armsOf(only(none('A', 100)))], ['A'])
})

test('a paused offer assigns nobody, but its arms can still be read', () => {
  const paused = offer({ active: false })
  for (const device of devices.slice(0, 200)) assert.equal(pickCheckoutArm(paused, device), null)
  assert.equal(armByKey(paused, 'B').kind, 'addon')
  assert.equal(getCheckoutOfferArm(paused, { id: 12, arm: 'C', bucket: 83 }).kind, 'qty')
})

test('armByKey and getCheckoutOfferArm return the normalized arm, or null', () => {
  assert.deepEqual(armByKey(offer(), 'A'), none('A', 34))
  assert.deepEqual(armByKey(offer(), 'B'), addonArm('B', 33))
  assert.deepEqual(armByKey(offer(), 'C'), qtyArm('C', 33))
  for (const key of ['D', 'a', '', null, undefined, 1]) assert.equal(armByKey(offer(), key), null)
  assert.equal(armByKey(null, 'A'), null)
  assert.deepEqual(getCheckoutOfferArm(offer(), { id: 12, arm: 'B', bucket: 40 }), addonArm('B', 33))
  // another test's assignment, an arm the test does not have, a broken assignment
  for (const info of [{ id: 13, arm: 'B', bucket: 40 }, { id: 12, arm: 'D', bucket: 40 }, { id: 12, arm: 'B' }, { id: '12', arm: 'B', bucket: 40 },
    { id: 12, arm: 'B', bucket: 100 }, null, undefined, 'B']) {
    assert.equal(getCheckoutOfferArm(offer(), info), null, JSON.stringify(info))
  }
})

// ------------------------------------------------------------------ add-on line

test('the add-on line is one piece at the add-on price, its product id sent as text like the host line', () => {
  const line = addonLine(armByKey(offer(), 'B'))
  assert.deepEqual(line, { product_id: '5512', sku_id: '5512001', quantity: 1, unit_price: 5000, total_price: 5000 })
  assert.deepEqual(Object.keys(line), ['product_id', 'sku_id', 'quantity', 'unit_price', 'total_price'])
  assert.deepEqual(addonLine(addonArm('B', 50, { product_id: 830827813382, sku_id: 'SKU-9', price: 3000, list_price: 3000 })),
    { product_id: '830827813382', sku_id: 'SKU-9', quantity: 1, unit_price: 3000, total_price: 3000 })
  for (const arm of [armByKey(offer(), 'A'), armByKey(offer(), 'C'), null, undefined, { kind: 'addon' }]) assert.equal(addonLine(arm), null)
})

test('the popup may offer an add-on only while it is in stock and is not the page\'s own product', () => {
  assert.equal(canOfferAddon(addonArm('B', 50), 194), true)
  assert.equal(canOfferAddon(addonArm('B', 50, {}, false), 194), false)
  assert.equal(canOfferAddon(armByKey(withArms(none('A', 50), { key: 'B', weight: 50, kind: 'addon', addon: addon() }), 'B'), 194), false)
  assert.equal(canOfferAddon(addonArm('B', 50), 5512), false)
  assert.equal(canOfferAddon(addonArm('B', 50), '5512'), false)
  for (const arm of [none('A', 100), qtyArm('C', 33), null, undefined]) assert.equal(canOfferAddon(arm, 194), false)
})

// ------------------------------------------------------------------ prices

test('a qty arm prices exactly like the qty offer with the same tiers', () => {
  const armInfo = { id: 12, arm: 'C', bucket: 83 }
  for (const [pct2, pct3] of [[10, 20], [10, 15], [0, 0], [5, 60], [33, 47]]) {
    const product = { product_id: 'p1', price: 0, checkout_offer: withArms(none('A', 34), addonArm('B', 33), qtyArm('C', 33, pct2, pct3)) }
    const qtyOffer = { id: 12, weight_b: 100, tiers: tiers(pct2, pct3) }
    assert.deepEqual(qtyArmAsQtyOffer(12, armByKey(product.checkout_offer, 'C')), qtyOffer)
    for (const base of [500, 4500, 7500, 9000, 10000, 12500, 125500]) {
      for (const quantity of [1, 2, 3, 4, 5]) {
        const priced = getHostPricing({ ...product, price: base }, quantity, armInfo)
        assert.deepEqual(priced, getCheckoutPricing({ product_id: 'p1', price: base, qty_offer: qtyOffer }, quantity, { id: 12, arm: 'B', bucket: 83 }))
        // contract section 4: unit(q) = floor((base × (100 − pct(q)) + 5000) / 10000) × 100
        const pct = quantity === 1 ? 0 : quantity === 2 ? pct2 : pct3
        assert.equal(priced.unitPrice, Math.floor((base * (100 - pct) + 5000) / 10000) * 100)
        assert.equal(priced.unitPrice, qtyOfferUnitPrice(base, quantity, qtyOffer))
        assert.equal(priced.total, priced.unitPrice * quantity)
        assert.equal(priced.offerId, 12)
      }
    }
  }
  // the contract's defaults on a 10 000 FCFA product: 2 pcs −10 %, 3 pcs −20 %
  const product = { product_id: 'p1', price: 10000, checkout_offer: offer() }
  assert.deepEqual(getHostPricing(product, 2, armInfo), { unitPrice: 9000, total: 18000, fullTotal: 20000, saved: 2000, pct: 10, offerId: 12 })
  assert.deepEqual(getHostPricing(product, 3, armInfo), { unitPrice: 8000, total: 24000, fullTotal: 30000, saved: 6000, pct: 20, offerId: 12 })
})

test('what the quantity popup gets for a qty arm: the product with the arm\'s tiers and arm B of them', () => {
  const product = { product_id: 'p1', name_fr: 'Produit', price: 10000, stock: 9, qty_offer: { id: 3, weight_b: 100, tiers: tiers(50, 50) }, checkout_offer: offer() }
  const input = qtyArmCheckout(product, { id: 12, arm: 'C', bucket: 83 })
  assert.deepEqual(input.offerArm, { id: 12, arm: 'B', bucket: 83 })
  assert.deepEqual(input.product, { ...product, qty_offer: { id: 12, weight_b: 100, tiers: tiers(10, 20) } })
  assert.equal(getCheckoutPricing(input.product, 3, input.offerArm).total, 24000)
  // the product itself is left alone
  assert.deepEqual(product.qty_offer, { id: 3, weight_b: 100, tiers: tiers(50, 50) })
  for (const info of [{ id: 12, arm: 'A', bucket: 3 }, { id: 12, arm: 'B', bucket: 40 }, { id: 13, arm: 'C', bucket: 83 }, null, undefined]) {
    assert.equal(qtyArmCheckout(product, info), null, JSON.stringify(info))
  }
  assert.equal(qtyArmCheckout({ product_id: 'p1', price: 10000 }, { id: 12, arm: 'C', bucket: 83 }), null)
  assert.equal(qtyArmAsQtyOffer(12, none('A', 100)), null)
  assert.equal(qtyArmAsQtyOffer('12', qtyArm('C', 33)), null)
})

test('host line: base × quantity in a none or addon arm, the qty offer ignored; untouched without a checkout offer', () => {
  const qtyOffer = { id: 3, weight_b: 100, tiers: tiers(10, 15) }
  const product = { product_id: 'p1', price: 10000, qty_offer: qtyOffer, checkout_offer: offer() }
  const today = (q) => ({ unitPrice: 10000, total: 10000 * q, fullTotal: 10000 * q, saved: 0, pct: 0, offerId: null })
  const qtyOfferB = { id: 3, arm: 'B', bucket: 80 }
  for (const q of [1, 2, 3, 5]) {
    assert.deepEqual(getHostPricing(product, q, { id: 12, arm: 'A', bucket: 3 }, qtyOfferB), today(q))
    assert.deepEqual(getHostPricing(product, q, { id: 12, arm: 'B', bucket: 40 }, qtyOfferB), today(q))
    // an assignment of another test, or a product that lost its offer: base prices
    assert.deepEqual(getHostPricing(product, q, { id: 13, arm: 'C', bucket: 83 }, qtyOfferB), today(q))
    assert.deepEqual(getHostPricing({ product_id: 'p1', price: 10000 }, q, { id: 12, arm: 'C', bucket: 83 }), today(q))
    // no checkout-offer arm for the visit: exactly the qty offer's numbers, as before
    for (const info of [null, undefined]) {
      assert.deepEqual(getHostPricing(product, q, info, qtyOfferB), getCheckoutPricing(product, q, qtyOfferB))
      assert.deepEqual(getHostPricing(product, q, info, null), today(q))
      assert.deepEqual(getHostPricing(product, q, info), today(q))
    }
  }
  assert.equal(getHostPricing(product, 3, null, qtyOfferB).total, 25500)
})

// ------------------------------------------------------------------ order

test('the order carries test id and arm for addon and qty arms, and the add-on line only while it is accepted', () => {
  const fields = { checkout_offer_id: 12, checkout_offer_arm: 'B' }
  const line = { product_id: '5512', sku_id: '5512001', quantity: 1, unit_price: 5000, total_price: 5000 }
  const b = { id: 12, arm: 'B', bucket: 40 }
  assert.deepEqual(checkoutOfferOrderParts(offer(), b, 'accepted'), { fields, addonItem: line })
  for (const decision of ['declined', 'removed', null, undefined, 'yes', true]) {
    assert.deepEqual(checkoutOfferOrderParts(offer(), b, decision), { fields, addonItem: null }, String(decision))
  }
  // out of stock (no popup was shown): the device is still tagged with its arm
  const noStock = withArms(none('A', 34), addonArm('B', 33, {}, false), qtyArm('C', 33))
  assert.deepEqual(checkoutOfferOrderParts(noStock, b, null), { fields, addonItem: null })
  // qty arm: the two fields, never a second line
  assert.deepEqual(checkoutOfferOrderParts(offer(), { id: 12, arm: 'C', bucket: 83 }, 'accepted'),
    { fields: { checkout_offer_id: 12, checkout_offer_arm: 'C' }, addonItem: null })
  // control arm, no arm, another test: nothing
  for (const info of [{ id: 12, arm: 'A', bucket: 3 }, null, undefined, { id: 13, arm: 'B', bucket: 40 }]) {
    assert.deepEqual(checkoutOfferOrderParts(offer(), info, 'accepted'), { fields: {}, addonItem: null }, JSON.stringify(info))
  }
  assert.deepEqual(checkoutOfferOrderParts(null, b, 'accepted'), { fields: {}, addonItem: null })
  // a paused test still prices the order of a device that got its arm earlier
  assert.deepEqual(checkoutOfferOrderParts(offer({ active: false }), b, 'accepted'), { fields, addonItem: line })
})

test('the confirmation shows the server\'s amount, and the add-on line only if the created order has it', () => {
  const addonItem = { product_id: '5512', sku_id: '5512001', quantity: 1, unit_price: 5000, total_price: 5000 }
  const host = { product_id: '194', quantity: 1, unit_price: 10000, total_price: 10000 }
  const sent = { addonItem, sentTotal: 15000 }
  assert.deepEqual(readCheckoutOfferOrder({ actual_amount: 15000, total_amount: 15000, items: [host, { ...addonItem, product_id: 5512 }] }, sent),
    { total: 15000, addonKept: true })
  // the stock ran out: the server dropped the line and charges the host line only
  assert.deepEqual(readCheckoutOfferOrder({ actual_amount: 10000, total_amount: 10000, items: [host] }, sent), { total: 10000, addonKept: false })
  // the server priced the order again
  assert.deepEqual(readCheckoutOfferOrder({ actual_amount: 14500, items: [host, addonItem] }, sent), { total: 14500, addonKept: true })
  assert.deepEqual(readCheckoutOfferOrder({ total_amount: 14000, items: [host, addonItem] }, sent), { total: 14000, addonKept: true })
  // an answer without amounts or items: what was sent, minus a line known to be dropped
  assert.deepEqual(readCheckoutOfferOrder({ order_no: 'X' }, sent), { total: 15000, addonKept: true })
  assert.deepEqual(readCheckoutOfferOrder({ order_no: 'X', items: [host] }, sent), { total: 10000, addonKept: false })
  assert.deepEqual(readCheckoutOfferOrder(null, sent), { total: 15000, addonKept: true })
  // nothing was offered or accepted (declined, qty arm)
  assert.deepEqual(readCheckoutOfferOrder({ actual_amount: 18000, items: [host] }, { addonItem: null, sentTotal: 18000 }), { total: 18000, addonKept: false })
  assert.deepEqual(readCheckoutOfferOrder({ items: [host, addonItem] }, { sentTotal: 10000 }), { total: 10000, addonKept: false })
})

// ------------------------------------------------------------------ visit memory

test('event properties exist only for an arm', () => {
  assert.deepEqual(checkoutOfferEventProperties({ id: 12, arm: 'A', bucket: 3 }), { co_exp: 12, co_var: 'A' })
  assert.deepEqual(checkoutOfferEventProperties({ id: 12, arm: 'E', bucket: 99, addon: 'accepted' }), { co_exp: 12, co_var: 'E' })
  for (const value of [null, undefined, {}, { id: '12', arm: 'B', bucket: 1 }, { id: 12, arm: 'F', bucket: 1 }, { id: 12, arm: 'B', bucket: 100 }]) {
    assert.deepEqual(checkoutOfferEventProperties(value), {})
  }
})

test('the arm kept for a product survives a reload through sessionStorage, and a kept "no offer" too', () => {
  const storage = mem()
  assert.equal(recallCheckoutArm('p1', storage), undefined)
  assert.equal(recallAddonDecision('p1', storage), null)
  rememberCheckoutArm('p1', { id: 12, arm: 'B', bucket: 40 }, storage)
  rememberCheckoutArm(2, null, storage)
  assert.deepEqual(recallCheckoutArm('p1', storage), { id: 12, arm: 'B', bucket: 40 })
  resetRememberedCheckoutArms()
  assert.deepEqual(recallCheckoutArm('p1', storage), { id: 12, arm: 'B', bucket: 40 })
  assert.equal(recallCheckoutArm('2', storage), null)
  assert.equal(recallCheckoutArm(3, storage), undefined)
  // only an assignment is kept; anything else is "no offer"
  rememberCheckoutArm('p4', { id: 12, arm: 'Z', bucket: 40 }, storage)
  assert.equal(recallCheckoutArm('p4', storage), null)
  for (const id of [null, undefined, '', '  ']) {
    rememberCheckoutArm(id, { id: 12, arm: 'B', bucket: 40 }, storage)
    assert.equal(recallCheckoutArm(id, storage), undefined)
  }
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem('cod_checkout_offer_visits_v1'))).sort(), ['2', 'p1', 'p4'])
})

test('the add-on answer is kept with the arm for the visit: accepted, declined, removed', () => {
  const storage = mem()
  const arm = { id: 12, arm: 'B', bucket: 40 }
  // no arm, no answer
  assert.equal(rememberAddonDecision('p1', 'accepted', storage), false)
  assert.equal(recallAddonDecision('p1', storage), null)
  rememberCheckoutArm('p0', null, storage)
  assert.equal(rememberAddonDecision('p0', 'accepted', storage), false)
  assert.equal(recallCheckoutArm('p0', storage), null)

  rememberCheckoutArm('p1', arm, storage)
  assert.equal(recallAddonDecision('p1', storage), null)
  for (const decision of ['accepted', 'removed', 'declined', 'accepted']) {
    assert.equal(rememberAddonDecision('p1', decision, storage), true)
    assert.equal(recallAddonDecision('p1', storage), decision)
    resetRememberedCheckoutArms()
    assert.deepEqual(recallCheckoutArm('p1', storage), { ...arm, addon: decision })
  }
  // an unknown answer changes nothing
  for (const decision of ['yes', '', null, undefined, true]) assert.equal(rememberAddonDecision('p1', decision, storage), false)
  assert.equal(recallAddonDecision('p1', storage), 'accepted')
  // the product page fixes the same arm again (reload, back from checkout): the answer stays
  rememberCheckoutArm('p1', { id: 12, arm: 'B', bucket: 40 }, storage)
  assert.equal(recallAddonDecision('p1', storage), 'accepted')
  // an assignment never brings an answer with it
  rememberCheckoutArm('p2', { ...arm, addon: 'accepted' }, storage)
  assert.equal(recallAddonDecision('p2', storage), null)
  // another arm, another test or no offer any more: the answer is gone
  rememberCheckoutArm('p1', { id: 12, arm: 'D', bucket: 40 }, storage)
  assert.equal(recallAddonDecision('p1', storage), null)
  rememberAddonDecision('p1', 'accepted', storage)
  rememberCheckoutArm('p1', { id: 13, arm: 'D', bucket: 40 }, storage)
  assert.equal(recallAddonDecision('p1', storage), null)
  rememberAddonDecision('p1', 'declined', storage)
  rememberCheckoutArm('p1', null, storage)
  assert.equal(recallCheckoutArm('p1', storage), null)
  assert.equal(recallAddonDecision('p1', storage), null)
  // a tampered answer in storage is not an answer
  storage.setItem('cod_checkout_offer_visits_v1', JSON.stringify({ p9: { ...arm, addon: 'free' } }))
  resetRememberedCheckoutArms()
  assert.deepEqual(recallCheckoutArm('p9', storage), arm)
})

test('unusable storage never breaks the kept arm, and only the last 40 products are stored', () => {
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  rememberCheckoutArm('p9', { id: 12, arm: 'A', bucket: 3 }, broken)
  assert.deepEqual(recallCheckoutArm('p9', broken), { id: 12, arm: 'A', bucket: 3 })
  rememberCheckoutArm('p8', { id: 12, arm: 'B', bucket: 40 }, null)
  assert.equal(rememberAddonDecision('p8', 'accepted', null), true)
  assert.equal(recallAddonDecision('p8', null), 'accepted')
  const garbage = mem(); garbage.setItem('cod_checkout_offer_visits_v1', '{not json')
  assert.equal(recallCheckoutArm('p10', garbage), undefined)
  rememberCheckoutArm('p10', { id: 12, arm: 'C', bucket: 99 }, garbage)
  resetRememberedCheckoutArms()
  assert.deepEqual(recallCheckoutArm('p10', garbage), { id: 12, arm: 'C', bucket: 99 })

  const storage = mem()
  for (let i = 0; i < 45; i += 1) rememberCheckoutArm(`many-${i}`, { id: 12, arm: 'A', bucket: 3 }, storage)
  const stored = Object.keys(JSON.parse(storage.getItem('cod_checkout_offer_visits_v1')))
  assert.equal(stored.length, 40)
  assert.deepEqual([stored[0], stored[39]], ['many-5', 'many-44'])
})

test('the checkout page works the arm out again and never invents an accepted add-on', () => {
  const storage = mem()
  const deviceId = 'device_abc'
  const allAddon = only(addonArm('A', 100))
  // nothing kept (the page was opened directly): the device's arm, without an answer
  const picked = resolveCheckoutArm({ productId: 1, offer: allAddon, deviceId, storage })
  assert.deepEqual(picked, pickCheckoutArm(allAddon, deviceId))
  assert.equal(picked.addon, undefined)
  assert.deepEqual(checkoutOfferOrderParts(allAddon, picked, picked.addon).addonItem, null)
  assert.deepEqual(recallCheckoutArm(1, storage), picked)
  // the answer given on the product page comes back after a reload
  rememberAddonDecision(1, 'accepted', storage)
  resetRememberedCheckoutArms()
  assert.deepEqual(resolveCheckoutArm({ productId: 1, offer: allAddon, deviceId, storage }), { ...picked, addon: 'accepted' })
  rememberAddonDecision(1, 'removed', storage)
  assert.equal(resolveCheckoutArm({ productId: 1, offer: allAddon, deviceId, storage }).addon, 'removed')
  // the visit was reported without an offer: it stays without one
  rememberCheckoutArm(2, null, storage)
  assert.equal(resolveCheckoutArm({ productId: 2, offer: allAddon, deviceId, storage }), null)
  // no offer, a broken one, or a paused one for a device that has no arm yet
  for (const value of [null, undefined, {}, offer({ arms: [] }), offer({ active: false })]) {
    assert.equal(resolveCheckoutArm({ productId: 3, offer: value, deviceId, storage }), null)
  }
  assert.equal(recallCheckoutArm(3, storage), undefined)
  // the kept arm wins over a new pick, also when the test was paused or its weights moved
  rememberCheckoutArm(4, { id: 12, arm: 'B', bucket: 40 }, storage)
  rememberAddonDecision(4, 'accepted', storage)
  const kept = { id: 12, arm: 'B', bucket: 40, addon: 'accepted' }
  assert.deepEqual(resolveCheckoutArm({ productId: 4, offer: offer({ active: false }), deviceId, storage }), kept)
  assert.deepEqual(resolveCheckoutArm({ productId: 4, offer: withArms(none('A', 100), addonArm('B', 0), qtyArm('C', 0)), deviceId, storage }), kept)
  // the product carries another test now: a new pick, and the old answer does not follow
  const other = offer({ id: 13, arms: [addonArm('A', 100)] })
  const repicked = resolveCheckoutArm({ productId: 4, offer: other, deviceId, storage })
  assert.deepEqual(repicked, pickCheckoutArm(other, deviceId))
  assert.equal(recallAddonDecision(4, storage), null)
  assert.equal(resolveCheckoutArm(), null)
})

// ------------------------------------------- analytics, checkout page and popup (vite)

let server
let analytics
let ssrCheckoutOffer, ssrQtyOffer
let PaymentPage, AddonOfferModal, AdTrackingContext
before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    define: { 'import.meta.env.VITE_ENABLE_CONSOLE_LOGS': JSON.stringify('false') },
    appType: 'custom',
    logLevel: 'silent'
  })
  analytics = await server.ssrLoadModule('/src/services/checkoutFunnelAnalytics.js')
  ssrCheckoutOffer = await server.ssrLoadModule('/src/utils/checkoutOffer.js')
  ssrQtyOffer = await server.ssrLoadModule('/src/utils/qtyOffer.js')
  PaymentPage = (await server.ssrLoadModule('/src/pages/PaymentPage.jsx')).default
  AddonOfferModal = (await server.ssrLoadModule('/src/components/AddonOfferModal.jsx')).default
  AdTrackingContext = (await server.ssrLoadModule('/src/contexts/AdTrackingContext.jsx')).default
})
after(async () => { await server?.close() })

const withBrowser = async (fn) => {
  const originalWindow = globalThis.window, originalDocument = globalThis.document
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const sent = []
  globalThis.document = { referrer: '' }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { sendBeacon: (url, body) => { sent.push(body); return true } } })
  const localStorage = mem(); localStorage.setItem('cod_checkout_device_id', 'device_co-test')
  globalThis.window = { localStorage, sessionStorage: mem(), location: { hostname: 'www.brainnel.com', search: '',
    pathname: '/product/1', href: 'https://www.brainnel.com/product/1' } }
  const events = async () => (await Promise.all(sent.map((b) => b.text()))).map((text) => JSON.parse(text).events[0])
  try {
    return await fn({ events })
  } finally {
    globalThis.window = originalWindow; globalThis.document = originalDocument
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
    else delete globalThis.navigator
  }
}

test('landing view and every checkout event carry co_exp / co_var in every arm, and never qo_*', async () => {
  const qtyOffer = { id: 3, weight_b: 100, tiers: tiers(10, 15) }
  for (const [arm, key, unit3] of [[none('A', 100), 'none', 10000], [addonArm('A', 100), 'addon', 10000], [qtyArm('A', 100), 'qty', 8000]]) {
    await withBrowser(async ({ events }) => {
      const product = { product_id: `co-${key}`, name_fr: 'Produit', price: 10000, skus: [], qty_offer: qtyOffer, checkout_offer: only(arm) }
      const pick = ssrCheckoutOffer.pickCheckoutArm(product.checkout_offer, analytics.getCheckoutDeviceId())
      assert.equal(pick.arm, 'A')
      // what the product page does at the landing view: the checkout offer wins over the qty offer
      ssrQtyOffer.rememberQtyOfferArm(product.product_id, null)
      ssrCheckoutOffer.rememberCheckoutArm(product.product_id, pick)
      analytics.trackProductLandingView(product, { product_type: 'product' })
      const sessionId = analytics.beginCheckoutFunnel(product)
      analytics.trackCheckoutEvent('co_popup_view', { ...analytics.buildCheckoutProductProperties(product, { quantity: 1 }), co_kind: key, co_design: 1 }, { sessionId })
      analytics.trackCheckoutEvent('co_addon_decline', { ...analytics.buildCheckoutProductProperties(product, { quantity: 1 }), method: 'close' }, { sessionId })
      analytics.trackCheckoutEvent('quantity_confirmed', {
        ...analytics.buildCheckoutProductProperties(product, { quantity: 3 }), quantity_confirm_method: 'co_qty_popup'
      }, { sessionId })
      // a stale context or caller cannot change the arm of the product
      analytics.trackCheckoutEvent('order_create_success', { order_no: 'TEST-NOT-SENT', co_addon: 0, co_exp: 99, co_var: 'E', qo_exp: 3, qo_var: 'B' })
      const sent = await events()
      assert.deepEqual(sent.map((e) => e.event_name),
        ['product_landing_view', 'checkout_start', 'co_popup_view', 'co_addon_decline', 'quantity_confirmed', 'order_create_success'])
      for (const event of sent) {
        assert.equal(event.properties.co_exp, 12, event.event_name)
        assert.equal(event.properties.co_var, 'A', event.event_name)
        assert.equal('qo_exp' in event.properties, false, event.event_name)
        assert.equal('qo_var' in event.properties, false, event.event_name)
      }
      assert.deepEqual([sent[2].properties.co_kind, sent[2].properties.co_design], [key, 1])
      assert.equal(sent[3].properties.method, 'close')
      // a qty arm reports its unit price, the other arms the base price
      const confirmed = sent[4].properties
      assert.deepEqual([confirmed.quantity, confirmed.unit_price, confirmed.total_price, confirmed.quantity_confirm_method], [3, unit3, 3 * unit3, 'co_qty_popup'])
      assert.equal(sent[5].properties.co_addon, 0)
    })
  }
})

test('without a checkout offer, or with a paused one, events carry no co_* and the qty offer works as before', async () => {
  for (const checkoutOffer of [undefined, null, offer({ active: false }), { id: 12 }]) {
    await withBrowser(async ({ events }) => {
      const product = { product_id: 'co-off', name_fr: 'Produit', price: 10000, skus: [], qty_offer: { id: 3, weight_b: 100, tiers: tiers(10, 15) }, checkout_offer: checkoutOffer }
      const coPick = ssrCheckoutOffer.pickCheckoutArm(product.checkout_offer, analytics.getCheckoutDeviceId())
      assert.equal(coPick, null)
      const qoPick = ssrQtyOffer.pickQtyOfferArm({ offer: product.qty_offer, deviceId: analytics.getCheckoutDeviceId() })
      ssrQtyOffer.rememberQtyOfferArm(product.product_id, qoPick)
      ssrCheckoutOffer.rememberCheckoutArm(product.product_id, coPick)
      analytics.trackProductLandingView(product, { product_type: 'product' })
      const sessionId = analytics.beginCheckoutFunnel(product)
      analytics.trackCheckoutEvent('quantity_confirmed', analytics.buildCheckoutProductProperties(product, { quantity: 3 }), { sessionId })
      analytics.trackCheckoutEvent('submit_order_click', { co_exp: 12, co_var: 'B', product_id: 'co-off' }, { sessionId })
      const sent = await events()
      assert.equal(sent.length, 4)
      for (const event of sent) {
        assert.equal('co_exp' in event.properties, false, event.event_name)
        assert.equal('co_var' in event.properties, false, event.event_name)
        assert.deepEqual([event.properties.qo_exp, event.properties.qo_var], [3, 'B'], event.event_name)
      }
      assert.equal(sent[2].properties.unit_price, 8500)
    })
  }
})

const renderPayment = (state) => renderToStaticMarkup(createElement(MemoryRouter, {
  initialEntries: [{ pathname: '/payment', search: '?step=1', state }]
}, createElement(AdTrackingContext.Provider, { value: { adId: null, isLoading: false } }, createElement(PaymentPage))))
const base = { name_fr: 'Produit test', price: 10000, stock: 99, image_url: [], skus: [{ sku_id: 'sku-test' }] }

test('checkout page: an accepted add-on is a second line and part of the total; declined or removed, the page is the control one', () => {
  for (const experiment of [{ checkout_quantity_variant: 'single_page_checkout' }, { checkout_quantity_variant: 'inline_quantity' }]) {
    const page = (productId, decision, quantity = 1, checkoutOffer = only(addonArm('A', 100))) => {
      const product = { ...base, product_id: productId, checkout_offer: checkoutOffer }
      if (decision) {
        ssrCheckoutOffer.rememberCheckoutArm(productId, { id: 12, arm: 'A', bucket: 5 })
        ssrCheckoutOffer.rememberAddonDecision(productId, decision)
      }
      return renderPayment({ product, quantity, checkoutQuantityExperiment: experiment })
    }
    const accepted = page('co-page-yes', 'accepted')
    assert.match(accepted, /class="inline-quantity-card has-addon"/)
    assert.match(accepted, /<img src="https:\/\/img\.example\/a\.jpg" alt="" class="checkout-addon-image"/)
    assert.match(accepted, /<div class="checkout-addon-name">Porte-clés anti-stress<\/div>/)
    assert.match(accepted, /<span>Offre \+5\u202f000 FCFA<\/span><button type="button" class="checkout-addon-remove">Retirer<\/button>/)
    assert.match(accepted, /<span>Total<\/span><strong>15\u202f000 FCFA<\/strong>/)
    // one add-on whatever the host quantity
    assert.match(page('co-page-yes3', 'accepted', 3), /<span>Total<\/span><strong>35\u202f000 FCFA<\/strong>/)

    const control = renderPayment({ product: { ...base, product_id: 'X' }, quantity: 1, checkoutQuantityExperiment: experiment })
    assert.match(control, /<strong>10000 FCFA<\/strong>/)
    assert.doesNotMatch(control, /checkout-addon|has-addon|Retirer|Offre \+/)
    // declined, removed, never asked (page opened directly), out of stock and control arm: today's page
    for (const [id, html] of [
      ['co-page-no', page('co-page-no', 'declined')], ['co-page-removed', page('co-page-removed', 'removed')],
      ['co-page-direct', page('co-page-direct', null)],
      ['co-page-none', page('co-page-none', null, 1, only(none('A', 100)))],
      ['co-page-paused', page('co-page-paused', null, 1, offer({ active: false }))]
    ]) {
      assert.equal(html.replaceAll(id, 'X'), control, id)
    }
  }
})

test('checkout page: a qty arm shows its discount like the qty offer does, and ignores the product\'s qty offer', () => {
  const experiment = { checkout_quantity_variant: 'single_page_checkout' }
  const qtyOffer = { id: 3, weight_b: 100, tiers: tiers(10, 15) }
  const coQty = renderPayment({ product: { ...base, product_id: 'co-page-qty', qty_offer: qtyOffer, checkout_offer: only(qtyArm('A', 100)) }, quantity: 3, checkoutQuantityExperiment: experiment })
  assert.match(coQty, /8\u202f000 FCFA/)
  assert.match(coQty, /<s>30\u202f000 FCFA<\/s><strong>24\u202f000 FCFA<\/strong>/)
  assert.match(coQty, /Remise −20 % · −6\u202f000 FCFA/)
  assert.doesNotMatch(coQty, /checkout-addon|has-addon/)
  // the same tiers as a plain qty offer give the same page
  const plain = renderPayment({ product: { ...base, product_id: 'qo-same', qty_offer: { id: 12, weight_b: 100, tiers: tiers(10, 20) } }, quantity: 3, checkoutQuantityExperiment: experiment })
  assert.equal(coQty.replaceAll('co-page-qty', 'X'), plain.replaceAll('qo-same', 'X'))
  // control and add-on arms keep base prices although the product has a qty offer for every device
  for (const arm of [none('A', 100), addonArm('A', 100)]) {
    const html = renderPayment({ product: { ...base, product_id: 'co-page-base', qty_offer: qtyOffer, checkout_offer: only(arm) }, quantity: 3, checkoutQuantityExperiment: experiment })
    assert.match(html, /<strong>30000 FCFA<\/strong>/)
    assert.doesNotMatch(html, /Remise|<s>/)
  }
  // a product with a qty offer only is priced by it, as before
  const qo = renderPayment({ product: { ...base, product_id: 'qo-only', qty_offer: qtyOffer }, quantity: 3, checkoutQuantityExperiment: experiment })
  assert.match(qo, /<s>30\u202f000 FCFA<\/s><strong>25\u202f500 FCFA<\/strong>/)
})

test('multi-step checkout: the summary lists the add-on and adds it to the sub-total and the total', () => {
  ssrCheckoutOffer.rememberCheckoutArm('co-steps', { id: 12, arm: 'A', bucket: 5 })
  ssrCheckoutOffer.rememberAddonDecision('co-steps', 'accepted')
  const state = {
    product: { ...base, product_id: 'co-steps', checkout_offer: only(addonArm('A', 100)) }, quantity: 2,
    checkoutQuantityExperiment: { checkout_quantity_variant: 'quantity_modal' },
    selectedDistrict: { id: 1, name: 'Cocody', city_id: 1, city_name: 'Abidjan' }, customMarker: { lat: 5.35, lng: -3.98 }
  }
  const html = renderToStaticMarkup(createElement(MemoryRouter, {
    initialEntries: [{ pathname: '/payment', search: '?step=3', state }]
  }, createElement(AdTrackingContext.Provider, { value: { adId: null, isLoading: false } }, createElement(PaymentPage))))
  assert.match(html, /<div class="order-item-total">20\u202f000 FCFA<\/div>/)
  assert.match(html, /<div class="checkout-addon order-summary-addon">/)
  assert.match(html, /Offre \+5\u202f000 FCFA/)
  assert.match(html, /<span>Sous-total<\/span><span>25\u202f000 FCFA<\/span>/)
  assert.match(html, /<span>Total<\/span><span>25\u202f000 FCFA<\/span>/)
})

const popup = (design, addonOverrides = {}, hostOverrides = {}) => renderToStaticMarkup(createElement(AddonOfferModal, {
  design,
  host: { name: 'Sac à dos de sport', price: 9000, image: 'https://img.example/h.jpg', quantity: 1, ...hostOverrides },
  addon: addon(addonOverrides)
}))
const overlay = (html) => html.match(/<div class="(ao-overlay[^"]*)" data-design="(\d+)"/).slice(1)

test('popup: the ten designs with their copy, as a labelled modal dialog', () => {
  const copy = {
    1: ['Un article de plus dans votre colis ?', 'Offre réservée à cette commande', 'Vous économisez 2\u202f500 F', 'Livré dans le même colis', 'Vous payez à la livraison', 'Oui, je l&#x27;ajoute <span class="ao-amt">+5\u202f000 F</span>', 'Non merci, continuer'],
    2: ['Choisissez votre colis', 'Une seule livraison, payée à la réception', 'Ma commande', 'Avec le 2ᵉ article', '1 article', '2 articles', '<s>16\u202f500</s> <b>−2\u202f500 F</b>', '2ᵉ article : Porte-clés anti-stress', 'Continuer <span class="ao-amt">9\u202f000 F</span>'],
    3: ['Votre commande', 'Ajouter à mon colis', 'Total à payer à la livraison', '<strong aria-live="polite">9\u202f000 FCFA</strong>', '>Continuer</button>'],
    4: ['<span class="ao-pct">−33%</span>', '<s class="ao-big-was">7\u202f500 FCFA</s>', 'pour ajouter <b>Porte-clés anti-stress</b> à votre colis', '2\u202f500 FCFA d&#x27;économie, seulement avec votre commande d&#x27;aujourd&#x27;hui', 'Oui, je l&#x27;ajoute'],
    5: ['Offre réservée pendant', '<span class="ao-clock-time" aria-hidden="true">2:00</span>', 'scaleX(1.000)', 'Vous économisez 2\u202f500 F', 'Oui, je l&#x27;ajoute', 'Non merci, continuer'],
    6: ['Les deux dans le même colis', 'Une seule livraison, vous payez à la réception', 'Les 2 articles', '<s>16\u202f500</s><strong>14\u202f000 FCFA</strong>', 'Je prends les deux <span class="ao-amt">14\u202f000 F</span>', 'Seulement ma commande · 9\u202f000 F'],
    7: ['Vous avez un bon avec cette commande', 'À utiliser maintenant', 'Un 2ᵉ article pour', 'au lieu de 7\u202f500 FCFA', '<b>−2\u202f500</b><span>FCFA</span>', 'Valable uniquement avec cette commande, livré dans le même colis.', 'Utiliser mon bon'],
    8: ['À ajouter à votre colis', '<span class="ao-save">−2\u202f500 FCFA</span>', 'Non merci</button>', 'Oui, l&#x27;ajouter</button>'],
    9: ['Avant de continuer', 'Ajouter : Porte-clés anti-stress', 'Continuer <span class="ao-amt">9\u202f000 F</span>'],
    10: ['Une surprise pour votre commande', 'Oui, je la veux', 'Même colis', 'Paiement à la livraison']
  }
  for (let design = 1; design <= 10; design += 1) {
    const html = popup(design)
    assert.deepEqual(overlay(html), [`ao-overlay ao-d${design}`, String(design)])
    assert.match(html, /<div class="ao-sheet" role="dialog" aria-modal="true" aria-labelledby="ao-title"/)
    assert.equal((html.match(/id="ao-title"/g) || []).length, 1, `design ${design}`)
    assert.match(html, /<button type="button" class="ao-close" aria-label="Fermer">/)
    assert.match(html, /Porte-clés anti-stress/)
    for (const text of copy[design]) assert.ok(html.includes(text), `design ${design}: ${text}`)
  }
})

test('popup: the controls of designs 2, 3 and 9 start on "not added"', () => {
  const two = popup(2)
  assert.match(two, /class="ao-opt is-selected" role="radio" aria-checked="true"/)
  assert.match(two, /class="ao-opt plus" role="radio" aria-checked="false"/)
  assert.match(popup(3), /class="ao-bump" role="checkbox" aria-checked="false"/)
  assert.match(popup(9), /class="ao-switch-row" role="switch" aria-checked="false"/)
  for (const design of [2, 3, 9]) assert.doesNotMatch(popup(design), /Non merci|Oui, /)
})

test('popup: no struck price, saving or percent unless the add-on is cheaper than its normal price', () => {
  for (const listPrice of [5000, 4000]) {
    for (let design = 1; design <= 10; design += 1) {
      const html = popup(design, { list_price: listPrice })
      assert.doesNotMatch(html, /<s[ >]|ao-save|ao-pct|ao-was|économisez|économie|au lieu de|%/, `design ${design}, list ${listPrice}`)
      assert.match(html, /5\u202f000/)
    }
  }
  assert.match(popup(2, { list_price: 5000 }), /<span class="ao-opt-note">\+5\u202f000 F<\/span>/)
  assert.match(popup(4, { list_price: 5000 }), /<p class="ao-econ">Seulement avec votre commande d&#x27;aujourd&#x27;hui<\/p>/)
  assert.match(popup(7, { list_price: 5000 }), /<b>Bon<\/b><span>du jour<\/span>/)
})

test('popup: an unknown design is design 1; without the picture designs 6, 8 and 10 are design 1 and the others leave it out', () => {
  for (const design of [0, 11, -1, 1.5, '3', null, undefined]) assert.deepEqual(overlay(popup(design)), ['ao-overlay ao-d1', '1'], String(design))
  for (const design of [6, 8, 10]) {
    const html = popup(design, { image: null })
    assert.deepEqual(overlay(html), ['ao-overlay ao-d1', '1'])
    assert.match(html, /Un article de plus dans votre colis \?/)
    assert.doesNotMatch(html, /<img/)
  }
  // design 6 shows both pictures
  assert.deepEqual(overlay(popup(6, {}, { image: null })), ['ao-overlay ao-d1', '1'])
  for (const design of [1, 2, 3, 4, 5, 7, 9]) {
    const html = popup(design, { image: null }, { image: null })
    assert.deepEqual(overlay(html), [`ao-overlay ao-d${design}`, String(design)])
    assert.doesNotMatch(html, /<img/)
    assert.match(html, /Porte-clés anti-stress/)
  }
  // amounts are formatted like the rest of the site, also above a million
  assert.match(popup(1, { price: 1000000, list_price: 1250000 }), /\+1\u202f000\u202f000 <small>FCFA<\/small>/)
})

// ------------------------------------------- product video (contract section 10)

test('popup: with a video the add-on picture carries a play badge in every design, and nothing of the video is loaded', () => {
  const count = (html, text) => html.split(text).length - 1
  for (let design = 1; design <= 10; design += 1) {
    const html = popup(design, { video: video() })
    assert.deepEqual(overlay(html), [`ao-overlay ao-d${design}`, String(design)])
    assert.equal(count(html, 'class="ao-play"'), 1, `design ${design}`)
    // the video itself only exists after the tap
    assert.doesNotMatch(html, /<video|\.mp4|7366bbf9d2ea|ao-player/, `design ${design}`)
    const textButtons = count(html, '<button type="button" class="ao-vid-link">')
    if ([2, 3, 9].includes(design)) {
      // inside the control the picture is a tap target, and the text button is the real button
      assert.match(html, /<span class="ao-vid"[^>]*><img/, `design ${design}`)
      assert.equal(textButtons, 1, `design ${design}`)
    } else if (design === 7) {
      assert.match(html, /<button type="button" class="ao-vid" aria-label="Voir la vidéo : Porte-clés anti-stress"><img/)
      assert.equal(textButtons, 1)
    } else {
      assert.match(html, /<button type="button" class="ao-vid has-hint" aria-label="Voir la vidéo : Porte-clés anti-stress"><img/, `design ${design}`)
      assert.match(html, /<span class="ao-vid-hint" aria-hidden="true">Voir la vidéo<\/span>/, `design ${design}`)
      assert.equal(textButtons, 0, `design ${design}`)
    }
    if (textButtons) assert.match(html, /<div class="ao-vid-row"><button type="button" class="ao-vid-link"><svg[^>]*>.*?<\/svg>Voir la vidéo<\/button><\/div>/)
    // the picture keeps its own class and place inside the badge's wrapper
    assert.equal(count(html, 'src="https://img.example/a.jpg"'), 1, `design ${design}`)
  }
  // the gift of design 10 is decoration only as long as it opens nothing
  assert.match(popup(10), /<div class="ao-wrap" aria-hidden="true">/)
  assert.match(popup(10, { video: video() }), /<div class="ao-wrap"><div class="ao-gift"><button type="button" class="ao-vid has-hint"/)
  // the controls of designs 2, 3 and 9 still start on "not added"
  assert.match(popup(3, { video: video() }), /class="ao-bump" role="checkbox" aria-checked="false"/)
  assert.match(popup(9, { video: video() }), /class="ao-switch-row" role="switch" aria-checked="false"/)
  assert.match(popup(2, { video: video() }), /class="ao-opt plus" role="radio" aria-checked="false"/)
})

test('popup: without a picture the video has its text button; without a usable video nothing changes', () => {
  for (let design = 1; design <= 10; design += 1) {
    const html = popup(design, { image: null, video: video() }, design === 6 ? {} : { image: null })
    assert.deepEqual(overlay(html)[1], [6, 8, 10].includes(design) ? '1' : String(design))
    assert.doesNotMatch(html, /class="ao-vid[ "]|ao-play|<video|\.mp4/, `design ${design}`)
    assert.equal(html.split('<button type="button" class="ao-vid-link">').length - 1, 1, `design ${design}`)
  }
  for (let design = 1; design <= 10; design += 1) {
    const plain = popup(design)
    assert.doesNotMatch(plain, /ao-vid|ao-play|ao-player|<video/, `design ${design}`)
    for (const value of [null, undefined, {}, video({ url: 'http://videos.example/v.mp4' }), video({ poster: 7 }), 'https://videos.example/v.mp4']) {
      assert.equal(popup(design, { video: value }), plain, `design ${design}: ${JSON.stringify(value)}`)
    }
  }
})

test('checkout page: an add-on with a video has a play badge on its picture, and its card a "Voir la vidéo" button', () => {
  for (const experiment of [{ checkout_quantity_variant: 'single_page_checkout' }, { checkout_quantity_variant: 'inline_quantity' }]) {
    const page = (productId, decision, addonOverrides) => {
      const product = { ...base, product_id: productId, checkout_offer: { ...only(addonArm('A', 100, addonOverrides)), inline_pct: 100 } }
      ssrCheckoutOffer.rememberCheckoutArm(productId, { id: 12, arm: 'A', bucket: 5 })
      if (decision) ssrCheckoutOffer.rememberAddonDecision(productId, decision)
      return renderPayment({ product, quantity: 1, checkoutQuantityExperiment: experiment })
    }
    // the card ('inline' devices, no answer yet)
    const card = page('co-vid-card', null, { video: video() })
    assert.match(card, /class="checkout-addon checkout-bump has-video (inline-quantity-addon|order-summary-addon)"/)
    assert.match(card, /<button type="button" class="checkout-addon-video" aria-label="Voir la vidéo : Porte-clés anti-stress"><img src="https:\/\/img\.example\/a\.jpg" alt="" class="checkout-addon-image"/)
    assert.match(card, /<div class="checkout-bump-actions"><button type="button" class="checkout-bump-video">.*?<span>Voir la vidéo<\/span><\/button><button type="button" class="checkout-bump-add">\+ Ajouter<\/button><\/div>/)
    // nothing of the video is on the page before the tap
    assert.doesNotMatch(card, /<video|av-overlay/)
    // without a video: the card of before
    const plain = page('co-vid-none', null, {})
    assert.match(plain, /class="checkout-addon checkout-bump (inline-quantity-addon|order-summary-addon)"/)
    assert.match(plain, /<div class="checkout-bump-actions"><button type="button" class="checkout-bump-add">\+ Ajouter<\/button><\/div>/)
    assert.doesNotMatch(plain, /has-video|checkout-addon-video|Voir la vidéo/)
    // the accepted line keeps the play badge
    const accepted = page('co-vid-yes', 'accepted', { video: video() })
    assert.match(accepted, /<button type="button" class="checkout-addon-video" aria-label="Voir la vidéo : Porte-clés anti-stress">/)
    assert.doesNotMatch(accepted, /checkout-bump/)
  }
})

test('video events: play and end carry where the video is, whose it is, and the arm of the test', async () => {
  await withBrowser(async ({ events }) => {
    const product = { product_id: 'co-video', name_fr: 'Produit', price: 10000, skus: [], video: video(),
      checkout_offer: only(addonArm('A', 100, { video: video() })) }
    ssrCheckoutOffer.rememberCheckoutArm(product.product_id, ssrCheckoutOffer.pickCheckoutArm(product.checkout_offer, analytics.getCheckoutDeviceId()))
    const landingSessionId = analytics.trackProductLandingView(product, { product_type: 'product' })
    // the page's own video, before any checkout
    assert.equal(analytics.trackProductVideoEvent('product_video_play', product, { video_src: 'landing', video_product_id: product.product_id }), landingSessionId)
    assert.equal(analytics.trackProductVideoEvent('product_video_end', product, { video_src: 'landing', video_product_id: product.product_id }), landingSessionId)
    // the add-on's video in the popup, inside the checkout session
    const checkoutSessionId = analytics.beginCheckoutFunnel(product)
    assert.equal(analytics.trackProductVideoEvent('product_video_play', product, { session_id: checkoutSessionId, video_src: 'addon_popup', video_product_id: 5512 }), checkoutSessionId)
    assert.equal(analytics.trackProductVideoEvent('product_video_end', product, { session_id: checkoutSessionId, video_src: 'addon_popup', video_product_id: 5512 }), checkoutSessionId)
    // the add-on's video opened on the checkout page, in the same checkout session
    assert.equal(analytics.trackProductVideoEvent('product_video_play', product, { session_id: checkoutSessionId, video_src: 'addon_checkout', video_product_id: 5512 }), checkoutSessionId)
    // only these two events
    assert.equal(analytics.trackProductVideoEvent('product_video_pause', product, { video_src: 'landing', video_product_id: 1 }), null)
    const sent = (await events()).filter((event) => event.event_name.startsWith('product_video_'))
    assert.deepEqual(sent.map((e) => [e.event_name, e.session_id, e.properties.video_src, e.properties.video_product_id]), [
      ['product_video_play', landingSessionId, 'landing', 'co-video'],
      ['product_video_end', landingSessionId, 'landing', 'co-video'],
      ['product_video_play', checkoutSessionId, 'addon_popup', '5512'],
      ['product_video_end', checkoutSessionId, 'addon_popup', '5512'],
      ['product_video_play', checkoutSessionId, 'addon_checkout', '5512']
    ])
    assert.notEqual(landingSessionId, checkoutSessionId)
    for (const event of sent) {
      assert.deepEqual([event.properties.co_exp, event.properties.co_var], [12, 'A'], event.event_name)
      assert.equal(event.properties.product_id, 'co-video')
      assert.equal(event.properties.landing_session_id, landingSessionId)
      assert.equal('session_id' in event.properties, false)
      assert.equal('qo_exp' in event.properties, false)
    }
  })
  // a product outside any test: the same events without co_*; no landing session, no event
  await withBrowser(async ({ events }) => {
    const product = { product_id: 'plain-video', name_fr: 'Produit', price: 10000, skus: [], video: video() }
    assert.equal(analytics.trackProductVideoEvent('product_video_play', product, { video_src: 'landing', video_product_id: 'plain-video' }), null)
    ssrCheckoutOffer.rememberCheckoutArm(product.product_id, null)
    analytics.trackProductLandingView(product, { product_type: 'product' })
    analytics.trackProductVideoEvent('product_video_play', product, { video_src: 'landing', video_product_id: 'plain-video' })
    const sent = await events()
    assert.deepEqual(sent.map((e) => e.event_name), ['product_landing_view', 'product_video_play'])
    assert.deepEqual([sent[1].properties.video_src, sent[1].properties.video_product_id], ['landing', 'plain-video'])
    assert.equal('co_exp' in sent[1].properties, false)
    assert.equal('co_var' in sent[1].properties, false)
  })
})

// ------------------------------------------------------------------ popup or card on the checkout page

test('inline_pct is kept when it is 1..100, absent means 0, anything else is no offer', () => {
  assert.equal(normalizeCheckoutOffer(offer()).inline_pct, undefined)
  assert.equal(normalizeCheckoutOffer(offer({ inline_pct: 0 })).inline_pct, undefined)
  assert.equal(normalizeCheckoutOffer(offer({ inline_pct: null })).inline_pct, undefined)
  assert.deepEqual(normalizeCheckoutOffer(offer({ inline_pct: 50 })), offer({ inline_pct: 50 }))
  assert.equal(normalizeCheckoutOffer(offer({ inline_pct: 100 })).inline_pct, 100)
  for (const value of [-1, 101, 12.5, '50', true, {}, []]) {
    assert.equal(normalizeCheckoutOffer(offer({ inline_pct: value })), null, JSON.stringify(value))
  }
  // the arm of a device does not move when the share is set
  for (const device of devices.slice(0, 500)) {
    assert.deepEqual(pickCheckoutArm(offer({ inline_pct: 50 }), device), pickCheckoutArm(offer(), device))
  }
})

test('getAddonMode: popup without a share, inline for that share of the devices, whatever the arm', () => {
  const two = (pct) => withArms(addonArm('A', 50), addonArm('B', 50, { product_id: 77, sku_id: '77001' }))
  const withPct = (pct) => ({ ...two(), ...(pct === undefined ? {} : { inline_pct: pct }) })
  for (const device of devices.slice(0, 200)) {
    assert.equal(getAddonMode(withPct(), device), 'popup')
    assert.equal(getAddonMode(withPct(0), device), 'popup')
    assert.equal(getAddonMode(withPct(100), device), 'inline')
  }
  assert.equal(getAddonMode(withPct(50), ''), 'popup')
  assert.equal(getAddonMode(withPct(50)), 'popup')
  assert.equal(getAddonMode(null, devices[0]), 'popup')
  assert.equal(getAddonMode({ ...withPct(50), inline_pct: 'x' }, devices[0]), 'popup')
  const byArm = { A: { inline: 0, popup: 0 }, B: { inline: 0, popup: 0 } }
  for (const device of devices) {
    const mode = getAddonMode(withPct(50), device)
    assert.equal(getAddonMode(withPct(50), device), mode)
    byArm[pickCheckoutArm(withPct(50), device).arm][mode] += 1
  }
  for (const key of ['A', 'B']) {
    const total = byArm[key].inline + byArm[key].popup
    const share = (byArm[key].inline / total) * 100
    assert.ok(Math.abs(share - 50) <= 3, `arm ${key}: ${share.toFixed(2)} % inline`)
  }
  let inline20 = 0
  for (const device of devices) if (getAddonMode(withPct(20), device) === 'inline') inline20 += 1
  assert.ok(Math.abs(inline20 / devices.length * 100 - 20) <= 2, `20 %: ${(inline20 / devices.length * 100).toFixed(2)}`)
  // a device that is inline at 20 % stays inline at 50 %
  for (const device of devices.slice(0, 2000)) {
    if (getAddonMode(withPct(20), device) === 'inline') assert.equal(getAddonMode(withPct(50), device), 'inline')
  }
})

test('?co_mode= fixes the mode for the tab; nothing else in the address does', () => {
  const store = mem()
  assert.equal(readAddonModeOverride('', store), null)
  assert.equal(readAddonModeOverride('?co_mode=both', store), null)
  assert.equal(readAddonModeOverride('?product_id=1&co_mode=inline', store), 'inline')
  assert.equal(readAddonModeOverride('?step=1', store), 'inline')
  assert.equal(readAddonModeOverride('?co_mode=popup', store), 'popup')
  assert.equal(readAddonModeOverride('', store), 'popup')
  assert.equal(readAddonModeOverride('?co_mode=inline', null), 'inline')
  assert.equal(readAddonModeOverride('', null), null)
  const plain = withArms(addonArm('A', 100))
  assert.equal(getAddonMode(plain, devices[0], 'inline'), 'inline')
  assert.equal(getAddonMode({ ...plain, inline_pct: 100 }, devices[0], 'popup'), 'popup')
  assert.equal(getAddonMode({ ...plain, inline_pct: 100 }, devices[0], null), 'inline')
  assert.equal(getAddonMode(null, devices[0], 'inline'), 'popup')
})
