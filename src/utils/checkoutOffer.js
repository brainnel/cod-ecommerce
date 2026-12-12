// Checkout-offer experiment (加购迭代, selection platform). Contract:
// output/addon-offer/CONTRACT.md.
//
// The web product detail returns `checkout_offer` while a test runs for the product:
//   { id: 12, active: true, arms: [
//     { key: 'A', weight: 34, kind: 'none' },
//     { key: 'B', weight: 33, kind: 'addon', available: true,
//       addon: { product_id: 5512, sku_id: '5512001', price: 5000, list_price: 7500,
//                name_fr: 'Porte-clés anti-stress', image: 'https://…/a.jpg', design: 1,
//                video: { url, poster, width, height, duration_ms } | null } },
//     { key: 'C', weight: 33, kind: 'qty', tiers: [{ qty: 2, pct: 10 }, { qty: 3, pct: 20 }] } ] }
// `none` keeps today's checkout, `addon` offers one more product in a popup after Commander,
// `qty` shows the quantity popup of the qty offer (utils/qtyOffer.js) with its own tiers.
// The payload may carry `inline_pct` (0–100): that share of the devices gets the add-on as a card
// on the checkout page instead of the popup (getAddonMode below); absent means 0.
//
// A device always gets the same arm of one test: the bucket is a hash of the test id and the
// device id with its own salt. Anything unexpected in the payload means "no offer".

import { getCheckoutPricing } from './qtyOffer.js'
import { normalizeProductVideo } from './productVideo.js'

const SALT = 'co'
// The popup / checkout-card split has its own salt, so it does not follow the arm.
const MODE_SALT = 'com'
const ARM_KEYS = ['A', 'B', 'C', 'D', 'E']
const MAX_PCT = 60
const MIN_ADDON_PRICE = 100
const MAX_ADDON_PRICE = 1000000
const MAX_SKU_ID_LENGTH = 64
const MAX_NAME_LENGTH = 200
const DESIGN_COUNT = 10
const ADDON_DECISIONS = ['accepted', 'declined', 'removed']
const STORAGE_KEY = 'cod_checkout_offer_visits_v1'
const MAX_STORED_PRODUCTS = 40

const isInt = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const isText = (value, maxLength) => typeof value === 'string' && value.trim() !== '' && value.length <= maxLength
// A field of another kind may come as null (a serialized empty field), never with a value.
const isAbsent = (value) => value === undefined || value === null

const normalizeAddon = (raw) => {
  if (!isPlainObject(raw)) return null
  const { product_id: productId, sku_id: skuId, price, list_price: listPrice, name_fr: nameFr, image, design } = raw
  if (!isInt(productId, 1, Number.MAX_SAFE_INTEGER)) return null
  if (!isText(skuId, MAX_SKU_ID_LENGTH)) return null
  if (!isInt(price, MIN_ADDON_PRICE, MAX_ADDON_PRICE) || price % 100 !== 0) return null
  if (!isInt(listPrice, price, Number.MAX_SAFE_INTEGER)) return null
  if (!isText(nameFr, MAX_NAME_LENGTH)) return null
  if (image !== null && !(typeof image === 'string' && /^https:\/\/\S+$/.test(image))) return null
  if (!isInt(design, 1, DESIGN_COUNT)) return null
  // The add-on's video (utils/productVideo.js) is optional: a missing or unusable one is null and
  // the offer stays valid.
  const video = normalizeProductVideo(raw.video)
  return { product_id: productId, sku_id: skuId, price, list_price: listPrice, name_fr: nameFr, image, design, video }
}

const normalizeTiers = (raw) => {
  if (!Array.isArray(raw) || raw.length !== 2) return null
  const [two, three] = raw
  if (!isPlainObject(two) || !isPlainObject(three)) return null
  if (two.qty !== 2 || three.qty !== 3) return null
  if (!isInt(two.pct, 0, MAX_PCT) || !isInt(three.pct, 0, MAX_PCT)) return null
  return [{ qty: 2, pct: two.pct }, { qty: 3, pct: three.pct }]
}

const normalizeArm = (raw, index) => {
  if (!isPlainObject(raw) || raw.key !== ARM_KEYS[index] || !isInt(raw.weight, 0, 100)) return null
  const base = { key: raw.key, weight: raw.weight }
  if (raw.kind === 'none') {
    return isAbsent(raw.addon) && isAbsent(raw.tiers) ? { ...base, kind: 'none' } : null
  }
  if (raw.kind === 'addon') {
    const addon = normalizeAddon(raw.addon)
    if (!addon || !isAbsent(raw.tiers)) return null
    // `available` is added by product-api (stock right now); a payload without it offers nothing.
    if (raw.available !== undefined && typeof raw.available !== 'boolean') return null
    return { ...base, kind: 'addon', available: raw.available === true, addon }
  }
  if (raw.kind === 'qty') {
    const tiers = normalizeTiers(raw.tiers)
    return tiers && isAbsent(raw.addon) ? { ...base, kind: 'qty', tiers } : null
  }
  return null
}

// Returns { id, active, arms: [{ key, weight, kind, ... }] } with only the contract's fields, or null.
export const normalizeCheckoutOffer = (raw) => {
  try {
    if (!isPlainObject(raw)) return null
    const { id, active, arms } = raw
    if (!isInt(id, 1, Number.MAX_SAFE_INTEGER) || typeof active !== 'boolean') return null
    if (!Array.isArray(arms) || arms.length < 1 || arms.length > ARM_KEYS.length) return null
    const inlinePct = isAbsent(raw.inline_pct) ? 0 : raw.inline_pct
    if (!isInt(inlinePct, 0, 100)) return null
    const normalized = arms.map(normalizeArm)
    if (normalized.some((arm) => !arm)) return null
    if (normalized.reduce((sum, arm) => sum + arm.weight, 0) !== 100) return null
    return inlinePct > 0 ? { id, active, inline_pct: inlinePct, arms: normalized } : { id, active, arms: normalized }
  } catch {
    return null
  }
}

const hashBucket = (salt, id, deviceId) => {
  if (!Number.isInteger(id) || id <= 0) return null
  if (typeof deviceId !== 'string' || !deviceId.trim()) return null
  const text = `${salt}:${id}:${deviceId}`
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % 100
}

export const getCheckoutOfferBucket = (id, deviceId) => hashBucket(SALT, id, deviceId)

const MODE_OVERRIDE_KEY = 'cod_co_mode_override'
const ADDON_MODES = ['popup', 'inline']

// Test aid: `?co_mode=inline` (or popup) on any page of the site fixes the mode for this tab, so a
// person can look at either flow whatever the share is. Kept in sessionStorage: the checkout page
// has another address.
export const readAddonModeOverride = (search, storage) => {
  try {
    const query = search ?? (typeof window === 'undefined' ? '' : window.location.search)
    const store = storage === undefined ? (typeof window === 'undefined' ? null : window.sessionStorage) : storage
    const asked = new URLSearchParams(query || '').get('co_mode')
    if (ADDON_MODES.includes(asked)) {
      try { store?.setItem(MODE_OVERRIDE_KEY, asked) } catch { /* the address still says it */ }
      return asked
    }
    const kept = store?.getItem(MODE_OVERRIDE_KEY)
    return ADDON_MODES.includes(kept) ? kept : null
  } catch {
    return null
  }
}

// How this device is offered the add-on of an `addon` arm: 'popup' (after Commander, before the
// checkout) or 'inline' (a card on the checkout page; nothing stands before the checkout).
// `inline_pct` of the devices get 'inline'. Without a usable device id: 'popup', as before.
export const getAddonMode = (offer, deviceId, override = readAddonModeOverride()) => {
  const normalized = normalizeCheckoutOffer(offer)
  if (normalized && ADDON_MODES.includes(override)) return override
  const pct = normalized?.inline_pct || 0
  if (pct <= 0) return 'popup'
  if (pct >= 100) return 'inline'
  const bucket = hashBucket(MODE_SALT, normalized.id, deviceId)
  return bucket !== null && bucket < pct ? 'inline' : 'popup'
}

// Returns { id, arm: 'A'..'E', bucket }, or null: no usable offer, a paused one, no device id.
export const pickCheckoutArm = (offer, deviceId) => {
  try {
    const normalized = normalizeCheckoutOffer(offer)
    if (!normalized || !normalized.active) return null
    const bucket = getCheckoutOfferBucket(normalized.id, deviceId)
    if (bucket === null) return null
    let cumulative = 0
    for (const arm of normalized.arms) {
      cumulative += arm.weight
      if (bucket < cumulative) return { id: normalized.id, arm: arm.key, bucket }
    }
    return null
  } catch {
    return null
  }
}

// The arm with this key in the payload (normalized), or null.
export const armByKey = (offer, key) => (
  normalizeCheckoutOffer(offer)?.arms.find((arm) => arm.key === key) || null
)

const isArmInfo = (value) => (
  isPlainObject(value)
  && isInt(value.id, 1, Number.MAX_SAFE_INTEGER)
  && ARM_KEYS.includes(value.arm)
  && isInt(value.bucket, 0, 99)
)

// The arm an assignment ({ id, arm, bucket }) points to in the payload, or null when the payload
// belongs to another test. `active` and the weights are not looked at: a device keeps its arm.
export const getCheckoutOfferArm = (offer, armInfo) => {
  if (!isArmInfo(armInfo)) return null
  const normalized = normalizeCheckoutOffer(offer)
  if (!normalized || normalized.id !== armInfo.id) return null
  return normalized.arms.find((arm) => arm.key === armInfo.arm) || null
}

// True when the popup may offer this arm's product on the page of `hostProductId`.
export const canOfferAddon = (arm, hostProductId) => (
  arm?.kind === 'addon' && arm.available === true && Boolean(arm.addon)
  && String(arm.addon.product_id) !== String(hostProductId ?? '')
)

// The order's second line (contract section 5): one piece at the add-on price, whatever the host
// quantity. The id is a string like the host line's: the order API declares product_id as text.
export const addonLine = (arm) => {
  if (arm?.kind !== 'addon' || !arm.addon) return null
  const { product_id: productId, sku_id: skuId, price } = arm.addon
  return { product_id: String(productId), sku_id: skuId, quantity: 1, unit_price: price, total_price: price }
}

// A `qty` arm as the qty offer it prices like: the shape of `product.qty_offer` (qtyOffer.js).
export const qtyArmAsQtyOffer = (id, arm) => (
  arm?.kind === 'qty' && isInt(id, 1, Number.MAX_SAFE_INTEGER)
    ? { id, weight_b: 100, tiers: arm.tiers.map((tier) => ({ qty: tier.qty, pct: tier.pct })) }
    : null
)

// What QtyOfferModal and getCheckoutPricing (qtyOffer.js) take for a device in a `qty` arm: the
// product carrying the arm's tiers as its qty offer, and arm B of it. Null for any other arm.
export const qtyArmCheckout = (product, armInfo) => {
  const qtyOffer = qtyArmAsQtyOffer(armInfo?.id, getCheckoutOfferArm(product?.checkout_offer, armInfo))
  if (!qtyOffer) return null
  return {
    product: { ...product, qty_offer: qtyOffer },
    offerArm: { id: qtyOffer.id, arm: 'B', bucket: armInfo.bucket }
  }
}

// Money of the host line (contract section 4), in the shape of getCheckoutPricing:
// - no checkout-offer arm for the visit: the qty offer as today (qtyOffer.js);
// - `qty` arm: the arm's tiers through the same rule, offerId = the test id;
// - `none` / `addon` arm: base × quantity, the product's qty offer is ignored.
export const getHostPricing = (product, quantity, armInfo, qtyOfferArm = null) => {
  if (!isArmInfo(armInfo)) return getCheckoutPricing(product, quantity, qtyOfferArm)
  const asQtyOffer = qtyArmCheckout(product, armInfo)
  return asQtyOffer
    ? getCheckoutPricing(asQtyOffer.product, quantity, asQtyOffer.offerArm)
    : getCheckoutPricing(product, quantity, null)
}

// What the order carries for the visit's arm (contract section 5): the two top-level fields for an
// `addon` or `qty` arm (a control device sends neither), and the add-on line while it is accepted.
export const checkoutOfferOrderParts = (offer, armInfo, addonDecision) => {
  const arm = getCheckoutOfferArm(offer, armInfo)
  if (!arm || arm.kind === 'none') return { fields: {}, addonItem: null }
  return {
    fields: { checkout_offer_id: armInfo.id, checkout_offer_arm: armInfo.arm },
    addonItem: arm.kind === 'addon' && addonDecision === 'accepted' ? addonLine(arm) : null
  }
}

// What the confirmation shows for an order sent with a checkout offer. The server prices the order
// again and drops an add-on line it cannot fill, so its amount is the one to show, and the add-on
// line only when the created order has it.
export const readCheckoutOfferOrder = (order, { addonItem = null, sentTotal } = {}) => {
  const items = Array.isArray(order?.items) ? order.items : null
  const addonKept = Boolean(addonItem)
    && (!items || items.some((item) => String(item?.product_id ?? '') === String(addonItem.product_id)))
  const serverTotal = Number(order?.actual_amount ?? order?.total_amount)
  const total = Number.isFinite(serverTotal) && serverTotal > 0
    ? serverTotal
    : sentTotal - (addonItem && !addonKept ? addonItem.total_price : 0)
  return { total, addonKept }
}

// The two properties of section 9 of the contract, or {} when the visit has no offer.
export const checkoutOfferEventProperties = (armInfo) => (
  isArmInfo(armInfo) ? { co_exp: armInfo.id, co_var: armInfo.arm } : {}
)

// ---------------------------------------------- what a product page fixed for this visit
// Kept per product id like the qty offer arm: in this module and in sessionStorage (a reload of
// /payment keeps it). `null` is kept too: the visit was reported without an offer and stays
// without one. With the arm goes the customer's answer to the add-on popup (`addon`:
// 'accepted' | 'declined' | 'removed'), so the popup shows once per visit and the checkout page
// never shows a line the customer did not accept.

const remembered = new Map()

const getSessionStorage = () => {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage || null
  } catch {
    return null
  }
}

const productKey = (productId) => (
  productId === null || productId === undefined || String(productId).trim() === '' ? null : String(productId)
)

const readStored = (storage) => {
  try {
    const parsed = JSON.parse(storage?.getItem(STORAGE_KEY) || '{}')
    return isPlainObject(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

const copyVisit = (value) => {
  if (!isArmInfo(value)) return null
  const visit = { id: value.id, arm: value.arm, bucket: value.bucket }
  if (ADDON_DECISIONS.includes(value.addon)) visit.addon = value.addon
  return visit
}

const writeVisit = (key, value, storage) => {
  remembered.set(key, value)
  if (!storage) return
  try {
    const stored = readStored(storage)
    delete stored[key]
    stored[key] = value
    const keys = Object.keys(stored)
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_STORED_PRODUCTS))) delete stored[old]
    storage.setItem(STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // Best effort: the module copy still serves this page load.
  }
}

// undefined: nothing kept for the product; null: kept without an offer;
// else { id, arm, bucket } plus `addon` once the customer answered the popup.
export const recallCheckoutArm = (productId, storage = getSessionStorage()) => {
  const key = productKey(productId)
  if (!key) return undefined
  if (remembered.has(key)) return remembered.get(key)
  const stored = readStored(storage)
  if (!Object.hasOwn(stored, key)) return undefined
  const value = copyVisit(stored[key])
  remembered.set(key, value)
  return value
}

// Keeps the arm of the visit (null: no offer). The add-on answer stays while the arm is the same.
export const rememberCheckoutArm = (productId, armInfo, storage = getSessionStorage()) => {
  const key = productKey(productId)
  if (!key) return
  const previous = recallCheckoutArm(productId, storage)
  const value = copyVisit(armInfo)
  if (value) {
    delete value.addon
    if (previous && previous.id === value.id && previous.arm === value.arm && previous.addon) value.addon = previous.addon
  }
  writeVisit(key, value, storage)
}

// Keeps the customer's answer for the visit's arm. Returns false when there is no arm to attach it to.
export const rememberAddonDecision = (productId, decision, storage = getSessionStorage()) => {
  const key = productKey(productId)
  const visit = recallCheckoutArm(productId, storage)
  if (!key || !visit || !ADDON_DECISIONS.includes(decision)) return false
  writeVisit(key, { id: visit.id, arm: visit.arm, bucket: visit.bucket, addon: decision }, storage)
  return true
}

// 'accepted' | 'declined' | 'removed', or null while the customer has not answered in this visit.
export const recallAddonDecision = (productId, storage = getSessionStorage()) => (
  recallCheckoutArm(productId, storage)?.addon || null
)

// The checkout page's arm: the one kept for this visit while it belongs to the test the product
// carries (also when the test was paused meanwhile: the order is still priced by its arm), else
// the one the offer gives this device now. A visit reported without an offer stays without one.
export const resolveCheckoutArm = ({ productId, offer, deviceId, storage = getSessionStorage() } = {}) => {
  const kept = recallCheckoutArm(productId, storage)
  if (kept === null) return null
  const normalized = normalizeCheckoutOffer(offer)
  if (!normalized) return null
  if (kept && getCheckoutOfferArm(normalized, kept)) return kept
  const picked = pickCheckoutArm(normalized, deviceId)
  if (picked) rememberCheckoutArm(productId, picked, storage)
  return picked
}

// Tests only: forget the module copy (sessionStorage is the caller's).
export const resetRememberedCheckoutArms = () => remembered.clear()
