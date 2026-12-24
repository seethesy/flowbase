import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { useMediaQuery } from "../../../components/shared/use-phone";
import { JourneyCard } from "./journey-card";
import { LeadTimeCard } from "./lead-time-card";
import { LostCard } from "./lost-card";
import { ReplyTimesCard } from "./reply-times-card";

// Under this width the cards stand one under another.
const STACKED = "(max-width: 1100px)";

// Analytics › Sales: how leads become bookings, and what is lost on the way.
export function SalesTab() {
  const stacked = useMediaQuery(STACKED);
  return (
    <PageGrid pageKey="analytics.sales" columns={stacked ? undefined : { above: ["journey"], columns: [["reply-times"], ["lost"]], below: ["lead-time"] }}>
      <Block id="journey" name="From Inquiry to Booked" h={10}><JourneyCard /></Block>
      <Block id="reply-times" name="Booked Rate by First Reply Time" h={10}><ReplyTimesCard /></Block>
      <Block id="lost" name="Lost Business" h={10}><LostCard /></Block>
      <Block id="lead-time" name="Lead Time: Booking to Event" h={10}><LeadTimeCard /></Block>
    </PageGrid>
  );
}
