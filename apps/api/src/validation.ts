import { BadRequestException } from "@nestjs/common"
import { z } from "zod"

export const id = z.uuid()
export const scope = { organizationId: id, projectId: id }
export const text = (max: number) => z.string().trim().min(1).max(max)
export const page = {
  limit: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number).pipe(z.number().max(100)).optional().default(25),
  offset: z.string().regex(/^(0|[1-9]\d{0,4})$/).transform(Number).pipe(z.number().max(10000)).optional().default(0),
}

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input)
  if (!result.success) {
    throw new BadRequestException(result.error.issues.map(({ path, message }) =>
      path.length ? `${path.join(".")}: ${message}` : message,
    ))
  }
  return result.data
}
