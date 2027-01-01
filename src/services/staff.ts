import {
  staffMemberSchema,
  type StaffCreate,
  type ProposalRequestInput,
  type StaffUpdate,
} from "../../shared/staff";
import { completedTasksSchema } from "../../shared/completed-tasks";
import { queryClient } from "../app/queryClient";
import { request } from "./core";

// Staff directory.
const path = (id: string) => `/api/staff/${encodeURIComponent(id)}`;
export const staffApi = {
  list: () => request(staffMemberSchema.array(), "/api/staff"),
  // The directory's list: with the positions each person is scheduled for.
  directory: () => request(staffMemberSchema.array(), "/api/staff?scheduled=true"),
  get: (id: string) => request(staffMemberSchema, path(id)),
  // How many tasks they finished, and the newest.
  completedTasks: (id: string) => request(completedTasksSchema, `${path(id)}/completed-tasks`),
  // A staff member without a Flowbase account.
  create: (input: StaffCreate) => request(staffMemberSchema, "/api/staff", "POST", input),
  update: (id: string, input: StaffUpdate) =>
    request(staffMemberSchema, path(id), "PATCH", input),
  // The person's own proposal title and bio, for Admin approval.
  requestProposalBio: (id: string, input: ProposalRequestInput) =>
    request(staffMemberSchema, `${path(id)}/proposal-request`, "POST", input),
};

// Every list of people loads again, in place: a person was added.
export const refreshPeople = () => void Promise.all([
  queryClient.invalidateQueries({ queryKey: ["admin-users"] }),
  queryClient.invalidateQueries({ queryKey: ["staff"] }),
]);
