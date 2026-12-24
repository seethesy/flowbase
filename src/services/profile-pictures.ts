import { apiErrorSchema } from "../../shared/api";
import { pictureSavedSchema, profilePicturesSchema, type PictureSaved } from "../../shared/profile-pictures";
import { authFetch } from "./auth";
import { ApiRequestError, request } from "./core";

const refused = async (response: Response) => {
  const error = apiErrorSchema.safeParse(await response.json().catch(() => null));
  return error.success
    ? new ApiRequestError(response.status, error.data.error.code, error.data.error.message, [], error.data.error.requestId)
    : new ApiRequestError(response.status, "UNKNOWN", `The request failed (${response.status}). Please retry.`);
};

const pictureOf = (userId: string) => `/api/staff/${encodeURIComponent(userId)}/picture`;

// People's profile pictures. A picture is read and sent as the file itself.
export const profilePicturesApi = {
  list: () => request(profilePicturesSchema, "/api/auth/profile-pictures"),
  // The signed-in person's Show Profile Pictures setting.
  show: (show: boolean) => request(profilePicturesSchema, "/api/auth/profile-pictures", "PUT", { show }),
  // The API wants the person's session, which an <img> address can't carry.
  file: async (pictureId: string): Promise<Blob> => {
    const response = await authFetch(`/api/staff/pictures/${encodeURIComponent(pictureId)}`);
    if (!response.ok) throw await refused(response);
    return response.blob();
  },
  upload: async (userId: string, picture: Blob): Promise<PictureSaved> => {
    const response = await authFetch(pictureOf(userId), { method: "PUT", headers: { "Content-Type": picture.type }, body: picture });
    if (!response.ok) throw await refused(response);
    return pictureSavedSchema.parse(await response.json());
  },
  remove: (userId: string) => request(pictureSavedSchema, pictureOf(userId), "DELETE"),
};
