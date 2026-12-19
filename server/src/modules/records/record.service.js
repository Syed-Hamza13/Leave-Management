import { badRequest, conflict, notFound } from "../../lib/appError.js";
import { withTransaction } from "../../lib/transactions.js";
import { db } from "../../config/database.js";
import { parseJsonColumn } from "../../lib/jsonColumn.js";
import { coerceValue, STORAGE_FAMILIES } from "../../lib/dataTypes.js";
import { buildOrderByClause, buildWhereClause } from "../../lib/recordQuery.js";
import { parsePagination, parseSearch, parseSort } from "../../lib/pagination.js";
import { recordAudit } from "../audit/audit.service.js";
import { getActiveTableWithColumns } from "../tables/table.service.js";
import { findTableById, findColumnsByTableId } from "../tables/table.repository.js";
import { findProfileValuesByUserIds } from "../users/user.repository.js";
import { getActiveMappingWithEntries } from "../mappings/mapping.service.js";
import { findOptionByValue } from "../dropdowns/dropdown.repository.js";
import {
  archiveLeaveTypeRecordById,
  buildLeaveTypeDescriptors,
  countActiveLeaveTypeRecords,
  countLeaveTypeRecords,
  findLeaveTypeFacetValues,
  findLeaveTypeRecordById,
  findLeaveTypeRecords,
  insertLeaveTypeRecord,
  mapLeaveTypeRowToRecord,
  updateLeaveTypeRecordValues,
} from "../leave/leaveTypesStorage.repository.js";
import {
  syncRelationOnWrite,
  syncInverseRelationOnWrite,
  hydrateInverseRelationColumns,
} from "../tables/relationSync.service.js";
import {
  SYSTEM_SORT_KEYS,
  archiveRecordById,
  buildRecordDescriptors,
  countActiveRecordsInTable,
  countActiveUsers,
  countActiveOrganizationEntities,
  countRecords,
  findActiveOrganizationEntity,
  findFacetValues,
  findRecordById,
  findRecords,
  insertRecord,
  updateRecordValues,
} from "./record.repository.js";

const DEFAULT_SORT = [{ key: "createdAt", direction: "desc" }];

const FACET_STORAGES = new Set([
  STORAGE_FAMILIES.STRING,
  STORAGE_FAMILIES.NUMBER,
  STORAGE_FAMILIES.DATE,
]);

function isLeaveTypesTable(table) {
  return table?.storageKind === "system_leave_types";
}

function isColumnIncludedForRecordTable(table, column) {
  return !column.isSystem || isLeaveTypesTable(table);
}

/*
 * Records are served for administrator-defined tables and physical system
 * extension tables such as leave_types (`system_leave_types`). The seeded `users`
 * table stays under explicit auth/user service control.
 */
async function assertRecordTable(tableId) {
  const table = await getActiveTableWithColumns(tableId);

  if (table.storageKind !== "managed" && table.storageKind !== "system_leave_types") {
    throw conflict("Records for this table are managed by a dedicated service.", {
      code: "SYSTEM_TABLE_READONLY",
    });
  }

  return table;
}

function editableColumnsByKey(table) {
  const columns = new Map();

  for (const column of table.columns) {
    if (!isColumnIncludedForRecordTable(table, column)) continue;

    columns.set(column.key, column);
  }

  return columns;
}

function fieldError(errors, key, message) {
  if (!errors[key]) errors[key] = [];

  errors[key].push(message);
}

/*
 * Shape and range rules are enforced by the data type registry; the flags it
 * returns mark the values that still need a database lookup (option membership
 * and relation targets) so those run in one pass after the cheap checks.
 *
 * `keyAliases` maps a stored column key back to the key the caller submitted,
 * which is how a mapped form submission reports errors against the field names
 * the user actually saw.
 */
function validateValues({ columnsByKey, values, mode, keyAliases }) {
  const errors = {};
  const data = {};
  const checks = [];

  const reportKey = (key) => keyAliases?.get(key) ?? key;

  for (const [key, value] of Object.entries(values)) {
    const column = columnsByKey.get(key);

    if (!column) {
      fieldError(errors, key, "This column does not exist on the table.");
      continue;
    }

    if (column.dataType === "lookup") {
      // Lookup columns are derived from related table; do not persist in record JSON payload
      continue;
    }

    const required = column.isRequired && mode === "create";

    const result = coerceValue({
      typeKey: column.dataType,
      config: column.config,
      value,
      required,
      label: column.label,
    });

    if (!result.ok) {
      fieldError(errors, reportKey(key), result.message);
      continue;
    }

    if (mode === "update" && column.isRequired && result.value === null) {
      fieldError(errors, reportKey(key), `${column.label} is required and cannot be cleared.`);
      continue;
    }

    data[key] = result.value;

    if (result.requiresMembershipCheck) {
      checks.push({
        kind: "dropdown",
        key: reportKey(key),
        label: column.label,
        dropdownId: column.config?.dropdownId ?? null,
        value: result.value,
      });
    }

    if (result.requiresReferenceCheck) {
      checks.push({
        kind: "reference",
        dataType: column.dataType,
        key: reportKey(key),
        label: column.label,
        targetTableId: column.relationTableId ?? column.config?.targetTableId ?? null,
        entityTypeId: column.config?.entityTypeId ?? null,
        value: result.value,
      });
    }
  }

  if (mode === "create") {
    for (const column of columnsByKey.values()) {
      if (column.dataType === "lookup") continue;
      if (!column.isRequired) continue;

      if (!Object.prototype.hasOwnProperty.call(values, column.key)) {
        fieldError(errors, reportKey(column.key), `${column.label} is required.`);
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    throw badRequest("Some record values are invalid.", {
      code: "INVALID_RECORD_VALUES",
      errors,
    });
  }

  return { data, checks };
}

/*
 * A mapped submission is keyed by form field because that is what the renderer
 * shows. The mapping resolves each field onto the column that stores it, and the
 * value is then validated against the column definition, so storage stays
 * authoritative even where the form overrode the label or the required flag.
 *
 * A submitted field with no mapping entry is rejected rather than dropped: the
 * value has nowhere to go, and silently discarding it would look like a saved
 * form that quietly lost data.
 */
async function resolveMappedValues(formId, tableId, values, table) {
  const mapping = await getActiveMappingWithEntries(formId, tableId);

  const entriesByFieldKey = new Map(
    mapping.entries.map((entry) => [entry.field.key, entry])
  );

  const columnsByKey = new Map();
  const keyAliases = new Map();
  const translated = {};
  const errors = {};

  for (const entry of mapping.entries) {
    columnsByKey.set(entry.column.key, {
      ...entry.column,
      label: entry.field.label || entry.column.label,
      isRequired: Boolean(entry.column.isRequired || entry.field.isRequired),
    });
  }

  for (const [fieldKey, value] of Object.entries(values)) {
    const entry = entriesByFieldKey.get(fieldKey);

    if (!entry) {
      fieldError(errors, fieldKey, "This field is not mapped to a column on the target table.");
      continue;
    }

    const columnKey = entry.column.key;

    translated[columnKey] = value;
    keyAliases.set(columnKey, fieldKey);
  }

  if (Object.keys(errors).length > 0) {
    throw badRequest("Some submitted fields are not mapped.", {
      code: "FIELD_NOT_MAPPED",
      errors,
    });
  }

  const warnings = table.columns
    .filter(
      (column) =>
        column.isRequired &&
        isColumnIncludedForRecordTable(table, column) &&
        !columnsByKey.has(column.key)
    )
    .map(
      (column) =>
        `"${column.label}" is required on the table but is not mapped from this form.`
    );

  return { columnsByKey, keyAliases, values: translated, warnings, mapping };
}

async function runIntegrityChecks(checks) {
  const errors = {};

  for (const check of checks) {
    if (check.kind === "dropdown") {
      if (!check.dropdownId) {
        fieldError(errors, check.key, `${check.label} is not configured with an option set.`);
        continue;
      }

      const option = await findOptionByValue(check.dropdownId, check.value);

      if (!option || !option.isActive) {
        fieldError(errors, check.key, `${check.label} has an unavailable option selected.`);
      }

      continue;
    }

    if (check.kind === "reference") {
      const ids = Array.isArray(check.value) ? check.value : [check.value];

      if (check.dataType === "user_reference") {
        const found = await countActiveUsers(ids);
        if (found !== ids.length) {
          fieldError(
            errors,
            check.key,
            `${check.label} points at a user that does not exist or is inactive.`
          );
        }
        continue;
      }

      if (check.dataType === "entity_reference") {
        const found = await countActiveOrganizationEntities(ids, check.entityTypeId);
        if (found !== ids.length) {
          fieldError(
            errors,
            check.key,
            `${check.label} points at an organization entity that does not exist or is inactive.`
          );
        }
        continue;
      }

      if (!check.targetTableId) {
        fieldError(errors, check.key, `${check.label} is not configured with a target table.`);
        continue;
      }

      const targetTable = await findTableById(check.targetTableId);
      const found =
        targetTable?.storageKind === "system_leave_types"
          ? await countActiveLeaveTypeRecords(ids)
          : await countActiveRecordsInTable(check.targetTableId, ids);

      if (found !== ids.length) {
        fieldError(errors, check.key, `${check.label} points at a record that does not exist.`);
      }

      continue;
    }
  }

  if (Object.keys(errors).length > 0) {
    throw badRequest("Some record values reference unavailable data.", {
      code: "INVALID_RECORD_REFERENCE",
      errors,
    });
  }
}

async function resolveOrganizationEntity(organizationEntityId) {
  if (organizationEntityId === undefined) return undefined;

  if (organizationEntityId === null) return null;

  const entity = await findActiveOrganizationEntity(organizationEntityId);

  if (!entity) {
    throw badRequest("The selected organization entity does not exist or is archived.", {
      code: "ORGANIZATION_ENTITY_INVALID",
    });
  }

  return entity.id;
}

async function hydrateLookupColumns(tableId, records) {
  if (!records || records.length === 0) return records;
  const columns = await findColumnsByTableId(tableId, { includeArchived: false });
  const lookupCols = columns.filter((c) => c.dataType === "lookup" && c.status === "active");
  if (lookupCols.length === 0) return records;

  for (const col of lookupCols) {
    const relationKey = col.config?.relationColumnKey;
    const targetTableId = col.relationTableId || col.config?.targetTableId;
    const targetColumnKey = col.config?.targetColumnKey;

    if (!relationKey || !targetTableId || !targetColumnKey) continue;

    const targetIds = new Set();
    for (const r of records) {
      const val = r.values?.[relationKey];
      if (val !== undefined && val !== null && val !== "") {
        if (Array.isArray(val)) {
          val.forEach((id) => targetIds.add(Number(id)));
        } else if (targetTable?.storageKind === "system_leave_types") {
      const ids = [...targetIds];
      const placeholders = ids.map(() => "?").join(",");
      const targetCols = await findColumnsByTableId(targetTableId, { includeArchived: false });
      const [ltRows] = await db.execute(
        `SELECT * FROM leave_types WHERE id IN (${placeholders})`,
        ids
      );
      const targetMeta = { ...targetTable, columns: targetCols };
      for (const ltRow of ltRows) {
        const mapped = mapLeaveTypeRowToRecord(ltRow, targetMeta);
        targetValuesMap.set(Number(ltRow.id), mapped.values);
      }
    } else {
          targetIds.add(Number(val));
        }
      }
    }

    if (targetIds.size === 0) continue;

    const targetTable = await findTableById(targetTableId);
    const targetValuesMap = new Map();

    if (targetTable?.storageKind === "system_users") {
      const ids = [...targetIds];
      const placeholders = ids.map(() => "?").join(",");
      const [userRows] = await db.execute(
        `SELECT id, email, first_name, last_name FROM users WHERE id IN (${placeholders})`,
        ids
      );
      const profileMap = await findProfileValuesByUserIds(ids);
      for (const u of userRows) {
        const prof = profileMap.get(Number(u.id)) || {};
        targetValuesMap.set(Number(u.id), {
          id: u.id,
          email: u.email,
          first_name: u.first_name,
          last_name: u.last_name,
          name: `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.email,
          ...prof,
        });
      }
    } else if (targetTable?.storageKind === "system_leave_types") {
      const ids = [...targetIds];
      const placeholders = ids.map(() => "?").join(",");
      const targetCols = await findColumnsByTableId(targetTableId, { includeArchived: false });
      const [ltRows] = await db.execute(
        `SELECT * FROM leave_types WHERE id IN (${placeholders})`,
        ids
      );
      const targetMeta = { ...targetTable, columns: targetCols };
      for (const ltRow of ltRows) {
        const mapped = mapLeaveTypeRowToRecord(ltRow, targetMeta);
        targetValuesMap.set(Number(ltRow.id), mapped.values);
      }
    } else {
      const ids = [...targetIds];
      const placeholders = ids.map(() => "?").join(",");
      const [targetRows] = await db.execute(
        `SELECT id, data FROM table_records WHERE table_id = ? AND id IN (${placeholders})`,
        [targetTableId, ...ids]
      );
      for (const tr of targetRows) {
        const parsed = parseJsonColumn(tr.data, {});
        targetValuesMap.set(Number(tr.id), parsed);
      }
    }

    for (const r of records) {
      const refVal = r.values?.[relationKey];
      if (refVal !== undefined && refVal !== null && refVal !== "") {
        if (Array.isArray(refVal)) {
          r.values[col.key] = refVal
            .map((id) => targetValuesMap.get(Number(id))?.[targetColumnKey])
            .filter((v) => v !== undefined && v !== null)
            .join(", ");
        } else if (targetTable?.storageKind === "system_leave_types") {
      const ids = [...targetIds];
      const placeholders = ids.map(() => "?").join(",");
      const targetCols = await findColumnsByTableId(targetTableId, { includeArchived: false });
      const [ltRows] = await db.execute(
        `SELECT * FROM leave_types WHERE id IN (${placeholders})`,
        ids
      );
      const targetMeta = { ...targetTable, columns: targetCols };
      for (const ltRow of ltRows) {
        const mapped = mapLeaveTypeRowToRecord(ltRow, targetMeta);
        targetValuesMap.set(Number(ltRow.id), mapped.values);
      }
    } else {
          const targetRow = targetValuesMap.get(Number(refVal));
          r.values[col.key] = targetRow?.[targetColumnKey] ?? null;
        }
      } else if (targetTable?.storageKind === "system_leave_types") {
      const ids = [...targetIds];
      const placeholders = ids.map(() => "?").join(",");
      const targetCols = await findColumnsByTableId(targetTableId, { includeArchived: false });
      const [ltRows] = await db.execute(
        `SELECT * FROM leave_types WHERE id IN (${placeholders})`,
        ids
      );
      const targetMeta = { ...targetTable, columns: targetCols };
      for (const ltRow of ltRows) {
        const mapped = mapLeaveTypeRowToRecord(ltRow, targetMeta);
        targetValuesMap.set(Number(ltRow.id), mapped.values);
      }
    } else {
        r.values[col.key] = null;
      }
    }
  }

  return records;
}

export async function listRecords(tableId, query) {
  const table = await assertRecordTable(tableId);
  const leaveTypesMode = isLeaveTypesTable(table);

  const descriptors = leaveTypesMode
    ? buildLeaveTypeDescriptors(table.columns)
    : buildRecordDescriptors(table.columns);
  const resolveColumn = (key) => descriptors.get(key) ?? null;

  let searchable = table.columns
    .filter((column) => isColumnIncludedForRecordTable(table, column) && column.isSearchable)
    .map((column) => descriptors.get(column.key))
    .filter(
      (descriptor) =>
        descriptor &&
        (descriptor.storage === STORAGE_FAMILIES.STRING ||
          descriptor.storage === STORAGE_FAMILIES.DATE ||
          descriptor.storage === STORAGE_FAMILIES.NUMBER)
    );

  if (searchable.length === 0) {
    searchable = table.columns
      .filter((column) => isColumnIncludedForRecordTable(table, column) && column.isVisible)
      .map((column) => descriptors.get(column.key))
      .filter(
        (descriptor) =>
          descriptor &&
          (descriptor.storage === STORAGE_FAMILIES.STRING ||
            descriptor.storage === STORAGE_FAMILIES.DATE ||
            descriptor.storage === STORAGE_FAMILIES.NUMBER)
      );
  }

  const allowedSortKeys = [
    ...table.columns
      .filter((column) => isColumnIncludedForRecordTable(table, column))
      .map((column) => column.key),
    ...SYSTEM_SORT_KEYS,
  ];

  /*
   * Pagination and sorting are resolved here rather than in the controller
   * because the sort allow-list comes from the live column definitions.
   */
  const pagination = parsePagination(query);
  const search = parseSearch(query);
  const sortTerms = parseSort(query, allowedSortKeys, DEFAULT_SORT);

  const conditions = leaveTypesMode ? ["lt.status = ?"] : ["r.table_id = ?", "r.status = ?"];
  const baseParams = leaveTypesMode ? [query.status || "active"] : [tableId, query.status || "active"];

  if (!leaveTypesMode && query.organizationEntityId) {
    conditions.push("r.organization_entity_id = ?");
    baseParams.push(query.organizationEntityId);
  }

  const where = buildWhereClause({
    filters: query.filters ?? [],
    search,
    descriptors: searchable,
    resolveColumn,
    base: { sql: conditions.join(" AND "), params: baseParams },
  });

  const orderBy = buildOrderByClause({
    sortTerms,
    resolveColumn,
    fallbackSql: leaveTypesMode ? "lt.id DESC" : "r.id DESC",
  });

  const [records, total] = leaveTypesMode
    ? await Promise.all([
        findLeaveTypeRecords({
          table,
          where,
          orderBy,
          limit: pagination.limit,
          offset: pagination.offset,
        }),
        countLeaveTypeRecords({ where }),
      ])
    : await Promise.all([
        findRecords({
          where,
          orderBy,
          limit: pagination.limit,
          offset: pagination.offset,
        }),
        countRecords({ where }),
      ]);

  await hydrateLookupColumns(table.id, records);
  await hydrateInverseRelationColumns({ tableId: table.id, records });

  return { table, records, total, pagination };
}

export async function getRecord(tableId, recordId) {
  const table = await findTableById(tableId);
  let record = null;

  if (table?.storageKind === "system_leave_types") {
    const columns = await findColumnsByTableId(tableId, { includeArchived: false });
    record = await findLeaveTypeRecordById({ ...table, columns }, recordId);
  } else {
    record = await findRecordById(tableId, recordId);
  }

  if (!record) {
    throw notFound("Record not found.", { code: "RECORD_NOT_FOUND" });
  }

  await hydrateLookupColumns(tableId, [record]);
  await hydrateInverseRelationColumns({ tableId, records: [record] });

  return record;
}

/*
 * Validation and the write are kept apart so a caller that already owns a
 * transaction (the organization module creating an entity plus its profile
 * record) can run the write inside it. All reads stay on the pool, matching the
 * rest of the service; only the committed-state reads a caller performs itself.
 */
async function prepareCreate(tableId, payload, options = {}) {
  const table = await assertRecordTable(tableId);

  let columnsByKey = editableColumnsByKey(table);
  let keyAliases = null;
  let values = payload.values;
  let warnings = [];

  if (payload.formId) {
    const mapped = await resolveMappedValues(payload.formId, tableId, payload.values, table);

    columnsByKey = mapped.columnsByKey;
    keyAliases = mapped.keyAliases;
    values = mapped.values;
    warnings = mapped.warnings;
  }

  const { data, checks } = validateValues({
    columnsByKey,
    values,
    mode: "create",
    keyAliases,
  });

  await runIntegrityChecks(checks);

  /*
   * An entity created in the same transaction is not yet visible to a pooled
   * read, so the caller passes the identifier it already resolved.
   */
  const organizationEntityId = options.entityResolved
    ? options.organizationEntityId ?? null
    : await resolveOrganizationEntity(payload.organizationEntityId);

  return { table, data, organizationEntityId, warnings, formId: payload.formId ?? null };
}

async function writeCreate(connection, tableId, prepared, actor) {
  const recordId = isLeaveTypesTable(prepared.table)
    ? await insertLeaveTypeRecord(connection, {
        table: prepared.table,
        data: prepared.data,
        actorUserId: actor?.userId ?? null,
      })
    : await insertRecord(connection, {
        tableId,
        schemaVersion: prepared.table.schemaVersion,
        data: prepared.data,
        organizationEntityId: prepared.organizationEntityId,
        actorUserId: actor?.userId ?? null,
      });

  await syncRelationOnWrite({
    connection,
    sourceTableId: tableId,
    sourceRecordId: recordId,
    values: prepared.data,
    previousValues: {},
  });

  await syncInverseRelationOnWrite({
    connection,
    tableId,
    recordId,
    values: prepared.data,
    previousValues: {},
  });

  await recordAudit({
    connection,
    actorUserId: actor?.userId ?? null,
    action: "record.create",
    entityType: "record",
    entityId: recordId,
    summary: {
      tableId,
      schemaVersion: prepared.table.schemaVersion,
      valueKeys: Object.keys(prepared.data),
      formId: prepared.formId,
    },
    ipAddress: actor?.ipAddress ?? null,
    userAgent: actor?.userAgent ?? null,
  });

  return recordId;
}

export async function createRecord(tableId, payload, actor) {
  const prepared = await prepareCreate(tableId, payload);

  const recordId = await withTransaction((connection) =>
    writeCreate(connection, tableId, prepared, actor)
  );

  const record = await getRecord(tableId, recordId);

  return { ...record, warnings: prepared.warnings };
}

export async function createRecordInTransaction(connection, tableId, payload, actor, options) {
  const prepared = await prepareCreate(tableId, payload, options);

  const recordId = await writeCreate(connection, tableId, prepared, actor);

  return { recordId, warnings: prepared.warnings };
}

async function prepareUpdate(tableId, recordId, payload) {
  const table = await assertRecordTable(tableId);
  const existing = await getRecord(tableId, recordId);

  if (existing.status !== "active") {
    throw conflict("This record is archived and cannot be changed.", {
      code: "RECORD_ARCHIVED",
    });
  }

  let columnsByKey = editableColumnsByKey(table);
  let keyAliases = null;
  let values = payload.values;
  let warnings = [];

  if (payload.formId) {
    const mapped = await resolveMappedValues(payload.formId, tableId, payload.values, table);

    columnsByKey = mapped.columnsByKey;
    keyAliases = mapped.keyAliases;
    values = mapped.values;
    warnings = mapped.warnings;
  }

  const { data: patch, checks } = validateValues({
    columnsByKey,
    values,
    mode: "update",
    keyAliases,
  });

  await runIntegrityChecks(checks);

  const organizationEntityId = await resolveOrganizationEntity(payload.organizationEntityId);

  /*
   * Values written under an older definition are preserved as stored. Only the
   * submitted keys are re-validated, so archiving a column later cannot make an
   * unrelated edit fail, and the row is stamped with the version it now matches.
   */
  return {
    table,
    merged: { ...existing.values, ...patch },
    existingValues: existing.values,
    changedKeys: Object.keys(patch),
    organizationEntityId,
    warnings,
    formId: payload.formId ?? null,
  };
}

async function writeUpdate(connection, tableId, recordId, prepared, actor) {
  if (isLeaveTypesTable(prepared.table)) {
    await updateLeaveTypeRecordValues(connection, {
      table: prepared.table,
      recordId,
      mergedData: prepared.merged,
      actorUserId: actor?.userId ?? null,
    });
  } else {
    await updateRecordValues(connection, recordId, {
      data: prepared.merged,
      schemaVersion: prepared.table.schemaVersion,
      organizationEntityId: prepared.organizationEntityId,
      actorUserId: actor?.userId ?? null,
    });
  }

  await syncRelationOnWrite({
    connection,
    sourceTableId: tableId,
    sourceRecordId: recordId,
    values: prepared.merged,
    previousValues: prepared.existingValues || {},
  });

  await syncInverseRelationOnWrite({
    connection,
    tableId,
    recordId,
    values: prepared.merged,
    previousValues: prepared.existingValues || {},
  });

  await recordAudit({
    connection,
    actorUserId: actor?.userId ?? null,
    action: "record.update",
    entityType: "record",
    entityId: recordId,
    summary: { tableId, changedKeys: prepared.changedKeys, formId: prepared.formId },
    ipAddress: actor?.ipAddress ?? null,
    userAgent: actor?.userAgent ?? null,
  });
}

export async function updateRecord(tableId, recordId, payload, actor) {
  const prepared = await prepareUpdate(tableId, recordId, payload);

  await withTransaction((connection) =>
    writeUpdate(connection, tableId, recordId, prepared, actor)
  );

  const record = await getRecord(tableId, recordId);

  return { ...record, warnings: prepared.warnings };
}

export async function updateRecordInTransaction(
  connection,
  tableId,
  recordId,
  payload,
  actor
) {
  const prepared = await prepareUpdate(tableId, recordId, payload);

  await writeUpdate(connection, tableId, recordId, prepared, actor);

  return { warnings: prepared.warnings };
}

/*
 * Deletion is an archive. Records are referenced by organization entities and
 * by relation columns in other tables, so rows are never removed outright.
 */
export async function archiveRecord(tableId, recordId, actor) {
  const table = await findTableById(tableId);
  const existing = await getRecord(tableId, recordId);

  /*
   * A second archive is refused rather than silently accepted: the row is
   * already out of the active list, so answering 200 would tell the caller
   * something changed when nothing did.
   */
  if (existing.status === "archived") {
    throw conflict("This record is already archived.", { code: "RECORD_ARCHIVED" });
  }

  await withTransaction(async (connection) => {
    const archived = isLeaveTypesTable(table)
      ? await archiveLeaveTypeRecordById(connection, recordId, actor?.userId ?? null)
      : await archiveRecordById(connection, recordId, actor?.userId ?? null);

    if (!archived) {
      throw conflict("This record has already been archived.", { code: "RECORD_ARCHIVED" });
    }

    await recordAudit({
      connection,
      actorUserId: actor?.userId ?? null,
      action: "record.archive",
      entityType: "record",
      entityId: recordId,
      summary: { tableId },
      ipAddress: actor?.ipAddress ?? null,
      userAgent: actor?.userAgent ?? null,
    });
  });

  return getRecord(tableId, recordId);
}

export async function listFacetValues(tableId, query) {
  const table = await assertRecordTable(tableId);
  const leaveTypesMode = isLeaveTypesTable(table);

  const column = table.columns.find(
    (entry) => entry.key === query.column && isColumnIncludedForRecordTable(table, entry)
  );

  if (!column) {
    throw badRequest(`"${query.column}" cannot be used for filtering or sorting.`, {
      code: "INVALID_COLUMN",
    });
  }

  if (!column.isFilterable) {
    throw badRequest(`"${query.column}" is not filterable.`, { code: "COLUMN_NOT_FILTERABLE" });
  }

  const descriptors = leaveTypesMode
    ? buildLeaveTypeDescriptors([column])
    : buildRecordDescriptors([column]);
  const descriptor = descriptors.get(column.key);

  if (!descriptor || !FACET_STORAGES.has(descriptor.storage)) {
    throw badRequest(`"${query.column}" does not support distinct value lookups.`, {
      code: "FACET_UNSUPPORTED",
    });
  }

  const pagination = parsePagination(query);
  const search = parseSearch(query);

  const { values, total } = leaveTypesMode
    ? await findLeaveTypeFacetValues({
        descriptor,
        search,
        limit: pagination.limit,
        offset: pagination.offset,
      })
    : await findFacetValues({
        descriptor,
        tableId,
        search,
        limit: pagination.limit,
        offset: pagination.offset,
      });

  return { values, total, pagination };
}
