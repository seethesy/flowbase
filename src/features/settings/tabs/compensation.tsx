import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { PayScheduleCard } from "../../staff/compensation/pay-schedule-card";
import { PositionRatesCard } from "../../staff/compensation/position-rates";
import { StaffRatesCard } from "../../staff/compensation/staff-rates";

// Company Settings › Setup › Compensation, for people with the Staff Pay area: when
// people are paid, what each position pays, and who is paid differently.
export function CompensationTab() {
  return <PageGrid pageKey="settings.compensation"
    columns={{ columns: [["pay-schedule"], ["position-rates"]], weights: [2, 3], below: ["staff-rates"] }}>
    <Block id="pay-schedule" name="Pay Schedule" h={12}><PayScheduleCard /></Block>
    <Block id="position-rates" name="Position Pay Rates" h={18}><PositionRatesCard /></Block>
    <Block id="staff-rates" name="Staff Pay Rates" h={14}><StaffRatesCard /></Block>
  </PageGrid>;
}
