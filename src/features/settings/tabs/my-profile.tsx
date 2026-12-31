import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { NOTIFICATIONS_CARD } from "../../../../shared/settings-tabs";
import { useAuth } from "../../../app/auth";
import { holdScroll } from "../../../app/back-state";
import { openCardOf } from "../../../app/open-card";
import { T, useLiveEdit } from "../../../app/copy";
import { Button } from "../../../components/shared";
import { EmailSettings } from "../../home/notification-settings";
import { StaffProfile } from "../../staff/staff-profile";

const BLOCK = "notification-preferences";

// Settings › Profile: the signed-in person's own profile, with the cards
// of their staff page (layout staff.detail). Anyone else's is /staff/<id>.
export function MyProfile() {
  const auth = useAuth();
  const user = auth?.user;
  const [cards, setCards] = useState<string[] | null>(null);
  const alone = useNotificationsLink(cards);
  return <>
    {alone && <div data-notifications-alone><EmailSettings title={<T id="notifications.settings.title">Notifications</T>} /></div>}
    {user && <StaffProfile id={user.id} heading={false} onVisibleCards={setCards} />}
    <Button onClick={() => void auth?.signOut()}><T id="settings.my-profile.sign-out">Sign Out</T></Button>
  </>;
}

// A link to the notification settings (myNotificationsLink) opens the page at
// their card, wherever the Admin put it. True when the page doesn't show the
// card to this person: the settings then stand on their own above the others.
function useNotificationsLink(cards: string[] | null): boolean {
  const { key, search } = useLocation();
  const { editing } = useLiveEdit();
  const asked = !editing && new URLSearchParams(search).get("card") === NOTIFICATIONS_CARD && cards !== null;
  const alone = asked && !cards.includes(BLOCK);
  // Editing the page ends the link's hold on it: closing the editor stays put.
  const edited = useRef("");
  useEffect(() => { if (editing) edited.current = key; }, [editing, key]);
  useEffect(() => {
    if (!asked || edited.current === key) return;
    const at = alone ? "[data-notifications-alone]" : `[data-block-id="${BLOCK}"]`;
    return holdScroll(() => {
      const card = document.querySelector(at);
      openCardOf(card);
      card?.scrollIntoView({ block: "start" });
    });
  }, [asked, alone, key]);
  return alone;
}
