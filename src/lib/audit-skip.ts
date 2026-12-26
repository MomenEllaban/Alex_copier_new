/**
 * Which model writes are themselves an event worth a row in the change log.
 *
 * `AuditLog` is the log. `ApprovalLog` is the approval record: every writer that
 * creates one also writes the change it approves — a payroll run moving to
 * approved, a leave request changing status, an employee edit, a payment
 * verified, a manual entry posted, a workshop day reversed — and that change gets
 * its own row with the before and after. Logging the ApprovalLog row as well is
 * what put every operation in the change log twice: an internal «سجل اعتماد»
 * line beside the real one.
 *
 * Kept apart from the prisma client so it can be tested without opening a
 * database connection.
 */
const AUDIT_SKIP = new Set(["AuditLog", "ApprovalLog"]);

export function shouldAuditModel(model: string): boolean {
  return !AUDIT_SKIP.has(model);
}
