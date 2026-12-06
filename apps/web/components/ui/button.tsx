import { Slot } from "@radix-ui/react-slot"
import { clsx } from "clsx"
import { cva } from "class-variance-authority"
import { twMerge } from "tailwind-merge"
import type { ComponentProps } from "react"

const buttonVariants = cva("button", {
  variants: { variant: { default: "button-primary", outline: "button-outline", ghost: "button-ghost" } },
  defaultVariants: { variant: "default" },
})

export function Button({ asChild, variant, className, type, ...props }: ComponentProps<"button"> & {
  asChild?: boolean; variant?: "default" | "outline" | "ghost"
}) {
  const Component = asChild ? Slot : "button"
  return <Component type={asChild ? undefined : type ?? "button"} className={twMerge(clsx(buttonVariants({ variant }), className))} {...props} />
}
