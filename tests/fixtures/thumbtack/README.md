# Thumbtack webhook fixtures

Made-up values only (ADR-27). `lead-v4.json` follows Thumbtack's documented lead
layout (customer first/last name; category, location, description and details under
`request`), whose field names were checked against real receipts' key paths.
`lead.json` and `status-update.json` are the first hand-made layout, which the
mapper still reads.
