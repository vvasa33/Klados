import { Glass, Select as GlassSelect, type SelectProps } from "glisse"
import { Children, isValidElement, type ComponentProps, type ReactNode } from "react"

export { Checkbox, Input } from "glisse"

type Option = { value?: string | number; children?: ReactNode; disabled?: boolean }

export function Select({ children, ...props }: Omit<SelectProps, "items"> & { children: ReactNode }) {
  const items = Children.toArray(children).flatMap((option) => {
    if (!isValidElement<Option>(option) || option.type !== "option") return []
    const label = Children.toArray(option.props.children).join("")
    return [{ label, value: String(option.props.value ?? label), disabled: option.props.disabled }]
  })
  return <GlassSelect {...props} items={items} />
}

export function Textarea(props: ComponentProps<"textarea">) {
  return <Glass className="textarea-surface"><textarea {...props} /></Glass>
}
