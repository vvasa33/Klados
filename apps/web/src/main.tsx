import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createRoot } from "react-dom/client"
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom"
import { ApiError } from "./api"
import { AgentPage, RunDetail } from "./agents"
import { CallDetail, CallsPage } from "./calls"
import { ContextDetail, ContextExplorer } from "./knowledge"
import { Overview } from "./overview"
import { Landing } from "./landing"
import { IntegrationsPage, McpSetup, ProjectsPage } from "./settings"
import { NewTask, TaskDetail, TaskQueue } from "./tasks"
import { Join, ResetPassword, WorkspaceShell } from "./workspace"
import "./styles.css"

document.documentElement.dataset.theme = localStorage.getItem("klados-theme") ??
  (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")

const cache = new QueryClient({ defaultOptions: { queries: {
  staleTime: 15000,
  retry: (count, error) => count < 1 && (!(error instanceof ApiError) || error.status >= 500),
} } })

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={cache}><BrowserRouter><Routes>
    <Route index element={<Landing />} />
    <Route element={<WorkspaceShell />}>
      <Route path="overview" element={<Overview />} />
      <Route path="calls" element={<CallsPage />} />
      <Route path="calls/:callId" element={<CallDetail />} />
      <Route path="tasks" element={<TaskQueue />} />
      <Route path="tasks/new" element={<NewTask />} />
      <Route path="tasks/:taskId" element={<TaskDetail />} />
      <Route path="context" element={<ContextExplorer />} />
      <Route path="context/:contextId" element={<ContextDetail />} />
      <Route path="agents" element={<AgentPage />} />
      <Route path="agents/runs/:runId" element={<RunDetail />} />
      <Route path="projects" element={<ProjectsPage />} />
      <Route path="integrations" element={<IntegrationsPage />} />
      <Route path="mcp-setup" element={<McpSetup />} />
      <Route path="join" element={<Join />} />
      <Route path="reset-password" element={<ResetPassword />} />
      <Route path="*" element={<Navigate replace to="/overview" />} />
    </Route>
  </Routes></BrowserRouter></QueryClientProvider>,
)
