import {
  BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException,
} from "@nestjs/common"
import type { MembershipRole } from "@klados/shared"

export function isManager(role: MembershipRole) {
  return role === "owner" || role === "admin"
}

export function checkData(error: { code: string } | null) {
  if (!error) return
  switch (error.code) {
    case "42501": throw new ForbiddenException("Operation is not permitted")
    case "23503": throw new BadRequestException("Referenced resource is outside the permitted scope or no longer exists")
    case "23514": throw new BadRequestException("Record violates a data constraint")
    case "23505": throw new ConflictException("Resource already exists")
    case "PT409": throw new ConflictException("Task changed or the requested operation is invalid in its current state")
    case "PGRST116": throw new NotFoundException("Resource not found")
    default: throw new ServiceUnavailableException("Data operation is unavailable")
  }
}
