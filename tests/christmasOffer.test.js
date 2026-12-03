import assert from 'node:assert/strict'
import test from 'node:test'
import { CHRISTMAS_OFFER, getChristmasOffer, getOfferTimeLeft } from '../src/utils/christmasOffer.js'

const DURING = Date.UTC(2026, 11, 10, 12)

test('usual price is the current price ÷ 0.7 to the nearest 100 FCFA', () => {
  for (const [price, usual] of [[10000, 14300], [9500, 13600], [16000, 22900], [8500, 12100], [7500, 10700], [500, 700], ['10000', 14300]]) {
    const offer = getChristmasOffer(price, DURING)
    assert.equal(offer.usualPrice, usual, `price ${price}`)
    assert.equal(offer.price, Number(price))
    assert.equal(offer.saving, usual - Number(price))
    assert.equal(offer.id, 'noel2026')
    assert.equal(offer.endsAt, CHRISTMAS_OFFER.endsAt)
  }
})

test('rounding keeps the usual price within half a point of a 30 % discount', () => {
  for (let price = 5000; price <= 60000; price += 500) {
    const { usualPrice, saving } = getChristmasOffer(price, DURING)
    assert.equal(Math.round(saving / usualPrice * 100), 30, `price ${price}`)
  }
})

test('no offer for a price that is not a positive amount', () => {
  for (const bad of [undefined, null, '', ' ', 0, -5, NaN, Infinity, 'abc', true, false, [], {}]) {
    assert.equal(getChristmasOffer(bad, DURING), null)
  }
})

test('the offer ends on 25 December 2026 at 23:59:59 in Abidjan', () => {
  assert.equal(new Date(CHRISTMAS_OFFER.endsAt).toISOString(), '2026-12-25T23:59:59.000Z')
  assert.notEqual(getChristmasOffer(10000, CHRISTMAS_OFFER.endsAt - 1), null)
  assert.equal(getChristmasOffer(10000, CHRISTMAS_OFFER.endsAt), null)
  assert.equal(getChristmasOffer(10000, Date.UTC(2026, 11, 26)), null)
  assert.equal(getChristmasOffer(10000, NaN), null)
})

test('time left is split into days, hours, minutes and seconds', () => {
  const end = CHRISTMAS_OFFER.endsAt
  const span = (2 * 86400 + 3 * 3600 + 4 * 60 + 5) * 1000
  assert.deepEqual(getOfferTimeLeft(end, end - span), { days: 2, hours: 3, minutes: 4, seconds: 5 })
  assert.deepEqual(getOfferTimeLeft(end, end - 999), { days: 0, hours: 0, minutes: 0, seconds: 0 })
  assert.deepEqual(getOfferTimeLeft(end, end - 86400 * 1000), { days: 1, hours: 0, minutes: 0, seconds: 0 })
  // The whole offer is counted down, from the day it went live (3 December).
  assert.deepEqual(getOfferTimeLeft(end, Date.UTC(2026, 11, 3, 8)), { days: 22, hours: 15, minutes: 59, seconds: 59 })
})

test('no time is shown after the end or when the device clock is far off', () => {
  const end = CHRISTMAS_OFFER.endsAt
  assert.equal(getOfferTimeLeft(end, end), null)
  assert.equal(getOfferTimeLeft(end, end + 1000), null)
  assert.equal(getOfferTimeLeft(end, end - 25 * 86400 * 1000), null)
  assert.equal(getOfferTimeLeft(end, NaN), null)
})
