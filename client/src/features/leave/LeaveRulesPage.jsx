import { useState, useMemo } from "react";
import Badge from "../../components/ui/Badge.jsx";
import Button from "../../components/ui/Button.jsx";
import Checkbox from "../../components/ui/Checkbox.jsx";
import ConfirmDialog from "../../components/ui/ConfirmDialog.jsx";
import EmptyState from "../../components/ui/EmptyState.jsx";
import { LoadingState } from "../../components/ui/LoadingState.jsx";
import Modal from "../../components/ui/Modal.jsx";
import NumberInput from "../../components/ui/NumberInput.jsx";
import SearchInput from "../../components/ui/SearchInput.jsx";
import Select from "../../components/ui/Select.jsx";
import TextInput from "../../components/ui/TextInput.jsx";
import Textarea from "../../components/ui/Textarea.jsx";
import Toggle from "../../components/ui/Toggle.jsx";
import { useToast } from "../../components/ui/ToastContext.js";
import useAsyncData from "../../hooks/useAsyncData.js";
import useMutation from "../../hooks/useMutation.js";
import { errorMessage } from "../../services/errors.js";
import { leave as leaveApi } from "../../services/resources.js";
import RuleDialog from "./RuleDialog.jsx";

const DEFAULT_WAITING_TEMPLATE =
  "Waiting for {approver} ({step}) to approve first.\nYou cannot approve or reject until previous steps are completed.";

const DEFAULT_MY_STATUS_TEMPLATE = "Approved by: {approvedBy}\nAwaiting: {pendingWith}";
const DEFAULT_MY_STATUS_INITIAL_TEMPLATE = "No approvals yet.\nAwaiting: {pendingWith}";

const MY_STATUS_PLACEHOLDERS = [
  { tag: "{approvedBy}", desc: "Names of approvers who approved so far" },
  { tag: "{pendingWith}", desc: "Names of approvers currently pending" },
  { tag: "{approvedCount}", desc: "Number of approvals received" },
  { tag: "{totalApprovers}", desc: "Total approvers in workflow" },
];

const DEFAULT_APPROVER_NOTIF_TITLE = "Approval Needed: {applicant}";
const DEFAULT_APPROVER_NOTIF_MESSAGE =
  "{applicant} requested {days} day(s) of {leaveType} ({startDate} to {endDate}). Click to review & approve.";

const APPROVER_NOTIF_PLACEHOLDERS = [
  { tag: "{applicant}", desc: "Applicant full name" },
  { tag: "{leaveType}", desc: "Leave type" },
  { tag: "{startDate}", desc: "Start date" },
  { tag: "{endDate}", desc: "End date" },
  { tag: "{days}", desc: "Calculated days" },
  { tag: "{reason}", desc: "Leave reason" },
  { tag: "{step}", desc: "Current approval step name" },
  { tag: "{ruleName}", desc: "Matched leave rule name" },
];

const DEFAULT_CC_REQUEST_TITLE = "Leave Request Submitted: {applicant}";
const DEFAULT_CC_REQUEST_MESSAGE =
  "{applicant} applied for {days} day(s) of {leaveType} ({startDate} to {endDate}). Status: {status}.";

const DEFAULT_CC_APPROVAL_TITLE = "Leave Approved: {applicant}";
const DEFAULT_CC_APPROVAL_MESSAGE =
  "{applicant}'s {leaveType} request for {days} day(s) ({startDate} to {endDate}) has been approved by {approver}.";

const CC_PLACEHOLDERS = [
  { tag: "{applicant}", desc: "Applicant full name" },
  { tag: "{leaveType}", desc: "Leave type (e.g. Privilege Leave)" },
  { tag: "{startDate}", desc: "Leave start date" },
  { tag: "{endDate}", desc: "Leave end date" },
  { tag: "{days}", desc: "Total calculated leave days" },
  { tag: "{status}", desc: "Current status" },
  { tag: "{reason}", desc: "Leave reason" },
  { tag: "{approver}", desc: "Approver name(s)" },
  { tag: "{ruleName}", desc: "Matched leave rule name" },
];

export default function LeaveRulesPage() {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [ruleDialog, setRuleDialog] = useState(null); // null | rule object to edit/create
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);
  const [selectedRuleIds, setSelectedRuleIds] = useState(new Set());
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [workflowSettingsOpen, setWorkflowSettingsOpen] = useState(false);
  const [waitingMessageTemplate, setWaitingMessageTemplate] = useState(DEFAULT_WAITING_TEMPLATE);
  const [resetConfirm, setResetConfirm] = useState(null); // { title, message, onApply }
  const [resetConfirmChecked, setResetConfirmChecked] = useState(false);
  const [myStatusTooltipEnabled, setMyStatusTooltipEnabled] = useState(true);
  const [myStatusTooltipTemplate, setMyStatusTooltipTemplate] = useState(DEFAULT_MY_STATUS_TEMPLATE);
  const [myStatusInitialTooltipTemplate, setMyStatusInitialTooltipTemplate] = useState(
    DEFAULT_MY_STATUS_INITIAL_TEMPLATE
  );
  const [approverNotificationEnabled, setApproverNotificationEnabled] = useState(true);
  const [approverNotificationTitleTemplate, setApproverNotificationTitleTemplate] = useState(
    DEFAULT_APPROVER_NOTIF_TITLE
  );
  const [approverNotificationMessageTemplate, setApproverNotificationMessageTemplate] = useState(
    DEFAULT_APPROVER_NOTIF_MESSAGE
  );
  const [ccRequestTitleTemplate, setCcRequestTitleTemplate] = useState(DEFAULT_CC_REQUEST_TITLE);
  const [ccRequestMessageTemplate, setCcRequestMessageTemplate] = useState(DEFAULT_CC_REQUEST_MESSAGE);
  const [ccApprovalTitleTemplate, setCcApprovalTitleTemplate] = useState(DEFAULT_CC_APPROVAL_TITLE);
  const [ccApprovalMessageTemplate, setCcApprovalMessageTemplate] = useState(DEFAULT_CC_APPROVAL_MESSAGE);
  const currentYear = new Date().getFullYear();
  const nextYear = currentYear + 1;
  const [sandwichRuleEnabled, setSandwichRuleEnabled] = useState(true);
  const [sandwichThresholdDays, setSandwichThresholdDays] = useState("7");
  const [sandwichScheduleNextYear, setSandwichScheduleNextYear] = useState(false);
  const [sandwichEffectiveYear, setSandwichEffectiveYear] = useState(nextYear);
  const [scheduledSandwichEnabled, setScheduledSandwichEnabled] = useState(true);
  const [scheduledSandwichThreshold, setScheduledSandwichThreshold] = useState("7");
  const [carryForwardExecutionMode, setCarryForwardExecutionMode] = useState(
    "notify_admin_approval"
  );
  const [carryForwardReminderEnabled, setCarryForwardReminderEnabled] = useState(true);
  const [settingsLoading, setSettingsLoading] = useState(false);

  const {
    data: rulesData,
    loading: rulesLoading,
    reload: reloadRules,
  } = useAsyncData("leave-rules-list", () => leaveApi.getRules());

  const { run: saveRuleMutation, pending: saving } = useMutation();

  async function handleOpenSettings() {
    setWorkflowSettingsOpen(true);
    setSettingsLoading(true);
    try {
      const res = await leaveApi.getSettings();
      const s = res?.data || {};
      setWaitingMessageTemplate(s.waitingMessageTemplate || DEFAULT_WAITING_TEMPLATE);
      setMyStatusTooltipEnabled(s.myStatusTooltipEnabled !== false);
      setMyStatusTooltipTemplate(s.myStatusTooltipTemplate || DEFAULT_MY_STATUS_TEMPLATE);
      setMyStatusInitialTooltipTemplate(
        s.myStatusInitialTooltipTemplate || DEFAULT_MY_STATUS_INITIAL_TEMPLATE
      );
      setApproverNotificationEnabled(s.approverNotificationEnabled !== false);
      setApproverNotificationTitleTemplate(
        s.approverNotificationTitleTemplate || DEFAULT_APPROVER_NOTIF_TITLE
      );
      setApproverNotificationMessageTemplate(
        s.approverNotificationMessageTemplate || DEFAULT_APPROVER_NOTIF_MESSAGE
      );
      setCcRequestTitleTemplate(s.ccRequestTitleTemplate || DEFAULT_CC_REQUEST_TITLE);
      setCcRequestMessageTemplate(s.ccRequestMessageTemplate || DEFAULT_CC_REQUEST_MESSAGE);
      setCcApprovalTitleTemplate(s.ccApprovalTitleTemplate || DEFAULT_CC_APPROVAL_TITLE);
      setCcApprovalMessageTemplate(s.ccApprovalMessageTemplate || DEFAULT_CC_APPROVAL_MESSAGE);
      setSandwichRuleEnabled(s.sandwichRuleEnabled !== false);
      setSandwichThresholdDays(
        s.sandwichThresholdDays != null ? String(s.sandwichThresholdDays) : "7"
      );
      if (s.scheduledSandwichRule && Number(s.scheduledSandwichRule.effectiveFromYear) > currentYear) {
        setSandwichScheduleNextYear(true);
        setSandwichEffectiveYear(Number(s.scheduledSandwichRule.effectiveFromYear));
        setScheduledSandwichEnabled(s.scheduledSandwichRule.enabled !== false);
        setScheduledSandwichThreshold(
          s.scheduledSandwichRule.thresholdDays != null
            ? String(s.scheduledSandwichRule.thresholdDays)
            : "7"
        );
      } else {
        setSandwichScheduleNextYear(false);
        setSandwichEffectiveYear(nextYear);
        setScheduledSandwichEnabled(s.sandwichRuleEnabled !== false);
        setScheduledSandwichThreshold(
          s.sandwichThresholdDays != null ? String(s.sandwichThresholdDays) : "7"
        );
      }
      setCarryForwardExecutionMode(
        s.carryForwardExecutionMode === "automatic" ? "automatic" : "notify_admin_approval"
      );
      setCarryForwardReminderEnabled(s.carryForwardReminderEnabled !== false);
    } catch (err) {
      console.error("Failed to load settings:", err);
      setWaitingMessageTemplate(DEFAULT_WAITING_TEMPLATE);
      setMyStatusTooltipEnabled(true);
      setMyStatusTooltipTemplate(DEFAULT_MY_STATUS_TEMPLATE);
      setMyStatusInitialTooltipTemplate(DEFAULT_MY_STATUS_INITIAL_TEMPLATE);
      setApproverNotificationEnabled(true);
      setApproverNotificationTitleTemplate(DEFAULT_APPROVER_NOTIF_TITLE);
      setApproverNotificationMessageTemplate(DEFAULT_APPROVER_NOTIF_MESSAGE);
      setCcRequestTitleTemplate(DEFAULT_CC_REQUEST_TITLE);
      setCcRequestMessageTemplate(DEFAULT_CC_REQUEST_MESSAGE);
      setCcApprovalTitleTemplate(DEFAULT_CC_APPROVAL_TITLE);
      setCcApprovalMessageTemplate(DEFAULT_CC_APPROVAL_MESSAGE);
    } finally {
      setSettingsLoading(false);
    }
  }

  function openResetConfirm({ title, message, onApply }) {
    setResetConfirmChecked(false);
    setResetConfirm({ title, message, onApply });
  }

  async function handleSaveSettings() {
    const outcome = await saveRuleMutation(() =>
      leaveApi.saveSettings({
        waitingMessageTemplate: waitingMessageTemplate.trim() || DEFAULT_WAITING_TEMPLATE,
        myStatusTooltipEnabled: Boolean(myStatusTooltipEnabled),
        myStatusTooltipTemplate: myStatusTooltipTemplate.trim() || DEFAULT_MY_STATUS_TEMPLATE,
        myStatusInitialTooltipTemplate:
          myStatusInitialTooltipTemplate.trim() || DEFAULT_MY_STATUS_INITIAL_TEMPLATE,
        approverNotificationEnabled: Boolean(approverNotificationEnabled),
        approverNotificationTitleTemplate:
          approverNotificationTitleTemplate.trim() || DEFAULT_APPROVER_NOTIF_TITLE,
        approverNotificationMessageTemplate:
          approverNotificationMessageTemplate.trim() || DEFAULT_APPROVER_NOTIF_MESSAGE,
        ccRequestTitleTemplate: ccRequestTitleTemplate.trim() || DEFAULT_CC_REQUEST_TITLE,
        ccRequestMessageTemplate: ccRequestMessageTemplate.trim() || DEFAULT_CC_REQUEST_MESSAGE,
        ccApprovalTitleTemplate: ccApprovalTitleTemplate.trim() || DEFAULT_CC_APPROVAL_TITLE,
        ccApprovalMessageTemplate: ccApprovalMessageTemplate.trim() || DEFAULT_CC_APPROVAL_MESSAGE,
        sandwichRuleEnabled: Boolean(sandwichRuleEnabled),
        sandwichThresholdDays: Math.max(1, Math.min(60, Number(sandwichThresholdDays) || 7)),
        scheduledSandwichRule: sandwichScheduleNextYear
          ? {
              effectiveFromYear: Math.max(nextYear, Number(sandwichEffectiveYear) || nextYear),
              enabled: Boolean(scheduledSandwichEnabled),
              thresholdDays: Math.max(
                1,
                Math.min(60, Number(scheduledSandwichThreshold) || 7)
              ),
            }
          : null,
        carryForwardExecutionMode,
        carryForwardReminderEnabled: Boolean(carryForwardReminderEnabled),
      })
    );
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to save workflow settings."));
      return;
    }
    toast.success("Workflow settings updated successfully.");
    setWorkflowSettingsOpen(false);
  }

  const rules = useMemo(() => rulesData?.data ?? [], [rulesData]);

  const filteredRules = useMemo(() => {
    return rules.filter((r) => {
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "active" && r.status === "active") ||
        (statusFilter === "inactive" && r.status === "inactive");

      const query = search.toLowerCase().trim();
      const matchesSearch =
        !query ||
        r.name.toLowerCase().includes(query) ||
        (r.id && r.id.toLowerCase().includes(query)) ||
        (r.actions?.entityName && r.actions.entityName.toLowerCase().includes(query)) ||
        (r.actions?.approverTarget && r.actions.approverTarget.toLowerCase().includes(query));

      return matchesStatus && matchesSearch;
    });
  }, [rules, search, statusFilter]);

  function openCreateRule() {
    const nextPriority = (rules.length + 1) * 10;
    setRuleDialog({
      id: `rule_${Date.now()}`,
      name: "",
      priority: nextPriority,
      status: "active",
      combinator: "AND",
      conditions: [
        {
          source: "user",
          field: "staff_type",
          operator: "eq",
          value: "programme_staff",
        },
        {
          source: "request",
          field: "days",
          operator: "between",
          value: [1, 6],
        },
      ],
      actions: {
        requiresApproval: true,
        approverTable: "users",
        approverColumn: "reports_to",
        notifyTargets: [],
        noticeDays: 2,
        slaHours: 48,
      },
    });
  }

  function openEditRule(rule) {
    setRuleDialog(JSON.parse(JSON.stringify(rule)));
  }

  function openDuplicateRule(rule) {
    const nextPriority = (rules.length + 1) * 10;
    const duplicated = JSON.parse(JSON.stringify(rule));
    duplicated.id = `rule_${Date.now()}`;
    duplicated.name = `${rule.name} (Copy)`;
    duplicated.priority = nextPriority;
    setRuleDialog(duplicated);
  }

  async function handleSaveRule(ruleToSave) {
    const existingIndex = rules.findIndex((r) => r.id === ruleToSave.id);
    let updatedRules;
    if (existingIndex >= 0) {
      updatedRules = [...rules];
      updatedRules[existingIndex] = ruleToSave;
    } else {
      updatedRules = [...rules, ruleToSave];
    }

    updatedRules.sort((a, b) => (Number(a.priority) || 100) - (Number(b.priority) || 100));

    const outcome = await saveRuleMutation(() => leaveApi.saveRules(updatedRules));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to save leave rules."));
      return;
    }

    toast.success("Leave rule saved successfully.");
    setRuleDialog(null);
    reloadRules();
  }

  async function handleDeleteRule() {
    if (!deleteTarget) return;

    const updatedRules = rules.filter((r) => r.id !== deleteTarget.id);
    const outcome = await saveRuleMutation(() => leaveApi.saveRules(updatedRules));

    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to delete leave rule."));
      return;
    }

    toast.success("Rule deleted successfully.");
    setDeleteTarget(null);
    reloadRules();
  }

  // Selection helpers
  function toggleSelectRule(id) {
    setSelectedRuleIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (filteredRules.length === 0) return;
    const allSelected = filteredRules.every((r) => selectedRuleIds.has(r.id));
    if (allSelected) {
      setSelectedRuleIds((prev) => {
        const next = new Set(prev);
        for (const r of filteredRules) next.delete(r.id);
        return next;
      });
    } else {
      setSelectedRuleIds((prev) => {
        const next = new Set(prev);
        for (const r of filteredRules) next.add(r.id);
        return next;
      });
    }
  }

  const isAllSelected = filteredRules.length > 0 && filteredRules.every((r) => selectedRuleIds.has(r.id));
  const isIndeterminate = filteredRules.some((r) => selectedRuleIds.has(r.id)) && !isAllSelected;

  async function handleBulkDelete() {
    const ids = Array.from(selectedRuleIds);
    if (ids.length === 0) return;

    const remainingRules = rules.filter((r) => !selectedRuleIds.has(r.id));
    const outcome = await saveRuleMutation(() => leaveApi.saveRules(remainingRules));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to delete selected leave rules."));
      return;
    }

    toast.success(`Successfully deleted ${ids.length} leave rule(s).`);
    setSelectedRuleIds(new Set());
    setBulkDeleteConfirm(false);
    reloadRules();
  }

  async function handleToggleStatus(rule) {
    const updated = rules.map((r) =>
      r.id === rule.id ? { ...r, status: r.status === "active" ? "inactive" : "active" } : r
    );

    const outcome = await saveRuleMutation(() => leaveApi.saveRules(updated));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to toggle status."));
      return;
    }

    toast.success(`Rule "${rule.name}" is now ${rule.status === "active" ? "inactive" : "active"}.`);
    reloadRules();
  }

  async function handleMovePriority(rule, direction) {
    const sorted = [...rules].sort((a, b) => (Number(a.priority) || 100) - (Number(b.priority) || 100));
    const currentIndex = sorted.findIndex((r) => r.id === rule.id);
    if (currentIndex < 0) return;

    const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= sorted.length) return;

    // Swap priorities
    const temp = sorted[currentIndex].priority;
    sorted[currentIndex].priority = sorted[targetIndex].priority;
    sorted[targetIndex].priority = temp;

    sorted.sort((a, b) => (Number(a.priority) || 100) - (Number(b.priority) || 100));

    const outcome = await saveRuleMutation(() => leaveApi.saveRules(sorted));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to update priority order."));
      return;
    }

    toast.success("Rule priority updated.");
    reloadRules();
  }

  if (rulesLoading) {
    return <LoadingState label="Loading leave rules configuration..." />;
  }

  return (
    <div className="flex-1 min-h-0 w-full flex flex-col space-y-4">
      {/* Prominent Action Bar with Search, Filters, Selection, Actions Dropdown and "+ Add Leave Rule" Button */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 bg-white p-3.5 rounded-lg border border-slate-200 shadow-xs">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[280px]">
          {/* Select All Checkbox */}
          {filteredRules.length > 0 && (
            <div className="flex items-center pl-1 pr-0.5">
              <Checkbox
                checked={isAllSelected}
                indeterminate={isIndeterminate}
                onChange={toggleSelectAll}
                aria-label="Select all rules"
                title={isAllSelected ? "Deselect all rules" : "Select all rules"}
              />
            </div>
          )}

          <SearchInput
            placeholder="Search rules by name, condition, or approver..."
            value={search}
            onChange={setSearch}
            className="w-72"
          />

          <Select
            id="status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-36 text-xs"
            options={[
              { value: "all", label: "All Rules" },
              { value: "active", label: "Active Only" },
              { value: "inactive", label: "Inactive Only" },
            ]}
          />

          <span className="text-xs text-slate-500 font-medium">
            Showing {filteredRules.length} of {rules.length} rules
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Workflow & Approval Settings Button */}
          <Button
            variant="secondary"
            onClick={handleOpenSettings}
            className="flex items-center gap-1.5 shadow-xs text-xs font-medium"
            title="Workflow & Approval Chain Settings"
          >
            <span className="text-sm leading-none">⚙️</span> Settings
          </Button>

          {/* Actions Dropdown Button */}
          <div className="relative">
            <Button
              variant={selectedRuleIds.size > 0 ? "primary" : "secondary"}
              onClick={() => setActionsMenuOpen((prev) => !prev)}
              className="flex items-center gap-1.5 shadow-xs text-xs"
            >
              Actions {selectedRuleIds.size > 0 ? `(${selectedRuleIds.size})` : ""}
              <span className="text-xs">▾</span>
            </Button>

            {actionsMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setActionsMenuOpen(false)}
                />
                <div className="absolute right-0 top-full mt-1.5 z-40 w-48 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
                  <button
                    type="button"
                    disabled={selectedRuleIds.size === 0}
                    onClick={() => {
                      setActionsMenuOpen(false);
                      setBulkDeleteConfirm(true);
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between"
                  >
                    <span>Delete Selected</span>
                    {selectedRuleIds.size > 0 && (
                      <span className="font-semibold bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded text-[10px]">
                        {selectedRuleIds.size}
                      </span>
                    )}
                  </button>

                  {selectedRuleIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRuleIds(new Set());
                        setActionsMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-[11px] text-slate-500 hover:bg-slate-50 border-t border-slate-100"
                    >
                      Clear Selection ({selectedRuleIds.size})
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          <Button variant="primary" onClick={openCreateRule} className="font-semibold shadow-sm text-xs">
            <span className="mr-1 font-bold text-base leading-none">+</span> Add New Leave Rule
          </Button>
        </div>
      </div>

      {/* Scrollable Rules List Container */}
      <div className="flex-1 min-h-0 w-full overflow-y-auto pr-1 pb-4">
        {filteredRules.length === 0 ? (
          <EmptyState
            title={search ? "No matching rules found" : "No Leave Rules Configured"}
            description={
              search
                ? "Try adjusting your search criteria or clear the filter."
                : "All leave rules have been removed. You can create your own custom leave rules from scratch anytime."
            }
            action={
              <Button variant="primary" onClick={openCreateRule}>
                + Add Your First Leave Rule
              </Button>
            }
          />
        ) : (
          <div className="space-y-4">
            {filteredRules.map((rule, index) => (
            <div
              key={rule.id}
              className={`rounded-lg border p-5 transition-all bg-white shadow-sm hover:border-indigo-300 ${
                rule.status === "active" ? "border-slate-200" : "border-slate-200 opacity-60 bg-slate-50"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-3">
                  {/* Rule Checkbox */}
                  <Checkbox
                    checked={selectedRuleIds.has(rule.id)}
                    onChange={() => toggleSelectRule(rule.id)}
                    aria-label={`Select rule ${rule.name}`}
                  />

                  <div className="flex flex-col items-center justify-center">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => handleMovePriority(rule, "up")}
                      className="text-slate-400 hover:text-indigo-600 disabled:opacity-20 text-xs px-1"
                      title="Increase Priority (Evaluate Earlier)"
                    >
                      ▲
                    </button>
                    <span className="flex h-6 w-8 items-center justify-center rounded bg-indigo-50 text-xs font-bold text-indigo-700">
                      #{rule.priority}
                    </span>
                    <button
                      type="button"
                      disabled={index === filteredRules.length - 1}
                      onClick={() => handleMovePriority(rule, "down")}
                      className="text-slate-400 hover:text-indigo-600 disabled:opacity-20 text-xs px-1"
                      title="Decrease Priority (Evaluate Later)"
                    >
                      ▼
                    </button>
                  </div>

                  <div>
                    <h3 className="font-semibold text-slate-900 text-sm">{rule.name}</h3>
                    <p className="text-[11px] text-slate-400 font-mono">ID: {rule.id}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Badge tone={rule.status === "active" ? "success" : "neutral"}>
                    {rule.status === "active" ? "Active" : "Inactive"}
                  </Badge>

                  <Button size="sm" variant="ghost" onClick={() => handleToggleStatus(rule)}>
                    {rule.status === "active" ? "Disable" : "Enable"}
                  </Button>

                  <Button size="sm" variant="ghost" onClick={() => openDuplicateRule(rule)} title="Duplicate as new rule">
                    Duplicate
                  </Button>

                  <Button size="sm" variant="outline" onClick={() => openEditRule(rule)}>
                    Edit
                  </Button>
                </div>
              </div>

              {/* Conditions and Actions Breakdown */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 text-xs">
                <div className="rounded border border-slate-100 bg-slate-50 p-3">
                  <h4 className="font-semibold uppercase text-slate-600 tracking-wider mb-2 flex items-center justify-between">
                    <span>Conditions (IF)</span>
                    <span className="font-mono text-[10px] bg-slate-200 px-1.5 py-0.5 rounded">
                      {rule.combinator || "AND"}
                    </span>
                  </h4>
                  {rule.conditions && rule.conditions.length > 0 ? (
                    <ul className="space-y-1.5 text-slate-700">
                      {rule.conditions.map((c, i) => (
                        <li key={i} className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-indigo-700 font-medium">
                            {c.source === "user" ? `user.${c.field}` : c.field}
                          </span>
                          <span className="text-slate-400 font-semibold">{c.operator}</span>
                          <span className="font-medium text-slate-900 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                            {Array.isArray(c.value) ? c.value.join(" to ") : String(c.value)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-slate-500 italic">No specific condition (Standard Default Rule)</p>
                  )}
                </div>

                <div className="rounded border border-slate-100 bg-slate-50 p-3">
                  <h4 className="font-semibold uppercase text-slate-600 tracking-wider mb-2">
                    Routing & Approver (THEN)
                  </h4>
                  <div className="space-y-1.5 text-slate-700">
                    <p>
                      <span className="text-slate-500">Approver Chain: </span>
                      {Array.isArray(rule.actions?.approvers) && rule.actions.approvers.length > 0 ? (
                        <>
                          <span className="font-semibold text-indigo-700">
                            {rule.actions.approvers
                              .map((a, i) =>
                                `${(rule.actions?.approvalMode || "sequential") === "sequential" ? `Step ${i + 1}: ` : ""}${a.table} → ${a.column}${a.multiUserPolicy === "all" ? " (All must approve)" : ""}`
                              )
                              .join((rule.actions?.approvalMode || "sequential") === "sequential" ? " ➔ " : " + ")}
                          </span>
                          {rule.actions.approvers.length > 1 && (
                            <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 uppercase">
                              {(rule.actions?.approvalMode || "sequential") === "sequential"
                                ? "Sequential Chain"
                                : "Parallel Flow"}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="font-semibold text-indigo-700">
                          {rule.actions?.approverTable && rule.actions?.approverColumn
                            ? `${rule.actions.approverTable} → ${rule.actions.approverColumn}`
                            : rule.actions?.approverType === "user_relation"
                              ? `Direct Supervisor (${rule.actions?.approverTarget || "reports_to"})`
                              : rule.actions?.approverType === "entity_incharge"
                                ? `In-Charge of Entity (${rule.actions?.inchargeField || "center_in_charge"})`
                                : rule.actions?.approverType === "council_or_team"
                                  ? `Council / Committee (${rule.actions?.entityName || "Assigned"})`
                                  : rule.actions?.approverType === "direct_user"
                                    ? "Specific User Account"
                                    : "Supervisor / In-Charge"}
                        </span>
                      )}
                    </p>
                    <p>
                      <span className="text-slate-500">Notice Required: </span>
                      <span className="font-medium">{rule.actions?.noticeDays ?? 2} Days advance</span>
                      <span className="text-slate-300 mx-2">|</span>
                      <span className="text-slate-500">Decision SLA: </span>
                      <span className="font-medium">{rule.actions?.slaHours ?? 48} Hours</span>
                    </p>
                    {rule.actions?.notifyTargets && rule.actions.notifyTargets.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-slate-500">Information To (CC):</span>
                        {rule.actions.notifyTargets.map((t, tIdx) => {
                          const timingLabel =
                            t.notifyOn === "on_request"
                              ? "On Request"
                              : t.notifyOn === "on_approval"
                                ? "On Approval"
                                : "Request & Approval";
                          return (
                            <span
                              key={tIdx}
                              className="inline-flex items-center gap-1 bg-white border border-slate-200 px-2 py-0.5 rounded text-[11px] font-medium text-slate-800"
                            >
                              <span>
                                {t.table && t.column
                                  ? `${t.table} → ${t.column}`
                                  : t.entityName || t.columnKey || t.field || t.type}
                              </span>
                              <span className="text-[10px] text-indigo-700 bg-indigo-50 px-1 rounded">
                                {timingLabel}
                              </span>
                              {t.exceptApprovers && (
                                <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1 rounded">
                                  Except Approvers
                                </span>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>

      {/* Isolated Rule Dialog */}
      {ruleDialog && (
        <RuleDialog
          open={Boolean(ruleDialog)}
          rule={ruleDialog}
          onClose={() => setRuleDialog(null)}
          onSave={handleSaveRule}
          onDelete={(r) => {
            setRuleDialog(null);
            setDeleteTarget(r);
          }}
          saving={saving}
        />
      )}

      {/* Delete Rule Confirmation */}
      {deleteTarget && (
        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Leave Rule"
          message={`Are you sure you want to delete the rule "${deleteTarget.name}"?`}
          confirmLabel="Delete Rule"
          tone="danger"
          loading={saving}
          onConfirm={handleDeleteRule}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {/* Bulk Delete Confirm Dialog */}
      {bulkDeleteConfirm && (
        <ConfirmDialog
          open={bulkDeleteConfirm}
          title={`Delete ${selectedRuleIds.size} Selected Rule(s)`}
          message={`Are you sure you want to delete the ${selectedRuleIds.size} selected leave rule(s)?`}
          detail="This will permanently remove the selected routing conditions and approver configurations."
          confirmLabel={`Delete ${selectedRuleIds.size} Rules`}
          tone="danger"
          loading={saving}
          onConfirm={handleBulkDelete}
          onCancel={() => setBulkDeleteConfirm(false)}
        />
      )}

      {/* Workflow & Approval Settings Modal */}
      {workflowSettingsOpen && (
        <Modal
          open={workflowSettingsOpen}
          onClose={() => setWorkflowSettingsOpen(false)}
          title="Leave Workflow & Approval Settings"
          size="lg"
        >
          <div className="space-y-6">
            <p className="text-xs text-slate-500">
              Configure global approval rules, chain waiting behavior, and workflow parameters.
              Additional workflow and notification settings can be added here.
            </p>

            {settingsLoading ? (
              <LoadingState label="Loading workflow settings..." />
            ) : (
              <div className="space-y-5">
                {/* Sequential Approval Hover Message Section */}
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                        <span>⏳ Sequential Approver Waiting Tooltip</span>
                        <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                          Multi-Step Chain
                        </span>
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Shown to approvers in future steps when they hover over their disabled Approve / Reject buttons.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        openResetConfirm({
                          title: "Reset Waiting Tooltip to Default",
                          message:
                            "Are you sure you want to restore the sequential approver waiting tooltip message back to default?",
                          onApply: () => setWaitingMessageTemplate(DEFAULT_WAITING_TEMPLATE),
                        })
                      }
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 underline hover:no-underline"
                    >
                      Reset to Default
                    </button>
                  </div>

                  {/* Available placeholders */}
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-slate-500 font-medium">Click to insert placeholder:</span>
                    {[
                      { tag: "{approver}", desc: "Pending Approver's Name (e.g. Ramesh Sharma)" },
                      { tag: "{step}", desc: "Step Name (e.g. Step 1: Reports To)" },
                      { tag: "{stepNumber}", desc: "Step Number (e.g. 1)" },
                    ].map((item) => (
                      <button
                        key={item.tag}
                        type="button"
                        onClick={() =>
                          setWaitingMessageTemplate((prev) => `${prev} ${item.tag}`)
                        }
                        title={item.desc}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono bg-white border border-slate-300 text-slate-700 hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700 transition-colors shadow-2xs"
                      >
                        <code>{item.tag}</code>
                      </button>
                    ))}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Waiting Message Template (2-line recommended)
                    </label>
                    <Textarea
                      rows={3}
                      value={waitingMessageTemplate}
                      onChange={(e) => setWaitingMessageTemplate(e.target.value)}
                      placeholder="Waiting for {approver} ({step}) to approve first.&#10;You cannot approve or reject until previous steps are completed."
                      className="font-mono text-xs leading-relaxed"
                    />
                  </div>

                  {/* Live Hover Tooltip Preview */}
                  <div className="pt-2 border-t border-slate-200">
                    <span className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-1.5">
                      Live Hover Tooltip Preview
                    </span>
                    <div className="bg-slate-900 text-white rounded-lg p-3 text-xs shadow-md border border-slate-700 max-w-md mx-auto text-center space-y-1">
                      <div className="font-semibold text-amber-300 text-[11px] flex items-center justify-center gap-1">
                        <span>⏳ Awaiting Preceding Approval</span>
                      </div>
                      <p className="whitespace-pre-line text-slate-200 text-xs leading-relaxed">
                        {waitingMessageTemplate
                          .replace(/{approver}/g, "Dr. Arvind Sharma")
                          .replace(/{step}/g, "Step 1: Center In-Charge")
                          .replace(/{stepNumber}/g, "1")}
                      </p>
                    </div>
                  </div>
                </div>

                {/* My Applications Status Hover Info Section */}
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                        <span>📋 My Applications Status Hover Tooltip</span>
                        <span
                          className={`text-[11px] font-normal px-2 py-0.5 rounded-full ${
                            myStatusTooltipEnabled
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {myStatusTooltipEnabled ? "Enabled" : "Disabled"}
                        </span>
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Show who has already approved the leave when an employee hovers over their Pending Approval status badge.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        openResetConfirm({
                          title: "Reset Status Hover Tooltip to Default",
                          message:
                            "Are you sure you want to reset the My Applications status hover tooltip templates back to default?",
                          onApply: () => {
                            setMyStatusTooltipEnabled(true);
                            setMyStatusTooltipTemplate(DEFAULT_MY_STATUS_TEMPLATE);
                            setMyStatusInitialTooltipTemplate(DEFAULT_MY_STATUS_INITIAL_TEMPLATE);
                          },
                        })
                      }
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 underline hover:no-underline shrink-0"
                    >
                      Reset Defaults
                    </button>
                  </div>

                  <div className="rounded-md bg-white border border-slate-200 p-3">
                    <Toggle
                      id="my-status-tooltip-enabled"
                      label="Enable hover tooltip on Pending Approval badge"
                      hint="Turn off to hide approval progress details on hover in My Applications."
                      checked={Boolean(myStatusTooltipEnabled)}
                      onChange={(e) => setMyStatusTooltipEnabled(e.target.checked)}
                    />
                  </div>

                  {myStatusTooltipEnabled && (
                    <div className="space-y-3">
                      <div className="p-3 bg-white rounded-md border border-slate-200 space-y-2">
                        <label className="block text-xs font-medium text-slate-700">
                          Message when at least one approver has approved
                        </label>
                        <Textarea
                          rows={2}
                          value={myStatusTooltipTemplate}
                          onChange={(e) => setMyStatusTooltipTemplate(e.target.value)}
                          placeholder={DEFAULT_MY_STATUS_TEMPLATE}
                          className="font-mono text-xs leading-relaxed"
                        />
                        <div className="flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="text-slate-500 mr-1">Insert:</span>
                          {MY_STATUS_PLACEHOLDERS.map((item) => (
                            <button
                              key={`mystatus-app-${item.tag}`}
                              type="button"
                              title={item.desc}
                              onClick={() =>
                                setMyStatusTooltipTemplate((prev) => `${prev} ${item.tag}`)
                              }
                              className="px-1.5 py-0.5 rounded font-mono bg-slate-50 border border-slate-300 text-slate-700 hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700"
                            >
                              {item.tag}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="p-3 bg-white rounded-md border border-slate-200 space-y-2">
                        <label className="block text-xs font-medium text-slate-700">
                          Message before any approval (0 approvals yet)
                        </label>
                        <Textarea
                          rows={2}
                          value={myStatusInitialTooltipTemplate}
                          onChange={(e) => setMyStatusInitialTooltipTemplate(e.target.value)}
                          placeholder={DEFAULT_MY_STATUS_INITIAL_TEMPLATE}
                          className="font-mono text-xs leading-relaxed"
                        />
                        <div className="flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="text-slate-500 mr-1">Insert:</span>
                          {MY_STATUS_PLACEHOLDERS.map((item) => (
                            <button
                              key={`mystatus-init-${item.tag}`}
                              type="button"
                              title={item.desc}
                              onClick={() =>
                                setMyStatusInitialTooltipTemplate((prev) => `${prev} ${item.tag}`)
                              }
                              className="px-1.5 py-0.5 rounded font-mono bg-slate-50 border border-slate-300 text-slate-700 hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700"
                            >
                              {item.tag}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="pt-1">
                        <span className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-1.5">
                          Live Status Hover Tooltip Preview
                        </span>
                        <div className="bg-slate-900 text-white rounded-lg p-3 text-xs shadow-md border border-slate-700 max-w-md mx-auto text-center space-y-1">
                          <div className="font-semibold text-amber-300 text-[11px] flex items-center justify-center gap-1">
                            <span>✅ Approval Progress</span>
                          </div>
                          <p className="whitespace-pre-line text-slate-200 text-xs leading-relaxed">
                            {myStatusTooltipTemplate
                              .replace(/{approvedBy}/g, "Syed Hamza")
                              .replace(/{pendingWith}/g, "User2 User2")
                              .replace(/{approvedCount}/g, "1")
                              .replace(/{totalApprovers}/g, "2")}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Approver Pending Notification Section */}
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                        <span>🛡️ Approver Pending Notification</span>
                        <span
                          className={`text-[11px] font-normal px-2 py-0.5 rounded-full ${
                            approverNotificationEnabled
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {approverNotificationEnabled ? "Enabled" : "Disabled"}
                        </span>
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Send a Bell alert strictly to active approver(s) when a leave awaits their decision. Clicking opens Pending My Approval.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        openResetConfirm({
                          title: "Reset Approver Notification to Default",
                          message:
                            "Are you sure you want to reset the Approver Pending Notification title and message back to default?",
                          onApply: () => {
                            setApproverNotificationEnabled(true);
                            setApproverNotificationTitleTemplate(DEFAULT_APPROVER_NOTIF_TITLE);
                            setApproverNotificationMessageTemplate(DEFAULT_APPROVER_NOTIF_MESSAGE);
                          },
                        })
                      }
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 underline hover:no-underline shrink-0"
                    >
                      Reset Defaults
                    </button>
                  </div>

                  <div className="rounded-md bg-white border border-slate-200 p-3">
                    <Toggle
                      id="approver-notification-enabled"
                      label="Enable Bell notification for Approvers"
                      hint="Notifies only the active approver(s) whose decision is required; clicking takes them straight to Pending My Approval."
                      checked={Boolean(approverNotificationEnabled)}
                      onChange={(e) => setApproverNotificationEnabled(e.target.checked)}
                    />
                  </div>

                  {approverNotificationEnabled && (
                    <div className="space-y-3">
                      <div className="p-3 bg-white rounded-md border border-slate-200 space-y-2.5">
                        <TextInput
                          id="approver-notif-title"
                          label="Notification Title"
                          value={approverNotificationTitleTemplate}
                          onChange={(e) => setApproverNotificationTitleTemplate(e.target.value)}
                          placeholder={DEFAULT_APPROVER_NOTIF_TITLE}
                        />

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Notification Message
                          </label>
                          <Textarea
                            rows={2}
                            value={approverNotificationMessageTemplate}
                            onChange={(e) => setApproverNotificationMessageTemplate(e.target.value)}
                            placeholder={DEFAULT_APPROVER_NOTIF_MESSAGE}
                            className="font-mono text-xs leading-relaxed"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="text-slate-500 mr-1">Insert:</span>
                          {APPROVER_NOTIF_PLACEHOLDERS.map((item) => (
                            <button
                              key={`appr-notif-${item.tag}`}
                              type="button"
                              title={item.desc}
                              onClick={() =>
                                setApproverNotificationMessageTemplate((prev) => `${prev} ${item.tag}`)
                              }
                              className="px-1.5 py-0.5 rounded font-mono bg-slate-50 border border-slate-300 text-slate-700 hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700"
                            >
                              {item.tag}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="pt-1">
                        <span className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-1.5">
                          Live Approver Notification Preview
                        </span>
                        <div className="bg-white rounded-lg p-3 border border-slate-200 shadow-xs flex items-start gap-2.5 max-w-md">
                          <span className="mt-1.5 h-2 w-2 rounded-full bg-indigo-600 shrink-0" />
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-xs font-semibold text-slate-900">
                              {approverNotificationTitleTemplate
                                .replace(/{applicant}/g, "User1 User1")
                                .replace(/{leaveType}/g, "Privilege Leave")
                                .replace(/{startDate}/g, "03/12/2026")
                                .replace(/{endDate}/g, "05/12/2026")
                                .replace(/{days}/g, "3")
                                .replace(/{reason}/g, "Family function")
                                .replace(/{step}/g, "Step 1: Center In-Charge")
                                .replace(/{ruleName}/g, "Programme Staff: 1 to 6 Days")}
                            </p>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              {approverNotificationMessageTemplate
                                .replace(/{applicant}/g, "User1 User1")
                                .replace(/{leaveType}/g, "Privilege Leave")
                                .replace(/{startDate}/g, "03/12/2026")
                                .replace(/{endDate}/g, "05/12/2026")
                                .replace(/{days}/g, "3")
                                .replace(/{reason}/g, "Family function")
                                .replace(/{step}/g, "Step 1: Center In-Charge")
                                .replace(/{ruleName}/g, "Programme Staff: 1 to 6 Days")}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Informed / CC Notification Content Templates Section */}
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                        <span>🔔 Informed / CC Notification Content</span>
                        <span className="text-[11px] font-normal px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                          Bell Notifications
                        </span>
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Customize notification titles & messages sent to Informed / CC recipients at request or final approval.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        openResetConfirm({
                          title: "Reset CC Notification Templates to Default",
                          message:
                            "Are you sure you want to reset the Informed / CC request and approval notification titles & messages back to default?",
                          onApply: () => {
                            setCcRequestTitleTemplate(DEFAULT_CC_REQUEST_TITLE);
                            setCcRequestMessageTemplate(DEFAULT_CC_REQUEST_MESSAGE);
                            setCcApprovalTitleTemplate(DEFAULT_CC_APPROVAL_TITLE);
                            setCcApprovalMessageTemplate(DEFAULT_CC_APPROVAL_MESSAGE);
                          },
                        })
                      }
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 underline hover:no-underline"
                    >
                      Reset CC Defaults
                    </button>
                  </div>

                  {/* At Leave Request Template */}
                  <div className="p-3 bg-white rounded-md border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-800">
                        1. On Leave Request Submission
                      </span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                        Trigger: At Leave Request
                      </span>
                    </div>

                    <TextInput
                      id="cc-req-title"
                      label="Notification Title"
                      value={ccRequestTitleTemplate}
                      onChange={(e) => setCcRequestTitleTemplate(e.target.value)}
                      placeholder={DEFAULT_CC_REQUEST_TITLE}
                    />

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Notification Message
                      </label>
                      <Textarea
                        rows={2}
                        value={ccRequestMessageTemplate}
                        onChange={(e) => setCcRequestMessageTemplate(e.target.value)}
                        placeholder={DEFAULT_CC_REQUEST_MESSAGE}
                        className="font-mono text-xs leading-relaxed"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1 text-[11px]">
                      <span className="text-slate-500 mr-1">Insert:</span>
                      {CC_PLACEHOLDERS.map((item) => (
                        <button
                          key={`req-${item.tag}`}
                          type="button"
                          title={item.desc}
                          onClick={() => setCcRequestMessageTemplate((prev) => `${prev} ${item.tag}`)}
                          className="px-1.5 py-0.5 rounded font-mono bg-slate-50 border border-slate-300 text-slate-700 hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700"
                        >
                          {item.tag}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* At Final Approval Template */}
                  <div className="p-3 bg-white rounded-md border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-800">
                        2. On Final Leave Approval
                      </span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Trigger: At Final Approval
                      </span>
                    </div>

                    <TextInput
                      id="cc-app-title"
                      label="Notification Title"
                      value={ccApprovalTitleTemplate}
                      onChange={(e) => setCcApprovalTitleTemplate(e.target.value)}
                      placeholder={DEFAULT_CC_APPROVAL_TITLE}
                    />

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Notification Message
                      </label>
                      <Textarea
                        rows={2}
                        value={ccApprovalMessageTemplate}
                        onChange={(e) => setCcApprovalMessageTemplate(e.target.value)}
                        placeholder={DEFAULT_CC_APPROVAL_MESSAGE}
                        className="font-mono text-xs leading-relaxed"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1 text-[11px]">
                      <span className="text-slate-500 mr-1">Insert:</span>
                      {CC_PLACEHOLDERS.map((item) => (
                        <button
                          key={`app-${item.tag}`}
                          type="button"
                          title={item.desc}
                          onClick={() => setCcApprovalMessageTemplate((prev) => `${prev} ${item.tag}`)}
                          className="px-1.5 py-0.5 rounded font-mono bg-slate-50 border border-slate-300 text-slate-700 hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700"
                        >
                          {item.tag}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Live Notification Box Preview */}
                  <div className="pt-2 border-t border-slate-200">
                    <span className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-1.5">
                      Live Notification Bell Preview (Approval Example)
                    </span>
                    <div className="bg-white rounded-lg p-3 border border-slate-200 shadow-xs flex items-start gap-2.5 max-w-md">
                      <span className="mt-1.5 h-2 w-2 rounded-full bg-indigo-600 shrink-0" />
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-semibold text-slate-900">
                          {ccApprovalTitleTemplate
                            .replace(/{applicant}/g, "User1 User1")
                            .replace(/{leaveType}/g, "Privilege Leave")
                            .replace(/{startDate}/g, "03/12/2026")
                            .replace(/{endDate}/g, "05/12/2026")
                            .replace(/{days}/g, "3")
                            .replace(/{status}/g, "Approved")
                            .replace(/{reason}/g, "Family function")
                            .replace(/{approver}/g, "Dr. Arvind Sharma")
                            .replace(/{ruleName}/g, "Programme Staff: 1 to 6 Days")}
                        </p>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {ccApprovalMessageTemplate
                            .replace(/{applicant}/g, "User1 User1")
                            .replace(/{leaveType}/g, "Privilege Leave")
                            .replace(/{startDate}/g, "03/12/2026")
                            .replace(/{endDate}/g, "05/12/2026")
                            .replace(/{days}/g, "3")
                            .replace(/{status}/g, "Approved")
                            .replace(/{reason}/g, "Family function")
                            .replace(/{approver}/g, "Dr. Arvind Sharma")
                            .replace(/{ruleName}/g, "Programme Staff: 1 to 6 Days")}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Global Sandwich Sunday / Holiday Rule Section */}
                <div className="p-4 rounded-xl border border-indigo-200/80 bg-indigo-50/30 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-indigo-100">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">
                        Sandwich Sunday &amp; Holiday Rule
                      </h4>
                      <p className="text-xs text-slate-500">
                        Controls whether Sundays/holidays between leave dates are counted on longer leaves (can also be toggled per leave type in Leave Allocations).
                      </p>
                    </div>
                    <Toggle
                      checked={sandwichRuleEnabled}
                      onChange={setSandwichRuleEnabled}
                      label={sandwichRuleEnabled ? "Enabled Globally" : "Disabled Globally"}
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                    <NumberInput
                      id="sandwich-threshold-days"
                      label="Waive Sundays/Holidays up to (days)"
                      min={1}
                      max={60}
                      step="1"
                      value={sandwichThresholdDays}
                      onChange={(e) => setSandwichThresholdDays(e.target.value)}
                      hint={`Leaves up to ${Math.max(1, Number(sandwichThresholdDays) || 7)} days exclude Sundays/holidays; ${Math.max(1, Number(sandwichThresholdDays) || 7) + 1}+ days count them.`}
                    />

                    <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5">
                      <label className="flex items-center justify-between gap-2 cursor-pointer">
                        <div>
                          <p className="text-xs font-semibold text-slate-800">
                            Schedule different rule for {sandwichEffectiveYear}+
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Keep {currentYear} unchanged and switch automatically from {sandwichEffectiveYear}.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={sandwichScheduleNextYear}
                          onChange={(e) => setSandwichScheduleNextYear(e.target.checked)}
                          className="h-4 w-4 accent-indigo-600 rounded"
                        />
                      </label>

                      {sandwichScheduleNextYear && (
                        <div className="pt-2 border-t border-slate-100 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-700">
                              From {sandwichEffectiveYear} Status:
                            </span>
                            <Toggle
                              checked={scheduledSandwichEnabled}
                              onChange={setScheduledSandwichEnabled}
                              label={scheduledSandwichEnabled ? "Enabled" : "Disabled"}
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <NumberInput
                              id="sandwich-effective-year"
                              label="Effective Year"
                              min={nextYear}
                              max={2100}
                              step="1"
                              value={String(sandwichEffectiveYear)}
                              onChange={(e) =>
                                setSandwichEffectiveYear(
                                  Math.max(nextYear, Number(e.target.value) || nextYear)
                                )
                              }
                            />
                            <NumberInput
                              id="sandwich-scheduled-threshold"
                              label="Waive Up To (Days)"
                              min={1}
                              max={60}
                              step="1"
                              value={scheduledSandwichThreshold}
                              onChange={(e) => setScheduledSandwichThreshold(e.target.value)}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Year-End Carry Forward Automation Section */}
                <div className="p-4 rounded-xl border border-emerald-200/80 bg-emerald-50/30 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-emerald-100">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">
                        Year-End Carry Forward Automation
                      </h4>
                      <p className="text-xs text-slate-500">
                        Choose how unused balances move to the new year (and dissolve excess) when the calendar year changes.
                      </p>
                    </div>
                    <Toggle
                      checked={carryForwardReminderEnabled}
                      onChange={setCarryForwardReminderEnabled}
                      label={carryForwardReminderEnabled ? "Admin Bell On" : "Bell Off"}
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <label
                      className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs transition-colors ${
                        carryForwardExecutionMode === "notify_admin_approval"
                          ? "border-emerald-500 bg-white shadow-xs"
                          : "border-slate-200 bg-white/70 hover:bg-white"
                      }`}
                    >
                      <input
                        type="radio"
                        name="carryForwardExecutionMode"
                        checked={carryForwardExecutionMode === "notify_admin_approval"}
                        onChange={() => setCarryForwardExecutionMode("notify_admin_approval")}
                        className="mt-0.5 accent-emerald-600"
                      />
                      <div>
                        <p className="font-semibold text-slate-900">
                          Super Admin Notification &amp; Approval (Recommended)
                        </p>
                        <p className="text-slate-600 mt-0.5">
                          Sends a notification to Super Admin on new year start to review, adjust, and approve Carry Forward in Leave Allocations.
                        </p>
                      </div>
                    </label>

                    <label
                      className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs transition-colors ${
                        carryForwardExecutionMode === "automatic"
                          ? "border-indigo-500 bg-white shadow-xs"
                          : "border-slate-200 bg-white/70 hover:bg-white"
                      }`}
                    >
                      <input
                        type="radio"
                        name="carryForwardExecutionMode"
                        checked={carryForwardExecutionMode === "automatic"}
                        onChange={() => setCarryForwardExecutionMode("automatic")}
                        className="mt-0.5 accent-indigo-600"
                      />
                      <div>
                        <p className="font-semibold text-slate-900">Automatic Year-End Rollover</p>
                        <p className="text-slate-600 mt-0.5">
                          Automatically calculates Carry Forward &amp; dissolves excess using each leave type&apos;s configured caps when the year changes.
                        </p>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Extensibility Placeholder Card */}
                <div className="p-3.5 rounded-lg bg-amber-50/60 border border-amber-200/80 flex items-start gap-2.5 text-xs text-amber-800">
                  <span className="text-base leading-none">💡</span>
                  <div>
                    <span className="font-semibold">Extensible Workflow Platform:</span> More workflow policies (such as escalation timers, automatic reminders, holiday blackout overrides, and custom approval routing gates) can easily be added to this settings hub.
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
                  <Button
                    variant="secondary"
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      openResetConfirm({
                        title: "Reset All Workflow & Notification Settings",
                        message:
                          "Are you sure you want to reset ALL workflow tooltips, Sandwich defaults, Carry Forward mode, and CC notification templates back to default?",
                        onApply: () => {
                          setWaitingMessageTemplate(DEFAULT_WAITING_TEMPLATE);
                          setMyStatusTooltipEnabled(true);
                          setMyStatusTooltipTemplate(DEFAULT_MY_STATUS_TEMPLATE);
                          setMyStatusInitialTooltipTemplate(DEFAULT_MY_STATUS_INITIAL_TEMPLATE);
                          setApproverNotificationEnabled(true);
                          setApproverNotificationTitleTemplate(DEFAULT_APPROVER_NOTIF_TITLE);
                          setApproverNotificationMessageTemplate(DEFAULT_APPROVER_NOTIF_MESSAGE);
                          setCcRequestTitleTemplate(DEFAULT_CC_REQUEST_TITLE);
                          setCcRequestMessageTemplate(DEFAULT_CC_REQUEST_MESSAGE);
                          setCcApprovalTitleTemplate(DEFAULT_CC_APPROVAL_TITLE);
                          setCcApprovalMessageTemplate(DEFAULT_CC_APPROVAL_MESSAGE);
                          setSandwichRuleEnabled(true);
                          setSandwichThresholdDays("7");
                          setSandwichScheduleNextYear(false);
                          setSandwichEffectiveYear(nextYear);
                          setScheduledSandwichEnabled(true);
                          setScheduledSandwichThreshold("7");
                          setCarryForwardExecutionMode("notify_admin_approval");
                          setCarryForwardReminderEnabled(true);
                        },
                      })
                    }
                  >
                    Reset All to Default
                  </Button>

                  <div className="flex items-center gap-3">
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={() => setWorkflowSettingsOpen(false)}
                      disabled={saving}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="primary"
                      type="button"
                      loading={saving}
                      onClick={handleSaveSettings}
                    >
                      Save Settings
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Checkbox-Confirmed Reset to Default Dialog */}
      {resetConfirm && (
        <ConfirmDialog
          open={Boolean(resetConfirm)}
          title={resetConfirm.title}
          message={resetConfirm.message}
          detail={
            <label className="mt-2 flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={resetConfirmChecked}
                onChange={(e) => setResetConfirmChecked(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span className="font-medium leading-snug">
                Confirm to reset — tick this box to confirm restoring default values.
              </span>
            </label>
          }
          confirmLabel="Confirm Reset"
          tone="danger"
          confirmDisabled={!resetConfirmChecked}
          onConfirm={() => {
            if (!resetConfirmChecked) return;
            resetConfirm.onApply?.();
            setResetConfirm(null);
            setResetConfirmChecked(false);
            toast.info("Default values restored. Click Save Settings to apply.");
          }}
          onCancel={() => {
            setResetConfirm(null);
            setResetConfirmChecked(false);
          }}
        />
      )}
    </div>
  );
}
