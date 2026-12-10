import { useCallback, useRef } from 'react'
import { isVideoWatched, pauseProductVideos, registerProductVideo } from '../utils/productVideo.js'

export const PlayIcon = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M8 5.6v12.8a1 1 0 0 0 1.53.85l10.3-6.4a1 1 0 0 0 0-1.7L9.53 4.75A1 1 0 0 0 8 5.6z" />
  </svg>
)

// The <video> of a product video (contract section 10): inline, with sound and the browser's own
// controls. It is only mounted by the customer's tap, so nothing of the video is downloaded
// before, and the tap is the gesture that lets it start with sound. If the browser still refuses
// to start it, its controls are there. A video that starts pauses any other one of the page.
// onPlay: every time it starts or resumes; onEnd: once, when 95 % was reached.
const ProductVideoPlayer = ({ video, className, label, onPlay, onEnd }) => {
  const endReportedRef = useRef(false)

  const start = useCallback((node) => {
    if (!node) return undefined
    const unregister = registerProductVideo(node)
    try {
      const playing = node.play()
      if (playing && typeof playing.catch === 'function') playing.catch(() => {})
    } catch {
      // Left to the controls.
    }
    return unregister
  }, [])

  const reportEnd = (element, ended = false) => {
    if (endReportedRef.current) return
    if (!ended && !isVideoWatched(element.currentTime, element.duration)) return
    endReportedRef.current = true
    onEnd?.()
  }

  return (
    <video
      ref={start}
      className={className}
      src={video.url}
      poster={video.poster || undefined}
      width={video.width || undefined}
      height={video.height || undefined}
      aria-label={label}
      controls
      playsInline
      preload="none"
      onPlay={(event) => { pauseProductVideos(event.currentTarget); onPlay?.() }}
      onTimeUpdate={(event) => reportEnd(event.currentTarget)}
      onEnded={(event) => reportEnd(event.currentTarget, true)}
    />
  )
}

export default ProductVideoPlayer
