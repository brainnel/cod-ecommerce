import { useCallback, useEffect, useRef, useState } from 'react'

// Open and close of the add-on's video on the checkout page (components/AddonVideoDialog.jsx).

// The dialog's own history entry, so that Back closes the video instead of leaving the checkout.
const HISTORY_FLAG = 'coCheckoutVideo'
// How long a new tap is ignored while the Back of the last close is on its way. Normally a few
// milliseconds; past this the dialog opens again whatever the browser reported.
const BACK_WAIT_MS = 1000
// Open and close of the dialog, with its history entry. `open` is the tap handler of the
// picture and of the text button; `close` serves the dialog's button, a tap outside and Escape.
export const useAddonVideoDialog = () => {
  const [isOpen, setIsOpen] = useState(false)
  const openRef = useRef(false)
  const entryRef = useRef(false)
  const backPendingRef = useRef(false)
  const closedAtRef = useRef(0)
  const openerRef = useRef(null)

  const open = useCallback((event) => {
    event?.stopPropagation?.()
    if (openRef.current) return
    if (backPendingRef.current && Date.now() - closedAtRef.current < BACK_WAIT_MS) return
    backPendingRef.current = false
    openerRef.current = event?.currentTarget || null
    openRef.current = true
    setIsOpen(true)
    try {
      // An entry that is still on top (it was never left) serves again.
      if (window.history.state?.[HISTORY_FLAG] !== true) {
        window.history.pushState({ ...window.history.state, [HISTORY_FLAG]: true }, '')
      }
      entryRef.current = true
    } catch {
      entryRef.current = false
    }
  }, [])

  // `viaBack`: the entry was already left by the browser's Back.
  const finish = useCallback((viaBack) => {
    if (!openRef.current) return
    openRef.current = false
    setIsOpen(false)
    const opener = openerRef.current
    openerRef.current = null
    try {
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    } catch {
      // Focus stays where the browser put it.
    }
    const hadEntry = entryRef.current
    entryRef.current = false
    if (viaBack || !hadEntry) return
    try {
      // Only ever leave the dialog's own entry.
      if (window.history.state?.[HISTORY_FLAG] !== true) return
      backPendingRef.current = true
      closedAtRef.current = Date.now()
      window.history.back()
    } catch {
      backPendingRef.current = false
    }
  }, [])

  const close = useCallback(() => finish(false), [finish])

  useEffect(() => {
    const handlePopState = () => {
      // The Back of the dialog's own close.
      if (backPendingRef.current) {
        backPendingRef.current = false
        return
      }
      finish(true)
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [finish])

  return { isOpen, open, close }
}
