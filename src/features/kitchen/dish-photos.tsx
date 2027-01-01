import { useRef, useState, type RefObject } from "react";
import { FileText, ImagePlus, Plus, Trash2 } from "lucide-react";
import type { Attachment } from "../../../shared/attachments";
import { attachmentWriteActions } from "../../../shared/policy";
import { Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { Button, ErrorText } from "../../components/shared";
import { ATTACHMENT_ACCEPT, useAttachments } from "../common/use-attachments";
import "./dish-photos.css";

// A recipe's and a menu item's photos, at the left of their summary card: the
// first one large, the others small under it, and Add for people who may add
// one. The small row holds four; when there are more, its last photo says how
// many and opens the rest in place. A file that isn't a picture is listed by
// name under them. Photos save by themselves, in and out of the page's Edit.

const ROW = 4;

type Photos = ReturnType<typeof useAttachments>;

// The photos of the page, and whether the summary card has anything to show or
// add at the left (without it the text takes the whole card).
export function useDishPhotos(recipeId: string) {
  const { can } = usePermissions();
  const list = useAttachments("recipe", recipeId);
  const mayAdd = can(attachmentWriteActions.recipe);
  return { list, mayAdd, any: mayAdd || list.shown.length > 0 || Boolean(list.files.error) };
}

function RemoveButton({ file, list }: { file: Attachment; list: Photos }) {
  return (
    <Button variant="destructive-ghost" size="icon" className="dish-photo__remove" aria-label={`Remove ${file.fileName}`}
      onClick={() => void list.archive(file)}>
      <Trash2 size={14} aria-hidden />
    </Button>
  );
}

function Photo({ file, list, mayRemove, large = false }: { file: Attachment; list: Photos; mayRemove: boolean; large?: boolean }) {
  return (
    <div className={large ? "dish-photo dish-photo--large" : "dish-photo"}>
      <a href={file.urls.display} target="_blank" rel="noreferrer" onClick={(event) => void list.open(event, file, "display")}>
        <img src={large ? file.urls.display : file.urls.thumb} alt={file.caption || file.fileName} />
      </a>
      {mayRemove && <RemoveButton file={file} list={list} />}
    </div>
  );
}

function AddTile({ busy, first, input }: { busy: boolean; first: boolean; input: RefObject<HTMLInputElement | null> }) {
  return (
    <button type="button" className={first ? "dish-photo-add dish-photo-add--first" : "dish-photo-add"} disabled={busy}
      onClick={() => input.current?.click()}>
      {first ? <ImagePlus size={24} aria-hidden /> : <Plus size={16} aria-hidden />}
      <span>{busy ? <T id="recipes.photos.uploading">Uploading…</T>
        : first ? <T id="recipes.photos.add-photos">Add Photos</T>
        : <T id="recipes.photos.add">Add</T>}</span>
    </button>
  );
}

export function DishPhotos({ photos: { list, mayAdd } }: { photos: ReturnType<typeof useDishPhotos> }) {
  const input = useRef<HTMLInputElement>(null);
  const [all, setAll] = useState(false);
  const addLabel = useCopy("recipes.photos.add-photos", "Add Photos");
  const photos = list.shown.filter((file) => file.kind === "photo");
  const others = list.shown.filter((file) => file.kind !== "photo");
  const [first, ...rest] = photos;
  const room = mayAdd ? ROW - 1 : ROW;
  const shown = all || rest.length <= room ? rest : rest.slice(0, room - 1);
  const more = rest.slice(shown.length);
  const add = async (picked: FileList | null) => {
    await list.upload(picked);
    if (input.current) input.current.value = "";
  };
  return (
    <div className="dish-photos" data-dish-photos>
      {mayAdd && <input ref={input} type="file" accept={ATTACHMENT_ACCEPT} multiple hidden aria-label={addLabel}
        onChange={(event) => void add(event.target.files)} />}
      {list.files.loading ? <div className="dish-photo dish-photo--large dish-photo--loading" />
        : first ? <Photo file={first} list={list} mayRemove={mayAdd} large />
        : mayAdd && <AddTile busy={list.busy} first input={input} />}
      {first && (rest.length > 0 || mayAdd) && (
        <div className="dish-photos__row">
          {shown.map((file) => <Photo key={file.id} file={file} list={list} mayRemove={mayAdd} />)}
          {more.length > 0 && (
            <button type="button" className="dish-photo dish-photo-more" onClick={() => setAll(true)}>
              <img src={more[0].urls.thumb} alt="" />
              <span aria-hidden>+{more.length}</span>
              <span className="sr-only"><Plural id="recipes.photos.show-more" count={more.length} one="Show {count} More Photo" other="Show {count} More Photos" /></span>
            </button>
          )}
          {mayAdd && <AddTile busy={list.busy} first={false} input={input} />}
        </div>
      )}
      {others.length > 0 && (
        <ul className="dish-files">
          {others.map((file) => (
            <li key={file.id}>
              <a href={file.urls.original} target="_blank" rel="noreferrer" onClick={(event) => void list.open(event, file, "original")}>
                <FileText size={14} aria-hidden /><span>{file.fileName}</span>
              </a>
              {mayAdd && <RemoveButton file={file} list={list} />}
            </li>
          ))}
        </ul>
      )}
      <ErrorText message={list.error || list.files.error} />
    </div>
  );
}
