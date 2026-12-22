import { Navigate, Route, Routes } from 'react-router-dom'
import { Home } from './Home'
import { MorningLook } from './MorningLook'
import { EveningLook } from './EveningLook'
import { SplitScreen } from './Split'
import { HomeTimer } from './Timer'
import { loadHomeFonts } from './fonts'
import './home.css'

loadHomeFonts()

/** The assistant view (0.23): a calm Today, a morning and an evening look, splitting and the countdown. It sits on the
 * same data and actions as the classic screens; every other screen is the classic one. See docs/ASSISTANT_VIEW.md. */
export function HomeApp() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="morning" element={<MorningLook />} />
      <Route path="evening" element={<EveningLook />} />
      <Route path="split/:taskId" element={<SplitScreen />} />
      <Route path="timer/:id" element={<HomeTimer />} />
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
  )
}
