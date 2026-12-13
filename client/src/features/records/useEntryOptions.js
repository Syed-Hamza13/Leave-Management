import { useMemo } from "react";

import useAsyncData from "../../hooks/useAsyncData.js";
import {
  dropdowns as dropdownsApi,
  organization as organizationApi,
  records as recordsApi,
  tables as tablesApi,
  users as usersApi,
} from "../../services/resources.js";
import { useMetadata } from "../metadata/MetadataContext.js";

import { pickDisplayKey } from "./recordValues.js";
import {
  buildReferencePresentation,
  formatTargetColumnValue,
} from "./referenceFormat.js";

/*
 * One page of candidates is the widest a picker may reach: the server caps a
 * list page at 200 rows and loading every record would be the same mistake as
 * loading every distinct value into the browser.
 */
const CANDIDATE_PAGE_SIZE = 200;

function collectIds(items, dataType, configKey) {
  const ids = new Set();

  for (const item of items) {
    if (item.dataType !== dataType) continue;

    const id = Number(item.config?.[configKey] || item.relationTableId);

    if (Number.isInteger(id) && id > 0) ids.add(id);
  }

  return [...ids].sort((left, right) => left - right);
}

function loadDropdown(dropdownId) {
  return dropdownsApi.options(dropdownId).then((response) => {
    const all = (response?.data ?? []).map((option) => ({
      value: option.value,
      label: option.label,
      isActive: Boolean(option.isActive),
    }));

    return {
      options: all
        .filter((option) => option.isActive)
        .map(({ value, label }) => ({ value, label })),
      allOptions: all.map(({ value, label }) => ({ value, label })),
      total: all.length,
    };
  });
}

function createBatchCache(getStorage) {
  const tableMetaPromises = new Map();
  const dropdownPromises = new Map();
  const simpleTableLabelPromises = new Map();
  const simpleEntityLabelPromises = new Map();
  let simpleUsersLabelPromise = null;

  const fetchTableMeta = (idOrKey) => {
    const cacheKey = String(idOrKey);
    if (!tableMetaPromises.has(cacheKey)) {
      tableMetaPromises.set(
        cacheKey,
        tablesApi
          .get(idOrKey)
          .then((res) => res?.data ?? null)
          .catch(() => null)
      );
    }
    return tableMetaPromises.get(cacheKey);
  };

  const fetchDropdownAll = (dropdownId) => {
    const id = Number(dropdownId);
    if (!dropdownPromises.has(id)) {
      dropdownPromises.set(
        id,
        loadDropdown(id)
          .then((res) => res.allOptions ?? res.options ?? [])
          .catch(() => [])
      );
    }
    return dropdownPromises.get(id);
  };

  const fetchSimpleUserLabels = () => {
    if (!simpleUsersLabelPromise) {
      simpleUsersLabelPromise = Promise.all([
        usersApi
          .list({ pageSize: CANDIDATE_PAGE_SIZE, status: "active" })
          .then((r) => r?.data ?? [])
          .catch(() => []),
        fetchTableMeta("users"),
      ]).then(([usersList, usersTable]) => {
        const cols = (usersTable?.columns ?? []).filter((c) => c.status === "active");
        const colsByKey = new Map(cols.map((c) => [c.key, c]));
        return usersList.map((user) => {
          const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ");
          const fallbackLabel = fullName || user.email || `User #${user.id}`;
          const pres = buildReferencePresentation({
            item: user,
            tableMeta: usersTable,
            columnsByKey: colsByKey,
            getStorage,
            fallbackLabel,
            isUser: true,
          });
          return { value: user.id, label: pres.inlineLabel };
        });
      });
    }
    return simpleUsersLabelPromise;
  };

  const fetchSimpleEntityLabels = (entityTypeId = null) => {
    const cacheKey = entityTypeId ? String(entityTypeId) : "all";
    if (!simpleEntityLabelPromises.has(cacheKey)) {
      const params = { pageSize: CANDIDATE_PAGE_SIZE, status: "active" };
      if (entityTypeId) params.entityTypeId = entityTypeId;
      simpleEntityLabelPromises.set(
        cacheKey,
        organizationApi
          .listEntities(params)
          .then((res) =>
            (res?.data ?? []).map((e) => ({ value: e.id, label: e.name }))
          )
          .catch(() => [])
      );
    }
    return simpleEntityLabelPromises.get(cacheKey);
  };

  const fetchSimpleTableLabels = (tableId) => {
    const id = Number(tableId);
    if (!simpleTableLabelPromises.has(id)) {
      simpleTableLabelPromises.set(
        id,
        Promise.all([
          fetchTableMeta(id),
          recordsApi
            .list(id, {
              pageSize: CANDIDATE_PAGE_SIZE,
              status: "active",
              sort: { key: "createdAt", direction: "desc" },
            })
            .then((r) => r?.data ?? [])
            .catch(() => []),
        ]).then(([table, records]) => {
          const defaultKey = pickDisplayKey(table);
          const cols = (table?.columns ?? []).filter((c) => c.status === "active");
          const colsByKey = new Map(cols.map((c) => [c.key, c]));
          return records.map((rec) => {
            const rawFallback = defaultKey ? rec.values?.[defaultKey] : null;
            const fallbackLabel =
              rawFallback === null || rawFallback === undefined || rawFallback === ""
                ? `Record #${rec.id}`
                : String(rawFallback);
            const pres = buildReferencePresentation({
              item: rec,
              tableMeta: table,
              columnsByKey: colsByKey,
              getStorage,
              fallbackLabel,
              fallbackDisplayKey: defaultKey,
            });
            return { value: rec.id, label: pres.inlineLabel };
          });
        })
      );
    }
    return simpleTableLabelPromises.get(id);
  };

  async function loadNestedForColumns(columns = [], neededKeys = null) {
    const targetCols = neededKeys
      ? columns.filter((c) => neededKeys.has(c.key))
      : columns;

    const dropdownOptionsById = new Map();
    const nestedOptionsByColumnKey = new Map();

    await Promise.all(
      targetCols.map(async (col) => {
        if (col.dataType === "dropdown") {
          const dropdownId = Number(col.config?.dropdownId);
          if (Number.isInteger(dropdownId) && dropdownId > 0) {
            const opts = await fetchDropdownAll(dropdownId);
            dropdownOptionsById.set(dropdownId, opts);
            nestedOptionsByColumnKey.set(col.key, opts);
          }
          return;
        }

        if (col.dataType === "user_reference") {
          const opts = await fetchSimpleUserLabels();
          nestedOptionsByColumnKey.set(col.key, opts);
          return;
        }

        if (col.dataType === "entity_reference") {
          const typeId = Number(col.config?.entityTypeId);
          const opts = await fetchSimpleEntityLabels(
            Number.isInteger(typeId) && typeId > 0 ? typeId : null
          );
          nestedOptionsByColumnKey.set(col.key, opts);
          return;
        }

        if (col.dataType === "record_reference") {
          const targetId = Number(col.config?.targetTableId || col.relationTableId);
          if (Number.isInteger(targetId) && targetId > 0) {
            const opts = await fetchSimpleTableLabels(targetId);
            nestedOptionsByColumnKey.set(col.key, opts);
          }
        }
      })
    );

    return { dropdownOptionsById, nestedOptionsByColumnKey };
  }

  return { fetchTableMeta, loadNestedForColumns };
}

function getNeededColumnKeys(tableMeta, fallbackKey = null) {
  const keys = new Set();
  const ref = tableMeta?.referenceConfig;
  if (Array.isArray(ref?.displayColumns)) {
    for (const k of ref.displayColumns) keys.add(k);
  }
  if (Array.isArray(ref?.tooltipColumns)) {
    for (const k of ref.tooltipColumns) keys.add(k);
  }
  if (tableMeta?.displayColumnKey) keys.add(tableMeta.displayColumnKey);
  if (fallbackKey) keys.add(fallbackKey);
  return keys;
}

async function loadTable(tableId, getStorage, cache) {
  const [table, recordsResponse] = await Promise.all([
    cache.fetchTableMeta(tableId),
    recordsApi.list(tableId, {
      pageSize: CANDIDATE_PAGE_SIZE,
      status: "active",
      sort: { key: "createdAt", direction: "desc" },
    }),
  ]);

  const records = recordsResponse?.data ?? [];
  const defaultDisplayKey = pickDisplayKey(table);
  const columns = (table?.columns ?? []).filter((c) => c.status === "active");
  const columnsByKey = new Map(columns.map((c) => [c.key, c]));
  const neededKeys = getNeededColumnKeys(table, defaultDisplayKey);
  const { dropdownOptionsById, nestedOptionsByColumnKey } = await cache.loadNestedForColumns(
    columns,
    neededKeys.size > 0 ? neededKeys : null
  );

  const options = records.map((record) => {
    const rawFallback = defaultDisplayKey ? record.values?.[defaultDisplayKey] : null;
    const fallbackLabel =
      rawFallback === null || rawFallback === undefined || rawFallback === ""
        ? `Record #${record.id}`
        : String(rawFallback);

    const presentation = buildReferencePresentation({
      item: record,
      tableMeta: table,
      columnsByKey,
      dropdownOptionsById,
      nestedOptionsByColumnKey,
      getStorage,
      fallbackLabel,
      fallbackDisplayKey: defaultDisplayKey,
    });

    return {
      value: record.id,
      label: presentation.inlineLabel,
      tooltipTitle: presentation.tooltipTitle,
      tooltipFields: presentation.tooltipFields,
    };
  });

  return {
    options,
    records,
    defaultDisplayKey,
    table,
    columnsByKey,
    dropdownOptionsById,
    nestedOptionsByColumnKey,
    total: recordsResponse?.meta?.total ?? records.length,
  };
}

async function loadEntities(entityTypeId = null, getStorage, cache) {
  const params = {
    pageSize: CANDIDATE_PAGE_SIZE,
    status: "active",
  };

  if (entityTypeId) {
    params.entityTypeId = entityTypeId;
  }

  const response = await organizationApi.listEntities(params);
  const entities = response?.data ?? [];

  const profileTableIds = [
    ...new Set(
      entities
        .map((e) => Number(e.profile?.tableId))
        .filter((id) => Number.isInteger(id) && id > 0)
    ),
  ];

  const profileTableMap = new Map();
  if (profileTableIds.length > 0) {
    const tableResults = await Promise.all(
      profileTableIds.map(async (id) => {
        const tbl = await cache.fetchTableMeta(id);
        if (!tbl) return [id, null];
        const cols = (tbl.columns ?? []).filter((c) => c.status === "active");
        const neededKeys = getNeededColumnKeys(tbl);
        const { dropdownOptionsById, nestedOptionsByColumnKey } = await cache.loadNestedForColumns(
          cols,
          neededKeys.size > 0 ? neededKeys : null
        );
        return [
          id,
          {
            table: tbl,
            columnsByKey: new Map(cols.map((c) => [c.key, c])),
            dropdowns: dropdownOptionsById,
            nestedOptionsByColumnKey,
          },
        ];
      })
    );
    for (const [id, meta] of tableResults) {
      if (meta) profileTableMap.set(id, meta);
    }
  }

  const options = entities.map((entity) => {
    const profileMeta = entity.profile?.tableId
      ? profileTableMap.get(Number(entity.profile.tableId))
      : null;

    const presentation = profileMeta
      ? buildReferencePresentation({
          item: entity,
          tableMeta: profileMeta.table,
          columnsByKey: profileMeta.columnsByKey,
          dropdownOptionsById: profileMeta.dropdowns,
          nestedOptionsByColumnKey: profileMeta.nestedOptionsByColumnKey,
          getStorage,
          fallbackLabel: entity.name,
          isEntity: true,
        })
      : {
          inlineLabel: entity.name,
          tooltipTitle: entity.name,
          tooltipFields: [],
        };

    return {
      value: entity.id,
      label: presentation.inlineLabel,
      name: entity.name,
      entityTypeName: entity.entityType?.label ?? null,
      tooltipTitle: presentation.tooltipTitle,
      tooltipFields: presentation.tooltipFields,
    };
  });

  return { options, total: response?.meta?.total ?? options.length };
}

async function loadUsers(getStorage, cache) {
  const [response, usersTable] = await Promise.all([
    usersApi.list({
      pageSize: CANDIDATE_PAGE_SIZE,
      status: "active",
    }),
    cache.fetchTableMeta("users"),
  ]);

  const usersList = response?.data ?? [];
  const columns = (usersTable?.columns ?? []).filter((c) => c.status === "active");
  const columnsByKey = new Map(columns.map((c) => [c.key, c]));
  const neededKeys = getNeededColumnKeys(usersTable);
  if (neededKeys.size === 0) {
    neededKeys.add("first_name");
    neededKeys.add("last_name");
    neededKeys.add("email");
  }
  const { dropdownOptionsById, nestedOptionsByColumnKey } = await cache.loadNestedForColumns(
    columns,
    neededKeys
  );

  const options = usersList.map((user) => {
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ");
    const fallbackLabel = fullName || user.email || `User #${user.id}`;

    const presentation = buildReferencePresentation({
      item: user,
      tableMeta: usersTable,
      columnsByKey,
      dropdownOptionsById,
      nestedOptionsByColumnKey,
      getStorage,
      fallbackLabel,
      isUser: true,
    });

    return {
      value: user.id,
      label: presentation.inlineLabel,
      name: fullName || user.email,
      email: user.email,
      tooltipTitle: presentation.tooltipTitle,
      tooltipFields: presentation.tooltipFields,
    };
  });

  return { options, total: response?.meta?.total ?? options.length };
}

/*
 * Entry forms mix dropdowns and relations, and several fields can share one
 * option set or one target table. Loading each source once per screen keeps the
 * request count proportional to the distinct sources, not to the field list.
 */
export default function useEntryOptions(items = []) {
  const list = items;
  const { getDataType, lookups } = useMetadata();
  const getStorage = (typeKey) => getDataType(typeKey)?.storage ?? "string";

  const dropdownIds = collectIds(list, "dropdown", "dropdownId");
  const tableIds = collectIds(list, "record_reference", "targetTableId");

  const entityTypeIds = new Set();
  let hasUntypedEntities = false;
  let hasUsers = false;

  for (const item of list) {
    if (item.dataType === "entity_reference") {
      const typeId = Number(item.config?.entityTypeId);
      if (Number.isInteger(typeId) && typeId > 0) {
        entityTypeIds.add(typeId);
      } else {
        hasUntypedEntities = true;
      }
    }

    if (item.dataType === "user_reference") {
      hasUsers = true;
    }
  }

  const sortedEntityTypes = [...entityTypeIds].sort((a, b) => a - b);
  const tableConfigSignature = useMemo(
    () =>
      (lookups?.tables ?? [])
        .map((t) => `${t.id}:${t.displayColumnKey ?? ""}:${JSON.stringify(t.referenceConfig ?? null)}`)
        .join(";"),
    [lookups?.tables]
  );

  const signature = `${dropdownIds.join(",")}|${tableIds.join(",")}|${sortedEntityTypes.join(",")}|${hasUntypedEntities ? "untyped" : ""}|${hasUsers ? "users" : ""}|${tableConfigSignature}`;

  const { data, loading, error, reload } = useAsyncData(
    `entry-options:${signature}`,
    async () => {
      const batchCache = createBatchCache(getStorage);
      const tasks = [];

      for (const id of dropdownIds) {
        tasks.push(
          loadDropdown(id)
            .then((res) => [`dropdown:${id}`, res])
            .catch(() => [`dropdown:${id}`, { options: null, total: 0, failed: true }])
        );
      }

      for (const id of tableIds) {
        tasks.push(
          loadTable(id, getStorage, batchCache)
            .then((res) => [`table:${id}`, res])
            .catch(() => [`table:${id}`, { options: null, total: 0, failed: true }])
        );
      }

      for (const id of sortedEntityTypes) {
        tasks.push(
          loadEntities(id, getStorage, batchCache)
            .then((res) => [`entity:${id}`, res])
            .catch(() => [`entity:${id}`, { options: null, total: 0, failed: true }])
        );
      }

      if (hasUntypedEntities) {
        tasks.push(
          loadEntities(null, getStorage, batchCache)
            .then((res) => [`entity:all`, res])
            .catch(() => [`entity:all`, { options: null, total: 0, failed: true }])
        );
      }

      if (hasUsers) {
        tasks.push(
          loadUsers(getStorage, batchCache)
            .then((res) => [`users:all`, res])
            .catch(() => [`users:all`, { options: null, total: 0, failed: true }])
        );
      }

      if (tasks.length === 0) return new Map();

      const entries = await Promise.all(tasks);
      return new Map(entries);
    }
  );

  const sources = data ?? new Map();

  function sourceFor(item) {
    if (item?.dataType === "dropdown") {
      return sources.get(`dropdown:${Number(item.config?.dropdownId)}`) ?? null;
    }

    if (item?.dataType === "record_reference") {
      const tableId = Number(item.config?.targetTableId || item.relationTableId);
      return sources.get(`table:${tableId}`) ?? null;
    }

    if (item?.dataType === "entity_reference") {
      const typeId = Number(item.config?.entityTypeId);
      return (
        sources.get(typeId > 0 ? `entity:${typeId}` : "entity:all") ?? null
      );
    }

    if (item?.dataType === "user_reference") {
      return sources.get("users:all") ?? null;
    }

    return null;
  }

  function optionsFor(item, { includeInactive = false } = {}) {
    const source = sourceFor(item);
    if (!source) return null;

    if (item?.dataType === "dropdown") {
      return includeInactive
        ? (source.allOptions ?? source.options ?? null)
        : (source.options ?? null);
    }

    if (item?.dataType === "record_reference") {
      const overrideKey =
        item.config?.targetDisplayColumnKey || item.config?.displayColumnKey;

      if (overrideKey && source.records) {
        const optionById = new Map((source.options ?? []).map((opt) => [Number(opt.value), opt]));
        const col = source.columnsByKey?.get(overrideKey) ?? null;
        return source.records.map((record) => {
          const baseOpt = optionById.get(Number(record.id));
          const formatted = formatTargetColumnValue(record.values?.[overrideKey], col, {
            dropdownOptionsById: source.dropdownOptionsById,
            nestedOptionsByColumnKey: source.nestedOptionsByColumnKey,
            getStorage,
          });
          const label = formatted ?? `Record #${record.id}`;
          return {
            value: record.id,
            label,
            tooltipTitle: baseOpt?.tooltipTitle ?? label,
            tooltipFields: baseOpt?.tooltipFields ?? [],
          };
        });
      }

      return source.options ?? null;
    }

    return source.options ?? null;
  }

  function failedFor(item) {
    return Boolean(sourceFor(item)?.failed);
  }

  function truncatedFor(item) {
    const source = sourceFor(item);

    if (
      !source ||
      !["record_reference", "entity_reference", "user_reference"].includes(item?.dataType)
    ) {
      return false;
    }

    return source.options !== null && source.total > source.options.length;
  }

  return { optionsFor, truncatedFor, failedFor, loading, error, reload };
}
