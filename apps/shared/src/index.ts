export type MembershipRole = "owner" | "admin" | "member"

export interface Organization {
  id: string
  name: string
  slug: string
}

export interface Project {
  id: string
  organization_id: string
  name: string
  slug: string
}

export interface Profile {
  id: string
  display_name: string | null
}
