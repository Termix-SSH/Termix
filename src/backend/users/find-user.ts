import type {
  UserRecord,
  UserRepository,
} from "../database/repositories/user-repository.js";

/** By id, or by name for callers that only know that. */
export async function getUserByPreferredIdentifier(
  userRepository: UserRepository,
  userId: string | null,
  username: string | null,
): Promise<UserRecord | null> {
  return userId
    ? userRepository.findById(userId)
    : userRepository.findByUsername(username!);
}
