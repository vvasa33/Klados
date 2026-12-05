import { Slot } from "@radix-ui/react-slot"
import { clsx } from "clsx"
import { cva } from "class-variance-authority"
import { twMerge } from "tailwind-merge"
import type { ComponentProps } from "react"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 font-medium disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-emerald-900 text-white hover:bg-emerald-800",
        outline: "border border-emerald-900/30 bg-white hover:bg-emerald-50",
      },
    },
    defaultVariants: { variant: "default" },
  },
)

export function Button({ asChild, variant, className, ...props }: ComponentProps<"button"> & {
  asChild?: boolean
  variant?: "default" | "outline"
}) {
  const Component = asChild ? Slot : "button"
  return <Component className={twMerge(clsx(buttonVariants({ variant }), className))} {...props} />
}
