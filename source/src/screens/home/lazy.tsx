import { lazy } from 'react'
import { load, route } from '@/screens/learn/lazy'

/** The new look (/home/*), loaded only on phones that use it. */
export const HomeRoutes = route(lazy(load(() => import('./HomeApp').then((m) => ({ default: m.HomeApp })))))
