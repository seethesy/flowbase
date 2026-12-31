import { useResource } from "../../../app/useResource";
import { paySettingsApi } from "../../../services/pay-settings";

// The rates both rate cards show, loaded once.
export const usePayRates = () => useResource(["pay-settings", "rates"], paySettingsApi.rates);
