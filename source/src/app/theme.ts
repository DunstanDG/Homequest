/**
 * The new look on every screen (0.24): puts `nl` (and `nl-kid`, `nl-dark`) on <html>, which newlook.css styles. Classic
 * gets no classes. The /home pages colour themselves with the same palettes (screens/home/parts.tsx).
 */
import { useLayoutEffect } from 'react'
import { phaseOf } from '@/family/home/look'
import { useNow } from './context'
import { useNightMode } from './night'
import { isUnder } from './nav'

/** The games keep a dark ground all day: their bright subject colours are made for it. */
const DARK_ALWAYS = ['/play', '/spelling/play']

export const isDarkNow = (now: number, night: boolean, pathname = ''): boolean => night || phaseOf(now) === 'evening' || DARK_ALWAYS.some((p) => isUnder(pathname, p))

export const groundOf = (dark: boolean, kid: boolean): string => (dark ? '#27142c' : kid ? '#fff0cf' : '#fcede1')

export function useNewLook(on: boolean, kid: boolean, pathname: string): void {
  const now = useNow(60_000)
  const { night } = useNightMode(now)
  const dark = isDarkNow(now, night, pathname)
  useLayoutEffect(() => {
    if (on) void import('@/screens/home/fonts').then((m) => m.loadHomeFonts()).catch(() => {})
  }, [on])
  useLayoutEffect(() => {
    const c = document.documentElement.classList
    c.toggle('nl', on)
    c.toggle('nl-kid', on && kid)
    c.toggle('nl-dark', on && dark)
    // The status bar sits on the page's own colour. Night mode sets the classic one (night.ts).
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', on ? groundOf(dark, kid) : night ? '#070605' : '#141a3a')
  }, [on, kid, dark, night])
}
