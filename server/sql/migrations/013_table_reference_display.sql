/*
 * Stores configurable display columns and hover tooltip columns per table
 * so any referencing column (e.g. Members -> Users) controls how records
 * appear inline and inside the hover detail card.
 */

ALTER TABLE table_definitions
  ADD COLUMN reference_display_config JSON NULL AFTER display_column_key;

UPDATE table_definitions
SET reference_display_config = JSON_OBJECT(
  'displayColumns', JSON_ARRAY('first_name', 'last_name'),
  'tooltipColumns', JSON_ARRAY('first_name', 'last_name', 'email'),
  'separator', 'space'
)
WHERE table_key = 'users'
  AND reference_display_config IS NULL;
