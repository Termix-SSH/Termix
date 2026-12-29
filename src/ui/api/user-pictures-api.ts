import { authApi, handleApiError } from "@/api/client";

export interface UserPictures {
  /** The signed in user. */
  userId: string;
  /** Their own switch. Null when they have no picture. */
  shown: boolean | null;
  /** The users with a picture to show, and its cache tag. */
  pictures: Record<string, string>;
}

// A picture that fails to load leaves the icon, so no error message here.
export async function getUserPictures(): Promise<UserPictures> {
  return (await authApi.get("/users/pictures")).data;
}

// Loaded as a blob, since the desktop app has to send its token.
export async function getUserPicture(
  userId: string,
  etag: string,
): Promise<Blob> {
  const response = await authApi.get(
    `/users/${encodeURIComponent(userId)}/picture`,
    { params: { v: etag }, responseType: "blob" },
  );
  return response.data;
}

export async function setUserPictureShown(shown: boolean): Promise<void> {
  try {
    await authApi.put("/users/me/picture", { shown });
  } catch (error) {
    handleApiError(error, "change profile picture");
  }
}
