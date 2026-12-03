import { useEffect, useState } from 'react'
import logoImage from '../../assets/logo.png'
import ClarityProductHighlights from './ClarityProductHighlights'
import { CLARITY_DELIVERY_PROMISE } from '../../utils/landingPresentation'
import { getOfferTimeLeft } from '../../utils/christmasOffer'
import './LandingClarity.css'

const formatFcfa = (value) => {
  if (value === null || value === undefined || value === '') return '—'
  const amount = Number(value)
  return Number.isFinite(amount) && amount >= 0
    ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(amount)
    : '—'
}

const LineIcon = ({ kind, className = '' }) => {
  const paths = {
    truck: <><path d="M3 6h11v11H3zM14 10h4l3 4v3h-7" /><circle cx="7" cy="18" r="2" /><circle cx="17" cy="18" r="2" /></>,
    payment: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h3" /></>,
    arrow: <><path d="M4 12h15M13 5l7 7-7 7" /></>,
    pin: <><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2" /></>
  }
  return <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[kind]}</svg>
}

// Christmas offer (utils/christmasOffer.js). `offer` is null outside the offer, and every
// element below then renders nothing.
// The saving is shown as an amount, never as a percentage.
const offerSaving = (offer, unit = true) => `−${formatFcfa(offer.saving)}${unit ? '\u00a0FCFA' : ''}`
const twoDigits = (value) => String(value).padStart(2, '0')

const UsualPrice = ({ offer, unit = false }) => (
  <s><span className="clarity-sr">Prix habituel&nbsp;: </span>{formatFcfa(offer.usualPrice)}{unit ? '\u00a0FCFA' : <span className="clarity-sr"> FCFA</span>}</s>
)

// Time left before the offer ends. Renders nothing when there is no time to show.
const OfferTimer = ({ endsAt, placement, visible = true }) => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const left = getOfferTimeLeft(endsAt, now)
  if (!left) return null
  if (placement === 'bar') {
    const text = `${left.days}\u00a0j ${twoDigits(left.hours)}\u00a0h ${twoDigits(left.minutes)}\u00a0min ${twoDigits(left.seconds)}\u00a0s`
    return (
      <div className={`clarity-offer-bar-timer${visible ? ' is-visible' : ''}`} aria-hidden={!visible}>
        Prix de Noël&nbsp;: encore <b>{text}</b>
      </div>
    )
  }
  return (
    <div className="clarity-offer-timer">
      <span>Fin de l’offre dans</span>
      <span className="clarity-offer-cells" role="timer">
        <span><b>{twoDigits(left.days)}</b>j</span>
        <span><b>{twoDigits(left.hours)}</b>h</span>
        <span><b>{twoDigits(left.minutes)}</b>min</span>
        <span><b>{twoDigits(left.seconds)}</b>s</span>
      </span>
    </div>
  )
}

// Ribbon tag on the product gallery.
export const ClarityOfferTag = ({ offer }) => (offer ? (
  <div className="clarity-offer-tag"><span>Noël</span><b>{offerSaving(offer)}</b></div>
) : null)

// Gold bow on top of the price panel, where its ribbon starts: the panel is a wrapped gift box.
const OfferBow = () => (
  <svg className="clarity-offer-bow" viewBox="0 0 48 28" aria-hidden="true">
    <defs>
      <linearGradient id="clarity-offer-gold" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f9e3a0" /><stop offset="1" stopColor="#c9962e" />
      </linearGradient>
    </defs>
    <path d="M24 15L15.5 27.5L20.8 27.5L24 20.5L27.2 27.5L32.5 27.5Z" fill="#c9962e" stroke="#a8791f" strokeWidth=".6" />
    <path d="M24 14C16 1 3 1 3.5 10C4 18 16 17.5 24 14Z" fill="url(#clarity-offer-gold)" stroke="#a8791f" strokeWidth=".8" />
    <path d="M24 14C32 1 45 1 44.5 10C44 18 32 17.5 24 14Z" fill="url(#clarity-offer-gold)" stroke="#a8791f" strokeWidth=".8" />
    <path d="M20.5 13C15.5 6.5 8.5 6.5 8.5 10C8.5 13.5 15 14 20.5 13Z" fill="#a8791f" opacity=".45" />
    <path d="M27.5 13C32.5 6.5 39.5 6.5 39.5 10C39.5 13.5 33 14 27.5 13Z" fill="#a8791f" opacity=".45" />
    <rect x="20" y="9.3" width="8" height="9.4" rx="2.6" fill="#f2c65e" stroke="#a8791f" strokeWidth=".8" />
  </svg>
)

export const ClarityHeader = ({ onHome }) => (
  <header className="clarity-header">
    <div className="clarity-header-inner">
      <button type="button" className="clarity-brand" onClick={onHome} aria-label="Brainnel, accueil">
        <img src={logoImage} alt="" width="32" height="32" />
        <span>brainnel<span className="clarity-brand-dot">.</span></span>
      </button>
      <span className="clarity-location"><LineIcon kind="pin" /> Livraison à Abidjan</span>
    </div>
  </header>
)

export const ClaritySummary = ({ name, price, isBundle = false, highlights, specs, children, offer = null, offerRef }) => {
  return (
    <section className={`clarity-summary${specs ? ' has-specs' : ''}`}>
      {isBundle && <p className="clarity-eyebrow">Le pack complet</p>}
      <h1 className="product-title clarity-title">{name}</h1>
      <ClarityProductHighlights copy={highlights} />
      {offer ? (
        <div className="clarity-offer-panel" ref={offerRef}>
          <OfferBow />
          <div className="clarity-offer-panel-top">
            <div>
              <span className="clarity-offer-label">Prix de Noël</span>
              <div className="clarity-offer-price">
                <strong>{formatFcfa(price)}</strong><span>FCFA</span>
              </div>
            </div>
            <div className="clarity-offer-saving">
              <UsualPrice offer={offer} unit />
              <b>{offerSaving(offer)}</b>
            </div>
          </div>
          <OfferTimer endsAt={offer.endsAt} placement="panel" />
        </div>
      ) : (
        <div className="clarity-price">
          <strong>{formatFcfa(price)}</strong><span>FCFA</span>
        </div>
      )}
      <div className="clarity-promises">
        <p><LineIcon kind="truck" /><span>{CLARITY_DELIVERY_PROMISE}</span></p>
        <p><LineIcon kind="payment" /><span>Payez à la réception <span className="clarity-payment-options">· Cash ou Wave</span></span></p>
      </div>
      {children && <div className="clarity-options">{children}</div>}
      {specs}
    </section>
  )
}

// Model name and spec lines, folded by default so the detail images come up
// sooner.
export const ClaritySpecs = ({ rows, onOpen }) => {
  if (!Array.isArray(rows) || rows.length === 0) return null
  return (
    <details className="clarity-specs" onToggle={(event) => { if (event.currentTarget.open) onOpen?.() }}>
      <summary>
        <span className="clarity-specs-title">Caractéristiques</span>
      </summary>
      <ul className="clarity-specs-list">
        {rows.map((row, index) => (
          <li key={`${index}-${row.label}`} className={row.label ? '' : 'clarity-spec-note'}>
            {row.label && <span className="clarity-spec-label">{row.label}</span>}
            <span className="clarity-spec-value">{row.value}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

// `price` is the already-calculated payable total from the existing handler.
// Do not multiply again for bundles; quantity is an accessible display hint.
// `showOfferTimer` is true once the price panel has scrolled out of view.
export const ClarityPurchaseBar = ({ price, onOrder, quantity = 1, offer = null, showOfferTimer = false }) => {
  return (
    <div className="clarity-purchase-bar">
      {offer && <OfferTimer endsAt={offer.endsAt} placement="bar" visible={showOfferTimer} />}
      <div className="clarity-purchase-row">
        <div className={`clarity-purchase-price${offer ? ' has-offer' : ''}`}>
          {offer && <span className="clarity-offer-was"><UsualPrice offer={offer} /><b>{offerSaving(offer, false)}</b></span>}
          <strong>{formatFcfa(price)} <span>FCFA</span></strong>
          <span>Paiement à la livraison</span>
        </div>
        <button type="button" className="buy-now-btn clarity-order-button" onClick={onOrder} aria-label={`Commander${quantity > 1 ? ` · ${quantity} unités` : ''} · ${formatFcfa(price)} FCFA`}>
          Commander <LineIcon kind="arrow" />
        </button>
      </div>
    </div>
  )
}

export const ClarityAftercare = () => (
  <section className="clarity-aftercare" aria-label="Livraison et paiement">
    <p className="clarity-eyebrow">Bon à savoir</p>
    <h2>Votre commande, simplement.</h2>
    <details>
      <summary>Où et quand livrez-vous ?</summary>
      <p>{CLARITY_DELIVERY_PROMISE}. Le livreur vous appelle avant de passer pour confirmer votre disponibilité et votre adresse.</p>
    </details>
    <details>
      <summary>Quand dois-je payer ?</summary>
      <p>Vous payez à la réception, en cash ou par Wave. Aucun paiement n’est demandé maintenant.</p>
    </details>
    <details>
      <summary>Comment le livreur me retrouve-t-il ?</summary>
      <p>Indiquez votre commune et un repère près de chez vous lors de la commande. Le livreur vous contacte par téléphone avant la livraison.</p>
    </details>
  </section>
)

export const ClarityReviews = ({ reviews }) => {
  const suppliedReviews = Array.isArray(reviews)
    ? reviews.map((review) => ({
      id: review?.id,
      name: review?.name || review?.customer_name,
      text: review?.text || review?.content || review?.comment
    })).filter((review) => typeof review.text === 'string' && review.text.trim())
    : []
  if (!suppliedReviews.length) return null
  return (
    <section className="clarity-reviews" aria-label="Avis clients">
      <h2>Avis clients</h2>
      {suppliedReviews.map((review, index) => (
        <figure key={review.id || `${index}-${review.text}`}>
          <blockquote>{review.text}</blockquote>
          <figcaption>{typeof review.name === 'string' && review.name.trim() ? review.name : 'Client'}</figcaption>
        </figure>
      ))}
    </section>
  )
}
