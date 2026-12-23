import { z } from "zod";
import {
  deletedSkillsSchema,
  skillCatalogSchema,
  skillCategorySchema,
  skillSchema,
  staffSkillSchema,
  type BulkSkillInput,
  type StaffSkillsInput,
} from "../../shared/skills";
import { request } from "./core";
import { useResource } from "../app/useResource";
import { queryClient } from "../app/queryClient";

// Staff skills.
const skillRow = skillSchema.omit({ people: true }).extend({ people: z.number().int().optional() });
export const skillsApi = {
  catalog: () => request(skillCatalogSchema, "/api/skills"),
  addCategory: (name: string) => request(skillCategorySchema, "/api/skills/categories", "POST", { name }),
  renameCategory: (id: string, name: string) => request(skillCategorySchema, `/api/skills/categories/${id}`, "PATCH", { name }),
  setCategoryArchived: (id: string, archived: boolean) =>
    request(skillCategorySchema, `/api/skills/categories/${id}/${archived ? "archive" : "restore"}`, "POST"),
  orderCategories: (ids: string[]) => request(skillCatalogSchema, "/api/skills/categories/order", "POST", { ids }),
  add: (name: string, categoryId: string) => request(skillRow, "/api/skills", "POST", { name, categoryId }),
  update: (id: string, input: { name?: string; categoryId?: string }) => request(skillRow, `/api/skills/${id}`, "PATCH", input),
  setArchived: (id: string, archived: boolean) => request(skillRow, `/api/skills/${id}/${archived ? "archive" : "restore"}`, "POST"),
  // For good, archived ones only.
  remove: (id: string) => request(z.null(), `/api/skills/${id}`, "DELETE"),
  removeCategory: (id: string) => request(z.null(), `/api/skills/categories/${id}`, "DELETE"),
  removeArchived: () => request(deletedSkillsSchema, "/api/skills/archived", "DELETE"),
  order: (categoryId: string, ids: string[]) => request(skillCatalogSchema, "/api/skills/order", "POST", { categoryId, ids }),
  setPositionSkills: (positionId: string, skillIds: string[]) =>
    request(skillCatalogSchema, `/api/skills/positions/${positionId}`, "PUT", { skillIds }),
  setStaffSkills: (userId: string, input: StaffSkillsInput) =>
    request(staffSkillSchema.array(), `/api/staff/${encodeURIComponent(userId)}/skills`, "PUT", input),
  bulk: (input: BulkSkillInput) => request(z.object({ changed: z.number().int() }), "/api/skills/bulk", "POST", input),
};

// The skill list, shared by every screen that shows or filters skills.
export const useSkillCatalog = (options: { enabled?: boolean } = {}) =>
  useResource(["skills"], () => skillsApi.catalog(), { reference: true, ...options });
// After a change: every screen showing the list or people's skills loads again.
export const refreshSkills = () => Promise.all([
  queryClient.invalidateQueries({ queryKey: ["skills"] }),
  queryClient.invalidateQueries({ queryKey: ["staff"] }),
]);
