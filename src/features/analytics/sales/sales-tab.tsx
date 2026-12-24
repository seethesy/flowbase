import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { JourneyCard } from "./journey-card";
import { LostCard } from "./lost-card";
import { ReplyTimesCard } from "./reply-times-card";

// Analytics › Sales: how leads become bookings.
export const SalesTab = () => (
  <PageGrid pageKey="analytics.sales">
    <Block id="journey" name="From Inquiry to Booked" h={10}><JourneyCard /></Block>
    <Block id="reply-times" name="Booked Rate by First Reply Time" h={10}><ReplyTimesCard /></Block>
    <Block id="lost" name="Lost Business" h={10}><LostCard /></Block>
  </PageGrid>
);
