import { Slot, Slottable } from "@radix-ui/react-slot"
import { Button as GlassButton, Glass } from "glisse"
import type { ComponentProps } from "react"

export function Button({ asChild, variant = "default", className, children, ...props }: Omit<ComponentProps<typeof GlassButton>, "variant"> & {
  asChild?: boolean
  variant?: "default" | "outline" | "ghost"
}) {
  const classes = ["button", `button-${variant}`, className].filter(Boolean).join(" ")
  if (asChild) return <Slot className={`glass-action ${classes}`}>
    <Glass className="glass-action-material" aria-hidden="true" />
    <Slottable>{children}</Slottable>
  </Slot>
  return <GlassButton {...props} className={classes} size={props.size ?? "md"}
    variant={variant === "default" ? "filled" : "glass"}>{children}</GlassButton>
}
