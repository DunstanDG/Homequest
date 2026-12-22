import { Navigate, Route, Routes } from 'react-router-dom'
import { Home } from './Home'
import { MorningLook } from './MorningLook'
import { EveningLook } from './EveningLook'
import { SplitScreen } from './Split'
import { HomeTimer } from './Timer'
import { AheadMonth, AheadWeek, MakeTime } from './Ahead'
import { ChildPage, FamilyHub } from './Family'
import { CatchUp } from './CatchUp'
import { Bits } from './Bits'
import { Alerts, Journey } from './Journey'
import { KidFamily, KidHome, KidHomework, KidLook } from './Kid'
import { KidPlay, KidShop } from './Play'
import { useMe } from '@/app/context'
import { loadHomeFonts } from './fonts'
import './home.css'

loadHomeFonts()

/** The assistant view (0.23): a calm Today, a morning and an evening look, splitting and the countdown. It sits on the
 * same data and actions as the classic screens; every other screen is the classic one. See docs/ASSISTANT_VIEW.md. */
export function HomeApp() {
  if (useMe()?.role === 'child')
    return (
      <Routes>
        <Route index element={<KidHome />} />
        <Route path="morning" element={<KidLook part="morning" />} />
        <Route path="evening" element={<KidLook part="evening" />} />
        <Route path="homework" element={<KidHomework />} />
        <Route path="bits/:taskId" element={<Bits />} />
        <Route path="play" element={<KidPlay />} />
        <Route path="shop" element={<KidShop />} />
        <Route path="family" element={<KidFamily />} />
        <Route path="catchup" element={<CatchUp />} />
        <Route path="journey" element={<Journey />} />
        <Route path="split/:taskId" element={<SplitScreen />} />
        <Route path="timer/:id" element={<HomeTimer />} />
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
    )
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="morning" element={<MorningLook />} />
      <Route path="evening" element={<EveningLook />} />
      <Route path="ahead" element={<AheadWeek />} />
      <Route path="month" element={<AheadMonth />} />
      <Route path="make" element={<MakeTime />} />
      <Route path="family" element={<FamilyHub />} />
      <Route path="child/:id" element={<ChildPage />} />
      <Route path="catchup" element={<CatchUp />} />
      <Route path="journey" element={<Journey />} />
      <Route path="alerts" element={<Alerts />} />
      <Route path="bits/:taskId" element={<Bits />} />
      <Route path="split/:taskId" element={<SplitScreen />} />
      <Route path="timer/:id" element={<HomeTimer />} />
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
  )
}
