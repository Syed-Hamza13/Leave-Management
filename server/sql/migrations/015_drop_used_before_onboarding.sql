/*
 * Removes the redundant used_before_onboarding ("Before App") column from
 * user_leave_balances; mid-year balance differences are handled directly via
 * manual_adjustment.
 */

UPDATE user_leave_balances
SET manual_adjustment = manual_adjustment - used_before_onboarding
WHERE used_before_onboarding <> 0;

ALTER TABLE user_leave_balances
  DROP COLUMN used_before_onboarding;
