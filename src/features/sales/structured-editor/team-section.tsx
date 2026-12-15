import { Link } from "react-router-dom";
import type { StructuredContext, StructuredDocument, TeamMember } from "../../../../shared/structured-document";
import { T, useCopy } from "../../../app/copy";
import { RowTools, SearchAdd, useCatalog, type SearchOption } from "./priced-sections";

// FLOW-520: The Team. Team members are staff picked from the directory; each
// shows the live (approved) proposal title and bio from their profile
// (FLOW-513), read-only here. Saving the version keeps them as shown, so a
// sent version keeps its wording; a version not sent yet reads them again
// when it opens (the server does that).

const move = <Item,>(list: Item[], index: number, by: number) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item);
  return next;
};

export function TeamEditor({ context, document, editable, onChange }: {
  context: StructuredContext;
  document: StructuredDocument;
  editable: boolean;
  onChange: (document: StructuredDocument) => void;
}) {
  const catalog = useCatalog(context.proposalId);
  const placeholder = useCopy("structured-editor.team.search.placeholder", "Search staff");
  const team = document.team;
  const setTeam = (next: TeamMember[]) => onChange({ ...document, team: next });
  const added = new Set(team.flatMap((member) => (member.userId ? [member.userId] : [])));
  const options: SearchOption[] = (catalog.data?.staff ?? []).map((person) => ({
    id: person.id, label: person.name, hint: person.positions.join(", "), added: added.has(person.id),
  }));
  const pick = (id: string) => {
    const person = catalog.data?.staff.find((one) => one.id === id);
    // A person can be added once (AC5).
    if (!person || added.has(id)) return;
    setTeam([...team, { id: `team-${id}`, userId: id, name: person.name.slice(0, 200), title: person.title.slice(0, 200), bio: person.bio.slice(0, 4000) }]);
  };
  return (
    <div className="team-section">
      {/* FLOW-843: the hint sits at the card's top right; members are small cards. */}
      {team.length === 0 && <p className="doc-card-hint"><T id="structured-editor.team.empty">No team members yet.</T></p>}
      <ol className="team-list">
        {team.map((member, index) => (
          <li key={member.id} className="team-member" aria-label={member.name}>
            <div className="team-member-head">
              <span className="team-member-name"><strong>{member.name}</strong>{member.title.trim() && ` · ${member.title.trim()}`}</span>
              <RowTools label={member.name} index={index} count={team.length} editable={editable}
                onMove={(by) => setTeam(move(team, index, by))} onRemove={() => setTeam(team.filter((_, at) => at !== index))} />
            </div>
            {member.bio.trim() && <p>{member.bio.trim()}</p>}
            {!member.title.trim() && !member.bio.trim() && (
              <p role="status" className="warning-message">
                <T id="structured-editor.team.missing" values={{ name: member.name }}>{"No title or bio in {name}'s profile. The client version shows the name only."}</T>
                {member.userId && <>{" "}<Link to={`/staff/${member.userId}`} target="_blank" rel="noreferrer"><T id="structured-editor.team.open-profile">Open profile</T></Link></>}
              </p>
            )}
          </li>
        ))}
      </ol>
      <SearchAdd label="Add team member" placeholder={placeholder} options={options} disabled={!editable} browse onPick={pick} />
    </div>
  );
}
