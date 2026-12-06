export function Person({ name }: { name: string }) {
  const label = name.trim()
  if (!label || label === "Unassigned") return label || "Unassigned"

  // Some surfaces only have an external display name. Seed the color from the common label.
  const normalized = label.normalize("NFKC").toLowerCase().replace(/\s+/g, " ")
  const color = Array.from(normalized).reduce((hash, character) => (hash * 31 + character.codePointAt(0)!) % 97, 0) % 3
  return <span className="person"><span className={`avatar a${color}`} aria-hidden="true">{Array.from(label)[0]?.toUpperCase()}</span>{label}</span>
}
