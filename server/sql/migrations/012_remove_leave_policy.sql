/*
 * Completely remove the Leave Policy section configuration, mapping, form,
 * table, columns, and exclusive field definitions.
 */

DELETE FROM app_settings
WHERE setting_key = 'section_config:leave-policy';

DELETE ftm
FROM form_table_mappings ftm
LEFT JOIN form_definitions fd ON fd.id = ftm.form_id
LEFT JOIN table_definitions td ON td.id = ftm.table_id
WHERE (td.table_key = 'leave_policy' OR fd.form_key = 'policy_name')
  AND NOT EXISTS (
    SELECT 1
    FROM entity_type_configurations etc
    WHERE etc.mapping_id = ftm.id
  );

DELETE fd
FROM form_definitions fd
WHERE fd.form_key = 'policy_name'
  AND NOT EXISTS (
    SELECT 1
    FROM entity_type_configurations etc
    WHERE etc.form_id = fd.id
  );

DELETE td
FROM table_definitions td
WHERE td.table_key = 'leave_policy'
  AND NOT EXISTS (
    SELECT 1
    FROM entity_type_configurations etc
    WHERE etc.table_id = td.id
  );

DELETE fld
FROM field_definitions fld
WHERE fld.field_key IN ('policy_name', 'policy_description')
  AND NOT EXISTS (
    SELECT 1
    FROM form_fields ff
    WHERE ff.field_id = fld.id
  );
