import { z } from "zod";

export const leavePreviewSchema = z
  .object({
    applicantId: z.coerce.number().optional(),
    startDate: z.string().min(1, "Start date is required."),
    endDate: z.string().optional(),
    session: z.string().optional().default("full_day"),
    leaveType: z.string().optional().default("Privilege Leave"),
    isEmergency: z.boolean().optional().default(false),
  })
  .refine((data) => !data.endDate || data.endDate >= data.startDate, {
    message: "End date cannot be earlier than start date.",
    path: ["endDate"],
  });

export const leaveSubmitSchema = z
  .object({
    startDate: z.string().min(1, "Start date is required."),
    endDate: z.string().optional(),
    session: z.string().optional().default("full_day"),
    leaveType: z.string().min(1, "Leave type is required."),
    isEmergency: z.boolean().optional().default(false),
    reason: z.string().max(2000, "Reason must not exceed 2000 characters.").optional().default(""),
  })
  .refine((data) => !data.endDate || data.endDate >= data.startDate, {
    message: "End date cannot be earlier than start date.",
    path: ["endDate"],
  });

export const leaveActionSchema = z.object({
  remarks: z.string().max(1000).optional().default(""),
});

export const leaveRulesSchema = z.object({
  rules: z.array(
    z.object({
      id: z.string(),
      name: z.string().min(1, "Rule name is required."),
      priority: z.coerce.number().int().default(100),
      status: z.enum(["active", "inactive"]).default("active"),
      conditions: z.array(z.any()).default([]),
      combinator: z.enum(["AND", "OR"]).default("AND"),
      actions: z
        .object({
          requiresApproval: z.boolean().optional().default(true),
          approvalMode: z.enum(["sequential", "parallel"]).optional().default("sequential"),
          approverTable: z.string().optional(),
          approverColumn: z.string().optional(),
          approvers: z
            .array(
              z
                .object({
                  table: z.string(),
                  column: z.string(),
                  multiUserPolicy: z.enum(["any", "all"]).optional().default("any"),
                })
                .passthrough()
            )
            .optional(),
          approverType: z.string().optional(),
          approverTarget: z.string().optional(),
          inchargeField: z.string().optional(),
          entityName: z.string().optional(),
          userId: z.union([z.number(), z.string()]).optional(),
          fallbackUserId: z.union([z.number(), z.string()]).optional(),
          notifyTargets: z
            .array(
              z
                .object({
                  table: z.string().min(1),
                  column: z.string().min(1),
                  notifyOn: z.enum(["on_request", "on_approval", "both"]).optional().default("both"),
                  exceptApprovers: z.boolean().optional().default(false),
                })
                .passthrough()
            )
            .optional()
            .default([]),
          noticeDays: z.coerce.number().int().optional().default(2),
          slaHours: z.coerce.number().int().optional().default(48),
        })
        .passthrough(),
    })
  ),
});

export const leaveSettingsSchema = z.object({
  waitingMessageTemplate: z
    .string()
    .min(1, "Waiting message template cannot be empty.")
    .max(500, "Waiting message template must not exceed 500 characters.")
    .optional(),
  myStatusTooltipEnabled: z.boolean().optional(),
  myStatusTooltipTemplate: z
    .string()
    .min(1, "Status tooltip template cannot be empty.")
    .max(500, "Status tooltip template must not exceed 500 characters.")
    .optional(),
  myStatusInitialTooltipTemplate: z
    .string()
    .min(1, "Initial status tooltip template cannot be empty.")
    .max(500, "Initial status tooltip template must not exceed 500 characters.")
    .optional(),
  approverNotificationEnabled: z.boolean().optional(),
  approverNotificationTitleTemplate: z
    .string()
    .min(1, "Approver notification title cannot be empty.")
    .max(200, "Approver notification title must not exceed 200 characters.")
    .optional(),
  approverNotificationMessageTemplate: z
    .string()
    .min(1, "Approver notification message cannot be empty.")
    .max(1000, "Approver notification message must not exceed 1000 characters.")
    .optional(),
  ccRequestTitleTemplate: z
    .string()
    .min(1, "Request notification title cannot be empty.")
    .max(200, "Request notification title must not exceed 200 characters.")
    .optional(),
  ccRequestMessageTemplate: z
    .string()
    .min(1, "Request notification message cannot be empty.")
    .max(1000, "Request notification message must not exceed 1000 characters.")
    .optional(),
  ccApprovalTitleTemplate: z
    .string()
    .min(1, "Approval notification title cannot be empty.")
    .max(200, "Approval notification title must not exceed 200 characters.")
    .optional(),
  ccApprovalMessageTemplate: z
    .string()
    .min(1, "Approval notification message cannot be empty.")
    .max(1000, "Approval notification message must not exceed 1000 characters.")
    .optional(),
});


