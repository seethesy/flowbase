import { pinnedRecordSchema, savedPinSchema, type PinTarget } from "../../shared/action-bar-pin";
import { request, requestOrNone } from "./core";

// The signed-in person's own action bar pin.
const path = "/api/home/action-bar-pin";
export const actionBarPinApi = {
  get: () => request(savedPinSchema, path),
  pin: (target: PinTarget) => request(pinnedRecordSchema, path, "PUT", target),
  unpin: () => requestOrNone(savedPinSchema, path, "DELETE"),
};
