import { Spinner } from "glisse"
import { lazy, Suspense } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter, Route, Routes } from "react-router-dom"
import { initialTheme, SiteBackdrop } from "./backdrop"
import { Landing } from "./landing"
import "./styles.css"

document.documentElement.dataset.theme = initialTheme()

const WorkspaceRoutes = lazy(() => import("./workspace-routes"))

createRoot(document.getElementById("root")!).render(
  <BrowserRouter><Routes>
    <Route index element={<Landing />} />
    <Route path="*" element={<SiteBackdrop><Suspense fallback={<main className="auth" role="status"><Spinner aria-hidden="true" /> Loading…</main>}>
      <WorkspaceRoutes />
    </Suspense></SiteBackdrop>} />
  </Routes></BrowserRouter>,
)
