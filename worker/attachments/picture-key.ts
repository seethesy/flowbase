// Where a person's profile picture is stored in the files bucket.
export const pictureKey = (userId: string, pictureId: string) => `user_picture/${userId}/${pictureId}.jpg`;
