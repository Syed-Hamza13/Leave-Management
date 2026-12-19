/*
 * Removes manual_adjustment ("Adj.") from user_leave_balances; adjustments are
 * represented directly through availed (and allocated_quota / carry_forward)
 * so closing_balance = allocated_quota + carry_forward - availed.
 */

UPDATE user_leave_balances
SET availed = GREATEST(0, availed - manual_adjustment)
WHERE manual_adjustment <> 0;

ALTER TABLE user_leave_balances
  DROP COLUMN manual_adjustment;
