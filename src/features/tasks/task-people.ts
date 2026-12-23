import { useResource } from "../../app/useResource";
import { staffApi } from "../../services/staff";

// Active staff, for assignee and manager pickers.
export function useActiveStaff(enabled = true) {
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true, enabled });
  return (staff.data ?? []).filter((member) => member.active);
}
