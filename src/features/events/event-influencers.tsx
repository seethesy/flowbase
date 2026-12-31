import { useState } from "react";
import { ExternalLink, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, FormDrawer, FormField, LoadingSkeleton, RecordBubble, Section } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { formatBusinessDate } from "../../../shared/time";
import {
  formatFollowers,
  handleLabel,
  influencerPlatformLabels,
  influencerPlatformSchema,
  influencerPlatforms,
  influencerRoleLabels,
  influencerRoles,
  postTotals,
  type EventInfluencer,
  type InfluencerPlatform,
  type InfluencerPost,
  type InfluencerRole,
} from "../../../shared/influencers";
import { plural } from "../../../shared/plural";
import { eventInfluencersApi, influencersApi } from "../../services/influencers";
import { PlatformIcon } from "../home/influencers";
import "../home/influencers.css";

// The event page's Influencers card: who was tagged on this event
// (posted, attended, hosted, partnered), a note, and the posts they made with
// their numbers. marketing.read sees it; marketing.write tags, edits and
// removes. Each influencer's page lists the event with these numbers.

export function useEventInfluencers(eventId: string, enabled = true) {
  return useResource(["event-influencers", eventId], () => eventInfluencersApi.list(eventId), { enabled });
}

export function EventInfluencersCard({ eventId }: { eventId: string }) {
  const { can } = usePermissions();
  const writer = can("marketing.write");
  const tags = useEventInfluencers(eventId);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<EventInfluencer | null>(null);
  const [posting, setPosting] = useState<EventInfluencer | null>(null);
  const [error, setError] = useState("");
  const run = async (change: () => Promise<EventInfluencer[]>) => {
    setError("");
    try {
      tags.replace(await change());
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  // One row per person (bubble, largest channel, posts) with
  // Add post, Edit and Remove in its ⋯ menu; the note and posts sit under it.
  const act = (tag: EventInfluencer, choice: string) => {
    if (choice === "add-post") setPosting(tag);
    if (choice === "edit") setEditing(tag);
    if (choice === "remove") void run(() => eventInfluencersApi.remove(eventId, tag.id));
  };
  return (
    <Section title={<T id="event-influencers.title">Influencers</T>}
      action={writer && <Button variant="outline" className="event-influencers-tag" onClick={() => setAdding(true)}><Plus aria-hidden size={16} /> <T id="event-influencers.tag">Tag Influencer</T></Button>}>
      <ErrorText message={tags.error || error} />
      {!tags.data ? (!tags.error && <LoadingSkeleton compact />)
        // An empty card is one quiet line, so it stays short.
        : !tags.data.length ? <p className="muted event-influencers__empty"><T id="event-influencers.empty">No influencers tagged</T></p>
        : (
          <ul className="event-influencers" aria-label="Influencers">
            {tags.data.map((tag) => (
              <li key={tag.id} className="event-influencer">
                <div className="event-influencer__row">
                  <span className="event-influencer__who">
                    <RecordBubble kind="influencer" id={tag.influencerId} oneLine>{tag.name}</RecordBubble>
                    {tag.largest && (
                      <span className="channel-chip" title={influencerPlatformLabels[tag.largest.platform]}>
                        <PlatformIcon platform={tag.largest.platform} />
                        <span className="event-influencer__handle" title={handleLabel(tag.largest.handle)}>{handleLabel(tag.largest.handle)}</span>
                        {tag.largest.followers !== null && <small>{formatFollowers(tag.largest.followers)}</small>}
                      </span>
                    )}
                    <small className="event-influencer__count">
                      <Plural id="event-influencers.post-count" count={tag.posts.length} one="{count} post" other="{count} posts" />
                    </small>
                  </span>
                  {writer && (
                    <Dropdown variant="button" className="event-influencer__menu" aria-label={`More for ${tag.name}`} value=""
                      summary={<MoreHorizontal size={16} aria-hidden="true" />}
                      options={[
                        { value: "add-post", label: <T id="event-influencers.add-post">Add Post</T>, text: "Add Post" },
                        { value: "edit", label: <T id="event-influencers.edit">Edit</T>, text: "Edit" },
                        { value: "remove", label: <T id="event-influencers.remove">Remove</T>, text: "Remove", danger: true },
                      ]}
                      onValueChange={(choice) => act(tag, choice)} />
                  )}
                </div>
                {tag.note && <p className="event-influencer__note">{tag.note}</p>}
                <PostList tag={tag} writer={writer} onRemove={(post) => run(() => eventInfluencersApi.removePost(eventId, tag.id, post.id))} />
              </li>
            ))}
          </ul>
        )}
      {adding && <TagForm eventId={eventId} tagged={(tags.data ?? []).map((tag) => tag.influencerId)} onClose={() => setAdding(false)} onSaved={tags.replace} />}
      {editing && <TagForm eventId={eventId} tag={editing} tagged={[]} onClose={() => setEditing(null)} onSaved={tags.replace} />}
      {posting && <PostForm eventId={eventId} tag={posting} onClose={() => setPosting(null)} onSaved={tags.replace} />}
    </Section>
  );
}

function PostList({ tag, writer, onRemove }: { tag: EventInfluencer; writer: boolean; onRemove: (post: InfluencerPost) => void }) {
  if (!tag.posts.length) return null;
  const totals = postTotals(tag.posts);
  const parts = [
    totals.views !== null && `${formatFollowers(totals.views)} ${plural(totals.views, "view")}`,
    totals.likes !== null && `${formatFollowers(totals.likes)} ${plural(totals.likes, "like")}`,
    totals.comments !== null && `${formatFollowers(totals.comments)} ${plural(totals.comments, "comment")}`,
    totals.linkClicks !== null && `${totals.linkClicks.toLocaleString()} ${plural(totals.linkClicks, "link click")}`,
  ].filter(Boolean);
  return (
    <>
      <ul className="event-influencer__posts" aria-label={`Posts By ${tag.name}`}>
        {tag.posts.map((post) => (
          <li key={post.id}>
            <PlatformIcon platform={post.platform} />
            {post.url
              ? <a className="tap-target" href={post.url} target="_blank" rel="noopener noreferrer"><T id="event-influencers.post" values={{ platform: influencerPlatformLabels[post.platform] }}>{"{platform} Post"}</T> <ExternalLink size={12} aria-hidden /></a>
              : <span><T id="event-influencers.post" values={{ platform: influencerPlatformLabels[post.platform] }}>{"{platform} Post"}</T></span>}
            {post.postedOn && <small>{formatBusinessDate(post.postedOn)}</small>}
            {post.views !== null && <small><Plural id="event-influencers.views" count={post.views} values={{ count: formatFollowers(post.views) }} one="{count} view" other="{count} views" /></small>}
            {post.likes !== null && <small><Plural id="event-influencers.likes" count={post.likes} values={{ count: formatFollowers(post.likes) }} one="{count} like" other="{count} likes" /></small>}
            {post.comments !== null && <small><Plural id="event-influencers.comments" count={post.comments} values={{ count: formatFollowers(post.comments) }} one="{count} comment" other="{count} comments" /></small>}
            {post.linkClicks !== null && <small><Plural id="event-influencers.clicks" count={post.linkClicks} values={{ count: post.linkClicks.toLocaleString() }} one="{count} click" other="{count} clicks" /></small>}
            {writer && <Button variant="destructive-ghost" size="icon" aria-label="Remove Post" onClick={() => onRemove(post)}><Trash2 size={12} aria-hidden /></Button>}
          </li>
        ))}
      </ul>
      {tag.posts.length > 1 && parts.length > 0 && (
        <p className="event-influencer__totals"><Plural id="event-influencers.totals" count={tag.posts.length} one="{count} post:" other="{count} posts:" /> {parts.join(" · ")}</p>
      )}
    </>
  );
}

// Tag an influencer (pick one not yet tagged, their role and a note), or edit a
// tag's role and note.
function TagForm({ eventId, tag, tagged, onClose, onSaved }: {
  eventId: string;
  tag?: EventInfluencer;
  tagged: string[];
  onClose: () => void;
  onSaved: (tags: EventInfluencer[]) => void;
}) {
  const influencers = useResource(["influencers", "list"], () => influencersApi.list(), { enabled: !tag });
  const [influencerId, setInfluencerId] = useState(tag?.influencerId ?? "");
  const [roles, setRoles] = useState<InfluencerRole[]>(tag?.roles ?? ["posted"]);
  const [note, setNote] = useState(tag?.note ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pickPlaceholder = useCopy("event-influencers.pick", "Pick an influencer");
  const options = (influencers.data ?? [])
    .filter((one) => !tagged.includes(one.id))
    .map((one) => ({ value: one.id, label: one.largest ? `${one.name} (${handleLabel(one.largest.handle)})` : one.name, text: one.name }));
  const save = async () => {
    if (!tag && !influencerId) return setError("Pick an influencer.");
    setSaving(true);
    setError("");
    try {
      onSaved(tag
        ? await eventInfluencersApi.update(eventId, tag.id, { roles, note })
        : await eventInfluencersApi.add(eventId, { influencerId, roles, note }));
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer onClose={onClose}
      title={tag ? <T id="event-influencers.edit-title">Edit Tag</T> : <T id="event-influencers.tag-title">Tag an Influencer</T>}
      description={<T id="event-influencers.form-description">What they did at this event. Add their posts afterwards, with the numbers each reached.</T>}
      onSubmit={save} error={error} saving={saving}
      saveLabel={tag ? <T id="event-influencers.save">Save</T> : <T id="event-influencers.tag">Tag Influencer</T>}
      cancelLabel={<T id="event-influencers.cancel">Cancel</T>}>
      {tag ? (
        <FormField label={<T id="event-influencers.influencer">Influencer</T>}><p>{tag.name}</p></FormField>
      ) : (
        <FormField label={<T id="event-influencers.influencer-required">Influencer *</T>}>
          {influencers.error ? <ErrorText message={influencers.error} />
            : <Dropdown aria-label="Influencer" searchable value={influencerId} placeholder={pickPlaceholder} options={options} onValueChange={setInfluencerId} />}
          {influencers.data && !options.length && <p className="muted"><T id="event-influencers.none-left">Every saved influencer is tagged already. Add more on Marketing › Influencers.</T></p>}
        </FormField>
      )}
      <fieldset className="form-group">
        <legend><T id="event-influencers.role">Role</T></legend>
        <div className="influencer-roles">
          {influencerRoles.map((role) => (
            <label className="checkbox-filter" key={role}>
              <RoundCheck checked={roles.includes(role)}
                onChange={(event) => setRoles((current) => (event.target.checked ? [...current, role] : current.filter((other) => other !== role)))} />
              {influencerRoleLabels[role]}
            </label>
          ))}
        </div>
      </fieldset>
      <FormField label={<T id="event-influencers.note">Note</T>}>
        <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </FormField>
    </FormDrawer>
  );
}

const counted = (value: string) => (value.trim() === "" ? null : Math.max(0, Math.floor(Number(value))));

function PostForm({ eventId, tag, onClose, onSaved }: { eventId: string; tag: EventInfluencer; onClose: () => void; onSaved: (tags: EventInfluencer[]) => void }) {
  const [platform, setPlatform] = useState<InfluencerPlatform>(tag.largest?.platform ?? "instagram");
  const [url, setUrl] = useState("");
  const [postedOn, setPostedOn] = useState("");
  const [numbers, setNumbers] = useState({ views: "", likes: "", comments: "", linkClicks: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const setNumber = (key: keyof typeof numbers) => (value: string) => setNumbers((current) => ({ ...current, [key]: value }));
  const save = async () => {
    if (Object.values(numbers).some((value) => value.trim() !== "" && !/^\d+$/.test(value.trim()))) return setError("Numbers are whole numbers.");
    setSaving(true);
    setError("");
    try {
      onSaved(await eventInfluencersApi.addPost(eventId, tag.id, {
        url: url.trim(),
        platform,
        postedOn: postedOn || null,
        views: counted(numbers.views),
        likes: counted(numbers.likes),
        comments: counted(numbers.comments),
        linkClicks: counted(numbers.linkClicks),
      }));
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer onClose={onClose}
      title={<T id="event-influencers.post-title" values={{ name: tag.name }}>{"Add a Post By {name}"}</T>}
      description={<T id="event-influencers.post-description">The post's link and the numbers it reached. Leave a number empty when you don't have it.</T>}
      onSubmit={save} error={error} saving={saving}
      saveLabel={<T id="event-influencers.save-post">Save Post</T>} cancelLabel={<T id="event-influencers.cancel">Cancel</T>}>
      <div className="form-grid">
        <FormField label={<T id="event-influencers.platform">Platform</T>}>
          <Dropdown aria-label="Platform" value={platform}
            options={influencerPlatforms.map((one) => ({ value: one, label: influencerPlatformLabels[one] }))}
            onValueChange={(value) => setPlatform(influencerPlatformSchema.parse(value))} />
        </FormField>
        <FormField label={<T id="event-influencers.posted-on">Posted on</T>}>
          <input type="date" value={postedOn} onChange={(event) => setPostedOn(event.target.value)} />
        </FormField>
      </div>
      <FormField label={<T id="event-influencers.post-link">Post Link</T>}>
        <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} />
      </FormField>
      <div className="post-form-grid">
        {(["views", "likes", "comments", "linkClicks"] as const).map((key) => (
          <FormField key={key} label={{ views: "Views", likes: "Likes", comments: "Comments", linkClicks: "Link Clicks" }[key]}>
            <input inputMode="numeric" value={numbers[key]} onChange={(event) => setNumber(key)(event.target.value)} />
          </FormField>
        ))}
      </div>
    </FormDrawer>
  );
}
