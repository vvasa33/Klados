import { Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common"
import type { Profile } from "@klados/shared"
import type { Principal } from "../auth/auth.guard"

@Injectable()
export class UsersService {
  async profile({ db, userId }: Principal): Promise<Profile> {
    const { data, error } = await db.from("users")
      .select("id,display_name").eq("id", userId).maybeSingle<Profile>()
    if (error) throw new ServiceUnavailableException("Profile is unavailable")
    if (!data) throw new NotFoundException("Profile not found")
    return data
  }
}
