import type { ReactNode } from "react";
import "./list-limit.css";

// The line under a list that stops at a fixed number of rows: which rows it
// shows. `more` is the API's word that rows were left out (`Limited` in
// src/services/core.ts); the number of rows can't tell. It goes right under the
// list, and under the pager of a table, and stays while a search or a filter
// works on the listed rows, also when nothing matches.
export function ListLimit({ more, children }: { more: boolean | undefined; children: ReactNode }) {
  return more ? <p className="list-limit">{children}</p> : null;
}
