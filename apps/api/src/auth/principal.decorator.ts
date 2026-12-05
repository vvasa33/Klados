import { createParamDecorator, type ExecutionContext } from "@nestjs/common"
import type { AuthenticatedRequest } from "./auth.guard"

export const Caller = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().principal,
)
