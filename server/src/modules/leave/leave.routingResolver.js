import { db } from "../../config/database.js";
import { parseJsonColumn } from "../../lib/jsonColumn.js";

function extractIds(val) {
  if (val === null || val === undefined || val === "") return [];
  if (Array.isArray(val)) {
    return val.map(Number).filter((id) => Number.isInteger(id) && id > 0);
  }
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? [num] : [];
}

function getSingularAndPluralKeys(key) {
  const clean = String(key || "").trim();
  if (!clean) return [];
  const singular = clean.replace(/s$/, "");
  const plural = clean.endsWith("s") ? clean : `${clean}s`;
  return Array.from(new Set([clean, singular, plural]));
}

/**
 * Loads the active organization graph: tables, columns, entity types, entities,
 * standalone table records, and belonging edges so direct and indirect multi-hop
 * table relations (e.g. User -> Team -> Project -> Programme) resolve cleanly.
 */
export async function loadRoutingGraph() {
  const [tableRows] = await db.execute(
    `SELECT id, table_key, label, storage_kind
     FROM table_definitions
     WHERE status = 'active'`
  );

  const [colRows] = await db.execute(
    `SELECT id, table_id, column_key, label, data_type, config, relation_table_id
     FROM column_definitions
     WHERE status = 'active'`
  );

  const [entityTypeRows] = await db.execute(
    `SELECT id, type_key, label, parent_type_id
     FROM organization_entity_types
     WHERE status = 'active'`
  );

  const [entityConfigRows] = await db.execute(
    `SELECT entity_type_id, table_id
     FROM entity_type_configurations
     WHERE scope = 'profile' AND is_active = 1`
  );

  const [entityRows] = await db.execute(`
    SELECT
      e.id,
      e.entity_type_id,
      e.name,
      e.parent_entity_id,
      e.profile_record_id,
      et.type_key,
      et.label AS type_label,
      pr.data AS profile_data
    FROM organization_entities e
    INNER JOIN organization_entity_types et ON et.id = e.entity_type_id
    LEFT JOIN table_records pr ON pr.id = e.profile_record_id
    WHERE e.status = 'active' AND et.status = 'active'
  `);

  const [recordRows] = await db.execute(`
    SELECT tr.id, tr.table_id, td.table_key, td.label AS table_label, tr.data
    FROM table_records tr
    INNER JOIN table_definitions td ON td.id = tr.table_id
    WHERE tr.status = 'active'
      AND td.status = 'active'
      AND td.storage_kind = 'managed'
      AND td.table_key NOT IN ('leave_requests', 'leave_balances', 'leave_policy')
  `);

  const tablesById = new Map();
  const tablesByKey = new Map();
  for (const t of tableRows) {
    const mapped = {
      id: Number(t.id),
      key: t.table_key,
      label: t.label,
      storageKind: t.storage_kind,
    };
    tablesById.set(mapped.id, mapped);
    tablesByKey.set(mapped.key, mapped);
  }

  const colsByTableId = new Map();
  for (const c of colRows) {
    const colObj = {
      id: Number(c.id),
      tableId: Number(c.table_id),
      columnKey: c.column_key,
      label: c.label,
      dataType: c.data_type,
      config: parseJsonColumn(c.config, {}),
      relationTableId: c.relation_table_id ? Number(c.relation_table_id) : null,
    };
    if (!colsByTableId.has(colObj.tableId)) {
      colsByTableId.set(colObj.tableId, []);
    }
    colsByTableId.get(colObj.tableId).push(colObj);
  }

  const entityTypeToTableId = new Map();
  for (const ec of entityConfigRows) {
    entityTypeToTableId.set(Number(ec.entity_type_id), Number(ec.table_id));
  }

  const entityTypesById = new Map();
  for (const et of entityTypeRows) {
    const etId = Number(et.id);
    let tableId = entityTypeToTableId.get(etId) || null;
    if (!tableId) {
      for (const candidateKey of getSingularAndPluralKeys(et.type_key)) {
        const tbl = tablesByKey.get(candidateKey);
        if (tbl) {
          tableId = tbl.id;
          break;
        }
      }
    }
    entityTypesById.set(etId, {
      id: etId,
      typeKey: et.type_key,
      label: et.label,
      parentTypeId: et.parent_type_id ? Number(et.parent_type_id) : null,
      tableId,
    });
  }

  const nodes = [];
  const byUid = new Map();
  const byEntityId = new Map();
  const byRecordId = new Map();
  const byTableKey = new Map();

  function addNode(node) {
    nodes.push(node);
    byUid.set(node.uid, node);
    if (node.entityId) byEntityId.set(node.entityId, node);
    if (node.recordId) byRecordId.set(node.recordId, node);
    if (node.tableKey) {
      if (!byTableKey.has(node.tableKey)) byTableKey.set(node.tableKey, []);
      byTableKey.get(node.tableKey).push(node);
    }
  }

  const recordById = new Map();
  for (const tr of recordRows) {
    recordById.set(Number(tr.id), {
      id: Number(tr.id),
      tableId: Number(tr.table_id),
      tableKey: tr.table_key,
      tableLabel: tr.table_label,
      data: parseJsonColumn(tr.data, {}),
    });
  }

  const consumedRecordIds = new Set();

  for (const er of entityRows) {
    const entityId = Number(er.id);
    const entityTypeId = Number(er.entity_type_id);
    const recordId = er.profile_record_id ? Number(er.profile_record_id) : null;
    const rec = recordId ? recordById.get(recordId) : null;
    const etMeta = entityTypesById.get(entityTypeId);
    const tableId = rec?.tableId || etMeta?.tableId || null;
    const tableKey = rec?.tableKey || (tableId ? tablesById.get(tableId)?.key : null) || er.type_key;

    if (recordId) consumedRecordIds.add(recordId);

    const values = {
      ...(rec?.data || {}),
      ...parseJsonColumn(er.profile_data, {}),
    };

    addNode({
      uid: `ent:${entityId}`,
      entityId,
      recordId,
      entityTypeId,
      typeKey: er.type_key,
      typeLabel: er.type_label,
      tableId,
      tableKey,
      name: er.name,
      parentEntityId: er.parent_entity_id ? Number(er.parent_entity_id) : null,
      values,
    });
  }

  // Merge standalone managed table records not already represented as organization entities
  for (const rec of recordById.values()) {
    if (consumedRecordIds.has(rec.id)) continue;

    const recordName =
      rec.data.council_name ||
      rec.data.team_name ||
      rec.data.center_name ||
      rec.data.project_name ||
      rec.data.programme_name ||
      rec.data.name ||
      rec.data.title ||
      `Record #${rec.id}`;

    addNode({
      uid: `rec:${rec.id}`,
      entityId: null,
      recordId: rec.id,
      entityTypeId: null,
      typeKey: rec.tableKey.replace(/s$/, ""),
      typeLabel: rec.tableLabel,
      tableId: rec.tableId,
      tableKey: rec.tableKey,
      name: String(recordName),
      parentEntityId: null,
      values: rec.data,
    });
  }

  // Build belonging / upward parent adjacency graph & 1-hop forward multi-ref map
  const parentsOfUid = new Map();
  const forwardMultiRefs = new Map();

  function addParentEdge(childUid, parentUid) {
    if (!childUid || !parentUid || childUid === parentUid) return;
    if (!parentsOfUid.has(childUid)) parentsOfUid.set(childUid, new Set());
    parentsOfUid.get(childUid).add(parentUid);
  }

  function resolveReferencedNodes(col, rawVal) {
    const ids = extractIds(rawVal);
    if (ids.length === 0) return [];
    const matched = [];
    for (const id of ids) {
      let target = null;
      if (col.dataType === "entity_reference") {
        target = byEntityId.get(id) || null;
        if (target && col.config?.entityTypeId && target.entityTypeId !== Number(col.config.entityTypeId)) {
          target = null;
        }
      } else if (col.dataType === "record_reference") {
        target = byRecordId.get(id) || null;
        const expectedTableId = col.relationTableId || col.config?.targetTableId;
        if (target && expectedTableId && target.tableId !== Number(expectedTableId)) {
          target = null;
        }
      }
      if (target) matched.push(target);
    }
    return matched;
  }

  for (const node of nodes) {
    if (node.parentEntityId) {
      const parentNode = byEntityId.get(node.parentEntityId);
      if (parentNode) addParentEdge(node.uid, parentNode.uid);
    }

    if (!node.tableId) continue;
    const cols = colsByTableId.get(node.tableId) || [];
    for (const col of cols) {
      if (col.dataType !== "entity_reference" && col.dataType !== "record_reference") {
        continue;
      }
      const targets = resolveReferencedNodes(col, node.values?.[col.columnKey]);
      if (targets.length === 0) continue;

      if (!col.config?.allowMultiple) {
        // Single-value reference on child points UP to parent container
        for (const t of targets) addParentEdge(node.uid, t.uid);
      } else {
        // Multi-value list on parent contains child nodes -> child belongs UP to parent
        for (const t of targets) {
          addParentEdge(t.uid, node.uid);
          if (!forwardMultiRefs.has(node.uid)) forwardMultiRefs.set(node.uid, []);
          forwardMultiRefs.get(node.uid).push(t);
        }
      }
    }
  }

  return {
    nodes,
    tablesById,
    tablesByKey,
    colsByTableId,
    entityTypesById,
    byUid,
    byEntityId,
    byRecordId,
    byTableKey,
    parentsOfUid,
    forwardMultiRefs,
    resolveReferencedNodes,
  };
}

/**
 * Legacy helper preserved for compatibility with existing callers.
 */
export async function loadActiveEntitiesWithProfiles() {
  const graph = await loadRoutingGraph();
  return graph.nodes.map((n) => ({
    id: n.entityId || n.recordId,
    entityTypeId: n.entityTypeId,
    profileRecordId: n.recordId,
    typeKey: n.typeKey,
    typeLabel: n.typeLabel,
    name: n.name,
    parentEntityId: n.parentEntityId,
    tableKey: n.tableKey,
    values: n.values,
  }));
}

/**
 * Finds all nodes belonging to applicant in BFS order, traversing both direct
 * user-table columns and indirect multi-hop organization/table relations.
 */
function findApplicantDistMap(graph, applicant) {
  const distMap = new Map();
  const queue = [];

  function enqueue(node, dist) {
    if (!node) return;
    const prev = distMap.get(node.uid);
    if (prev !== undefined && prev <= dist) return;
    distMap.set(node.uid, dist);
    queue.push({ node, dist });
  }

  const applicantId = Number(applicant?.id);
  const usersTable = graph.tablesByKey.get("users");
  const userCols = usersTable ? graph.colsByTableId.get(usersTable.id) || [] : [];

  // 1. Direct entity_reference / record_reference columns on users table
  for (const col of userCols) {
    if (col.dataType !== "entity_reference" && col.dataType !== "record_reference") continue;
    const rawVal = applicant?.values?.[col.columnKey] ?? applicant?.[col.columnKey];
    const matched = graph.resolveReferencedNodes(col, rawVal);
    for (const m of matched) enqueue(m, 1);
  }

  // 2. Legacy attribute name fallback on applicant profile (allocated_project, center, etc.)
  const legacyKeys = [
    ["center", ["center", "allocated_center"]],
    ["project", ["project", "allocated_project"]],
    ["programmes", ["programme", "programmes", "allocated_programme"]],
    ["teams", ["team", "teams", "teams_id"]],
  ];
  for (const [tKey, keys] of legacyKeys) {
    for (const k of keys) {
      const ids = extractIds(applicant?.values?.[k] ?? applicant?.[k]);
      for (const id of ids) {
        const node = graph.byEntityId.get(id) || graph.byRecordId.get(id);
        if (node && getSingularAndPluralKeys(node.tableKey).includes(tKey)) {
          enqueue(node, 1);
        }
      }
    }
  }

  // 3. Reverse user_reference membership (e.g. teams.members or councils.members containing applicant)
  if (Number.isInteger(applicantId) && applicantId > 0) {
    for (const node of graph.nodes) {
      if (!node.tableId) continue;
      const cols = graph.colsByTableId.get(node.tableId) || [];
      for (const col of cols) {
        if (col.dataType !== "user_reference") continue;
        const uids = extractIds(node.values?.[col.columnKey]);
        if (!uids.includes(applicantId)) continue;
        const isMemberCol =
          Boolean(col.config?.allowMultiple) ||
          ["members", "users", "staff", "employees"].includes(col.columnKey);
        enqueue(node, isMemberCol ? 1 : 2);
      }
    }
  }

  // 4. Multi-hop BFS up parent/belonging chain
  queue.sort((a, b) => a.dist - b.dist);
  while (queue.length > 0) {
    const { node, dist } = queue.shift();
    if (dist > (distMap.get(node.uid) ?? Infinity)) continue;
    const parents = graph.parentsOfUid.get(node.uid);
    if (!parents) continue;
    for (const parentUid of parents) {
      const parentNode = graph.byUid.get(parentUid);
      if (parentNode) enqueue(parentNode, dist + 1);
    }
  }

  return distMap;
}

/**
 * Resolves user IDs and display label for a given (tableKey, columnKey) relative to applicant.
 * Shared helper for both Approver resolution and Informed / CC Notification targets.
 */
async function resolveTableColumnUsers(tableKey, colKey, { applicant, graph }) {
  if (!tableKey || !colKey) {
    return { userIds: [], label: "" };
  }

  if (tableKey === "users") {
    const val = applicant?.values?.[colKey] ?? applicant?.[colKey];
    const userIds = extractIds(val);
    return { userIds: Array.from(new Set(userIds)), label: `User (${colKey})` };
  }

  const activeGraph = graph || (await loadRoutingGraph());
  const aliasKeys = getSingularAndPluralKeys(tableKey);

  // Collect all candidate nodes in the target table
  let targetNodes = [];
  for (const k of aliasKeys) {
    const list = activeGraph.byTableKey.get(k);
    if (list && list.length > 0) {
      targetNodes.push(...list);
    }
  }
  // Deduplicate targetNodes by uid
  targetNodes = Array.from(new Map(targetNodes.map((n) => [n.uid, n])).values());

  const targetTableMeta = aliasKeys.map((k) => activeGraph.tablesByKey.get(k)).find(Boolean);
  const targetColMeta = targetTableMeta
    ? (activeGraph.colsByTableId.get(targetTableMeta.id) || []).find((c) => c.columnKey === colKey)
    : null;

  const distMap = findApplicantDistMap(activeGraph, applicant);

  // Pass 1: Minimum-distance connected nodes in target table (direct or multi-hop indirect)
  let minDist = Infinity;
  let matchedNodes = [];
  for (const node of targetNodes) {
    const d = distMap.get(node.uid);
    if (d !== undefined) {
      if (d < minDist) {
        minDist = d;
        matchedNodes = [node];
      } else if (d === minDist) {
        matchedNodes.push(node);
      }
    }
  }

  // Pass 2: 1-hop forward multi-ref from applicant's direct Dist-1 nodes if Pass 1 found nothing
  if (matchedNodes.length === 0) {
    const targetUidSet = new Set(targetNodes.map((n) => n.uid));
    const forwardMatches = [];
    for (const [uid, dist] of distMap.entries()) {
      if (dist !== 1) continue;
      const refs = activeGraph.forwardMultiRefs.get(uid) || [];
      for (const refNode of refs) {
        if (targetUidSet.has(refNode.uid)) {
          forwardMatches.push(refNode);
        }
      }
    }
    if (forwardMatches.length > 0) {
      matchedNodes = Array.from(new Map(forwardMatches.map((n) => [n.uid, n])).values());
    }
  }

  // Pass 3: Org-wide standalone table fallback (e.g. standalone Councils / Committees or single-row tables)
  if (matchedNodes.length === 0 && targetNodes.length > 0) {
    if (targetNodes.length === 1 || targetColMeta?.config?.allowMultiple || tableKey === "councils") {
      matchedNodes = targetNodes;
    }
  }

  const collectedIds = [];
  const collectedNames = [];
  for (const node of matchedNodes) {
    const ids = extractIds(node.values?.[colKey]);
    if (ids.length > 0) {
      collectedIds.push(...ids);
    }
    if (node.name) {
      collectedNames.push(node.name);
    }
  }

  const uniqueIds = Array.from(new Set(collectedIds));
  const label =
    collectedNames.length > 0
      ? `${collectedNames.join(", ")} (${colKey})`
      : `${targetTableMeta?.label || tableKey} (${colKey})`;

  return { userIds: uniqueIds, label };
}

/**
 * Resolves the primary approver(s) based on the matched rule action.
 */
export async function resolveApprovers(action, { applicant = {}, entities = [], graph = null }) {
  if (!action) {
    return {
      requiresApproval: true,
      approvalMode: "sequential",
      steps: [],
      approverUserIds: [],
      activeApproverUserIds: [],
      approverLabel: "Pending Approver Assignment",
    };
  }

  const {
    approverTable,
    approverColumn,
    approvers,
    approvalMode = "sequential",
    approverType,
    approverTarget,
    inchargeField,
    fallbackUserId,
  } = action;
  let approverUserIds = [];
  let activeApproverUserIds = [];
  let approverLabel = "";
  const steps = [];

  const activeGraph = graph || (await loadRoutingGraph());

  // 1. Multiple Approvers or Dynamic Table & User Reference Column Resolution
  const approverSpecs =
    Array.isArray(approvers) && approvers.length > 0
      ? approvers.filter((a) => a && a.table && a.column)
      : approverTable && approverColumn
        ? [{ table: approverTable, column: approverColumn, multiUserPolicy: "any" }]
        : [];

  if (approverSpecs.length > 0) {
    const collectedIds = [];
    const collectedLabels = [];

    for (let i = 0; i < approverSpecs.length; i++) {
      const spec = approverSpecs[i];
      const res = await resolveTableColumnUsers(spec.table, spec.column, {
        applicant,
        graph: activeGraph,
      });

      const stepUserIds = res.userIds || [];
      const stepPolicy = spec.multiUserPolicy || "any";
      const stepLabel = res.label || `${spec.table} (${spec.column})`;

      if (stepUserIds.length > 0) {
        collectedIds.push(...stepUserIds);
      }
      if (stepLabel) {
        collectedLabels.push(stepLabel);
      }

      steps.push({
        stepOrder: i + 1,
        table: spec.table,
        column: spec.column,
        label: stepLabel,
        userIds: stepUserIds,
        multiUserPolicy: stepPolicy,
        status: i === 0 || approvalMode === "parallel" ? "pending" : "waiting",
        approvedBy: [],
      });
    }

    approverUserIds = Array.from(new Set(collectedIds));

    if (approvalMode === "parallel") {
      activeApproverUserIds = [...approverUserIds];
      approverLabel = collectedLabels.join(" + ");
    } else {
      activeApproverUserIds = steps[0]?.userIds || [];
      approverLabel = steps.map((s) => `Step ${s.stepOrder}: ${s.label}`).join(" ➔ ");
    }
  }

  // 2. Fallback to legacy approverType if approverTable wasn't matched
  if (approverUserIds.length === 0 && approverType) {
    const legacyEntities = entities.length > 0 ? entities : await loadActiveEntitiesWithProfiles();
    switch (approverType) {
    case "coordinator_or_incharge": {
      const coordVal = applicant.values?.reports_to || applicant.reports_to;
      if (coordVal) {
        const id = Number(coordVal);
        if (!isNaN(id) && id > 0) {
          approverUserIds = [id];
          approverLabel = "Local Coordinator";
        }
      }
      if (approverUserIds.length === 0) {
        const resProj = await resolveTableColumnUsers("project", "project_incharge", {
          applicant,
          graph: activeGraph,
        });
        if (resProj.userIds.length > 0) {
          approverUserIds = resProj.userIds;
          approverLabel = resProj.label;
        }
      }
      if (approverUserIds.length === 0) {
        const resCenter = await resolveTableColumnUsers("center", "center_in_charge", {
          applicant,
          graph: activeGraph,
        });
        if (resCenter.userIds.length > 0) {
          approverUserIds = resCenter.userIds;
          approverLabel = resCenter.label;
        }
      }
      break;
    }

    case "user_relation": {
      const targetField = approverTarget || "reports_to";
      const res = await resolveTableColumnUsers("users", targetField, {
        applicant,
        graph: activeGraph,
      });
      approverUserIds = res.userIds;
      approverLabel = `Direct Supervisor / Coordinator (${targetField})`;
      break;
    }

    case "entity_incharge": {
      const field = action.userEntityField || (inchargeField?.includes("project") ? "project" : "center");
      const targetEntityId =
        applicant.values?.[field] ||
        applicant.values?.allocated_project ||
        applicant.values?.center ||
        applicant.values?.allocated_center ||
        action.entityId;

      const entity = legacyEntities.find(
        (e) => e.id === Number(targetEntityId) || e.profileRecordId === Number(targetEntityId)
      );

      if (entity) {
        const fieldKey = inchargeField || `${entity.typeKey}_incharge`;
        const inchargeVal =
          entity.values?.[fieldKey] ||
          entity.values?.center_in_charge ||
          entity.values?.project_incharge ||
          entity.values?.programme_coordinator;

        if (inchargeVal) {
          const id = Number(inchargeVal);
          if (!isNaN(id) && id > 0) {
            approverUserIds = [id];
            approverLabel = `${entity.name} In-Charge`;
          }
        }
      }
      break;
    }

    case "council_or_team": {
      const targetName = (action.entityName || "").toLowerCase().trim();
      const entity = legacyEntities.find(
        (e) =>
          e.name.toLowerCase().trim() === targetName ||
          e.typeKey.toLowerCase().trim() === targetName ||
          (e.values?.council_name && e.values.council_name.toLowerCase().trim() === targetName) ||
          (e.values?.team_name && e.values.team_name.toLowerCase().trim() === targetName)
      );

      if (entity) {
        approverUserIds = extractIds(entity.values?.members || entity.values?.users);
        approverLabel = entity.name;
      }
      break;
    }

    case "direct_user": {
      if (action.userId) {
        approverUserIds = extractIds(action.userId);
        approverLabel = "Assigned Approver";
      }
      break;
    }

    default:
      break;
    }
  }

  // Use fallback if primary couldn't be resolved
  if (approverUserIds.length === 0 && fallbackUserId) {
    approverUserIds = extractIds(fallbackUserId);
    if (approverUserIds.length > 0) approverLabel = "Fallback Approver";
  }

  // If legacy approver was resolved, wrap into steps
  if (steps.length === 0 && approverUserIds.length > 0) {
    steps.push({
      stepOrder: 1,
      table: approverTable || "users",
      column: approverColumn || "reports_to",
      label: approverLabel || "Assigned Approver",
      userIds: approverUserIds,
      multiUserPolicy: "any",
      status: "pending",
      approvedBy: [],
    });
    activeApproverUserIds = [...approverUserIds];
  }

  // Enrich steps with approver user names for clearer UI display and audit
  if (approverUserIds.length > 0) {
    try {
      const [uRows] = await db.execute(
        `SELECT id, first_name, last_name, email FROM users WHERE id IN (${approverUserIds.map(() => "?").join(",")})`,
        approverUserIds
      );
      const userMap = new Map();
      for (const u of uRows) {
        const name = `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.email || `User #${u.id}`;
        userMap.set(Number(u.id), name);
      }
      for (const step of steps) {
        step.approverNames = (step.userIds || []).map((id) => userMap.get(Number(id))).filter(Boolean);
        step.approverNamesText = step.approverNames.join(", ") || step.label;
      }
    } catch (err) {
      console.warn("Could not load approver user names:", err.message);
    }
  }

  return {
    requiresApproval: true,
    approvalMode,
    steps,
    approverUserIds,
    activeApproverUserIds: activeApproverUserIds.length > 0 ? activeApproverUserIds : approverUserIds,
    approverLabel: approverLabel || "Pending Approver Assignment",
  };
}

/**
 * Resolves notification / CC user IDs from rule notifyTargets using table + column
 * graph resolution. Filters targets by trigger eventType ('on_request' | 'on_approval')
 * when supplied.
 */
export async function resolveNotifyTargets(
  notifyTargets = [],
  { applicant = {}, graph = null, eventType = null, excludeUserIds = [] } = {}
) {
  const userIds = new Set();
  const activeGraph = graph || (await loadRoutingGraph());
  const excludeSet = new Set(
    (excludeUserIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0)
  );

  for (const target of notifyTargets) {
    if (!target || !target.table || !target.column) continue;

    const notifyOn = target.notifyOn || "both";
    if (eventType && notifyOn !== "both" && notifyOn !== eventType) {
      continue;
    }

    const res = await resolveTableColumnUsers(target.table, target.column, {
      applicant,
      graph: activeGraph,
    });
    for (const id of res.userIds || []) {
      if (target.exceptApprovers && excludeSet.has(Number(id))) {
        continue;
      }
      userIds.add(id);
    }
  }

  // Exclude applicant's own ID from CC notifications
  if (applicant?.id) {
    userIds.delete(Number(applicant.id));
  }

  return Array.from(userIds);
}
