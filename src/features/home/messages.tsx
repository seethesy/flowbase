import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Megaphone, MessageSquare, Pin, Users } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Plural, T, useCopy } from "../../app/copy";
import { MESSAGES_POLL_MS, useMessagesConnected } from "../../app/liveUpdates";
import { usePermissions } from "../../app/permissions";
import { queryClient } from "../../app/queryClient";
import {
  AppDialog,
  AutoGrowTextarea,
  Button,
  confirmDialog,
  DetailDrawer,
  EmptyState,
  ErrorText,
  LoadingSkeleton,
  PageHeader,
  RecordBubble,
  SearchInput,
  usePhone,
} from "../../components/shared";
import { RoundCheck } from "../../components/ui/round-check";
import { PersonAvatar } from "../../components/shared/person-avatar";
import { initials } from "../../components/record-display";
import { messagesApi } from "../../services/messages";
import { MAX_MESSAGE_LENGTH, type ChatMessage, type ConversationDetail, type ConversationSummary, type MessagePerson, type QuickPick, type QuickPickRef } from "../../../shared/messages";
import { formatBusinessInstant, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import { EmojiPicker, insertAtCursor, useEmojiSuggestions } from "./emoji-picker";
import { MESSAGES_LIST_KEY, messagesKey, useConversationList } from "./messages-badge";
import "./messages.css";

// Messages: chats on the left, the open conversation on the right.
// New message starts a direct chat or a group from people and quick picks (a
// whole role, position or crew). Announcements are the first
// conversation: Admins post there, everyone reads.

const invalidateList = () => queryClient.invalidateQueries({ queryKey: MESSAGES_LIST_KEY });
const sameDate = (a: string, b: string) => utcToBusinessTime(new Date(a)).date === utcToBusinessTime(new Date(b)).date;
// Messages from one sender within this gap share a header.
const GROUP_GAP_MS = 5 * 60_000;

// A conversation's circle: the other person's in a direct chat.
function ConversationAvatar({ of, className = "", quiet }: { of: ConversationSummary; className?: string; quiet?: boolean }) {
  return (
    <PersonAvatar id={of.otherPerson?.id} name={of.name} quiet={quiet}
      className={`messages-avatar messages-avatar--${of.kind === "direct" ? "person" : of.kind} ${className}`.trimEnd()}>
      {of.kind === "announcement" ? <Megaphone size={16} /> : initials(of.name) || "?"}
    </PersonAvatar>
  );
}

export function MessagesPage() {
  const { id } = useParams<{ id: string }>();
  const phone = usePhone();
  const [compose, setCompose] = useState(false);
  const list = useConversationList();
  const open = id ? (list.data?.conversations.find((row) => row.id === id) ?? null) : null;
  return (
    <>
      <PageHeader pageKey="messages.page" title={<T id="messages.page.title">Messages</T>}>
        <LayoutItem id="messages.page.new" name="New Message">
          <Button onClick={() => setCompose(true)}><T id="messages.page.new-message">New Message</T></Button>
        </LayoutItem>
      </PageHeader>
      <PageGrid pageKey="messages.page">
        <Block id="conversations" name="Conversations" h={30}>
          <div className={`messages-layout${phone ? (id ? " is-conversation" : " is-list") : ""}`} data-messages-layout>
            <ConversationList list={list.data?.conversations ?? []} loading={!list.data} error={list.error?.message} openId={id} />
            {id ? (
              <ConversationView key={id} id={id} summary={open} />
            ) : (
              <div className="messages-conversation messages-conversation--none">
                <EmptyState icon={MessageSquare} title={<T id="messages.conversation.pick-title">Pick a conversation</T>} />
              </div>
            )}
          </div>
        </Block>
      </PageGrid>
      {compose && <NewMessageDialog onClose={() => setCompose(false)} />}
    </>
  );
}

// ---- The left column ---------------------------------------------------------

function ConversationList({ list, loading, error, openId }: { list: ConversationSummary[]; loading: boolean; error?: string; openId?: string }) {
  const [search, setSearch] = useState("");
  const placeholder = useCopy("messages.list.search", "Search messages");
  const text = search.trim().toLowerCase();
  const shown = text ? list.filter((row) => row.name.toLowerCase().includes(text)) : list;
  const sections: { kind: ConversationSummary["kind"]; title: ReactNode }[] = [
    { kind: "announcement", title: <T id="messages.list.announcements">Announcements</T> },
    { kind: "group", title: <T id="messages.list.groups">Groups</T> },
    { kind: "direct", title: <T id="messages.list.direct">Direct Messages</T> },
  ];
  return (
    <nav className="messages-list" aria-label="Conversations">
      <SearchInput value={search} onChange={setSearch} placeholder={placeholder} copyId="messages.list.search" className="messages-search" />
      <ErrorText message={error} />
      {loading && !error ? <LoadingSkeleton compact /> : null}
      {sections.map(({ kind, title }) => {
        const rows = shown.filter((row) => row.kind === kind);
        if (!rows.length) return null;
        return (
          <section key={kind} className="messages-section" aria-label={kind === "announcement" ? "Announcements" : kind === "group" ? "Groups" : "Direct Messages"}>
            <h3 className="messages-section-title">{title}</h3>
            <ul>
              {rows.map((row) => (
                <li key={row.id}>
                  <Link to={`/messages/${row.id}`} className={`messages-row${row.id === openId ? " is-open" : ""}${row.unread ? " has-unread" : ""}`}
                    aria-current={row.id === openId ? "page" : undefined}>
                    <ConversationAvatar of={row} quiet />
                    <span className="messages-row-text">
                      <span className="messages-row-name">{row.name}</span>
                      <span className="messages-row-preview">
                        {row.lastMessage
                          ? row.lastMessage.deleted
                            ? <T id="messages.list.deleted-preview">Message deleted</T>
                            : `${row.kind === "direct" ? "" : row.lastMessage.mine ? "You: " : `${row.lastMessage.senderName.split(" ")[0]}: `}${row.lastMessage.body.split("\n")[0]}`
                          : <T id="messages.list.no-messages">No messages yet</T>}
                      </span>
                    </span>
                    <span className="messages-row-side">
                      {row.lastMessage && <span className="messages-row-time">{formatBusinessInstant(row.lastMessage.sentAt)}</span>}
                      {row.unread > 0 && <span className="messages-unread" aria-label={`${row.unread} unread`}>{row.unread > 99 ? "99+" : row.unread}</span>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {!loading && !error && !shown.length && (
        <p className="muted messages-list-empty">
          {text ? <T id="messages.list.none-match">No conversations match.</T> : <T id="messages.list.none">No conversations yet.</T>}
        </p>
      )}
    </nav>
  );
}

// ---- The open conversation ---------------------------------------------------

function ConversationView({ id, summary }: { id: string; summary: ConversationSummary | null }) {
  const connected = useMessagesConnected();
  const permissions = usePermissions();
  const phone = usePhone();
  const [members, setMembers] = useState(false);
  const [error, setError] = useState("");
  const detail = useQuery({ queryKey: ["messages", "detail", id], queryFn: () => messagesApi.get(id), retry: false }, queryClient);
  const page = useQuery(
    {
      queryKey: messagesKey(id),
      queryFn: () => messagesApi.messages(id),
      refetchInterval: connected ? false : MESSAGES_POLL_MS,
      retry: false,
    },
    queryClient,
  );
  // Earlier pages, loaded on request, kept in front of the live page.
  const [earlier, setEarlier] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState<boolean | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const lastId = page.data?.messages.at(-1)?.id;
  // Opening the conversation, and each new message while it is open, marks it
  // read; the sidebar badge then drops.
  useEffect(() => {
    if (!page.data) return;
    if (summary && summary.unread === 0 && !summary.lastMessage) return;
    void messagesApi.markRead(id).then(() => invalidateList()).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Re-marks on each newest message, not on every list change.
  }, [id, lastId, Boolean(page.data)]);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box && stickToBottom.current) box.scrollTop = box.scrollHeight;
  }, [lastId, earlier.length, page.data?.pinned.length]);
  const onScroll = () => {
    const box = scroller.current;
    if (!box) return;
    stickToBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  };
  const loadEarlier = async () => {
    const first = earlier[0] ?? page.data?.messages[0];
    if (!first) return;
    setLoadingMore(true);
    stickToBottom.current = false;
    try {
      const more = await messagesApi.messages(id, first.id);
      setEarlier((rows) => [...more.messages, ...rows]);
      setHasMore(more.hasMore);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: messagesKey(id) });
    void queryClient.invalidateQueries({ queryKey: ["messages", "detail", id] });
    void invalidateList();
  };
  if (detail.error) return <div className="messages-conversation"><ErrorText message={detail.error.message} /></div>;
  const conversation = detail.data;
  const announcement = conversation?.kind === "announcement";
  const admin = permissions.can("settings.manage");
  const messages = [...earlier, ...(page.data?.messages ?? [])];
  const more = hasMore ?? page.data?.hasMore ?? false;
  return (
    <section className="messages-conversation" aria-label={conversation ? conversation.name : "Conversation"}>
      <header className="messages-conversation-head">
        {phone && (
          <Link to="/messages" className="messages-back tap-target" aria-label="Back to Conversations"><ArrowLeft size={20} aria-hidden="true" /></Link>
        )}
        {conversation && <ConversationAvatar of={conversation} className="messages-avatar--lg" />}
        <div className="messages-conversation-title">
          <h2>{conversation?.name ?? "…"}</h2>
          {conversation && (
            <p className="muted">
              {conversation.kind === "announcement"
                ? <Plural id="messages.conversation.everyone" count={conversation.memberCount} one="Everyone · {count} person" other="Everyone · {count} people" />
                : conversation.kind === "group"
                  ? <Plural id="messages.conversation.members-count" count={conversation.memberCount} one="{count} member" other="{count} members" />
                  : conversation.otherPerson?.role ?? ""}
            </p>
          )}
        </div>
        <div className="messages-conversation-actions">
          {announcement && !admin && <span className="messages-pill"><T id="messages.conversation.only-admins">Only Admins post here</T></span>}
          {conversation && conversation.kind !== "direct" && (
            <Button variant="outline" onClick={() => setMembers(true)}>
              <Users size={14} aria-hidden="true" /> <T id="messages.conversation.members">Members</T>
            </Button>
          )}
        </div>
      </header>
      <ErrorText message={error || page.error?.message} />
      <div className="messages-scroll" ref={scroller} onScroll={onScroll} data-messages-scroll>
        {!page.data ? (
          <LoadingSkeleton />
        ) : (
          <>
            {page.data.pinned.length > 0 && (
              <div className="messages-pinned" aria-label="Pinned Announcements">
                {page.data.pinned.map((message) => (
                  <MessageItem key={`pin-${message.id}`} conversationId={id} message={message} admin={admin} announcement pinnedList onChanged={refresh} onError={setError} />
                ))}
              </div>
            )}
            {more && (
              <div className="messages-load-more">
                <Button variant="outline" disabled={loadingMore} onClick={() => void loadEarlier()}>
                  <T id="messages.conversation.load-earlier">Load Earlier Messages</T>
                </Button>
              </div>
            )}
            {!messages.length && (
              <p className="muted messages-empty">
                {announcement
                  ? <T id="messages.conversation.no-announcements">No announcements yet.</T>
                  : <T id="messages.conversation.no-messages">No messages yet. Say hello.</T>}
              </p>
            )}
            <ol className="messages-thread">
              {messages.map((message, index) => {
                const previous = messages[index - 1];
                const newDay = !previous || !sameDate(previous.sentAt, message.sentAt);
                const grouped = !newDay && previous.sender.id === message.sender.id
                  && new Date(message.sentAt).getTime() - new Date(previous.sentAt).getTime() < GROUP_GAP_MS;
                return (
                  <Fragment key={message.id}>
                    {newDay && <li className="messages-day" role="separator"><span>{formatBusinessWeekdayDate(utcToBusinessTime(new Date(message.sentAt)).date)}</span></li>}
                    <MessageItem conversationId={id} message={message} admin={admin} announcement={Boolean(announcement)} grouped={grouped} onChanged={refresh} onError={setError} />
                  </Fragment>
                );
              })}
            </ol>
          </>
        )}
      </div>
      {conversation && (
        conversation.canPost ? (
          <Composer conversation={conversation} onSent={() => { stickToBottom.current = true; refresh(); }} onError={setError} />
        ) : announcement ? (
          <p className="messages-locked muted"><T id="messages.composer.only-admins">Only Admins can post here.</T></p>
        ) : (
          <p className="messages-locked muted"><T id="messages.composer.left">You're no longer in this conversation.</T></p>
        )
      )}
      {conversation && members && (
        <MembersDrawer conversation={conversation} onClose={() => setMembers(false)} onChanged={refresh} />
      )}
    </section>
  );
}

function MessageItem({ conversationId, message, admin, announcement, grouped = false, pinnedList = false, onChanged, onError }: {
  conversationId: string;
  message: ChatMessage;
  admin: boolean;
  announcement: boolean;
  grouped?: boolean;
  pinnedList?: boolean;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.body);
  const [readers, setReaders] = useState(false);
  const save = async () => {
    try {
      await messagesApi.edit(conversationId, message.id, { body: draft });
      setEditing(false);
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const remove = async () => {
    const ok = await confirmDialog({
      title: <T id="messages.message.delete-title">Delete this message?</T>,
      body: <T id="messages.message.delete-body">It shows as deleted for everyone in the conversation.</T>,
      confirmLabel: <T id="messages.message.delete">Delete</T>,
      tone: "danger",
    });
    if (!ok) return;
    try {
      await messagesApi.delete(conversationId, message.id);
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const pin = async () => {
    try {
      await messagesApi.pin(conversationId, message.id, !message.pinned);
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const label = `${message.sender.name}: ${message.deleted ? "deleted" : message.body.slice(0, 60)}`;
  return (
    <li className={`messages-item${message.mine ? " is-mine" : ""}${grouped ? " is-grouped" : ""}${pinnedList ? " is-pinned-copy" : ""}`} aria-label={label}>
      {!grouped && !message.mine && <PersonAvatar id={message.sender.id} name={message.sender.name} className="messages-avatar messages-avatar--person">{initials(message.sender.name) || "?"}</PersonAvatar>}
      <div className="messages-item-body">
        {!grouped && (
          <div className="messages-item-head">
            <span className="messages-item-name">{message.mine ? <T id="messages.message.you">You</T> : message.sender.name}</span>
            {announcement && <span className="muted">{message.sender.role}</span>}
            <time className="muted" dateTime={message.sentAt}>{formatBusinessInstant(message.sentAt)}</time>
          </div>
        )}
        {editing ? (
          <div className="messages-edit">
            <AutoGrowTextarea value={draft} onChange={(event) => setDraft(event.target.value)} aria-label="Edit Message" maxLength={MAX_MESSAGE_LENGTH} rows={2} />
            <div className="messages-edit-actions">
              <Button variant="outline" shortcut="cancel-editing" data-drops="" onClick={() => { setEditing(false); setDraft(message.body); }}><T id="messages.message.cancel">Cancel</T></Button>
              <Button shortcut="save" onClick={() => void save()}><T id="messages.message.save">Save</T></Button>
            </div>
          </div>
        ) : (
          <div className={`messages-bubble${message.deleted ? " is-deleted" : ""}${announcement ? " is-announcement" : ""}`}>
            {message.pinned && <span className="messages-pin-mark" title="Pinned"><Pin size={12} aria-hidden="true" /> <T id="messages.message.pinned">Pinned</T></span>}
            {message.deleted ? <em><T id="messages.message.deleted">Message deleted</T></em> : <span className="messages-text">{message.body}</span>}
            {message.editedAt && !message.deleted && <span className="messages-edited muted"><T id="messages.message.edited">(edited)</T></span>}
          </div>
        )}
        {!editing && (
          <div className="messages-item-meta">
            {message.readBy && (
              <button type="button" className="messages-read-by tap-target" onClick={() => setReaders(true)}>
                <T id="messages.message.read-by" values={{ read: message.readBy.read, of: message.readBy.of }}>{"Read by {read} of {of}"}</T>
              </button>
            )}
            {message.canChange && (
              <span className="messages-item-actions">
                <button type="button" className="tap-target" onClick={() => { setDraft(message.body); setEditing(true); }}><T id="messages.message.edit">Edit</T></button>
                {announcement && admin && (
                  <button type="button" className="tap-target" onClick={() => void pin()}>
                    {message.pinned ? <T id="messages.message.unpin">Unpin</T> : <T id="messages.message.pin">Pin</T>}
                  </button>
                )}
                <Button type="button" variant="destructive-ghost" className="messages-item-delete" onClick={() => void remove()}><T id="messages.message.delete">Delete</T></Button>
              </span>
            )}
          </div>
        )}
      </div>
      {readers && <ReadersDialog conversationId={conversationId} message={message} onClose={() => setReaders(false)} />}
    </li>
  );
}

// Who has and hasn't read an announcement.
function ReadersDialog({ conversationId, message, onClose }: { conversationId: string; message: ChatMessage; onClose: () => void }) {
  const readers = useQuery({ queryKey: ["messages", "readers", message.id], queryFn: () => messagesApi.readers(conversationId, message.id), retry: false }, queryClient);
  return (
    <AppDialog open onClose={onClose} title={<T id="messages.readers.title">Who Has Read This</T>} size="md"
      actions={<Button variant="outline" onClick={onClose}><T id="messages.readers.close">Close</T></Button>}>
      {readers.error ? <ErrorText message={readers.error.message} /> : !readers.data ? <LoadingSkeleton compact /> : (
        <div className="messages-readers">
          <section aria-label="Read">
            <h3><T id="messages.readers.read" values={{ count: readers.data.read.length }}>{"Read ({count})"}</T></h3>
            <PeopleList people={readers.data.read} empty={<T id="messages.readers.nobody-yet">Nobody yet.</T>} />
          </section>
          <section aria-label="Not Yet">
            <h3><T id="messages.readers.unread" values={{ count: readers.data.unread.length }}>{"Not Yet ({count})"}</T></h3>
            <PeopleList people={readers.data.unread} empty={<T id="messages.readers.everyone">Everyone has read it.</T>} />
          </section>
        </div>
      )}
    </AppDialog>
  );
}
function PeopleList({ people, empty }: { people: MessagePerson[]; empty: ReactNode }) {
  if (!people.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="messages-people">
      {people.map((person) => (
        <li key={person.id}><RecordBubble kind="person" id={person.id}>{person.name}</RecordBubble> <span className="muted">{person.role}</span></li>
      ))}
    </ul>
  );
}

// ---- The composer -------------------------------------------------------------

function Composer({ conversation, onSent, onError }: { conversation: ConversationDetail; onSent: () => void; onError: (message: string) => void }) {
  const [value, setValue] = useState("");
  const [cursor, setCursor] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const announcement = conversation.kind === "announcement";
  const placeholder = useCopy(announcement ? "messages.composer.announcement-placeholder" : "messages.composer.placeholder",
    announcement ? "Write an announcement for everyone" : "Write a message");
  const emoji = useEmojiSuggestions(box, value, cursor);
  const put = (next: { value: string; cursor: number } | null) => {
    if (!next) return;
    setValue(next.value);
    setCursor(next.cursor);
    requestAnimationFrame(() => {
      const field = box.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(next.cursor, next.cursor);
    });
  };
  const send = async () => {
    if (!value.trim() || sending) return;
    setSending(true);
    try {
      await messagesApi.send(conversation.id, { body: value, pinned: announcement && pinned });
      setValue("");
      setCursor(0);
      setPinned(false);
      onSent();
      box.current?.focus();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (emoji.active && emoji.suggestions.length) put(emoji.replaceWith(emoji.suggestions[0].emoji));
      else void send();
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };
  return (
    <form className="messages-composer" onSubmit={submit} aria-label={announcement ? "New Announcement" : "New Message"}>
      {emoji.active && emoji.suggestions.length > 0 && (
        <div className="messages-suggestions" role="listbox" aria-label="Emoji Suggestions">
          {emoji.suggestions.map((each, index) => (
            <button key={each.emoji} type="button" role="option" aria-selected={index === 0} title={each.names} aria-label={`${each.emoji} ${each.names.split(" ")[0]}`}
              onMouseDown={(event) => event.preventDefault()} onClick={() => put(emoji.replaceWith(each.emoji))}>
              <span aria-hidden="true">{each.emoji}</span> <span className="muted">:{each.names.split(" ")[0]}</span>
            </button>
          ))}
        </div>
      )}
      <div className="messages-composer-row">
        <AutoGrowTextarea
          ref={box}
          value={value}
          placeholder={placeholder}
          data-copy-id={announcement ? "messages.composer.announcement-placeholder" : "messages.composer.placeholder"}
          aria-label={announcement ? "Announcement" : "Message"}
          maxLength={MAX_MESSAGE_LENGTH}
          rows={1}
          onChange={(event) => { setValue(event.target.value); setCursor(event.target.selectionStart ?? event.target.value.length); }}
          onSelect={(event) => setCursor((event.target as HTMLTextAreaElement).selectionStart ?? 0)}
          onKeyDown={onKeyDown}
        />
        <EmojiPicker onPick={(picked) => { const field = box.current; put(field ? insertAtCursor(field, picked) : { value: value + picked, cursor: value.length + picked.length }); }} />
        {announcement && (
          <label className="messages-pin-option">
            <RoundCheck checked={pinned} onChange={(event) => setPinned(event.target.checked)} aria-label="Pin" />
            <T id="messages.composer.pin">Pin</T>
          </label>
        )}
        <Button type="submit" disabled={!value.trim() || sending}>
          {announcement ? <T id="messages.composer.post">Post Announcement</T> : <T id="messages.composer.send">Send</T>}
        </Button>
      </div>
    </form>
  );
}

// ---- Members ------------------------------------------------------------------

function MembersDrawer({ conversation, onClose, onChanged }: { conversation: ConversationDetail; onClose: () => void; onChanged: () => void }) {
  const navigate = useNavigate();
  const permissions = usePermissions();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const people = useQuery({ queryKey: ["messages", "people"], queryFn: () => messagesApi.people(), enabled: adding, retry: false }, queryClient);
  const group = conversation.kind === "group";
  const me = permissions.actor?.userId;
  const remove = async (person: MessagePerson) => {
    const leaving = person.id === me;
    const ok = await confirmDialog({
      title: leaving ? <T id="messages.members.leave-title">Leave this group?</T> : <T id="messages.members.remove-title" values={{ name: person.name }}>{"Remove {name}?"}</T>,
      body: leaving
        ? <T id="messages.members.leave-body">You keep what you've seen, but won't get new messages.</T>
        : <T id="messages.members.remove-body">They keep what they've seen, but won't get new messages.</T>,
      confirmLabel: leaving ? <T id="messages.members.leave">Leave</T> : <T id="messages.members.remove">Remove</T>,
      tone: "danger",
    });
    if (!ok) return;
    try {
      await messagesApi.removeMember(conversation.id, person.id);
      onChanged();
      if (leaving) {
        onClose();
        navigate("/messages");
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const add = async () => {
    try {
      await messagesApi.addMembers(conversation.id, picked);
      setPicked([]);
      setAdding(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const candidates = (people.data?.people ?? []).filter((person) => !conversation.members.some((member) => member.id === person.id));
  return (
    <DetailDrawer open onClose={onClose} title={<T id="messages.members.title">Members</T>}
      description={<Plural id="messages.members.description" count={conversation.members.length} one="{count} person in this conversation." other="{count} people in this conversation." />}>
      <ErrorText message={error} />
      <ul className="messages-people messages-members">
        {conversation.members.map((person) => (
          <li key={person.id}>
            <RecordBubble kind="person" id={person.id}>{person.name}</RecordBubble>
            <span className="muted">{person.role}</span>
            {group && conversation.canManage && person.id !== me && (
              <Button variant="ghost" onClick={() => void remove(person)}><T id="messages.members.remove">Remove</T></Button>
            )}
          </li>
        ))}
      </ul>
      {group && conversation.canManage && !adding && (
        <Button variant="outline" onClick={() => setAdding(true)}><T id="messages.members.add">Add People</T></Button>
      )}
      {adding && (
        <div className="messages-add-people">
          <p className="muted"><T id="messages.members.add-note">People added now see only what is sent from now on.</T></p>
          <PeoplePicker people={candidates} picked={picked} onChange={setPicked} loading={!people.data} />
          <div className="messages-edit-actions">
            <Button variant="outline" onClick={() => { setAdding(false); setPicked([]); }}><T id="messages.members.cancel">Cancel</T></Button>
            <Button disabled={!picked.length} onClick={() => void add()}><T id="messages.members.add-picked">Add</T></Button>
          </div>
        </div>
      )}
      {group && !conversation.left && me && (
        <div className="messages-leave">
          <Button variant="outline" onClick={() => void remove({ id: me, name: "", role: "" })}><T id="messages.members.leave-group">Leave Group</T></Button>
        </div>
      )}
    </DetailDrawer>
  );
}

function PeoplePicker({ people, picked, onChange, loading }: { people: MessagePerson[]; picked: string[]; onChange: (ids: string[]) => void; loading: boolean }) {
  const [search, setSearch] = useState("");
  const placeholder = useCopy("messages.people.search", "Search people");
  const text = search.trim().toLowerCase();
  const shown = text ? people.filter((person) => person.name.toLowerCase().includes(text)) : people;
  const toggle = (id: string) => onChange(picked.includes(id) ? picked.filter((each) => each !== id) : [...picked, id]);
  return (
    <div className="messages-people-picker">
      <SearchInput value={search} onChange={setSearch} placeholder={placeholder} copyId="messages.people.search" />
      {loading ? <LoadingSkeleton compact /> : (
        <ul className="messages-people-options" role="group" aria-label="People">
          {shown.map((person) => (
            <li key={person.id}>
              <label>
                <RoundCheck checked={picked.includes(person.id)} onChange={() => toggle(person.id)} aria-label={person.name} />
                <span>{person.name}</span>
                <span className="muted">{person.role}</span>
              </label>
            </li>
          ))}
          {!shown.length && <li className="muted"><T id="messages.people.none">Nobody matches.</T></li>}
        </ul>
      )}
    </div>
  );
}

// ---- New message ----------------------------------------------------------------

const sameRef = (a: QuickPickRef, b: QuickPickRef) => a.kind === b.kind && a.key === b.key;

function NewMessageDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [picked, setPicked] = useState<string[]>([]);
  const [picks, setPicks] = useState<QuickPick[]>([]);
  const [name, setName] = useState("");
  const [namedByHand, setNamedByHand] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const people = useQuery({ queryKey: ["messages", "people"], queryFn: () => messagesApi.people(), retry: false }, queryClient);
  const quick = useQuery({ queryKey: ["messages", "quick-picks"], queryFn: () => messagesApi.quickPicks(), retry: false }, queryClient);
  const chosenPeople = useMemo(() => (people.data?.people ?? []).filter((person) => picked.includes(person.id)), [people.data, picked]);
  const direct = picked.length === 1 && picks.length === 0;
  const suggestedName = [...picks.map((pick) => pick.label), ...chosenPeople.map((person) => person.name.split(" ")[0])].join(", ").slice(0, 80);
  const groupName = namedByHand ? name : suggestedName;
  const togglePick = (pick: QuickPick) =>
    setPicks((current) => (current.some((each) => sameRef(each, pick)) ? current.filter((each) => !sameRef(each, pick)) : [...current, pick]));
  const start = async () => {
    setSaving(true);
    setError("");
    try {
      const conversation = direct
        ? await messagesApi.openDirect(picked[0])
        : await messagesApi.createGroup({ name: groupName.trim(), userIds: picked, picks: picks.map(({ kind, key }) => ({ kind, key }) as QuickPickRef) });
      await invalidateList();
      onClose();
      navigate(`/messages/${conversation.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const nothing = !picked.length && !picks.length;
  return (
    <AppDialog open onClose={onClose} size="md" className="messages-new"
      title={<T id="messages.new.title">New Message</T>}
      description={<T id="messages.new.description">Pick one person for a direct chat, or several people and whole roles for a group.</T>}
      actions={
        <>
          <Button variant="outline" onClick={onClose}><T id="messages.new.cancel">Cancel</T></Button>
          <Button disabled={nothing || saving || (!direct && !groupName.trim())} onClick={() => void start()}>
            {direct ? <T id="messages.new.open-chat">Open Chat</T> : <T id="messages.new.create-group">Create Group</T>}
          </Button>
        </>
      }>
      <ErrorText message={error} />
      {(picks.length > 0 || chosenPeople.length > 0) && (
        <div className="messages-chips" aria-label="Chosen">
          {picks.map((pick) => (
            <button key={`${pick.kind}:${pick.key}`} type="button" className="messages-chip" onClick={() => togglePick(pick)} aria-label={`Remove ${pick.label}`}>
              {pick.label} <span className="messages-chip-count">{pick.count}</span> <span aria-hidden="true">×</span>
            </button>
          ))}
          {chosenPeople.map((person) => (
            <button key={person.id} type="button" className="messages-chip" onClick={() => setPicked(picked.filter((id) => id !== person.id))} aria-label={`Remove ${person.name}`}>
              {person.name} <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      )}
      <section className="messages-quick" aria-label="Quick Picks">
        <h3><T id="messages.new.quick-picks">Quick Picks</T></h3>
        {quick.error ? <ErrorText message={quick.error.message} /> : !quick.data ? <LoadingSkeleton compact /> : (
          <div className="messages-chips">
            {quick.data.picks.map((pick) => {
              const on = picks.some((each) => sameRef(each, pick));
              return (
                <button key={`${pick.kind}:${pick.key}`} type="button" className={`messages-chip messages-chip--pick${on ? " is-on" : ""}`} aria-pressed={on}
                  onClick={() => togglePick(pick)}>
                  {pick.label} <span className="messages-chip-count">{pick.count}</span>
                </button>
              );
            })}
            {!quick.data.picks.length && <span className="muted"><T id="messages.new.no-quick-picks">No roles with people yet.</T></span>}
          </div>
        )}
        <p className="muted messages-quick-note"><T id="messages.new.quick-note">A pick adds the people in it right now; the group doesn't follow later role changes.</T></p>
      </section>
      <section aria-label="People">
        <h3><T id="messages.new.people">People</T></h3>
        {people.error ? <ErrorText message={people.error.message} /> : (
          <PeoplePicker people={people.data?.people ?? []} picked={picked} onChange={setPicked} loading={!people.data} />
        )}
      </section>
      {!direct && !nothing && (
        <label className="messages-group-name">
          <span><T id="messages.new.group-name">Group Name</T></span>
          <input value={groupName} maxLength={80} onChange={(event) => { setNamedByHand(true); setName(event.target.value); }} aria-label="Group Name" />
        </label>
      )}
    </AppDialog>
  );
}
