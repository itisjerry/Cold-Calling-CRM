-- Allow a lead to carry more than one phone number.
--
-- The "primary" phone stays on leads.phone (and leads.phone_normalized) so
-- existing dedupe, scoring, CallButton, and CloudTalk wiring keep working
-- unchanged. Anything beyond the primary lives here as a small JSON array:
--
--   [{ "label": "Cell", "number": "(415) 555-0142" },
--    { "label": "Office", "number": "+1 415 555 0188 x123" }]
--
-- Labels come from the PHONE_LABELS taxonomy on the client (Direct, Cell,
-- Office, Home, Other) — stored as freeform text so future labels don't
-- require a schema change.
--
-- Stored as JSONB so it round-trips through Supabase's REST + realtime
-- channels with no extra mapping, and the size cap below stops anyone from
-- jamming an entire phonebook into one row.

alter table leads
  add column if not exists additional_phones jsonb not null default '[]'::jsonb;

-- Defensive shape check + size cap. Anything that isn't an array, or that
-- exceeds 20 numbers, is rejected outright.
alter table leads
  add constraint leads_additional_phones_is_array
    check (jsonb_typeof(additional_phones) = 'array'
       and jsonb_array_length(additional_phones) <= 20);
