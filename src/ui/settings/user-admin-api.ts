import * as userAdminApi from "@/api/user-lifecycle-api";
export type {
  AccessKind,
  AccessReviewFilter,
  AccessReviewRow,
  UserInvite,
  UserStatusFilter,
} from "@/api/user-lifecycle-api";

type UserAdminApi = typeof userAdminApi;

/** True when the running core has every call in the list. */
export function hasUserAdminApi(...names: (keyof UserAdminApi)[]): boolean {
  try {
    return names.every((name) => typeof userAdminApi[name] === "function");
  } catch {
    // A strict module mock throws on a name it does not have.
    return false;
  }
}

/** The API, once hasUserAdminApi said the calls are there. */
export function requireUserAdminApi(): UserAdminApi {
  return userAdminApi;
}
