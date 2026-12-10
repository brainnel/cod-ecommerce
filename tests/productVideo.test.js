import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import {
  normalizeProductVideo, videoAspectRatio, formatVideoDuration, isVideoWatched, createVideoEventGate, VIDEO_WATCHED_RATIO,
  registerProductVideo, pauseProductVideos
} from '../src/utils/productVideo.js'

const video = (overrides = {}) => ({
  url: 'https://videos.example/page-videos/BRSP000082/7366bbf9d2ea.mp4',
  poster: 'https://videos.example/page-videos/BRSP000082/7366bbf9d2ea.jpg',
  width: 406, height: 720, duration_ms: 10900, ...overrides
})
const bare = { url: video().url, poster: null, width: null, height: null, duration_ms: null }

test('a usable video is kept with its five fields; what is unknown is null', () => {
  assert.deepEqual(normalizeProductVideo(video()), video())
  assert.deepEqual(normalizeProductVideo({ ...video(), bytes: 812345, source: 'meta:1' }), video())
  assert.deepEqual(normalizeProductVideo(video({ poster: null, width: null, height: null, duration_ms: null })), bare)
  // a field that is left out counts as null
  assert.deepEqual(normalizeProductVideo({ url: video().url }), bare)
  assert.deepEqual(normalizeProductVideo(video({ width: 0, height: 0, duration_ms: 0 })), video({ width: 0, height: 0, duration_ms: 0 }))
  assert.deepEqual(normalizeProductVideo(normalizeProductVideo(video())), video())
})

test('anything else is no video', () => {
  const bad = [
    undefined, null, '', 'https://videos.example/v.mp4', 0, 7, true, [], [video()], {}, JSON.stringify(video()),
    // the address: https only, no blanks
    video({ url: undefined }), video({ url: null }), video({ url: '' }), video({ url: 7 }), video({ url: 'http://videos.example/v.mp4' }),
    video({ url: '//videos.example/v.mp4' }), video({ url: '/page-videos/v.mp4' }), video({ url: 'https://' }), video({ url: 'https://videos.example/a b.mp4' }),
    video({ url: ' https://videos.example/v.mp4' }), video({ url: `https://videos.example/${'v'.repeat(1100)}.mp4` }), video({ url: ['https://videos.example/v.mp4'] }),
    video({ url: 'javascript:alert(1)' }), video({ url: 'data:video/mp4;base64,AAAA' }),
    // the poster: https or null
    video({ poster: '' }), video({ poster: 'http://videos.example/v.jpg' }), video({ poster: '/v.jpg' }), video({ poster: 7 }), video({ poster: false }), video({ poster: {} }),
    // the numbers: non-negative integers or null
    video({ width: '406' }), video({ width: -1 }), video({ width: 406.5 }), video({ width: true }), video({ width: NaN }),
    video({ height: '720' }), video({ height: -720 }), video({ height: Infinity }), video({ height: [] }),
    video({ duration_ms: '10900' }), video({ duration_ms: -1 }), video({ duration_ms: 10.9 }), video({ duration_ms: false })
  ]
  for (const value of bad) assert.equal(normalizeProductVideo(value), null, JSON.stringify(value))
})

test('the frame takes the video\'s shape, 9:16 when it is unknown, never an extreme one', () => {
  assert.equal(videoAspectRatio(video()), 0.5639)
  assert.equal(videoAspectRatio(video({ width: 720, height: 720 })), 1)
  assert.equal(videoAspectRatio(video({ width: 576, height: 720 })), 0.8)
  assert.equal(videoAspectRatio(video({ width: 1280, height: 720 })), 1.7778)
  for (const value of [null, undefined, {}, video({ width: null }), video({ height: null }), video({ width: 0 }), video({ height: 0 }), video({ width: 406.5 }), video({ width: '406' })]) {
    assert.equal(videoAspectRatio(value), 0.5625)
  }
  assert.equal(videoAspectRatio(video({ width: 100, height: 1000 })), 0.5)
  assert.equal(videoAspectRatio(video({ width: 3000, height: 100 })), 1.7778)
})

test('the length is shown as m:ss, or not at all', () => {
  assert.equal(formatVideoDuration(10900), '0:11')
  assert.equal(formatVideoDuration(1000), '0:01')
  assert.equal(formatVideoDuration(59400), '0:59')
  assert.equal(formatVideoDuration(59600), '1:00')
  assert.equal(formatVideoDuration(60000), '1:00')
  assert.equal(formatVideoDuration(125000), '2:05')
  for (const value of [0, 999, -5, null, undefined, '10900', 10900.5, NaN]) assert.equal(formatVideoDuration(value), '')
})

test('a video counts as watched from 95 % of its length', () => {
  assert.equal(VIDEO_WATCHED_RATIO, 0.95)
  assert.equal(isVideoWatched(10.355, 10.9), true)
  assert.equal(isVideoWatched(10.9, 10.9), true)
  assert.equal(isVideoWatched(19, 20), true)
  assert.equal(isVideoWatched(18.99, 20), false)
  assert.equal(isVideoWatched(0, 20), false)
  // length not known yet (nothing loaded, a live stream) or nonsense
  for (const [time, length] of [[5, NaN], [5, 0], [5, Infinity], [NaN, 20], [5, -20], [undefined, 20], [5, undefined], ['19', 20]]) {
    assert.equal(isVideoWatched(time, length), false, `${time} / ${length}`)
  }
})

test('one play and one end per video and page view', () => {
  const gate = createVideoEventGate()
  assert.equal(gate('product_video_play', 'landing', 194, 194), true)
  // a resume, a second opening of the popup's player
  assert.equal(gate('product_video_play', 'landing', 194, 194), false)
  assert.equal(gate('product_video_play', 'landing', '194', '194'), false)
  assert.equal(gate('product_video_end', 'landing', 194, 194), true)
  assert.equal(gate('product_video_end', 'landing', 194, 194), false)
  // the add-on's video on the same page is another video, also when it is the same product
  assert.equal(gate('product_video_play', 'addon_popup', 194, 5512), true)
  assert.equal(gate('product_video_play', 'addon_popup', 194, 194), true)
  assert.equal(gate('product_video_play', 'addon_popup', 194, 5512), false)
  // another product page, another page view
  assert.equal(gate('product_video_play', 'landing', 195, 195), true)
  assert.equal(createVideoEventGate()('product_video_play', 'landing', 194, 194), true)
})

test('one video plays at a time, and the page can stop them all', () => {
  const element = (paused) => ({ paused, pauses: 0, pause() { this.paused = true; this.pauses += 1 } })
  const landing = element(false)
  const popup = element(false)
  const idle = element(true)
  const broken = { paused: false, pause() { throw new Error('gone') } }
  const off = [landing, popup, idle, broken].map(registerProductVideo)
  assert.equal(typeof registerProductVideo(null), 'function')
  // the popup's video starts: the landing one stops, a paused one is left alone, a failure is ignored
  pauseProductVideos(popup)
  assert.deepEqual([landing.paused, landing.pauses, popup.paused, popup.pauses, idle.pauses], [true, 1, false, 0, 0])
  // Commander: everything stops
  landing.paused = false
  pauseProductVideos()
  assert.deepEqual([landing.pauses, popup.pauses, idle.pauses], [2, 1, 0])
  // a video that left the page is not touched any more
  off.forEach((unregister) => unregister())
  landing.paused = false
  popup.paused = false
  pauseProductVideos()
  assert.deepEqual([landing.pauses, popup.pauses, landing.paused, popup.paused], [2, 1, false, false])
})

// ------------------------------------------- components (vite)

let server
let ProductVideo, ProductVideoPlayer
before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: 'custom',
    logLevel: 'silent'
  })
  ProductVideo = (await server.ssrLoadModule('/src/components/ProductVideo.jsx')).default
  ProductVideoPlayer = (await server.ssrLoadModule('/src/components/ProductVideoPlayer.jsx')).default
})
after(async () => { await server?.close() })

const block = (value) => renderToStaticMarkup(createElement(ProductVideo, { video: value }))

test('landing block: a lazy poster with a play button in a frame of the video\'s shape, and no video before the tap', () => {
  const html = block(video())
  assert.match(html, /^<section class="product-video" aria-label="Vidéo du produit"><h2 class="product-video-title">Le produit en vidéo<\/h2>/)
  assert.match(html, /<div class="product-video-frame" style="--pv-ratio:0\.5639">/)
  assert.match(html, /<button type="button" class="product-video-poster" aria-label="Lire la vidéo du produit">/)
  assert.match(html, /<img src="https:\/\/videos\.example\/page-videos\/BRSP000082\/7366bbf9d2ea\.jpg" alt="" width="406" height="720" loading="lazy" decoding="async" fetchPriority="low"\/>/)
  assert.match(html, /<span class="product-video-hint" aria-hidden="true">Voir la vidéo · 0:11<\/span>/)
  // nothing asks for the video (React's image preload hint is for the poster only)
  assert.doesNotMatch(html, /<video|\.mp4|autoplay|preload="auto"/i)
  // unknown length, no poster: still a frame with its button
  const plain = block(video({ poster: null, width: null, height: null, duration_ms: null }))
  assert.match(plain, /style="--pv-ratio:0\.5625"/)
  assert.match(plain, /<span class="product-video-hint" aria-hidden="true">Voir la vidéo<\/span>/)
  assert.doesNotMatch(plain, /<img|<video|\.mp4/)
})

test('landing block: no block without a video', () => {
  for (const value of [null, undefined, {}, { url: '' }, normalizeProductVideo(video({ url: 'http://videos.example/v.mp4' })), normalizeProductVideo(null)]) {
    assert.equal(block(value), '', JSON.stringify(value))
  }
})

test('the player is inline, with sound and the browser\'s controls, and loads nothing by itself', () => {
  const html = renderToStaticMarkup(createElement(ProductVideoPlayer, { video: video(), label: 'Vidéo du produit', className: 'x' }))
  assert.match(html, /^<video class="x" src="https:\/\/videos\.example\/page-videos\/BRSP000082\/7366bbf9d2ea\.mp4" poster="https:\/\/videos\.example\/page-videos\/BRSP000082\/7366bbf9d2ea\.jpg" width="406" height="720" aria-label="Vidéo du produit" controls="" playsInline="" preload="none"><\/video>$/)
  assert.doesNotMatch(html, /autoplay|muted|loop/i)
  const plain = renderToStaticMarkup(createElement(ProductVideoPlayer, { video: video({ poster: null, width: null, height: null }) }))
  assert.equal(plain, '<video src="https://videos.example/page-videos/BRSP000082/7366bbf9d2ea.mp4" controls="" playsInline="" preload="none"></video>')
})
