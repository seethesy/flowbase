import type { ReactNode } from "react";
import type { FileEntry } from "../../../shared/file-history";
import { Plural, T } from "../../app/copy";

// What happened to a file, in plain words, after the name of who did it: a
// line of an event's and a lead's History.
const bold = (value: ReactNode) => <strong>{value}</strong>;
const kinds: Record<FileEntry["kind"], ReactNode> = {
  document: <T id="file-change.document">document</T>,
  photo: <T id="file-change.photo">photo</T>,
  video: <T id="file-change.video">video</T>,
};

export function FileChangeText({ file }: { file: FileEntry }) {
  const name = bold(file.names[0]);
  const kind = kinds[file.kind];
  switch (file.change) {
    case "added": {
      if (file.names.length === 1) return <T id="file-change.added" values={{ kind, name }}>{"added the {kind} {name}"}</T>;
      const values = { names: bold(file.names.join(", ")) };
      return file.kind === "photo"
        ? <Plural id="file-change.added-photos" count={file.names.length} values={values} one="added {count} photo: {names}" other="added {count} photos: {names}" />
        : <Plural id="file-change.added-files" count={file.names.length} values={values} one="added {count} file: {names}" other="added {count} files: {names}" />;
    }
    case "renamed":
      return <T id="file-change.renamed" values={{ kind, before: bold(file.renamed?.before), after: bold(file.renamed?.after) }}>{"renamed the {kind} {before} to {after}"}</T>;
    case "captioned":
      return file.renamed?.after
        ? <T id="file-change.captioned" values={{ kind, name, caption: bold(file.renamed.after) }}>{"gave the {kind} {name} the caption {caption}"}</T>
        : <T id="file-change.caption-removed" values={{ kind, name, caption: bold(file.renamed?.before) }}>{"removed the caption {caption} from the {kind} {name}"}</T>;
    case "moved": {
      const hidden = <T id="file-change.hidden-record">a record you can't open</T>;
      return <T id="file-change.moved" values={{ kind, name, from: file.moved?.from ? bold(file.moved.from) : hidden, to: file.moved?.to ? bold(file.moved.to) : hidden }}>{"moved the {kind} {name} from {from} to {to}"}</T>;
    }
    case "replaced":
      return <T id="file-change.replaced" values={{ kind, name }}>{"added a new version of the {kind} {name}"}</T>;
    case "deleted":
      return <T id="file-change.deleted" values={{ kind, name }}>{"deleted the {kind} {name}"}</T>;
    case "restored":
      return <T id="file-change.restored" values={{ kind, name }}>{"restored the {kind} {name}"}</T>;
  }
}
