export function Person({ name, id }: { name: string; id?: string | null }) {
  const label = name.trim()
  if (!label || label === "Unassigned") return label || "Unassigned"
  const key = id || label
  return <span className="person"><span className={`avatar a${key.length % 3}`}>{label.slice(0, 1).toUpperCase()}</span>{label}</span>
}
