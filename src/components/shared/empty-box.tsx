import type { ReactNode } from "react";

// An empty card's dashed box, saying what is missing and what to do
// ("No notes yet. Press Edit to add some.").
export function EmptyBox({ icon, title, children }: { icon?: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="empty-box">
      {icon && <span className="empty-box__icon" aria-hidden="true">{icon}</span>}
      <div className="empty-box__text">
        <strong className="empty-box__title">{title}</strong>
        {children && <p>{children}</p>}
      </div>
    </div>
  );
}
