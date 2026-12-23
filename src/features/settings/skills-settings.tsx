import { groupSkills } from "../../../shared/skills";
import { T, useCopy } from "../../app/copy";
import { Dropdown } from "../../components/ui/Dropdown";
import { refreshSkills, skillsApi, useSkillCatalog } from "../../services/skills";
import { useSaveState } from "./tabs/common";
import "../staff/skills.css";

// A position's suggested skills, beside it on Company settings › Lists ›
// Staff positions. The staffing person picker opens filtered to them.
export function PositionSkillsPicker({ positionId, positionLabel }: { positionId: string; positionLabel: string }) {
  const catalog = useSkillCatalog();
  const save = useSaveState();
  const chosen = catalog.data?.positionSkills[positionLabel] ?? [];
  const options = groupSkills(catalog.data?.categories ?? [], (catalog.data?.skills ?? []).filter((skill) => !skill.archived))
    .flatMap(({ category, skills }) => skills.map((skill) => ({ value: skill.id, label: skill.name, group: category.name })));
  const none = useCopy("settings.skills.suggested-none", "Suggested skills");
  return (
    <span className="position-skills">
      <Dropdown multiple checkboxes searchable variant="field" aria-label={`Suggested skills for ${positionLabel}`}
        placeholder={none} value={chosen} options={options}
        summary={chosen.length ? <T id="settings.skills.suggested-count" values={{ count: chosen.length }}>{"{count} suggested skills"}</T> : none}
        onValueChange={(skillIds) => void save.run(async () => {
          await skillsApi.setPositionSkills(positionId, skillIds);
          await refreshSkills();
        }, "Suggested skills saved.")} />
      {save.error && <span role="alert" className="error-message">{save.error}</span>}
    </span>
  );
}
