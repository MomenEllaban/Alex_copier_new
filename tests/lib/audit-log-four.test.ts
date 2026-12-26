import { describe, expect, it } from "vitest";
import { changeSides, fieldLabel } from "@/lib/audit-readability";
import { shouldAuditModel } from "@/lib/audit-skip";

/**
 * سجل التغييرات: أربع حاجات اتظبطت.
 *
 * 1. Every operation appeared twice — an internal «سجل اعتماد» row beside the
 *    real one. The writer is the generic audit hook in the prisma client: it logs
 *    every model write, including the ApprovalLog row an approval creates beside
 *    the change it approves. The fix is there, not in the view.
 * 2. The delete reason was on the row and never on the screen: a delete keeps it
 *    in `after`, and the row printed `before` only.
 * 3. Arabic labels came out in English order: «التعيين التاريخ», «الفترة المعرّف».
 * 4. The details line is a field list now, not one truncated string.
 */
describe("the change log reads like a person wrote it", () => {
  it("does not write a second row for the approval record itself", () => {
    expect(shouldAuditModel("ApprovalLog")).toBe(false);
    // The log about the log is not an event either.
    expect(shouldAuditModel("AuditLog")).toBe(false);
  });

  it("still writes a row for the change an approval makes", () => {
    // The trace that matters: the payroll run, the leave, the employee, the
    // payment, the entry — each keeps its own row with the before and after.
    for (const model of ["PayrollRun", "LeaveRequest", "Employee", "CustomerPayment", "JournalEntry", "SalesOrder"]) {
      expect(shouldAuditModel(model), model).toBe(true);
    }
  });

  it("shows a delete's reason, which the row keeps in `after`", () => {
    const sides = changeSides({ from: "—", to: "اتعمل بالغلط" }, "DELETE");
    expect(sides.mode).toBe("to");
  });

  it("shows what a delete removed when it carried a value", () => {
    expect(changeSides({ from: "١٢٠٠", to: "" }, "DELETE").mode).toBe("from");
  });

  it("still shows both sides of an ordinary edit", () => {
    const sides = changeSides({ from: "١٠٠", to: "١٥٠" }, "UPDATE");
    expect(sides.mode).toBe("both");
  });

  it("puts the qualifier first in Arabic, the way the words run", () => {
    // The four the tester named.
    // hireDate is the field the log showed as «التعيين التاريخ».
    expect(fieldLabel("hireDate", "ar")).toBe("تاريخ التعيين");
    expect(fieldLabel("createdAt", "ar")).toBe("وقت الإنشاء");
    expect(fieldLabel("updatedAt", "ar")).toBe("وقت التحديث");
    expect(fieldLabel("periodId", "ar")).toBe("معرّف الفترة");
  });

  it("leaves English alone", () => {
    expect(fieldLabel("createdAt", "en")).toBe("created at");
  });

  it("still names a whole field from the dictionary first", () => {
    // A mapped field never goes through the word-by-word path.
    expect(fieldLabel("currentBalance", "ar")).toBe("رصيد الخزينة");
  });

  it("does not reverse a name that has no qualifier at the end", () => {
    expect(fieldLabel("phone", "ar")).toBe("التليفون");
  });
});
