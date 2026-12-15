import {
  staffMemberSchema,
  type StaffCreate,
  type ProposalRequestInput,
  type StaffUpdate,
} from "../../shared/staff";
import { request } from "./core";

// Staff directory.
const path = (id: string) => `/api/staff/${encodeURIComponent(id)}`;
export const staffApi = {
  list: () => request(staffMemberSchema.array(), "/api/staff"),
  get: (id: string) => request(staffMemberSchema, path(id)),
  // A staff member without a Flowbase account.
  create: (input: StaffCreate) => request(staffMemberSchema, "/api/staff", "POST", input),
  update: (id: string, input: StaffUpdate) =>
    request(staffMemberSchema, path(id), "PATCH", input),
  // The person's own proposal title and bio, for Admin approval.
  requestProposalBio: (id: string, input: ProposalRequestInput) =>
    request(staffMemberSchema, `${path(id)}/proposal-request`, "POST", input),
};
