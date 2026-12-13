import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import ProductVideoPlayer from './ProductVideoPlayer'
import { videoAspectRatio } from '../utils/productVideo.js'
import './AddonVideoDialog.css'

// The add-on's video over the checkout page (checkout offer, contract sections 10 and 12). The
// customer opens it from the add-on's picture or from "Voir la vidéo"; the <video> is only
// mounted then, so nothing of it is downloaded before, and the tap lets it start with sound.

const FOCUSABLE = 'button:not([disabled]), video[controls]'

const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
)

// Open and close, with the history entry: hooks/useAddonVideoDialog.js.
// action: { label, onClick } — one button under the video (e.g. "+ Ajouter"), or nothing.
const AddonVideoDialog = ({ video, name, action, onClose, onPlay, onEnd }) => {
  const dialogRef = useRef(null)
  const closeButtonRef = useRef(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus({ preventScroll: true })
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCloseRef.current?.()
        return
      }
      if (event.key !== 'Tab') return
      // Keep Tab inside the dialog.
      const items = Array.from(dialogRef.current?.querySelectorAll(FOCUSABLE) || [])
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [])

  if (!video || typeof document === 'undefined') return null
  const label = name ? `Vidéo : ${name}` : 'Vidéo'
  return createPortal(
    <div ref={dialogRef} className="av-overlay" role="dialog" aria-modal="true" aria-label={label} onClick={onClose}>
      <div className="av-inner" style={{ '--av-ratio': videoAspectRatio(video) }} onClick={(event) => event.stopPropagation()}>
        <button ref={closeButtonRef} type="button" className="av-close" onClick={onClose}>Fermer <CloseIcon /></button>
        <div className="av-box">
          <ProductVideoPlayer video={video} label={label} onPlay={onPlay} onEnd={onEnd} />
        </div>
        {action && (
          <button type="button" className="av-action" onClick={action.onClick}>{action.label}</button>
        )}
      </div>
    </div>,
    document.body
  )
}

export default AddonVideoDialog
