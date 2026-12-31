import type { PositionPay } from "../../../../shared/pay-rates";
import { useResource } from "../../../app/useResource";
import type { DropdownOption } from "../../../components/ui/Dropdown";
import { paySettingsApi } from "../../../services/pay-settings";

// The rates both rate cards show, loaded once.
export const usePayRates = () => useResource(["pay-settings", "rates"], paySettingsApi.rates);

// What a person's own rate can be for: every position, or one of the list.
export const ALL_POSITIONS = "all";
export const positionOptions = (positions: readonly PositionPay[], all: string): DropdownOption[] =>
  [{ value: ALL_POSITIONS, label: all, text: all }, ...positions.map(({ id, name }) => ({ value: id, label: name, text: name }))];
