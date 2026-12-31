import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { T, useCopy } from "../../app/copy";
import { Button } from "../ui/button";
import { Dropdown } from "../ui/Dropdown";
import { PAGE_SIZES } from "./page-size";

type TablePagerProps = {
  pageIndex: number;
  pageSize: number;
  total: number;
  // What the rows are ("leads"), and one of them ("lead").
  label: ReactNode;
  labelOne: ReactNode;
  more?: boolean;
  nextDisabled?: boolean;
  onPageSize: (size: number) => void;
  onPrevious: () => void;
  onNext: () => void;
};

export function TablePager({ pageIndex, pageSize, total, label, labelOne, more = false, nextDisabled = false,
  onPageSize, onPrevious, onNext }: TablePagerProps) {
  const rowsPerPage = useCopy("shared.data-table.rows-per-page", "Rows Per Page");
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const first = total ? pageIndex * pageSize + 1 : 0;
  const last = Math.min((pageIndex + 1) * pageSize, total);
  return <div className="pagination">
    <div className="table-page-size">
      <label>
        <T id="shared.data-table.rows-per-page">Rows Per Page</T>
        <Dropdown aria-label={rowsPerPage} value={String(pageSize)} onChange={(event) => onPageSize(Number(event.target.value))}>
          {PAGE_SIZES.map((size) => <option key={size} value={String(size)}>{size}</option>)}
        </Dropdown>
      </label>
      <span>{more
        ? <T id="shared.data-table.of-more" values={{ first, last, total, label }}>{"{first}–{last} of {total}+ {label}"}</T>
        : <T id="shared.data-table.of" values={{ first, last, total, label: total === 1 ? labelOne : label }}>{"{first}–{last} of {total} {label}"}</T>}</span>
    </div>
    <div>
      <Button variant="outline" size="icon" aria-label="Previous Page" disabled={pageIndex === 0} onClick={onPrevious}>
        <ChevronLeft size={16} />
      </Button>
      <span>{more
        ? <T id="shared.data-table.page-of-more" values={{ page: pageIndex + 1, pages: pageCount }}>{"Page {page} of {pages}+"}</T>
        : <T id="shared.data-table.page-of" values={{ page: pageIndex + 1, pages: pageCount }}>{"Page {page} of {pages}"}</T>}</span>
      <Button variant="outline" size="icon" aria-label="Next Page" disabled={nextDisabled || (!more && pageIndex + 1 >= pageCount)} onClick={onNext}>
        <ChevronRight size={16} />
      </Button>
    </div>
  </div>;
}
