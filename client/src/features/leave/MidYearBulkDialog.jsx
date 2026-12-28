import { useMemo, useState } from "react";

import Button from "../../components/ui/Button.jsx";
import Modal from "../../components/ui/Modal.jsx";
import Select from "../../components/ui/Select.jsx";

/**
 * Mid-year fast grid editor: lets an administrator enter either
 * "Exact Remaining Balance" or "Availed Leaves" across all users
 * for one selected leave type in a single save.
 */
export default function MidYearBulkDialog({
  open,
  year,
  leaveTypes = [],
  users = [],
  balances = [],
  onClose,
  onSaveBulk,
  saving,
}) {
  const paidLeaveTypes = useMemo(
    () => leaveTypes.filter((lt) => lt.payType !== "unpaid"),
    [leaveTypes]
  );
  const [selectedType, setSelectedType] = useState(
    () => paidLeaveTypes[0]?.leaveType || leaveTypes[0]?.leaveType || ""
  );
  const [editMode, setEditMode] = useState("remaining"); // "remaining" | "availed"
  const [edits, setEdits] = useState({});

  const activeCatalog = paidLeaveTypes.find((lt) => lt.leaveType === selectedType) || leaveTypes.find((lt) => lt.leaveType === selectedType);

  const rows = useMemo(() => {
    const byUser = new Map();
    for (const b of balances) {
      if (b.leaveType === selectedType) {
        byUser.set(b.userId, b);
      }
    }

    return users.map((u) => {
      const existing = byUser.get(u.id);
      const isRuleEligible = activeCatalog
        ? activeCatalog.matchedUserIds?.includes(u.id) ?? true
        : true;
      const quota = existing ? existing.allocatedQuota : Number(activeCatalog?.balance ?? 0);
      const carry = existing ? existing.carryForward : 0;
      const availed = existing ? existing.availed : 0;
      const closing = existing ? existing.closingBalance : quota;

      return {
        user: u,
        existing,
        isEligible: existing ? existing.isEligible : isRuleEligible,
        quota,
        carry,
        availed,
        closing,
      };
    });
  }, [users, balances, selectedType, activeCatalog]);

  function getValue(userId, fallback) {
    const key = `${selectedType}::${userId}`;
    return Object.prototype.hasOwnProperty.call(edits, key) ? edits[key] : String(fallback);
  }

  function handleChange(userId, val) {
    const key = `${selectedType}::${userId}`;
    setEdits((prev) => ({ ...prev, [key]: val }));
  }

  function handleSubmit(e) {
    e.preventDefault();
    const entries = rows
      .filter((r) => r.isEligible || r.existing)
      .map((r) => {
        const key = `${selectedType}::${r.user.id}`;
        const hasEdit = Object.prototype.hasOwnProperty.call(edits, key);
        const val = Number(
          hasEdit ? edits[key] : editMode === "remaining" ? r.closing : r.availed
        );

        return {
          userId: r.user.id,
          leaveType: selectedType,
          allocatedQuota: r.quota,
          carryForward: r.carry,
          availed: editMode === "availed" ? Math.max(0, val) : undefined,
          targetRemainingBalance: editMode === "remaining" ? val : null,
          isEligible: r.isEligible,
          notes: "Mid-year bulk balance setup",
        };
      });

    onSaveBulk({ year, entries });
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={`Mid-Year Bulk Balance Setup (${year})`}
      description="Quickly initialize or migrate each employee's current remaining balance or availed leaves."
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select
            id="bulk-leave-type"
            label="Leave Type"
            value={selectedType}
            options={(paidLeaveTypes.length > 0 ? paidLeaveTypes : leaveTypes).map((lt) => ({
              value: lt.leaveType,
              label: `${lt.leaveType} (Quota: ${lt.balance < 0 ? "Unlimited" : lt.balance} ${lt.leaveUnit})`,
            }))}
            onChange={(e) => setSelectedType(e.target.value)}
          />

          <Select
            id="bulk-edit-mode"
            label="Input Column"
            value={editMode}
            options={[
              { value: "remaining", label: "Enter Exact Remaining Balance" },
              { value: "availed", label: "Enter Availed Leaves" },
            ]}
            onChange={(e) => {
              setEditMode(e.target.value);
              setEdits({});
            }}
          />
        </div>

        <div className="max-h-72 overflow-y-auto rounded-card border border-line">
          <table className="min-w-full divide-y divide-line text-xs">
            <thead className="sticky top-0 bg-surface-sunken text-ink-soft">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Employee</th>
                <th className="px-3 py-2 text-center font-semibold">Eligibility</th>
                <th className="px-3 py-2 text-center font-semibold">Quota</th>
                <th className="px-3 py-2 text-center font-semibold">
                  {editMode === "remaining" ? "Availed" : "Remaining"}
                </th>
                <th className="px-3 py-2 text-center font-semibold">
                  {editMode === "remaining" ? "Remaining Balance" : "Availed Leaves"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-surface">
              {rows.map((r) => (
                <tr key={r.user.id} className={!r.isEligible ? "opacity-55" : ""}>
                  <td className="px-3 py-2">
                    <p className="font-medium text-ink">{r.user.fullName}</p>
                    <p className="text-[11px] text-ink-muted">{r.user.email}</p>
                  </td>
                  <td className="px-3 py-2 text-center">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        r.isEligible
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {r.isEligible ? "Eligible" : "Excluded"}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-center font-medium">
                    {r.quota < 0 ? "Unlimited" : r.quota}
                  </td>
                  <td className="px-3 py-2 text-center text-ink-soft">
                    {editMode === "remaining" ? r.availed : r.quota < 0 ? "Unlimited" : r.closing}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {r.quota < 0 ? (
                      <span className="text-ink-muted">Unlimited</span>
                    ) : (
                      <input
                        type="number"
                        step="0.5"
                        min={editMode === "availed" ? 0 : undefined}
                        disabled={!r.isEligible && !r.existing}
                        value={getValue(
                          r.user.id,
                          editMode === "remaining" ? r.closing : r.availed
                        )}
                        onChange={(e) => handleChange(r.user.id, e.target.value)}
                        className="h-8 w-24 rounded border border-line-strong bg-surface px-2 text-center text-xs font-semibold text-ink focus:border-brand focus:outline-none disabled:opacity-50"
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={!selectedType}>
            Save Mid-Year Balances
          </Button>
        </div>
      </form>
    </Modal>
  );
}
