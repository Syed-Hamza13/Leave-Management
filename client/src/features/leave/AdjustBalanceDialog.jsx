import { useState } from "react";

import Button from "../../components/ui/Button.jsx";
import Checkbox from "../../components/ui/Checkbox.jsx";
import Modal from "../../components/ui/Modal.jsx";
import NumberInput from "../../components/ui/NumberInput.jsx";
import Select from "../../components/ui/Select.jsx";
import TextInput from "../../components/ui/TextInput.jsx";

/**
 * Edits or creates an individual user's leave balance record by updating
 * allocated quota, carry forward, availed, or exact remaining balance.
 */
export default function AdjustBalanceDialog({
  open,
  row = null,
  year,
  users = [],
  leaveTypes = [],
  onClose,
  onSave,
  saving,
}) {
  const isEdit = Boolean(row);

  const [userId, setUserId] = useState(() =>
    row?.userId ? String(row.userId) : String(users[0]?.id ?? "")
  );
  const [leaveType, setLeaveType] = useState(() =>
    row?.leaveType || leaveTypes[0]?.leaveType || ""
  );

  const matchingCatalog = leaveTypes.find((lt) => lt.leaveType === leaveType);
  const unit = row?.leaveUnit || matchingCatalog?.leaveUnit || "days";

  const [allocatedQuota, setAllocatedQuota] = useState(() =>
    row ? String(row.allocatedQuota) : String(matchingCatalog?.balance ?? 0)
  );
  const [carryForward, setCarryForward] = useState(() =>
    row ? String(row.carryForward) : "0"
  );
  const [availed, setAvailed] = useState(() => (row ? String(row.availed ?? 0) : "0"));
  const [useDirectRemaining, setUseDirectRemaining] = useState(false);
  const [targetRemaining, setTargetRemaining] = useState(() =>
    row ? String(row.closingBalance) : String(matchingCatalog?.balance ?? 0)
  );
  const [isEligible, setIsEligible] = useState(() =>
    row ? Boolean(row.isEligible) : true
  );
  const [notes, setNotes] = useState(() => row?.notes || "");

  const numAllocated = Number(allocatedQuota) || 0;
  const numCarry = Number(carryForward) || 0;
  const numAvailed = Math.max(0, Number(availed) || 0);

  const computedAvailed =
    useDirectRemaining && numAllocated >= 0
      ? Math.round(Math.max(0, numAllocated + numCarry - (Number(targetRemaining) || 0)) * 100) / 100
      : numAvailed;

  const computedRemaining =
    numAllocated < 0
      ? -1
      : useDirectRemaining
        ? Number(targetRemaining) || 0
        : Math.round((numAllocated + numCarry - numAvailed) * 100) / 100;

  function handleLeaveTypeChange(nextType) {
    setLeaveType(nextType);
    const cat = leaveTypes.find((lt) => lt.leaveType === nextType);
    if (cat && !isEdit) {
      setAllocatedQuota(String(cat.balance ?? 0));
      setTargetRemaining(String(cat.balance ?? 0));
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    onSave({
      userId: Number(userId),
      leaveType,
      year,
      allocatedQuota: numAllocated,
      carryForward: numCarry,
      availed: numAvailed,
      targetRemainingBalance: useDirectRemaining ? Number(targetRemaining) : null,
      isEligible,
      notes,
    });
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={
        isEdit
          ? `Adjust Balance — ${row.userName} (${row.leaveType})`
          : `Assign / Adjust Leave Balance (${year})`
      }
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {!isEdit ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select
              id="adj-user"
              label="Employee"
              required
              value={userId}
              options={users.map((u) => ({ value: String(u.id), label: u.fullName }))}
              onChange={(e) => setUserId(e.target.value)}
            />
            <Select
              id="adj-type"
              label="Leave Type"
              required
              value={leaveType}
              options={leaveTypes.map((lt) => ({ value: lt.leaveType, label: lt.leaveType }))}
              onChange={(e) => handleLeaveTypeChange(e.target.value)}
            />
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <NumberInput
            id="adj-quota"
            label={`Allocated Quota (${unit})`}
            step="0.5"
            value={allocatedQuota}
            onChange={(e) => setAllocatedQuota(e.target.value)}
          />

          <NumberInput
            id="adj-carry"
            label={`Carry Forward (${unit})`}
            min={0}
            step="0.5"
            value={carryForward}
            onChange={(e) => setCarryForward(e.target.value)}
          />

          {useDirectRemaining ? (
            <NumberInput
              id="adj-target-remaining"
              label={`Exact Remaining Balance (${unit})`}
              step="0.5"
              value={targetRemaining}
              onChange={(e) => setTargetRemaining(e.target.value)}
            />
          ) : (
            <NumberInput
              id="adj-availed"
              label={`Availed (${unit})`}
              min={0}
              step="0.5"
              value={availed}
              onChange={(e) => setAvailed(e.target.value)}
            />
          )}
        </div>

        <Checkbox
          id="adj-direct-remaining"
          label="Set exact remaining balance directly (auto-calculates availed)"
          checked={useDirectRemaining}
          onChange={(e) => setUseDirectRemaining(e.target.checked)}
        />

        <div className="rounded-card border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs flex items-center justify-between">
          <span className="text-ink-soft">
            Availed: <strong className="text-ink">{computedAvailed}</strong> {unit}
          </span>
          <span className="text-sm font-bold text-indigo-800">
            Remaining: {computedRemaining < 0 ? "Unlimited" : `${computedRemaining} ${unit}`}
          </span>
        </div>

        <Checkbox
          id="adj-eligible"
          label="Employee is eligible for this leave type"
          checked={isEligible}
          onChange={(e) => {
            const nextChecked = e.target.checked;
            setIsEligible(nextChecked);
            if (
              nextChecked &&
              row?.isRuleExcluded &&
              Number(allocatedQuota) === 0 &&
              matchingCatalog?.balance != null
            ) {
              setAllocatedQuota(String(matchingCatalog.balance));
              setTargetRemaining(String(matchingCatalog.balance));
            }
          }}
        />

        <TextInput
          id="adj-notes"
          label="Reason / Migration Note"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. Mid-year opening balance as of July 2026"
          maxLength={500}
        />

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save Balance
          </Button>
        </div>
      </form>
    </Modal>
  );
}
