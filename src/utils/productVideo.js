// Product videos (contract section 10 of output/addon-offer/CONTRACT.md). The web product detail
// may carry the product's own video in `video` and an add-on's in
// `checkout_offer.arms[i].addon.video`:
//   { url: 'https://…/7366bbf9d2ea.mp4', poster: 'https://…/7366bbf9d2ea.jpg' | null,
//     width: 406, height: 720, duration_ms: 10900 }
// A product without a video is normal: anything unexpected means "no video", never an error.

const MAX_URL_LENGTH = 1024
const DEFAULT_RATIO = 9 / 16
const MIN_RATIO = 0.5
const MAX_RATIO = 16 / 9
// Share of the video that counts as watched to the end (`product_video_end`).
export const VIDEO_WATCHED_RATIO = 0.95

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const isHttpsUrl = (value) => (
  typeof value === 'string' && value.length <= MAX_URL_LENGTH && /^https:\/\/\S+$/.test(value)
)
const isAbsent = (value) => value === undefined || value === null
const isSize = (value) => Number.isInteger(value) && value >= 0

// Returns { url, poster, width, height, duration_ms } or null. `url` is an https address; the
// poster is one too, or null; the three numbers are non-negative integers or null. A field that
// is left out counts as null; a field with anything else means no video.
export const normalizeProductVideo = (raw) => {
  try {
    if (!isPlainObject(raw)) return null
    const { url, poster, width, height, duration_ms: durationMs } = raw
    if (!isHttpsUrl(url)) return null
    if (!isAbsent(poster) && !isHttpsUrl(poster)) return null
    if (![width, height, durationMs].every((value) => isAbsent(value) || isSize(value))) return null
    return {
      url,
      poster: isAbsent(poster) ? null : poster,
      width: isAbsent(width) ? null : width,
      height: isAbsent(height) ? null : height,
      duration_ms: isAbsent(durationMs) ? null : durationMs
    }
  } catch {
    return null
  }
}

// Width / height of the frame to reserve before anything is loaded: the video's own, kept
// between 1:2 and 16:9; 9:16 (most of the videos) when the size is unknown.
export const videoAspectRatio = (video) => {
  const width = video?.width
  const height = video?.height
  if (!(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0)) {
    return Number(DEFAULT_RATIO.toFixed(4))
  }
  return Number(Math.min(MAX_RATIO, Math.max(MIN_RATIO, width / height)).toFixed(4))
}

// "0:11" for 10 900 ms; '' when the length is unknown or under a second.
export const formatVideoDuration = (durationMs) => {
  if (!Number.isInteger(durationMs) || durationMs < 1000) return ''
  const seconds = Math.round(durationMs / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

// True once the position reached 95 % of the video's length.
export const isVideoWatched = (currentTime, duration) => (
  Number.isFinite(currentTime) && Number.isFinite(duration) && duration > 0
  && currentTime / duration >= VIDEO_WATCHED_RATIO
)

// The <video> elements that are on the page (components/ProductVideoPlayer.jsx), so that one
// plays at a time and the page can stop them, e.g. when a popup opens over a playing video.
const mountedVideos = new Set()

// Returns the function that takes the element off the list again.
export const registerProductVideo = (element) => {
  if (!element) return () => {}
  mountedVideos.add(element)
  return () => { mountedVideos.delete(element) }
}

// Pauses every playing product video, but `except`.
export const pauseProductVideos = (except = null) => {
  for (const element of mountedVideos) {
    if (element === except || element.paused) continue
    try {
      element.pause()
    } catch {
      // Left playing: nothing else to do.
    }
  }
}

// One play and one end event per video and page view: a gate lives as long as its page view and
// answers true the first time only, so that a resume or a second opening is not counted again.
export const createVideoEventGate = () => {
  const seen = new Set()
  return (eventName, videoSrc, productId, videoProductId) => {
    const key = [eventName, videoSrc, productId, videoProductId].map((part) => String(part ?? '')).join('|')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }
}
