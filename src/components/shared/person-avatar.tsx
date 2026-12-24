import type { ReactNode } from "react";
import { usePicture } from "../../app/profile-pictures";
import { initials } from "../record-display";

// A person's circle: their profile picture when they have one and the reader
// shows pictures (Settings › General), else their initials, or `children` in
// place of them. Every screen draws people with these, so the switch and a
// changed picture reach them all. The circle's size is its class's either way,
// and paper always shows the initials (data-initials, globals.css).

// What is inside the circle, for one that is a button of its own.
export function AvatarFace({ id, name, children = initials(name) }: { id: string | null | undefined; name: string; children?: ReactNode }) {
  const picture = usePicture(id);
  return picture ? <AvatarPicture picture={picture} name={name} /> : <>{children}</>;
}

function AvatarPicture({ picture, name }: { picture: NonNullable<ReturnType<typeof usePicture>>; name: string }) {
  return <img className="avatar-picture" src={picture.url} alt={name} draggable={false} onError={picture.failed} />;
}

// The picture is named for the person. `quiet`: inside a button, link or option
// that already says the name, where screen readers shouldn't hear it twice.
// Initials are never read out.
export function PersonAvatar({ id, name, className = "avatar", quiet = false, children = initials(name) }: {
  // Null for someone who isn't in the directory.
  id: string | null | undefined;
  name: string;
  className?: string;
  quiet?: boolean;
  children?: ReactNode;
}) {
  const picture = usePicture(id);
  return (
    <span className={className} data-initials={picture ? initials(name) : undefined} aria-hidden={quiet || !picture || undefined}>
      {picture ? <AvatarPicture picture={picture} name={name} /> : children}
    </span>
  );
}
