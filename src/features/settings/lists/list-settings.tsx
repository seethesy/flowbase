import { useId } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { settingsCardLink } from "../../../../shared/settings-tabs";
import { T } from "../../../app/copy";
import { LayoutRow } from "../../../app/live-edit/layout-row";
import { Section } from "../../../components/shared";
import { SkillsSettings } from "../skills-settings";
import { ListPicker } from "./list-picker";
import { isListChoice, type ListChoice } from "./list-registry";
import { ListValues } from "./list-values";
import { UsedIn } from "./used-in";
import "./lists.css";

// Company settings › Lists: a list picked by section, the places its values are
// used, and the values below. The chosen list is in the address (`?list=`, the
// staff positions when absent), so a reload, or opening the live editor, keeps it.
export function ListSettings() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("list");
  const list: ListChoice = isListChoice(asked) ? asked : "staff_position";
  const id = useId();
  const choose = (next: ListChoice) => setParams((now) => {
    const updated = new URLSearchParams(now);
    updated.set("list", next);
    return updated;
  }, { replace: true });
  return (
    <Section title={<T id="settings.list-settings.lists">Lists</T>} collapsible>
      <LayoutRow rowKey="lists.hint"><p className="settings-hint">
        <T id="settings.list-settings.the-choices-offered-in-forms">{"The choices offered in forms. Archived values stay on records that already use them but can't be picked for new ones. Inventory locations are managed on "}</T><Link to={settingsCardLink("locations")}><T id="settings.list-settings.inventory-locations">Locations</T></Link><T id="settings.list-settings.bar-categories-are-built-in">; bar categories are built in.</T>
      </p></LayoutRow>
      <div className="list-head">
        <LayoutRow rowKey="lists.picker">
          <div className="list-head__field">
            <span id={`${id}-list`} className="field-label"><T id="settings.list-settings.list">List</T></span>
            <ListPicker value={list} onChange={choose} labelId={`${id}-list`} />
          </div>
          <div className="list-head__field">
            <span id={`${id}-used-in`} className="field-label"><T id="settings.list-used-in.title">Used In</T></span>
            <UsedIn list={list} labelId={`${id}-used-in`} />
          </div>
        </LayoutRow>
      </div>
      {list === "skills" ? <SkillsSettings /> : <ListValues key={list} listKey={list} />}
    </Section>
  );
}
