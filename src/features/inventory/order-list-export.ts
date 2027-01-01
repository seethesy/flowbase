import { lineReason, type OrderLine, type OrderList } from "../../../shared/order-lists";
import { csvDate, csvFileName, downloadCsv, toCsv } from "../../services/csv";
import { listDates } from "./purchasing";

// An order list's lines as a spreadsheet: what its page and its print show, one
// row per item, vendor by vendor.
const headers = ["Vendor", "Item", "Purchase Qty", "Unit", "Order By", "Events", "Note"];
const reasons = { hand: "Added by Hand", par: "Par Level" };
const reasonText = (line: OrderLine) => {
  const reason = lineReason(line);
  return reason === "events" ? line.eventTitles.join(", ") : reasons[reason];
};

export const orderListCsv = (list: Pick<OrderList, "lines">) => toCsv(headers,
  [...list.lines].sort((a, b) => a.vendorName.localeCompare(b.vendorName)).map((line) => [
    line.vendorName, line.itemName, line.quantity, line.purchaseUnit, csvDate(line.orderBy), reasonText(line), line.note]));

export const exportOrderList = (list: OrderList) =>
  downloadCsv(csvFileName(`Order List ${listDates(list)}`), orderListCsv(list));
