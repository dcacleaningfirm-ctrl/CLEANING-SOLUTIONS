// Shared definition for intentionally labeled integration tests. Keep the lead
// itself available for audit, but do not count it as actual customer demand.
import { sql } from "drizzle-orm";
import { leads } from "../db/schema.js";

const TEST_MARKERS = ["TEST - DO NOT SCHEDULE", "TEST — DO NOT SCHEDULE"] as const;
type TestLeadFields = {
  customerName?: string | null;
  customerNotes?: string | null;
  service?: string | null;
};

export function isTestLead(row: TestLeadFields): boolean {
  const haystack = [row.customerName, row.service, row.customerNotes]
    .filter(Boolean)
    .join(" ")
    .toUpperCase();
  return TEST_MARKERS.some(marker => haystack.includes(marker));
}

// Mirror isTestLead: ignore null/empty values and check only the established
// explicit markers, not arbitrary words like "test" in a real customer's name.
export const genuineLeadSql = sql`strpos(upper(concat_ws(' ',
  nullif(${leads.customerName}, ''), nullif(${leads.service}, ''),
  nullif(${leads.customerNotes}, ''))), ${TEST_MARKERS[0]}) = 0
  and strpos(upper(concat_ws(' ', nullif(${leads.customerName}, ''),
  nullif(${leads.service}, ''), nullif(${leads.customerNotes}, ''))),
  ${TEST_MARKERS[1]}) = 0`;
