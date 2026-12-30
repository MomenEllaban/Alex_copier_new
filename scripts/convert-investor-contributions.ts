/**
 * تحويل مساهمات المستثمرين من «نقدية دخلت الخزينة» إلى «بدون خزينة (رصيد افتتاحي)».
 *
 * الفلوس كانت بتتسجل باستلام نقدية فبتظهر في الخزينة، والواقع إنها اتصرفت في
 * الشغل قبل النظام. التحويل ده مش حذف: كل استلام نقدي مرحّل بيتعكس بسند عكسي
 * بالسبب، وبعده بيتعمل قيد «أرصدة افتتاحية / مستحق للمستثمرين» بالمبلغ نفسه،
 * ونوع المساهمة على كارت المستثمر بيتحول لـ OPENING.
 *
 * الاستخدام:
 *   DATABASE_URL=... npx tsx scripts/convert-investor-contributions.ts            # معاينة بس
 *   DATABASE_URL=... npx tsx scripts/convert-investor-contributions.ts --apply    # تنفيذ
 *   ... --company "شركة القطاعي" --reason "الفلوس اتصرفت قبل النظام"
 */
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { runWithAuditStore, setAuditActor } from "@/lib/audit-context";
import { reverseTreasuryTransaction } from "@/lib/treasury";
import { postOpeningCapitalEntry } from "@/lib/investors/capital-posting";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const companyArg = valueOf("--company");
const REASON =
  valueOf("--reason") ??
  "تحويل مساهمة من نقدية إلى بدون خزينة: الفلوس اتصرفت في الشغل قبل النظام";

function valueOf(flag: string): string | null {
  const index = args.indexOf(flag);
  if (index === -1) return null;
  const value = args[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

const money = (value: number) => Math.round(value * 100) / 100;

type CompanyNumbers = {
  company: string;
  treasuries: { name: string; balance: number }[];
  accounts: { code: string; name: string; balance: number }[];
  trial: { debit: number; credit: number };
};

async function numbersFor(companyId: string, companyName: string): Promise<CompanyNumbers> {
  const treasuries = await prisma.treasury.findMany({
    where: { companyId },
    select: { id: true, name: true, openingBalance: true },
    orderBy: { name: "asc" },
  });
  const movements = await prisma.treasuryTransaction.groupBy({
    by: ["treasuryId", "direction"],
    where: { companyId, status: "POSTED", isDeleted: false },
    _sum: { amount: true },
  });
  const treasuryRows = treasuries.map((treasury) => {
    const inn = movements.find((m) => m.treasuryId === treasury.id && m.direction === "IN")?._sum.amount ?? 0;
    const out = movements.find((m) => m.treasuryId === treasury.id && m.direction === "OUT")?._sum.amount ?? 0;
    return { name: treasury.name, balance: money(Number(treasury.openingBalance) + inn - out) };
  });

  const accounts = await prisma.account.findMany({
    where: { companyId, code: { in: ["1001", "2100", "3900", "1950"] } },
    select: { id: true, code: true, name: true },
    orderBy: { code: "asc" },
  });
  const sums = await prisma.journalEntryItem.groupBy({
    by: ["accountId"],
    where: { accountId: { in: accounts.map((a) => a.id) } },
    _sum: { debit: true, credit: true },
  });
  const accountRows = accounts.map((account) => {
    const sum = sums.find((s) => s.accountId === account.id);
    // مدين موجب / دائن سالب: نفس إشارة ميزان المراجعة.
    return {
      code: account.code,
      name: account.name,
      balance: money(Number(sum?._sum.debit ?? 0) - Number(sum?._sum.credit ?? 0)),
    };
  });

  const trial = await prisma.journalEntryItem.aggregate({
    where: { journalEntry: { companyId } },
    _sum: { debit: true, credit: true },
  });

  return {
    company: companyName,
    treasuries: treasuryRows,
    accounts: accountRows,
    trial: { debit: money(Number(trial._sum.debit ?? 0)), credit: money(Number(trial._sum.credit ?? 0)) },
  };
}

function printNumbers(label: string, numbers: CompanyNumbers) {
  console.log(`\n== ${label} — ${numbers.company}`);
  for (const treasury of numbers.treasuries) {
    console.log(`  خزينة ${treasury.name}: ${treasury.balance}`);
  }
  for (const account of numbers.accounts) {
    console.log(`  ${account.code} ${account.name}: ${account.balance}`);
  }
  console.log(`  الميزان: مدين ${numbers.trial.debit} / دائن ${numbers.trial.credit}` +
    (Math.abs(numbers.trial.debit - numbers.trial.credit) < 0.005 ? " — متوازن" : " — غير متوازن"));
}

/**
 * المستثمرون اللي عليهم مبلغ. عمود نوع المساهمة بيوصل مع الميجريشن، فقبل ما يتنفذ
 * على قاعدة لسه ما اترحّلش عليها (زي كابا) بنقرا الأعمدة القديمة بس ونعتبر
 * النوع مش مسجّل — وده بالظبط معنى الصفوف القديمة.
 */
async function loadInvestors(companyId: string): Promise<
  { id: string; name: string; investedAmount: number; capitalContributionType: string | null }[]
> {
  try {
    return await prisma.investor.findMany({
      where: { companyId, investedAmount: { gt: 0 } },
      select: { id: true, name: true, investedAmount: true, capitalContributionType: true },
      orderBy: { name: "asc" },
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "P2022") throw error;
    const rows = await prisma.$queryRaw<{ id: string; name: string; investedAmount: number }[]>`
      SELECT "id", "name", "investedAmount"
      FROM "Investor"
      WHERE "companyId" = ${companyId} AND "investedAmount" > 0
      ORDER BY "name" ASC`;
    return rows.map((row) => ({ ...row, capitalContributionType: null }));
  }
}

async function main() {
  const companies = await prisma.company.findMany({
    where: companyArg
      ? { OR: [{ id: companyArg }, { name: companyArg }, { nameAr: companyArg }] }
      : {},
    select: { id: true, name: true, nameAr: true },
    orderBy: { name: "asc" },
  });
  if (companies.length === 0) {
    console.error("مفيش شركة بالاسم أو الكود ده:", companyArg);
    process.exitCode = 1;
    return;
  }

  const accountant = await prisma.user.findFirst({
    where: { role: "ACCOUNTANT", isActive: true },
    select: { id: true, name: true, role: true, companyId: true },
    orderBy: { createdAt: "asc" },
  });
  if (!accountant) {
    console.error("مفيش مستخدم محاسب نشط — التحويل محتاج واحد عشان السندات العكسية تتسجل باسمه.");
    process.exitCode = 1;
    return;
  }

  for (const company of companies) {
    const name = company.nameAr || company.name;
    const before = await numbersFor(company.id, name);
    printNumbers("قبل التحويل", before);

    const investors = await loadInvestors(company.id);

    let converted = 0;
    let reversed = 0;
    // ما هيحصل لو اتنفذت — بيتجمع وانت بتمشي، وبيتطبع في الآخر في المعاينة بس.
    let convertedTotal = 0;
    let receiptsTotal = 0;
    const receiptsByTreasury = new Map<string, number>();
    const treasuryNames = new Map<string, string>();
    for (const treasury of await prisma.treasury.findMany({
      where: { companyId: company.id },
      select: { id: true, name: true },
    })) {
      treasuryNames.set(treasury.id, treasury.name);
    }
    for (const investor of investors) {
      const receipts = await prisma.treasuryTransaction.findMany({
        where: {
          investorId: investor.id,
          status: "POSTED",
          isDeleted: false,
          direction: "IN",
          voucherType: "RECEIPT",
        },
        select: {
          id: true,
          amount: true,
          voucherNumber: true,
          reversedTransactionId: true,
          treasuryId: true,
        },
        orderBy: { transactionDate: "asc" },
      });
      const reversedOriginals = new Set(
        receipts.map((r) => r.reversedTransactionId).filter((id): id is string => Boolean(id)),
      );
      const live = receipts.filter((r) => !r.reversedTransactionId && !reversedOriginals.has(r.id));
      const recorded = investor.capitalContributionType;
      const isCash = recorded === "CASH" || (recorded === null && live.length > 0);

      if (!isCash) {
        console.log(`  - ${investor.name}: ${recorded ?? "من غير نوع"} — مش محتاج تحويل`);
        continue;
      }

      console.log(
        `  * ${investor.name}: ${money(investor.investedAmount)} — ${live.length} استلام نقدي` +
          (live.length ? ` (${live.map((r) => r.voucherNumber).join(", ")})` : ""),
      );

      if (!APPLY) {
        convertedTotal = money(convertedTotal + Number(investor.investedAmount));
        for (const receipt of live) {
          receiptsTotal = money(receiptsTotal + Number(receipt.amount));
          receiptsByTreasury.set(
            receipt.treasuryId,
            money((receiptsByTreasury.get(receipt.treasuryId) ?? 0) + Number(receipt.amount)),
          );
        }
        converted += 1;
        reversed += live.length;
        continue;
      }

      await runWithAuditStore(() =>
        auditTransaction(async (tx) => {
          for (const receipt of live) {
            await reverseTreasuryTransaction(tx, receipt.id, accountant.id, REASON);
            reversed += 1;
          }
          await postOpeningCapitalEntry(tx, {
            companyId: company.id,
            investorId: investor.id,
            investorName: investor.name,
            amount: Number(investor.investedAmount),
            reason: REASON,
          });
          await tx.investor.update({
            where: { id: investor.id },
            data: { capitalContributionType: "OPENING" },
          });
        }, { timeout: 30_000, maxWait: 15_000 }),
      );
      converted += 1;
    }

    if (APPLY) {
      console.log(`\n  اتحوّل ${converted} مستثمر، واتعكس ${reversed} سند استلام نقدية.`);
      printNumbers("بعد التحويل", await numbersFor(company.id, name));
    } else if (converted > 0) {
      const account = (code: string) => before.accounts.find((a) => a.code === code)?.balance ?? 0;
      console.log(`\n  == لو اتنفذت — ${name}`);
      console.log(`  هيتحوّل ${converted} مستثمر بإجمالي ${convertedTotal}، وهيتعكس ${reversed} استلام نقدي بإجمالي ${receiptsTotal}.`);
      for (const [treasuryId, amount] of receiptsByTreasury) {
        const treasury = before.treasuries.find((t) => t.name === (treasuryNames.get(treasuryId) ?? ""));
        const current = treasury?.balance ?? 0;
        console.log(`  خزينة ${treasuryNames.get(treasuryId) ?? treasuryId}: ${current} ← ${money(current - amount)}`);
      }
      console.log(`  1001 الصندوق: ${account("1001")} ← ${money(account("1001") - receiptsTotal)}`);
      console.log(`  2100 مستحق للمستثمرين: ${account("2100")} ← ${money(account("2100") + receiptsTotal - convertedTotal)}`);
      console.log(
        `  1950 مساهمات مستثمرين بدون خزينة: ${account("1950")} ← ${money(account("1950") + convertedTotal)}` +
          (before.accounts.some((a) => a.code === "1950") ? "" : " (الحساب هيتعمل مع الرفع)"),
      );
      console.log(`  3900 أرصدة افتتاحية: ${account("3900")} (ما بيتحركش في التحويل)`);
      console.log(
        `  الميزان: ${before.trial.debit} ← ${money(before.trial.debit + convertedTotal)} / ` +
          `${before.trial.credit} ← ${money(before.trial.credit + convertedTotal)} — هيفضل متوازن`,
      );
    }
  }

  if (!APPLY) console.log("\nمعاينة بس — مفيش أي تغيير. زوّد --apply للتنفيذ.");
}

await runWithAuditStore(async () => {
  // The screen column is a page path, and a script has no page. Naming the
  // script is the honest answer: the log then says which run changed the books,
  // instead of the «النظام» a null screen renders as.
  setAuditActor({
    id: "script:convert-investor-contributions",
    name: "سكربت تحويل المساهمات",
    role: "SYSTEM",
    screen: "script:convert-investor-contributions",
  });
  await main();
});
await prisma.$disconnect();
