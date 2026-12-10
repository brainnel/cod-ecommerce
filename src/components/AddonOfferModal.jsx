import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ProductVideoPlayer, { PlayIcon } from './ProductVideoPlayer'
import { normalizeProductVideo, videoAspectRatio } from '../utils/productVideo.js'
import './AddonOfferModal.css'

// Add-on offer popup (加购迭代, `addon` arm): the 10 designs of output/addon-offer/index.html, one
// per `.ao-dN` class on the overlay. Mounted when opened. It never blocks an order: every way out
// goes on to the checkout, with the add-on (onAccept) or without it (onDecline(method), method
// 'button' for the popup's own "no" and 'close' for X, overlay, Escape and the browser's Back).
//
// When the add-on has a video (contract section 10) its picture carries a play badge and opens a
// small player over the popup. The player is not an answer: closing it (its button, a tap
// outside, Escape, Back) leaves the popup as it was, and the countdown of design 5 goes on.
const DESIGN_COUNT = 10
const COUNTDOWN_SECONDS = 120
const TRUST = ['Livré dans le même colis', 'Vous payez à la livraison']
// The popup's own history entry, so that Back closes the popup instead of leaving the page.
const HISTORY_FLAG = 'coAddonPopup'
// The video player's entry on top of it, so that Back closes the player first.
const PLAYER_HISTORY_FLAG = 'coAddonVideo'
// How long the popup waits for that entry to be left after the player was closed. Normally a few
// milliseconds; past this the popup answers again, so a browser that never reports it cannot
// keep the customer from ordering.
const PLAYER_BACK_WAIT_MS = 1000
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])'
// Designs whose add-on picture is too small for the "Voir la vidéo" caption (in 2, 3 and 9 it
// also sits inside a control): they show the text button next to it.
const TEXT_BUTTON_DESIGNS = [2, 3, 7, 9]

const formatFcfa = (value) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value)
const amount = (value) => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : 0
}

const CheckIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
)
const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
)

// A picture that failed to load, or that the offer does not have, is left out.
const Pic = ({ src, className = 'ao-pic', onError, style }) => (
  src ? <img className={className || undefined} src={src} alt="" decoding="async" onError={onError} style={style} /> : null
)
// The add-on's picture. With a video it carries a play badge and opens the player: as a button
// of its own, or, inside the control of designs 2, 3 and 9 (where a button cannot be), as a tap
// target that keeps the tap from the control; those designs have the text button as well.
const AddonPic = ({ src, className = 'ao-pic', onError, style, onVideo, label, inControl = false, caption = false }) => {
  if (!src) return null
  if (!onVideo) return <Pic src={src} className={className} onError={onError} style={style} />
  const content = (
    <>
      <Pic src={src} className={className} onError={onError} />
      <span className="ao-play" aria-hidden="true"><PlayIcon size={15} /></span>
      {caption && <span className="ao-vid-hint" aria-hidden="true">Voir la vidéo</span>}
    </>
  )
  const wrapperClass = `ao-vid${caption ? ' has-hint' : ''}`
  return inControl
    ? <span className={wrapperClass} style={style} onClick={onVideo}>{content}</span>
    : <button type="button" className={wrapperClass} style={style} aria-label={label} onClick={onVideo}>{content}</button>
}
const Trust = ({ items }) => (
  <ul className="ao-trust">{items.map((text) => <li key={text}><CheckIcon />{text}</li>)}</ul>
)
const YesNo = ({ yes, yesAmount, no = 'Non merci, continuer', onYes, onNo }) => (
  <div className="ao-actions">
    <button type="button" className="ao-btn" onClick={onYes}>{yes} <span className="ao-amt">{yesAmount}</span></button>
    <button type="button" className="ao-no" onClick={onNo}>{no}</button>
  </div>
)

const AddonOfferModal = ({ design, host, addon, onAccept, onDecline, onVideoEvent }) => {
  // Designs 2, 3 and 9 choose with a control that starts on "not added".
  const [on, setOn] = useState(false)
  const [left, setLeft] = useState(COUNTDOWN_SECONDS)
  const [failed, setFailed] = useState({ host: false, addon: false })
  const [playerOpen, setPlayerOpen] = useState(false)
  const sheetRef = useRef(null)
  const optionRefs = useRef({})
  const doneRef = useRef(false)
  const historyEntryRef = useRef(false)
  const playerRef = useRef(null)
  const playerOpenRef = useRef(false)
  const playerEntryRef = useRef(false)
  const playerClosedAtRef = useRef(0)
  const playerOpenerRef = useRef(null)
  const callbacksRef = useRef({ onAccept, onDecline, onVideoEvent })
  useEffect(() => { callbacksRef.current = { onAccept, onDecline, onVideoEvent } }, [onAccept, onDecline, onVideoEvent])
  const video = useMemo(() => normalizeProductVideo(addon?.video), [addon?.video])

  const hostImage = host?.image && !failed.host ? host.image : null
  const addonImage = addon?.image && !failed.addon ? addon.image : null
  const failHost = () => setFailed((current) => ({ ...current, host: true }))
  const failAddon = () => setFailed((current) => ({ ...current, addon: true }))

  // Unknown design → 1. Designs made of the picture fall back to 1 without it (6 shows both).
  const requested = Number.isInteger(design) && design >= 1 && design <= DESIGN_COUNT ? design : 1
  const needsPictures = (requested === 6 && !(hostImage && addonImage)) || ((requested === 8 || requested === 10) && !addonImage)
  const shown = needsPictures ? 1 : requested
  const over = shown === 5 && left <= 0

  const price = amount(addon?.price)
  const list = amount(addon?.list_price)
  const hostTotal = amount(host?.price) * (Number.isInteger(host?.quantity) && host.quantity > 0 ? host.quantity : 1)
  // No struck price, saving or percent unless the add-on is cheaper than its normal price.
  const save = Math.max(0, list - price)
  const pct = list > 0 ? Math.round((1 - price / list) * 100) : 0
  const both = hostTotal + price
  const apart = hostTotal + list
  const name = addon?.name_fr || ''
  const plus = `+${formatFcfa(price)} F`

  // True for the instant between the player's close and its history entry being left.
  const playerEntryPending = useCallback(() => (
    playerEntryRef.current && Date.now() - playerClosedAtRef.current < PLAYER_BACK_WAIT_MS
  ), [])

  // One answer per popup. The detail tells the page whether the popup's history entry is still
  // on top (every way out but Back): the page then replaces it instead of adding one.
  // No answer can come while the video player is open or its history entry is being left.
  const finish = useCallback((accepted, method) => {
    if (doneRef.current || playerOpenRef.current || playerEntryPending()) return
    doneRef.current = true
    let replaceHistory = false
    try {
      replaceHistory = historyEntryRef.current && window.history.state?.[HISTORY_FLAG] === true
    } catch {
      // No history access: the page navigates as usual.
    }
    if (accepted) callbacksRef.current.onAccept?.({ replaceHistory })
    else callbacksRef.current.onDecline?.(method, { replaceHistory })
  }, [playerEntryPending])

  const accept = () => { if (!over) finish(true) }
  const decline = () => finish(false, 'button')
  const close = () => finish(false, 'close')
  const go = () => (on ? accept() : decline())
  const toggle = () => setOn((current) => !current)

  // The add-on's video: the tap on the picture (or on the text button) opens the player, which
  // takes a history entry of its own. The tap never reaches a control the picture sits in.
  const openPlayer = (event) => {
    event?.stopPropagation?.()
    if (!video || doneRef.current || playerOpenRef.current || playerEntryPending()) return
    playerOpenerRef.current = event?.currentTarget || null
    playerOpenRef.current = true
    setPlayerOpen(true)
    // An entry that is still there (it was never left) serves again.
    if (playerEntryRef.current) return
    try {
      window.history.pushState({ ...window.history.state, [PLAYER_HISTORY_FLAG]: true }, '')
      playerEntryRef.current = true
    } catch {
      playerEntryRef.current = false
    }
  }
  // Its own button, a tap outside and Escape. The player's history entry goes with it; the
  // popstate that follows belongs to the player, not to the popup.
  const closePlayer = useCallback(() => {
    if (!playerOpenRef.current) return
    playerOpenRef.current = false
    setPlayerOpen(false)
    if (!playerEntryRef.current) return
    // Only ever leave the player's own entry.
    if (window.history.state?.[PLAYER_HISTORY_FLAG] !== true) {
      playerEntryRef.current = false
      return
    }
    playerClosedAtRef.current = Date.now()
    try {
      window.history.back()
    } catch {
      playerEntryRef.current = false
    }
  }, [])

  useEffect(() => {
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    sheetRef.current?.focus({ preventScroll: true })
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (playerOpenRef.current) closePlayer()
        else finish(false, 'close')
        return
      }
      if (event.key !== 'Tab') return
      // Keep Tab inside the dialog, or inside the video player while it is open.
      const scope = playerOpenRef.current ? playerRef.current : sheetRef.current
      const items = Array.from(scope?.querySelectorAll(FOCUSABLE) || [])
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || !scope.contains(active) || active === scope)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !scope.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus({ preventScroll: true })
    }
  }, [finish, closePlayer])

  // The player takes the focus while it is open and gives it back to the popup afterwards.
  useEffect(() => {
    if (playerOpen) {
      playerRef.current?.querySelector('.ao-player-close')?.focus({ preventScroll: true })
    } else if (playerOpenerRef.current) {
      const opener = playerOpenerRef.current
      playerOpenerRef.current = null
      if (typeof opener.focus === 'function') opener.focus({ preventScroll: true })
      if (!sheetRef.current?.contains(document.activeElement)) sheetRef.current?.focus({ preventScroll: true })
    }
  }, [playerOpen])

  // Browser Back = close: the popup takes one history entry (same URL) and answers when it is left.
  useEffect(() => {
    try {
      if (window.history.state?.[HISTORY_FLAG] !== true) {
        window.history.pushState({ ...window.history.state, [HISTORY_FLAG]: true }, '')
      }
      historyEntryRef.current = true
    } catch {
      historyEntryRef.current = false
    }
    const handlePopState = () => {
      if (playerEntryRef.current) {
        // The player's entry was left (Back, or the player's own close): the popup stays.
        playerEntryRef.current = false
        playerOpenRef.current = false
        setPlayerOpen(false)
        return
      }
      historyEntryRef.current = false
      finish(false, 'close')
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [finish])

  // Design 5: a real countdown from a fixed end time; at 0 the offer is over.
  useEffect(() => {
    if (shown !== 5) return undefined
    const endsAt = Date.now() + COUNTDOWN_SECONDS * 1000
    const timer = window.setInterval(() => {
      const next = Math.max(0, Math.round((endsAt - Date.now()) / 1000))
      setLeft(next)
      if (next <= 0) window.clearInterval(timer)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [shown])

  // Design 2: arrow keys move the choice between the two options (radio group pattern).
  const pick = (value, { focus = false } = {}) => {
    setOn(value)
    if (focus) optionRefs.current[value ? 'plus' : 'plain']?.focus()
  }
  const handleOptionKeyDown = (event) => {
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return
    event.preventDefault()
    pick(!on, { focus: true })
  }

  const was = (unit = 'FCFA') => (save > 0 ? <s className="ao-was">{formatFcfa(list)} {unit}</s> : null)
  // With a video: what the add-on picture needs to open it, and the text button for the designs
  // whose picture is small or missing.
  const picVideo = video ? { onVideo: openPlayer, label: `Voir la vidéo : ${name}` } : {}
  const videoButton = video && (!addonImage || TEXT_BUTTON_DESIGNS.includes(shown)) ? (
    <div className="ao-vid-row">
      <button type="button" className="ao-vid-link" onClick={openPlayer}><PlayIcon size={12} />Voir la vidéo</button>
    </div>
  ) : null
  const card = (
    <div className="ao-card">
      <AddonPic src={addonImage} onError={failAddon} caption {...picVideo} />
      <div className="ao-card-body">
        <div className="ao-name">{name}</div>
        <div className="ao-prices"><span className="ao-now">+{formatFcfa(price)} <small>FCFA</small></span>{was()}</div>
        {save > 0 && <span className="ao-save">Vous économisez {formatFcfa(save)} F</span>}
        {videoButton}
      </div>
    </div>
  )
  // A lone picture in the "two articles" option stays centred.
  const lonePicture = hostImage && addonImage ? undefined : { transform: 'translateX(-50%)' }

  const designs = {
    1: () => (
      <>
        <h3 className="ao-title" id="ao-title">Un article de plus dans votre colis ?</h3>
        <p className="ao-sub">Offre réservée à cette commande</p>
        {card}
        <Trust items={TRUST} />
        <YesNo yes="Oui, je l'ajoute" yesAmount={plus} onYes={accept} onNo={decline} />
      </>
    ),
    2: () => (
      <>
        <h3 className="ao-title" id="ao-title">Choisissez votre colis</h3>
        <p className="ao-sub">Une seule livraison, payée à la réception</p>
        <div className="ao-pair" role="radiogroup" aria-label="Votre colis">
          <button
            type="button"
            ref={(node) => { optionRefs.current.plain = node }}
            className={`ao-opt${on ? '' : ' is-selected'}`}
            role="radio"
            aria-checked={!on}
            tabIndex={on ? -1 : 0}
            onClick={() => pick(false)}
            onKeyDown={handleOptionKeyDown}
          >
            <span className="ao-opt-tag">Ma commande</span>
            <span className="ao-opt-pics"><Pic src={hostImage} className="" onError={failHost} /></span>
            <span className="ao-opt-count">1 article</span>
            <span className="ao-opt-total">{formatFcfa(hostTotal)}<small>FCFA</small></span>
            <span className="ao-opt-note">{'\u00a0'}</span>
            <span className="ao-opt-check"><CheckIcon /></span>
          </button>
          <button
            type="button"
            ref={(node) => { optionRefs.current.plus = node }}
            className={`ao-opt plus${on ? ' is-selected' : ''}`}
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => pick(true)}
            onKeyDown={handleOptionKeyDown}
          >
            <span className="ao-opt-tag">Avec le 2ᵉ article</span>
            <span className="ao-opt-pics">
              <Pic src={hostImage} className="" onError={failHost} style={lonePicture} />
              <AddonPic src={addonImage} className="" onError={failAddon} style={lonePicture} inControl {...picVideo} />
            </span>
            <span className="ao-opt-count">2 articles</span>
            <span className="ao-opt-total">{formatFcfa(both)}<small>FCFA</small></span>
            <span className="ao-opt-note">
              {save > 0 ? <><s>{formatFcfa(apart)}</s> <b>−{formatFcfa(save)} F</b></> : plus}
            </span>
            <span className="ao-opt-check"><CheckIcon /></span>
          </button>
        </div>
        <p className="ao-pair-note">2ᵉ article : {name}</p>
        {videoButton}
        <div className="ao-actions">
          <button type="button" className="ao-btn" onClick={go}>Continuer <span className="ao-amt">{formatFcfa(on ? both : hostTotal)} F</span></button>
        </div>
      </>
    ),
    3: () => (
      <>
        <h3 className="ao-title" id="ao-title">Votre commande</h3>
        <div className="ao-line">
          <Pic src={hostImage} onError={failHost} />
          <span className="ao-name">{host?.name}</span>
          <span className="ao-line-amt">{formatFcfa(hostTotal)} F</span>
        </div>
        <button type="button" className={`ao-bump${on ? ' is-selected' : ''}`} role="checkbox" aria-checked={on} onClick={toggle}>
          <span className="ao-box"><CheckIcon /></span>
          <AddonPic src={addonImage} onError={failAddon} inControl {...picVideo} />
          <span className="ao-bump-body">
            <span className="ao-bump-lead">{on ? 'Ajouté à votre colis' : 'Ajouter à mon colis'}</span>
            <span className="ao-name">{name}</span>
            <span className="ao-bump-prices"><span className="ao-now">+{formatFcfa(price)} <small>F</small></span>{was('F')}</span>
          </span>
        </button>
        {videoButton}
        <div className="ao-total">
          <span>Total à payer à la livraison</span>
          <strong aria-live="polite">{formatFcfa(on ? both : hostTotal)} FCFA</strong>
        </div>
        <div className="ao-actions"><button type="button" className="ao-btn" onClick={go}>Continuer</button></div>
      </>
    ),
    4: () => (
      <>
        <div className="ao-big">
          {addonImage && (
            <div className="ao-stick">
              <AddonPic src={addonImage} onError={failAddon} caption {...picVideo} />
              {pct > 0 && <span className="ao-pct">−{pct}%</span>}
            </div>
          )}
          <div>
            {save > 0 && <s className="ao-big-was">{formatFcfa(list)} FCFA</s>}
            <div className="ao-big-now" id="ao-title">{formatFcfa(price)}<small>FCFA</small></div>
          </div>
        </div>
        <p className="ao-big-for">pour ajouter <b>{name}</b> à votre colis</p>
        {videoButton}
        <p className="ao-econ">
          {save > 0
            ? `${formatFcfa(save)} FCFA d'économie, seulement avec votre commande d'aujourd'hui`
            : "Seulement avec votre commande d'aujourd'hui"}
        </p>
        <YesNo yes="Oui, je l'ajoute" yesAmount={plus} onYes={accept} onNo={decline} />
      </>
    ),
    5: () => (
      <>
        <div className="ao-clock">
          <div className="ao-clock-row">
            <span className="ao-clock-label" id="ao-title">{over ? 'Offre terminée' : 'Offre réservée pendant'}</span>
            <span className="ao-clock-time" aria-hidden="true">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
          </div>
          <div className="ao-bar"><i style={{ transform: `scaleX(${(left / COUNTDOWN_SECONDS).toFixed(3)})` }} /></div>
        </div>
        {card}
        <Trust items={TRUST} />
        {over
          ? <div className="ao-actions"><button type="button" className="ao-btn" onClick={decline}>Continuer ma commande</button></div>
          : <YesNo yes="Oui, je l'ajoute" yesAmount={plus} onYes={accept} onNo={decline} />}
      </>
    ),
    6: () => (
      <>
        <h3 className="ao-title" id="ao-title">Les deux dans le même colis</h3>
        <p className="ao-sub">Une seule livraison, vous payez à la réception</p>
        <div className="ao-duo">
          <div className="ao-duo-item">
            <Pic src={hostImage} onError={failHost} />
            <span className="ao-name">{host?.name}</span>
            <span className="ao-duo-price">{formatFcfa(hostTotal)} F</span>
          </div>
          <span className="ao-plus" aria-hidden="true">+</span>
          <div className="ao-duo-item is-addon">
            <AddonPic src={addonImage} onError={failAddon} caption {...picVideo} />
            <span className="ao-name">{name}</span>
            <span className="ao-duo-price">{formatFcfa(price)} F{save > 0 && <s>{formatFcfa(list)}</s>}</span>
          </div>
        </div>
        <div className="ao-sum">
          <span>Les 2 articles</span>
          <span>{save > 0 && <s>{formatFcfa(apart)}</s>}<strong>{formatFcfa(both)} FCFA</strong></span>
        </div>
        <div className="ao-actions">
          <button type="button" className="ao-btn" onClick={accept}>Je prends les deux <span className="ao-amt">{formatFcfa(both)} F</span></button>
          <button type="button" className="ao-btn alt" onClick={decline}>Seulement ma commande · {formatFcfa(hostTotal)} F</button>
        </div>
      </>
    ),
    7: () => (
      <>
        <h3 className="ao-title" id="ao-title">Vous avez un bon avec cette commande</h3>
        <p className="ao-sub">À utiliser maintenant</p>
        <div className="ao-ticket">
          <div className="ao-ticket-main">
            <AddonPic src={addonImage} onError={failAddon} {...picVideo} />
            <div className="ao-ticket-text">
              <span className="ao-ticket-lead">Un 2ᵉ article pour</span>
              <span className="ao-ticket-price">{formatFcfa(price)}<small>FCFA</small></span>
              {save > 0 && <span className="ao-ticket-was">au lieu de {formatFcfa(list)} FCFA</span>}
            </div>
          </div>
          <div className="ao-stub">
            {save > 0 ? <><b>−{formatFcfa(save)}</b><span>FCFA</span></> : <><b>Bon</b><span>du jour</span></>}
          </div>
        </div>
        <p className="ao-ticket-name"><b>{name}</b></p>
        {videoButton}
        <p className="ao-valid">Valable uniquement avec cette commande, livré dans le même colis.</p>
        <YesNo yes="Utiliser mon bon" yesAmount={plus} onYes={accept} onNo={decline} />
      </>
    ),
    8: () => (
      <>
        <div className="ao-hero">
          <AddonPic src={addonImage} className="" onError={failAddon} caption {...picVideo} />
          <span className="ao-hero-tag" id="ao-title">À ajouter à votre colis</span>
        </div>
        <div className="ao-info">
          <div className="ao-name">{name}</div>
          <div className="ao-prices">
            <span className="ao-now">+{formatFcfa(price)} <small>FCFA</small></span>
            {was()}
            {save > 0 && <span className="ao-save">−{formatFcfa(save)} FCFA</span>}
          </div>
        </div>
        <div className="ao-actions">
          <button type="button" className="ao-no" onClick={decline}>Non merci</button>
          <button type="button" className="ao-btn" onClick={accept}>Oui, l'ajouter</button>
        </div>
      </>
    ),
    9: () => (
      <>
        <p className="ao-lead" id="ao-title">Avant de continuer</p>
        <button type="button" className={`ao-switch-row${on ? ' is-selected' : ''}`} role="switch" aria-checked={on} onClick={toggle}>
          <AddonPic src={addonImage} onError={failAddon} inControl {...picVideo} />
          <span className="ao-switch-body">
            <span className="ao-name">Ajouter : {name}</span>
            <span className="ao-switch-prices"><span className="ao-now">+{formatFcfa(price)} <small>F</small></span>{was('F')}</span>
          </span>
          <span className="ao-switch" aria-hidden="true" />
        </button>
        {videoButton}
        <div className="ao-actions">
          <button type="button" className="ao-btn" onClick={go}>Continuer <span className="ao-amt">{formatFcfa(on ? both : hostTotal)} F</span></button>
        </div>
      </>
    ),
    10: () => (
      <>
        {/* Decoration only, unless the picture opens the video. */}
        <div className="ao-wrap" aria-hidden={video ? undefined : 'true'}>
          <div className="ao-gift">
            <AddonPic src={addonImage} className="ao-gift-pic" onError={failAddon} caption {...picVideo} />
            <span className="ao-gift-box" />
            <span className="ao-gift-lid" />
          </div>
        </div>
        <h3 className="ao-title" id="ao-title">Une surprise pour votre commande</h3>
        <div className="ao-name">{name}</div>
        <div className="ao-prices"><span className="ao-now">+{formatFcfa(price)} <small>FCFA</small></span>{was()}</div>
        <YesNo yes="Oui, je la veux" yesAmount={plus} onYes={accept} onNo={decline} />
        <Trust items={['Même colis', 'Paiement à la livraison']} />
      </>
    )
  }

  return (
    <div className={`ao-overlay ao-d${shown}${over ? ' is-over' : ''}`} data-design={shown} onClick={close}>
      <div
        ref={sheetRef}
        className="ao-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ao-title"
        tabIndex={-1}
        style={{ outline: 'none' }}
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="ao-close" aria-label="Fermer" onClick={close}><CloseIcon /></button>
        {designs[shown]()}
      </div>
      {playerOpen && video && (
        <div
          ref={playerRef}
          className="ao-player"
          role="dialog"
          aria-modal="true"
          aria-label={`Vidéo : ${name}`}
          onClick={(event) => { event.stopPropagation(); closePlayer() }}
        >
          <div className="ao-player-inner" style={{ '--ao-vr': videoAspectRatio(video) }} onClick={(event) => event.stopPropagation()}>
            <button type="button" className="ao-player-close" onClick={closePlayer}>Fermer <CloseIcon /></button>
            <div className="ao-player-box">
              <ProductVideoPlayer
                video={video}
                label={`Vidéo : ${name}`}
                onPlay={() => callbacksRef.current.onVideoEvent?.('product_video_play')}
                onEnd={() => callbacksRef.current.onVideoEvent?.('product_video_end')}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default AddonOfferModal
