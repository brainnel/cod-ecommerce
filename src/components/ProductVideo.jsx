import { useState } from 'react'
import ProductVideoPlayer, { PlayIcon } from './ProductVideoPlayer'
import { formatVideoDuration, videoAspectRatio } from '../utils/productVideo.js'
import './ProductVideo.css'

// The product's video on its landing page (contract section 10). Until the customer taps it,
// this is a lazy poster picture with a play button in a frame of the video's shape: no <video>
// element and no request for the video. The tap puts the video in the same frame and starts it
// with sound. `video` is a normalized one (utils/productVideo.js).
const ProductVideo = ({ video, onPlay, onEnd }) => {
  const [started, setStarted] = useState(false)
  const [posterFailed, setPosterFailed] = useState(false)
  if (!video?.url) return null
  const duration = formatVideoDuration(video.duration_ms)

  return (
    <section className="product-video" aria-label="Vidéo du produit">
      <h2 className="product-video-title">Le produit en vidéo</h2>
      <div className="product-video-stage">
        <div className="product-video-frame" style={{ '--pv-ratio': videoAspectRatio(video) }}>
          {started ? (
            <ProductVideoPlayer video={video} label="Vidéo du produit" onPlay={onPlay} onEnd={onEnd} />
          ) : (
            <button type="button" className="product-video-poster" aria-label="Lire la vidéo du produit" onClick={() => setStarted(true)}>
              {video.poster && !posterFailed && (
                <img
                  src={video.poster}
                  alt=""
                  width={video.width || undefined}
                  height={video.height || undefined}
                  loading="lazy"
                  decoding="async"
                  fetchPriority="low"
                  onError={() => setPosterFailed(true)}
                />
              )}
              <span className="product-video-play" aria-hidden="true"><PlayIcon size={30} /></span>
              <span className="product-video-hint" aria-hidden="true">Voir la vidéo{duration ? ` · ${duration}` : ''}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

export default ProductVideo
