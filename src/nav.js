import { createContext, useContext } from 'react'

/**
 * Navigation between pages: go(page, intent?) opens a page; the intent
 * (e.g. { clientId }, { staffId }, { q }) tells it what to show first.
 */
export const NavContext = createContext({ go: () => {}, can: {} })
export const useNav = () => useContext(NavContext)
