import { db } from "../../config/database.js";
import { conflict } from "../../lib/appError.js";
import { getDataType, STORAGE_FAMILIES } from "../../lib/dataTypes.js";
import { recordJsonPath } from "../../lib/identifiers.js";
import { parseJsonColumn, stringifyJsonColumn } from "../../lib/jsonColumn.js";
import { limitClause } from "../../lib/pagination.js";
import { escapeLikePattern } from "../../lib/recordQuery.js";

const LEAVE_TYPE_PHYSICAL_COLUMNS = new Map([
  ["leave_type", { kind: "string" }],
  ["pay_type", { kind: "string", defaultVal: "paid" }],
  ["balance", { kind: "number", defaultVal: 0 }],
  ["carry_forward", { kind: "boolean", defaultVal: false }],
  ["leave_unit", { kind: "string", defaultVal: "days" }],
  ["entitlement_period", { kind: "string", defaultVal: "1_year" }],
  ["accrual_frequency", { kind: "string", defaultVal: "yearly" }],
  ["accrual_start_month", { kind: "string", defaultVal: null }],
  ["accrual_end_month", { kind: "string", defaultVal: null }],
  ["accrual_amount", { kind: "number", defaultVal: null }],
  ["final_accrual_month", { kind: "string", defaultVal: null }],
  ["final_accrual_amount", { kind: "number", defaultVal: null }],
]);

function normalizePhysicalValue(physicalCol, raw) {
  const spec = LEAVE_TYPE_PHYSICAL_COLUMNS.get(physicalCol);
  if (!spec) return raw;
  if (raw === undefined || raw === null || raw === "") {
    return spec.defaultVal ?? null;
  }
  if (spec.kind === "boolean") {
    return raw ? 1 : 0;
  }
  if (spec.kind === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : spec.defaultVal ?? null;
  }
  return String(raw).trim();
}

export function mapLeaveTypeRowToRecord(row, table) {
  const custom = parseJsonColumn(row.custom_values, {});
  const values = { ...custom };

  for (const col of table?.columns ?? []) {
    if (col.status !== "active") continue;
    const phys = col.physicalColumn;
    if (phys && LEAVE_TYPE_PHYSICAL_COLUMNS.has(phys)) {
      const spec = LEAVE_TYPE_PHYSICAL_COLUMNS.get(phys);
      const val = row[phys];
      if (val === null || val === undefined) {
        values[col.key] = null;
      } else if (spec.kind === "boolean") {
        values[col.key] = Boolean(val);
      } else if (spec.kind === "number") {
        values[col.key] = Number(val);
      } else {
        values[col.key] = val;
      }
    } else if (!Object.prototype.hasOwnProperty.call(values, col.key)) {
      values[col.key] = null;
    }
  }

  return {
    id: Number(row.id),
    tableId: Number(table?.id ?? 0),
    schemaVersion: table?.schemaVersion ?? 1,
    values,
    organizationEntityId: null,
    status: row.status,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

function textLiteral(value) {
  return { sql: "?", params: [value] };
}

function jsonLiteral(value) {
  return { sql: "CAST(? AS JSON)", params: [JSON.stringify(value)] };
}

const LEAVE_TYPE_SYSTEM_DESCRIPTORS = [
  {
    key: "id",
    storage: STORAGE_FAMILIES.NUMBER,
    dataTypeKey: "number",
    config: {},
    accessor: () => ({ sql: "lt.id", params: [] }),
    literal: textLiteral,
  },
  {
    key: "status",
    storage: STORAGE_FAMILIES.STRING,
    dataTypeKey: "text",
    config: {},
    accessor: () => ({ sql: "lt.status", params: [] }),
    literal: textLiteral,
  },
  {
    key: "createdBy",
    storage: STORAGE_FAMILIES.NUMBER,
    dataTypeKey: "number",
    config: {},
    accessor: () => ({ sql: "lt.created_by", params: [] }),
    literal: textLiteral,
  },
  {
    key: "createdAt",
    storage: STORAGE_FAMILIES.DATE,
    dataTypeKey: "date",
    config: {},
    accessor: () => ({ sql: "DATE(lt.created_at)", params: [] }),
    literal: textLiteral,
  },
  {
    key: "updatedAt",
    storage: STORAGE_FAMILIES.DATE,
    dataTypeKey: "date",
    config: {},
    accessor: () => ({ sql: "DATE(lt.updated_at)", params: [] }),
    literal: textLiteral,
  },
];

export function buildLeaveTypeDescriptors(columns = []) {
  const descriptors = new Map();

  for (const column of columns) {
    const type = getDataType(column.dataType);
    if (!type) continue;

    const phys = column.physicalColumn;
    if (phys && LEAVE_TYPE_PHYSICAL_COLUMNS.has(phys)) {
      const colExpr = `lt.${phys}`;
      descriptors.set(column.key, {
        key: column.key,
        storage: type.storage,
        dataTypeKey: type.key,
        config: column.config,
        accessor: () => ({ sql: colExpr, params: [] }),
        literal:
          type.storage === STORAGE_FAMILIES.BOOLEAN
            ? (v) => ({ sql: "?", params: [v ? 1 : 0] })
            : textLiteral,
      });
      continue;
    }

    if (column.isSystem) continue;

    const path = recordJsonPath(column.key);
    if (type.storage === STORAGE_FAMILIES.NUMBER) {
      descriptors.set(column.key, {
        key: column.key,
        storage: type.storage,
        dataTypeKey: type.key,
        config: column.config,
        accessor: () => ({
          sql: "CAST(JSON_EXTRACT(lt.custom_values, ?) AS DECIMAL(30,6))",
          params: [path],
        }),
        literal: textLiteral,
      });
    } else if (type.storage === STORAGE_FAMILIES.BOOLEAN) {
      descriptors.set(column.key, {
        key: column.key,
        storage: type.storage,
        dataTypeKey: type.key,
        config: column.config,
        accessor: () => ({ sql: "JSON_EXTRACT(lt.custom_values, ?)", params: [path] }),
        literal: (value) => jsonLiteral(Boolean(value)),
      });
    } else if (type.storage === STORAGE_FAMILIES.REFERENCE) {
      if (!column.config?.allowMultiple) {
        descriptors.set(column.key, {
          key: column.key,
          storage: type.storage,
          dataTypeKey: type.key,
          config: column.config,
          accessor: () => ({ sql: "JSON_EXTRACT(lt.custom_values, ?)", params: [path] }),
          literal: (value) => jsonLiteral(Number(value)),
        });
      }
    } else {
      descriptors.set(column.key, {
        key: column.key,
        storage: type.storage,
        dataTypeKey: type.key,
        config: column.config,
        accessor: () => ({ sql: "JSON_UNQUOTE(JSON_EXTRACT(lt.custom_values, ?))", params: [path] }),
        literal: textLiteral,
      });
    }
  }

  for (const descriptor of LEAVE_TYPE_SYSTEM_DESCRIPTORS) {
    if (!descriptors.has(descriptor.key)) descriptors.set(descriptor.key, descriptor);
  }

  return descriptors;
}

export async function findLeaveTypeRecords({ table, where, orderBy, limit, offset }) {
  const [rows] = await db.execute(
    `
      SELECT lt.*
      FROM leave_types lt
      ${where.sql}
      ${orderBy.sql}
      ${limitClause(limit, offset)}
    `,
    [...where.params, ...orderBy.params]
  );

  return rows.map((r) => mapLeaveTypeRowToRecord(r, table));
}

export async function countLeaveTypeRecords({ where }) {
  const [rows] = await db.execute(
    `
      SELECT COUNT(*) AS total
      FROM leave_types lt
      ${where.sql}
    `,
    where.params
  );

  return Number(rows[0]?.total || 0);
}

export async function findLeaveTypeRecordById(table, recordId) {
  const [rows] = await db.execute(
    `SELECT * FROM leave_types WHERE id = ? LIMIT 1`,
    [recordId]
  );
  return rows[0] ? mapLeaveTypeRowToRecord(rows[0], table) : null;
}

export async function countActiveLeaveTypeRecords(recordIds = null) {
  if (Array.isArray(recordIds)) {
    if (recordIds.length === 0) return 0;
    const placeholders = recordIds.map(() => "?").join(", ");
    const [rows] = await db.execute(
      `SELECT COUNT(DISTINCT id) AS total FROM leave_types WHERE status = 'active' AND id IN (${placeholders})`,
      recordIds
    );
    return Number(rows[0]?.total || 0);
  }

  const [rows] = await db.execute(
    `SELECT COUNT(*) AS total FROM leave_types WHERE status = 'active'`
  );
  return Number(rows[0]?.total || 0);
}

export async function findLeaveTypeFacetValues({ descriptor, search, limit, offset }) {
  const { sql: expression, params: expressionParams } = descriptor.accessor();
  const searchable =
    descriptor.storage === STORAGE_FAMILIES.STRING
      ? { sql: expression, params: expressionParams }
      : { sql: `CAST(${expression} AS CHAR)`, params: expressionParams };

  const conditions = ["lt.status = 'active'", `${expression} IS NOT NULL`];
  const conditionParams = [...expressionParams];

  if (search) {
    conditions.push(`${searchable.sql} LIKE ? ESCAPE '!'`);
    conditionParams.push(...searchable.params, `%${escapeLikePattern(search)}%`);
  }

  const whereSql = `WHERE ${conditions.join(" AND ")}`;

  const [rows] = await db.execute(
    `
      SELECT ${expression} AS facet_value
      FROM leave_types lt
      ${whereSql}
      GROUP BY facet_value
      ORDER BY facet_value ASC
      ${limitClause(limit, offset)}
    `,
    [...expressionParams, ...conditionParams]
  );

  const [countRows] = await db.execute(
    `
      SELECT COUNT(DISTINCT ${expression}) AS total
      FROM leave_types lt
      ${whereSql}
    `,
    [...expressionParams, ...conditionParams]
  );

  return {
    values: rows.map((row) => row.facet_value),
    total: Number(countRows[0]?.total || 0),
  };
}

function splitPayloadToPhysicalAndCustom(table, values) {
  const colByKey = new Map((table?.columns ?? []).map((c) => [c.key, c]));
  const physical = {};
  const custom = {};

  for (const [key, val] of Object.entries(values || {})) {
    const col = colByKey.get(key);
    const phys = col?.physicalColumn;
    if (phys && LEAVE_TYPE_PHYSICAL_COLUMNS.has(phys)) {
      physical[phys] = normalizePhysicalValue(phys, val);
    } else {
      custom[key] = val;
    }
  }

  return { physical, custom };
}

export async function insertLeaveTypeRecord(connection, { table, data, actorUserId }) {
  const { physical, custom } = splitPayloadToPhysicalAndCustom(table, data);
  const leaveTypeName = String(physical.leave_type || "").trim();

  if (!leaveTypeName) {
    throw conflict("Leave Type name is required.", { code: "LEAVE_TYPE_REQUIRED" });
  }

  const [dupRows] = await connection.execute(
    `SELECT id FROM leave_types WHERE LOWER(leave_type) = LOWER(?) AND status = 'active' LIMIT 1`,
    [leaveTypeName]
  );
  if (dupRows.length > 0) {
    throw conflict(`A leave type named "${leaveTypeName}" already exists.`, {
      code: "LEAVE_TYPE_DUPLICATE",
    });
  }

  const [result] = await connection.execute(
    `
      INSERT INTO leave_types (
        leave_type, pay_type, balance, carry_forward, leave_unit, entitlement_period,
        accrual_frequency, accrual_start_month, accrual_end_month, accrual_amount,
        final_accrual_month, final_accrual_amount, custom_values,
        status, created_by, updated_by
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `,
    [
      leaveTypeName,
      physical.pay_type === "unpaid" ? "unpaid" : "paid",
      physical.balance ?? 0,
      physical.carry_forward ?? 0,
      physical.leave_unit ?? "days",
      physical.entitlement_period ?? "1_year",
      physical.accrual_frequency ?? "yearly",
      physical.accrual_start_month ?? null,
      physical.accrual_end_month ?? null,
      physical.accrual_amount ?? null,
      physical.final_accrual_month ?? null,
      physical.final_accrual_amount ?? null,
      stringifyJsonColumn(custom),
      actorUserId ?? null,
      actorUserId ?? null,
    ]
  );

  return result.insertId;
}

export async function updateLeaveTypeRecordValues(
  connection,
  { table, recordId, mergedData, actorUserId }
) {
  const [existingRows] = await connection.execute(
    `SELECT id, leave_type FROM leave_types WHERE id = ? AND status = 'active' LIMIT 1`,
    [recordId]
  );
  if (existingRows.length === 0) return false;

  const previousName = String(existingRows[0].leave_type || "").trim();
  const { physical, custom } = splitPayloadToPhysicalAndCustom(table, mergedData);
  const nextName = String(physical.leave_type ?? previousName).trim();

  if (nextName && nextName.toLowerCase() !== previousName.toLowerCase()) {
    const [dupRows] = await connection.execute(
      `SELECT id FROM leave_types WHERE LOWER(leave_type) = LOWER(?) AND status = 'active' AND id <> ? LIMIT 1`,
      [nextName, recordId]
    );
    if (dupRows.length > 0) {
      throw conflict(`A leave type named "${nextName}" already exists.`, {
        code: "LEAVE_TYPE_DUPLICATE",
      });
    }
  }

  const assignments = ["custom_values = ?", "updated_by = ?"];
  const params = [stringifyJsonColumn(custom), actorUserId ?? null];

  for (const physCol of LEAVE_TYPE_PHYSICAL_COLUMNS.keys()) {
    if (Object.prototype.hasOwnProperty.call(physical, physCol)) {
      assignments.push(`${physCol} = ?`);
      params.push(physical[physCol]);
    }
  }

  params.push(recordId);

  await connection.execute(
    `
      UPDATE leave_types
      SET ${assignments.join(", ")}
      WHERE id = ? AND status = 'active'
    `,
    params
  );

  // Keep linked tables and policies consistent when leave_type is renamed
  if (nextName && nextName !== previousName) {
    await connection.execute(
      `UPDATE user_leave_balances SET leave_type = ? WHERE leave_type_record_id = ?`,
      [nextName, recordId]
    );

    const settingKeys = ["leave_eligibility_rules", "leave_usage_policies"];
    for (const sKey of settingKeys) {
      const [sRows] = await connection.execute(
        `SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1`,
        [sKey]
      );
      if (sRows.length > 0) {
        const list = parseJsonColumn(sRows[0].setting_value, []);
        if (Array.isArray(list)) {
          let dirty = false;
          const nextList = list.map((item) => {
            const idMatch =
              item?.leaveTypeRecordId != null &&
              Number(item.leaveTypeRecordId) === Number(recordId);
            const nameMatch =
              String(item?.leaveType || "").trim().toLowerCase() === previousName.toLowerCase();
            if (idMatch || nameMatch) {
              dirty = true;
              return { ...item, leaveType: nextName, leaveTypeRecordId: Number(recordId) };
            }
            return item;
          });
          if (dirty) {
            await connection.execute(
              `UPDATE app_settings SET setting_value = ?, updated_by = ? WHERE setting_key = ?`,
              [stringifyJsonColumn(nextList), actorUserId ?? null, sKey]
            );
          }
        }
      }
    }

    const [lrTableRows] = await connection.execute(
      `SELECT id FROM table_definitions WHERE table_key = 'leave_requests' AND status = 'active' LIMIT 1`
    );
    if (lrTableRows.length > 0) {
      await connection.execute(
        `
          UPDATE table_records
          SET data = JSON_SET(data, '$.leave_type', ?), updated_by = ?
          WHERE table_id = ?
            AND LOWER(JSON_UNQUOTE(JSON_EXTRACT(data, '$.leave_type'))) = LOWER(?)
        `,
        [nextName, actorUserId ?? null, Number(lrTableRows[0].id), previousName]
      );
    }
  }

  return true;
}

export async function archiveLeaveTypeRecordById(connection, recordId, actorUserId) {
  const [result] = await connection.execute(
    `
      UPDATE leave_types
      SET status = 'archived',
          archived_at = CURRENT_TIMESTAMP(3),
          updated_by = ?
      WHERE id = ? AND status = 'active'
    `,
    [actorUserId ?? null, recordId]
  );

  return result.affectedRows > 0;
}
