import { badRequest, conflict, notFound } from "../../lib/appError.js";
import { withTransaction } from "../../lib/transactions.js";
import {
  assertValidKey,
  assertKeyNotReserved,
  slugifyKey,
} from "../../lib/identifiers.js";
import { assertDataType, normalizeTypeConfig } from "../../lib/dataTypes.js";
import { recordAudit } from "../audit/audit.service.js";
import { findDropdownById } from "../dropdowns/dropdown.repository.js";
import { updateField } from "../fields/field.repository.js";
import {
  findFormFieldsByFormId,
  replaceFormFields,
} from "../forms/form.repository.js";
import {
  findTables,
  countTables,
  findTableById,
  findTableByKey,
  findAllActiveTables,
  insertTable,
  updateTable,
  bumpSchemaVersion,
  findColumnsByTableId,
  findColumnById,
  findColumnByKey,
  nextColumnSortOrder,
  insertColumn,
  updateColumn,
  deleteColumnPermanently,
  applyColumnOrder,
  countMappingsForTable,
  countRecordsForTable,
  countColumnsUsingRelation,
  countEntityConfigurationsForTable,
  countProfileValuesForColumn,
  countUsersForTable,
  findConnectedFieldsForColumn,
  findInboundRelationsByTableId,
} from "./table.repository.js";

export async function listTables(query) {
  const [tables, total] = await Promise.all([
    findTables(query),
    countTables(query),
  ]);

  return { tables, total };
}

export async function listActiveTableSummaries() {
  const tables = await findAllActiveTables();

  return tables.map((table) => ({
    id: table.id,
    key: table.key,
    label: table.label,
    storageKind: table.storageKind,
    isSystem: table.isSystem,
    columnCount: table.columnCount,
    displayColumnKey: table.displayColumnKey,
    referenceConfig: table.referenceConfig,
  }));
}

export async function getTable(tableId, { includeColumns = true } = {}) {
  const isNumeric =
    typeof tableId === "number" ||
    (typeof tableId === "string" && /^\d+$/.test(tableId.trim()));

  const table = isNumeric
    ? await findTableById(Number(tableId))
    : await findTableByKey(String(tableId));

  if (!table) {
    throw notFound("Table not found.", { code: "TABLE_NOT_FOUND" });
  }

  if (!includeColumns) return table;

  const columns = await findColumnsByTableId(table.id);

  return { ...table, columns };
}

/*
 * The record layer needs the definition plus its live columns in one shape and
 * must never operate on an archived table.
 */
export async function getActiveTableWithColumns(tableId) {
  const table = await getTable(tableId, { includeColumns: false });

  if (table.status !== "active") {
    throw conflict("This table is archived and cannot accept changes.", {
      code: "TABLE_ARCHIVED",
    });
  }

  const columns = await findColumnsByTableId(tableId, { includeArchived: false });

  return { ...table, columns };
}

export async function createTable(payload, actor) {
  const key = assertValidKey(payload.key || slugifyKey(payload.label), "table key");

  assertKeyNotReserved(key, "Table key");

  if (await findTableByKey(key)) {
    throw conflict(`A table with key "${key}" already exists.`, {
      code: "TABLE_KEY_TAKEN",
    });
  }

  const tableId = await withTransaction(async (connection) => {
    const insertId = await insertTable(connection, {
      key,
      label: payload.label,
      description: payload.description ?? null,
      actorUserId: actor?.userId ?? null,
    });

    await recordAudit({
      connection,
      actorUserId: actor?.userId ?? null,
      action: "table.create",
      entityType: "table",
      entityId: insertId,
      summary: { key, label: payload.label },
      ipAddress: actor?.ipAddress ?? null,
      userAgent: actor?.userAgent ?? null,
    });

    return insertId;
  });

  return getTable(tableId);
}

async function assertDisplayColumn(tableId, displayColumnKey) {
  if (displayColumnKey === null || displayColumnKey === undefined) return;

  const column = await findColumnByKey(tableId, displayColumnKey);

  if (!column || column.status !== "active") {
    throw badRequest("The display column does not exist on this table.", {
      code: "INVALID_DISPLAY_COLUMN",
    });
  }

  if (!column.isVisible) {
    throw badRequest("The display column must be visible.", {
      code: "INVALID_DISPLAY_COLUMN",
    });
  }
}

async function normalizeReferenceConfig(table, rawConfig) {
  if (rawConfig === null) return null;
  if (rawConfig === undefined) return undefined;

  const activeColumns = await findColumnsByTableId(table.id, { includeArchived: false });
  const allowedKeys = new Set(activeColumns.map((c) => c.key));

  if (table.storageKind === "system_users") {
    allowedKeys.add("roles");
  }

  const sanitizeList = (list) => {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const cleaned = [];
    for (const key of list) {
      const trimmed = String(key || "").trim();
      if (!trimmed || seen.has(trimmed)) continue;
      if (!allowedKeys.has(trimmed)) {
        throw badRequest(`Column "${trimmed}" is not active on this table.`, {
          code: "INVALID_REFERENCE_CONFIG_COLUMN",
        });
      }
      seen.add(trimmed);
      cleaned.push(trimmed);
    }
    return cleaned;
  };

  return {
    displayColumns: sanitizeList(rawConfig.displayColumns),
    tooltipColumns: sanitizeList(rawConfig.tooltipColumns),
    separator: rawConfig.separator || "space",
  };
}

export async function updateTableDefinition(tableId, patch, actor) {
  const current = await getTable(tableId, { includeColumns: false });
  const resolvedTableId = current.id;

  if (patch.status === "archived") {
    if (current.isSystem) {
      throw conflict("System tables cannot be archived.", { code: "SYSTEM_TABLE_LOCKED" });
    }

    const recordCount = await countRecordsForTable(resolvedTableId);

    if (recordCount > 0) {
      throw conflict(
        `This table holds ${recordCount} record(s). Archive them before archiving the table.`,
        { code: "TABLE_HAS_RECORDS" }
      );
    }

    const mappingCount = await countMappingsForTable(resolvedTableId);

    if (mappingCount > 0) {
      throw conflict(
        `This table is used by ${mappingCount} mapping(s). Remove those mappings first.`,
        { code: "TABLE_HAS_MAPPINGS" }
      );
    }

    const relationCount = await countColumnsUsingRelation(resolvedTableId);

    if (relationCount > 0) {
      throw conflict(
        `${relationCount} column(s) in other tables reference this table.`,
        { code: "TABLE_IS_REFERENCED" }
      );
    }

    const configCount = await countEntityConfigurationsForTable(resolvedTableId);

    if (configCount > 0) {
      throw conflict(
        `This table is configured on ${configCount} organization section(s).`,
        { code: "TABLE_IN_ORGANIZATION_USE" }
      );
    }
  }

  if (patch.displayColumnKey !== undefined) {
    await assertDisplayColumn(resolvedTableId, patch.displayColumnKey);
  }

  let normalizedReferenceConfig;
  if (patch.referenceConfig !== undefined) {
    normalizedReferenceConfig = await normalizeReferenceConfig(current, patch.referenceConfig);
  }

  const nextPatch = {
    ...patch,
    ...(normalizedReferenceConfig !== undefined
      ? { referenceConfig: normalizedReferenceConfig }
      : {}),
  };

  const changed = await withTransaction(async (connection) => {
    const didUpdate = await updateTable(
      connection,
      resolvedTableId,
      nextPatch,
      actor?.userId ?? null
    );

    if (didUpdate) {
      await recordAudit({
        connection,
        actorUserId: actor?.userId ?? null,
        action: patch.status === "archived" ? "table.archive" : "table.update",
        entityType: "table",
        entityId: resolvedTableId,
        summary: { changedKeys: Object.keys(patch) },
        ipAddress: actor?.ipAddress ?? null,
        userAgent: actor?.userAgent ?? null,
      });
    }

    return didUpdate;
  });

  if (!changed) {
    throw badRequest("No changes were supplied.", { code: "NO_CHANGES" });
  }

  return getTable(resolvedTableId);
}

export async function archiveTable(tableId, actor) {
  const current = await getTable(tableId, { includeColumns: false });

  if (current.status === "archived") return current;

  return updateTableDefinition(tableId, { status: "archived" }, actor);
}

export async function listColumns(tableId) {
  await getTable(tableId, { includeColumns: false });

  return findColumnsByTableId(tableId);
}

/*
 * Relation columns are ordinary columns whose data type is record_reference.
 * The relation target is resolved here and stored both inside `config` and on
 * `relation_table_id` so integrity checks can use a real foreign key.
 */
async function resolveRelation({ tableId, dataType, config, relationTableId }) {
  const wantsRelation = dataType === "record_reference" || relationTableId != null;

  if (!wantsRelation) {
    return { config, relationTableId: null, relationPolicy: null };
  }

  const targetId = Number(relationTableId ?? config?.targetTableId);

  if (!Number.isInteger(targetId) || targetId <= 0) {
    throw badRequest("A relation column must name the table it points at.", {
      code: "RELATION_TARGET_REQUIRED",
    });
  }

  if (targetId === Number(tableId)) {
    throw badRequest("A table cannot relate to itself.", { code: "SELF_RELATION_BLOCKED" });
  }

  const target = await findTableById(targetId);

  if (!target) {
    throw badRequest("The related table does not exist.", { code: "RELATION_TARGET_NOT_FOUND" });
  }

  if (target.status !== "active") {
    throw badRequest("The related table is archived.", { code: "RELATION_TARGET_ARCHIVED" });
  }

  const allowMultiple = Boolean(config?.allowMultiple);

  return {
    config: { ...(config || {}), targetTableId: targetId, allowMultiple },
    relationTableId: targetId,
    relationPolicy: allowMultiple ? "multiple" : "single",
  };
}

export async function addColumn(tableId, payload, actor) {
  const table = await getTable(tableId, { includeColumns: false });
  const resolvedTableId = table.id;

  /*
   * System tables carry the columns another service depends on — the accounts
   * table above all — so their shape is fixed here rather than left to whatever
   * the browser sends. For system_users, custom non-system columns are permitted.
   */
  if (
    table.isSystem &&
    table.storageKind !== "system_users" &&
    table.storageKind !== "system_leave_types"
  ) {
    throw conflict("Columns of a system table cannot be added.", {
      code: "SYSTEM_TABLE_LOCKED",
    });
  }

  if (table.status !== "active") {
    throw conflict("This table is archived and cannot accept new columns.", {
      code: "TABLE_ARCHIVED",
    });
  }

  const dataType = assertDataType(payload.dataType);

  const key = assertValidKey(
    payload.key || slugifyKey(payload.label),
    "column key"
  );

  assertKeyNotReserved(key, "Column key");

  if (await findColumnByKey(resolvedTableId, key)) {
    throw conflict(`This table already has a column with key "${key}".`, {
      code: "COLUMN_KEY_TAKEN",
    });
  }

  let config = normalizeTypeConfig(dataType.key, payload.config);

  let relationTableId = null;
  let relationPolicy = null;

  if (dataType.key === "record_reference") {
    const relation = await resolveRelation({
      tableId: resolvedTableId,
      dataType: dataType.key,
      config: { ...config, targetTableId: payload.relationTableId ?? config.targetTableId },
      relationTableId: payload.relationTableId,
    });

    config = normalizeTypeConfig(dataType.key, relation.config);
    relationTableId = relation.relationTableId;
    relationPolicy = relation.relationPolicy;
  } else if (dataType.key === "lookup") {
    const targetTableId = Number(payload.relationTableId ?? config.targetTableId);
    if (!Number.isInteger(targetTableId) || targetTableId <= 0) {
      throw badRequest("A lookup column must specify the target table.", {
        code: "LOOKUP_TARGET_REQUIRED",
      });
    }
    const targetTable = await findTableById(targetTableId);
    if (!targetTable || targetTable.status !== "active") {
      throw badRequest("The target table does not exist or is archived.", {
        code: "TARGET_TABLE_UNAVAILABLE",
      });
    }
    relationTableId = targetTableId;
    relationPolicy = "single";
    config = normalizeTypeConfig(dataType.key, {
      ...config,
      targetTableId,
      targetColumnKey: payload.config?.targetColumnKey || config.targetColumnKey,
      relationColumnKey: payload.config?.relationColumnKey || config.relationColumnKey,
    });
  } else if (payload.relationTableId) {
    throw badRequest("Only a record reference or lookup column can point at another table.", {
      code: "RELATION_TYPE_MISMATCH",
    });
  }

  if (dataType.key === "dropdown") {
    /*
     * normalizeTypeConfig already requires dropdownId; the option set itself is
     * verified so a column cannot be created against a missing definition.
     */
    const dropdown = await findDropdownById(config.dropdownId);

    if (!dropdown || dropdown.status !== "active") {
      throw badRequest("The selected option set is missing or archived.", {
        code: "DROPDOWN_UNAVAILABLE",
      });
    }
  }

  const columnId = await withTransaction(async (connection) => {
    const sortOrder = await nextColumnSortOrder(connection, resolvedTableId);

    const insertId = await insertColumn(connection, {
      tableId: resolvedTableId,
      key,
      label: payload.label,
      description: payload.description ?? null,
      dataType: dataType.key,
      config,
      isRequired: Boolean(payload.isRequired),
      isSearchable: payload.isSearchable !== false,
      isFilterable: payload.isFilterable !== false,
      isVisible: payload.isVisible !== false,
      sortOrder,
      relationTableId,
      relationPolicy,
    });

    // Connect to table's active mapped forms only when explicitly requested
    if (payload.addToForms === true) {
      const [activeMappings] = await connection.execute(
        `SELECT id, form_id FROM form_table_mappings WHERE table_id = ? AND status = 'active'`,
        [resolvedTableId]
      );

      if (activeMappings.length > 0) {
        // Find or create matching field definition
        let fieldId = null;
        const [existingField] = await connection.execute(
          `SELECT id FROM field_definitions WHERE field_key = ? LIMIT 1`,
          [key]
        );

        if (existingField.length > 0) {
          fieldId = existingField[0].id;
          await connection.execute(
            `UPDATE field_definitions SET status = 'active', archived_at = NULL, config = ? WHERE id = ?`,
            [JSON.stringify(config), fieldId]
          );
        } else {
          const [insField] = await connection.execute(
            `INSERT INTO field_definitions (field_key, label, description, data_type, config, is_required, status, created_by, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
            [
              key,
              payload.label,
              payload.description ?? null,
              dataType.key,
              JSON.stringify(config),
              payload.isRequired ? 1 : 0,
              actor?.userId ?? null,
              actor?.userId ?? null,
            ]
          );
          fieldId = insField.insertId;
        }

        for (const mapping of activeMappings) {
          // Check if field is already in form
          const [existingFormField] = await connection.execute(
            `SELECT id FROM form_fields WHERE form_id = ? AND field_id = ? LIMIT 1`,
            [mapping.form_id, fieldId]
          );

          let formFieldId = existingFormField[0]?.id;

          if (!formFieldId) {
            const [maxOrder] = await connection.execute(
              `SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_order FROM form_fields WHERE form_id = ?`,
              [mapping.form_id]
            );
            const nextOrder = maxOrder[0]?.next_order ?? 10;

            const [insFormField] = await connection.execute(
              `INSERT INTO form_fields (form_id, field_id, sort_order) VALUES (?, ?, ?)`,
              [mapping.form_id, fieldId, nextOrder]
            );
            formFieldId = insFormField.insertId;
          }

          // Link in field_column_mappings
          await connection.execute(
            `DELETE FROM field_column_mappings WHERE mapping_id = ? AND (form_field_id = ? OR column_id = ?)`,
            [mapping.id, formFieldId, insertId]
          );
          await connection.execute(
            `INSERT INTO field_column_mappings (mapping_id, form_field_id, column_id) VALUES (?, ?, ?)`,
            [mapping.id, formFieldId, insertId]
          );

          await connection.execute(
            `UPDATE form_definitions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [mapping.form_id]
          );
        }
      }
    }

    await bumpSchemaVersion(connection, resolvedTableId);

    await recordAudit({
      connection,
      actorUserId: actor?.userId ?? null,
      action: "table.column.create",
      entityType: "column",
      entityId: insertId,
      summary: { tableId: resolvedTableId, key, dataType: dataType.key, relationTableId },
      ipAddress: actor?.ipAddress ?? null,
      userAgent: actor?.userAgent ?? null,
    });

    return insertId;
  });

  return findColumnById(columnId);
}

async function assertColumnEditable(tableId, columnId) {
  const table = await getTable(tableId, { includeColumns: false });
  const column = await findColumnById(columnId);

  if (!column || Number(column.tableId) !== Number(table.id)) {
    throw notFound("Column not found.", { code: "COLUMN_NOT_FOUND" });
  }

  /*
   * System columns mirror authentication or audit data owned by the platform.
   * Letting the generic builder alter them would be how a configuration screen
   * breaks login, so they are rejected outright rather than partially guarded.
   */
  if (column.isSystem) {
    throw conflict("This column is managed by the system and cannot be changed.", {
      code: "SYSTEM_COLUMN_LOCKED",
    });
  }

  return column;
}

export async function updateColumnDefinition(tableId, columnId, patch, actor) {
  const column = await assertColumnEditable(tableId, columnId);

  const nextDataType = patch.dataType || column.dataType;

  if (patch.dataType && patch.dataType !== column.dataType) {
    assertDataType(patch.dataType);

    const table = await getTable(tableId, { includeColumns: false });
    const recordCount =
      table.storageKind === "system_users"
        ? await countProfileValuesForColumn(columnId)
        : await countRecordsForTable(tableId);

    if (recordCount > 0) {
      throw conflict(
        `This table already holds ${recordCount} record(s), so the column type cannot change.`,
        { code: "COLUMN_TYPE_LOCKED" }
      );
    }
  }

  let nextConfig =
    patch.config !== undefined || patch.dataType
      ? normalizeTypeConfig(nextDataType, patch.config ?? column.config)
      : column.config;

  let nextRelationTableId = column.relationTableId;
  let nextRelationPolicy = column.relationPolicy;

  if (nextDataType === "record_reference") {
    const relation = await resolveRelation({
      tableId,
      dataType: nextDataType,
      config: nextConfig,
      relationTableId:
        patch.relationTableId !== undefined ? patch.relationTableId : column.relationTableId,
    });

    nextConfig = normalizeTypeConfig(nextDataType, relation.config);
    nextRelationTableId = relation.relationTableId;
    nextRelationPolicy = relation.relationPolicy;
  } else if (nextDataType === "lookup") {
    const targetTableId = Number(
      patch.relationTableId !== undefined ? patch.relationTableId : (nextConfig.targetTableId ?? column.relationTableId)
    );
    if (!Number.isInteger(targetTableId) || targetTableId <= 0) {
      throw badRequest("A lookup column must specify the target table.", {
        code: "LOOKUP_TARGET_REQUIRED",
      });
    }
    const targetTable = await findTableById(targetTableId);
    if (!targetTable || targetTable.status !== "active") {
      throw badRequest("The target table does not exist or is archived.", {
        code: "TARGET_TABLE_UNAVAILABLE",
      });
    }
    nextRelationTableId = targetTableId;
    nextRelationPolicy = "single";
    nextConfig = normalizeTypeConfig(nextDataType, {
      ...nextConfig,
      targetTableId,
      targetColumnKey: patch.config?.targetColumnKey || nextConfig.targetColumnKey,
      relationColumnKey: patch.config?.relationColumnKey || nextConfig.relationColumnKey,
    });
  } else if (patch.relationTableId != null) {
    throw badRequest("Only a record reference or lookup column can point at another table.", {
      code: "RELATION_TYPE_MISMATCH",
    });
  } else {
    nextRelationTableId = null;
    nextRelationPolicy = null;
  }

  await withTransaction(async (connection) => {
    const didUpdate = await updateColumn(connection, columnId, {
      ...patch,
      config: patch.config !== undefined || patch.dataType ? nextConfig : undefined,
      relationTableId: nextRelationTableId,
      relationPolicy: nextRelationPolicy,
    });

    if (didUpdate) {
      if (patch.status === "archived") {
        await connection.execute(
          `DELETE FROM field_column_mappings WHERE column_id = ?`,
          [columnId]
        );
      }

      await bumpSchemaVersion(connection, column.tableId);

      await recordAudit({
        connection,
        actorUserId: actor?.userId ?? null,
        action: patch.status === "archived" ? "table.column.archive" : "table.column.update",
        entityType: "column",
        entityId: columnId,
        summary: { tableId: column.tableId, changedKeys: Object.keys(patch) },
        ipAddress: actor?.ipAddress ?? null,
        userAgent: actor?.userAgent ?? null,
      });
    }
  });

  return findColumnById(columnId);
}

export async function deleteColumn(tableId, columnId, { permanent = false, archiveConnectedFields = false } = {}, actor) {
  const column = await assertColumnEditable(tableId, columnId);

  if (permanent) {
    const table = await getTable(tableId, { includeColumns: false });
    const resolvedTableId = table.id;

    await withTransaction(async (connection) => {
      await deleteColumnPermanently(connection, columnId);
      await bumpSchemaVersion(connection, resolvedTableId);

      await recordAudit({
        connection,
        actorUserId: actor?.userId ?? null,
        action: "table.column.delete",
        entityType: "column",
        entityId: columnId,
        summary: { tableId: resolvedTableId, key: column.key, permanent: true },
        ipAddress: actor?.ipAddress ?? null,
        userAgent: actor?.userAgent ?? null,
      });
    });

    return { id: columnId, deleted: true, permanent: true };
  }

  if (column.status === "archived") {
    return column;
  }

  await withTransaction(async (connection) => {
    await updateColumn(connection, columnId, { status: "archived" });
    await bumpSchemaVersion(connection, column.tableId);

    await recordAudit({
      connection,
      actorUserId: actor?.userId ?? null,
      action: "table.column.archive",
      entityType: "column",
      entityId: columnId,
      summary: { tableId: column.tableId, key: column.key },
      ipAddress: actor?.ipAddress ?? null,
      userAgent: actor?.userAgent ?? null,
    });

    const connected = await findConnectedFieldsForColumn(columnId);
    if (connected.length > 0) {
      const currentConfig = column.config || {};
      await updateColumn(connection, columnId, {
        config: {
          ...currentConfig,
          archivedFormMappings: connected,
        },
      });

      if (archiveConnectedFields) {
        // Remove the field from the specific form(s), NOT archiving the global field definition!
        for (const item of connected) {
          await connection.execute(
            `DELETE FROM form_fields WHERE form_id = ? AND field_id = ?`,
            [item.formId, item.fieldId]
          );

          await recordAudit({
            connection,
            actorUserId: actor?.userId ?? null,
            action: "form.field.remove",
            entityType: "form",
            entityId: item.formId,
            summary: {
              fieldId: item.fieldId,
              removedViaColumnArchive: columnId,
            },
            ipAddress: actor?.ipAddress ?? null,
            userAgent: actor?.userAgent ?? null,
          });
        }
      }
    }

    // Remove any remaining mapping entries pointing to this archived column
    await connection.execute(
      `DELETE FROM field_column_mappings WHERE column_id = ?`,
      [columnId]
    );
  });

  return findColumnById(columnId);
}

export async function restoreColumn(tableId, columnId, { restoreConnectedFields = false } = {}, actor) {
  const column = await findColumnById(columnId);
  if (!column || Number(column.tableId) !== Number(tableId)) {
    throw notFound("Column not found.", { code: "COLUMN_NOT_FOUND" });
  }

  if (column.status === "active") {
    return column;
  }

  await withTransaction(async (connection) => {
    const col = await findColumnById(columnId);
    const archivedMappings = col?.config?.archivedFormMappings || [];

    const cleanedConfig = { ...(col?.config || {}) };
    delete cleanedConfig.archivedFormMappings;

    await updateColumn(connection, columnId, {
      status: "active",
      config: cleanedConfig,
    });
    await bumpSchemaVersion(connection, column.tableId);

    await recordAudit({
      connection,
      actorUserId: actor?.userId ?? null,
      action: "table.column.restore",
      entityType: "column",
      entityId: columnId,
      summary: { tableId: column.tableId, key: column.key },
      ipAddress: actor?.ipAddress ?? null,
      userAgent: actor?.userAgent ?? null,
    });

    if (restoreConnectedFields && archivedMappings.length > 0) {
      for (const item of archivedMappings) {
        // Check if the field is currently in the form
        const [existing] = await connection.execute(
          `SELECT id FROM form_fields WHERE form_id = ? AND field_id = ? LIMIT 1`,
          [item.formId, item.fieldId]
        );

        let formFieldId = existing[0]?.id;

        // If not in the form, re-add it to form_fields (without touching other fields)
        if (!formFieldId) {
          const [maxOrder] = await connection.execute(
            `SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_order FROM form_fields WHERE form_id = ?`,
            [item.formId]
          );
          const nextOrder = maxOrder[0]?.next_order ?? 10;

          const [ins] = await connection.execute(
            `INSERT INTO form_fields (form_id, field_id, sort_order) VALUES (?, ?, ?)`,
            [item.formId, item.fieldId, nextOrder]
          );
          formFieldId = ins.insertId;
        }

        // Ensure field definition itself is active
        await connection.execute(
          `UPDATE field_definitions SET status = 'active', archived_at = NULL WHERE id = ?`,
          [item.fieldId]
        );

        // Reconnect mapping in field_column_mappings
        if (formFieldId && item.mappingId) {
          const [mapRows] = await connection.execute(
            `SELECT id FROM form_table_mappings WHERE id = ? LIMIT 1`,
            [item.mappingId]
          );
          if (mapRows.length > 0) {
            await connection.execute(
              `DELETE FROM field_column_mappings WHERE mapping_id = ? AND (form_field_id = ? OR column_id = ?)`,
              [item.mappingId, formFieldId, columnId]
            );
            await connection.execute(
              `INSERT INTO field_column_mappings (mapping_id, form_field_id, column_id) VALUES (?, ?, ?)`,
              [item.mappingId, formFieldId, columnId]
            );
          }
        }

        await recordAudit({
          connection,
          actorUserId: actor?.userId ?? null,
          action: "form.field.restore",
          entityType: "form",
          entityId: item.formId,
          summary: {
            fieldId: item.fieldId,
            restoredViaColumnRestore: columnId,
          },
          ipAddress: actor?.ipAddress ?? null,
          userAgent: actor?.userAgent ?? null,
        });
      }
    }
  });

  return findColumnById(columnId);
}

export const archiveColumn = (tableId, columnId, actor) =>
  deleteColumn(tableId, columnId, { permanent: false }, actor);

export { findConnectedFieldsForColumn };

export async function reorderTableColumns(tableId, columnIds, actor) {
  const table = await getTable(tableId, { includeColumns: false });
  const resolvedTableId = table.id;
  const columns = await findColumnsByTableId(resolvedTableId, { includeArchived: false });

  /*
   * System columns keep their migration-defined position; only user-managed
   * columns are reordered, and every one of them must appear exactly once.
   */
  const manageable = columns.filter((column) => !column.isSystem);
  const manageableIds = new Set(manageable.map((column) => Number(column.id)));

  const unknown = columnIds.filter((id) => !manageableIds.has(Number(id)));

  if (unknown.length > 0) {
    throw badRequest("Some columns do not belong to this table or are system managed.", {
      code: "COLUMN_MISMATCH",
    });
  }

  if (columnIds.length !== manageable.length) {
    throw badRequest("The new order must include every editable column exactly once.", {
      code: "INCOMPLETE_COLUMN_ORDER",
    });
  }

  await withTransaction(async (connection) => {
    await applyColumnOrder(connection, resolvedTableId, columnIds.map(Number));

    await recordAudit({
      connection,
      actorUserId: actor?.userId ?? null,
      action: "table.column.reorder",
      entityType: "table",
      entityId: resolvedTableId,
      summary: { columnCount: columnIds.length },
      ipAddress: actor?.ipAddress ?? null,
      userAgent: actor?.userAgent ?? null,
    });
  });

  return findColumnsByTableId(resolvedTableId);
}

export async function getTableUsage(tableId) {
  const table = await getTable(tableId, { includeColumns: false });

  const recordCountPromise =
    table.storageKind === "system_users"
      ? countUsersForTable()
      : countRecordsForTable(tableId);

  const [mappingCount, recordCount, relationCount, entityConfigCount, inboundRelations] = await Promise.all([
    countMappingsForTable(tableId),
    recordCountPromise,
    countColumnsUsingRelation(tableId),
    countEntityConfigurationsForTable(tableId),
    findInboundRelationsByTableId(tableId),
  ]);

  return { mappingCount, recordCount, relationCount, entityConfigCount, inboundRelations };
}
