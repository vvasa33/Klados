import { ForbiddenException } from "@nestjs/common"
import type { Principal } from "../auth/auth.guard"
import type { RunCapability } from "../auth/run-token"

export function requireCapability(principal: Principal, capability: RunCapability) {
  if (!principal.run) return
  if (!principal.run.capabilities.includes(capability)) {
    throw new ForbiddenException(`Capability ${capability} is required`)
  }
}

export function enforceRunScope(principal: Principal, organizationId: string, projectId?: string) {
  if (!principal.run) return
  if (organizationId !== principal.run.organizationId) {
    throw new ForbiddenException("Organization is outside this run")
  }
  if (projectId !== undefined && projectId !== principal.run.projectId) {
    throw new ForbiddenException("Project is outside this run")
  }
}