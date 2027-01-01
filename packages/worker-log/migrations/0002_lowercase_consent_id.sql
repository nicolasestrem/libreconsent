-- SPDX-License-Identifier: MIT
-- Consent IDs are stored and queried in lowercase. Rows written before that
-- normalization kept the client's casing and would no longer be found by
-- GET /receipts/:consentId. consent_id carries no uniqueness constraint, so this
-- only joins trails that differ by case; it cannot fail on or drop a row.
UPDATE consent_receipts
   SET consent_id = lower(consent_id)
 WHERE consent_id != lower(consent_id);
